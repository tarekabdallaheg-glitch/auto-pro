// AUTO PRO - point of sale screen: item tile grid on one side, cart and payment on the other.
import { escapeHtml, formatMoney, parseEgpToPiastres, friendlyErrorMessage } from '../../core/utilities.js';
import { getAllSettings } from '../../core/settings.js';
import { listProducts, findByBarcode } from '../inventory/products-service.js';
import { itemVisual } from './item-icons.js';
import { getOnHandMap } from '../inventory/stock-service.js';
import { postSale, holdCart, listHeldCarts, resumeHeldCart, getSaleDetail } from './sales-service.js';
import { listCustomers, createCustomer } from '../customers/parties-service.js';
import { buildInvoiceHtml, printHtml } from '../invoices/invoice-printer.js';
import { loadInvoiceForOutput, savePdf, sharePdf, printBluetooth } from '../invoices/invoice-actions.js';
import { showToast } from '../../components/notifications/toast.js';
import { confirmModal } from '../../components/modals/confirm-modal.js';

const METHODS = [['cash', 'نقدي'], ['card', 'بطاقة'], ['transfer', 'InstaPay/تحويل'], ['wallet', 'محفظة']];

const SEARCH_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><circle cx="11" cy="11" r="7"></circle><path d="M16.5 16.5 21 21"></path></svg>';

export async function renderPos(root, { db }) {
  const state = {
    cart: [], customerId: '', payments: { cash: '', card: '', transfer: '', wallet: '' },
    busy: false, requestId: null, lastSaleId: null,
    catalog: [], catNames: new Map(), activeCat: 'all', term: '',
  };

  root.innerHTML = `
    <section class="page pos-page">
      <header class="page-header pos-header">
        <h2>الكاشير</h2>
        <span class="pos-head-count" id="pos-head-count">السلة فاضية</span>
      </header>

      <div class="pos-layout">
        <div class="pos-catalog">
          <div class="pos-searchbar">
            ${SEARCH_ICON}
            <input id="pos-search" type="search" autocomplete="off" placeholder="ابحث بالاسم أو الكود أو الباركود" />
          </div>
          <div class="pos-cats" id="pos-cats"></div>
          <div class="pos-grid" id="pos-grid"></div>
          <p class="muted small pos-empty" id="pos-grid-empty" hidden>لا توجد أصناف مطابقة.</p>
        </div>

        <aside class="pos-panel" id="pos-panel">
          <div class="pos-panel-head">
            <h3>سلة البيع <span class="pos-pill" id="pos-cart-count">0</span></h3>
            <button type="button" class="pos-link" id="pos-clear">إفراغ</button>
          </div>
          <ul class="list" id="pos-cart"></ul>

          <div class="pos-checkout" id="pos-checkout">
            <label class="field"><span>العميل</span>
              <select id="pos-customer"></select></label>
            <details class="small"><summary class="muted">إضافة عميل جديد</summary>
              <div class="inline-form">
                <input id="new-cust-name" placeholder="الاسم" maxlength="80" />
                <input id="new-cust-phone" placeholder="الهاتف" inputmode="tel" maxlength="30" />
                <button type="button" class="btn btn-small btn-ghost" id="new-cust-save">حفظ</button>
              </div>
            </details>
            <div class="pay-grid">
              ${METHODS.map(([k, label]) => `
                <label class="field"><span>${label} (ج.م)</span>
                  <input inputmode="decimal" data-pay="${k}" placeholder="0" /></label>`).join('')}
            </div>
            <button type="button" class="btn btn-ghost btn-block pos-exact" id="pos-pay-exact">الباقي نقدًا</button>
            <div class="totals-box pos-totals" id="pos-totals"></div>
            <div class="pos-post-bar">
              <button type="button" class="btn btn-primary btn-block pos-post" id="pos-post">اعتماد الفاتورة</button>
            </div>
            <div class="row-2">
              <button type="button" class="btn btn-ghost" id="pos-hold">تعليق الفاتورة</button>
              <button type="button" class="btn btn-ghost" id="pos-resume-toggle">المعلقة</button>
            </div>
            <ul class="list" id="pos-held" hidden></ul>
            <div id="pos-after"></div>
          </div>
        </aside>
      </div>

      <button type="button" class="pos-jump" id="pos-jump" hidden>
        <span id="pos-jump-count">السلة</span>
        <span id="pos-jump-total"></span>
      </button>
    </section>`;

  const $ = (sel) => root.querySelector(sel);

  async function loadCustomers(selectedId = '') {
    const customers = await listCustomers(db);
    $('#pos-customer').innerHTML = `<option value="">نقدي (بدون عميل)</option>` + customers.map((c) =>
      `<option value="${escapeHtml(c.id)}" ${c.id === selectedId ? 'selected' : ''}>${escapeHtml(c.name)}${c.balancePiastres > 0 ? ` - مستحق ${escapeHtml(formatMoney(c.balancePiastres))}` : ''}</option>`).join('');
  }

  function lineTotal(l) {
    return l.qty * l.unitPrice - l.discount;
  }

  function totals() {
    const subtotal = state.cart.reduce((a, l) => a + lineTotal(l), 0);
    const paid = Object.values(state.payments).reduce((a, v) => a + (parseEgpToPiastres(v) ?? 0), 0);
    return { subtotal, paid, due: subtotal - paid };
  }

  function renderTotals() {
    const t = totals();
    const warn = t.due < 0 ? `<p class="error-line">المدفوع أكبر من الإجمالي</p>` : '';
    const credit = t.due > 0 ? `<p class="muted small">باقي ${escapeHtml(formatMoney(t.due))} سيُسجَّل آجلاً على العميل${state.customerId ? '' : ' (اختر عميلاً)'}</p>` : '';
    $('#pos-totals').innerHTML = `
      <div class="pos-total-main"><span>الإجمالي</span><strong>${escapeHtml(formatMoney(t.subtotal))}</strong></div>
      <div><span>المدفوع</span><span>${escapeHtml(formatMoney(t.paid))}</span></div>
      ${warn}${credit}`;
  }

  // The little summary that follows the cashier on a phone: how many items, how much, one tap to the cart.
  function renderJump() {
    const t = totals();
    const count = state.cart.reduce((a, l) => a + l.qty, 0);
    $('#pos-jump-count').textContent = count ? `${count} صنف` : 'السلة';
    $('#pos-jump-total').textContent = count ? formatMoney(t.subtotal) : '';
    $('#pos-jump').hidden = count === 0;
    $('#pos-cart-count').textContent = String(count);
    $('#pos-head-count').textContent = count ? `${count} صنف · ${formatMoney(t.subtotal)}` : 'السلة فاضية';
  }

  async function renderCart() {
    // Read the live stock on every draw, so a resumed held cart shows the real availability
    // instead of the "متاح 0" it was stored with.
    const onHandMap = await getOnHandMap(db);
    for (const line of state.cart) line.onHand = onHandMap.get(line.productId) || 0;
    const box = $('#pos-cart');
    if (!state.cart.length) {
      box.innerHTML = `<li class="pos-cart-empty">
        <span class="pos-cart-empty-icon">${SEARCH_ICON}</span>
        <span>السلة فاضية. دوس على صنف من الشبكة عشان يضاف.</span>
      </li>`;
    } else {
      box.innerHTML = state.cart.map((l, i) => `
        <li class="cart-row pos-cart-row">
          <div class="cart-head">
            <strong>${escapeHtml(l.name)}</strong>
            <span class="pos-cart-meta">
              <span class="pos-stock ${l.onHand > 0 ? '' : 'is-out'}">متاح ${l.onHand}</span>
              <button type="button" class="pos-remove" data-rm="${i}" aria-label="حذف">✕</button>
            </span>
          </div>
          <div class="cart-controls pos-cart-controls">
            <button type="button" class="pos-step" data-qty="-1" data-i="${i}" aria-label="أنقص">−</button>
            <span class="qty pos-qty">${l.qty}</span>
            <button type="button" class="pos-step" data-qty="1" data-i="${i}" aria-label="أزيد">+</button>
            <label class="mini"><span>السعر</span><input data-price="${i}" inputmode="decimal" value="${(l.unitPrice / 100).toFixed(2)}" /></label>
            <label class="mini"><span>خصم</span><input data-disc="${i}" inputmode="decimal" value="${(l.discount / 100).toFixed(2)}" /></label>
          </div>
          <div class="pos-line-total">الإجمالي: ${escapeHtml(formatMoney(lineTotal(l)))}</div>
        </li>`).join('');
    }
    renderTotals();
    renderJump();
    $('#pos-panel').classList.toggle('is-idle', state.cart.length === 0);
  }

  // The catalogue behind the tile grid: every active product with its live stock plus the category
  // names, loaded once and filtered in memory so a tap answers immediately.
  async function loadCatalog() {
    const [rows, categories] = await Promise.all([
      listProducts(db, '', { limit: 1000, activeOnly: true }),
      db.categories.toArray(),
    ]);
    state.catalog = rows;
    state.catNames = new Map(categories.map((c) => [c.id, c.name]));
    drawCategories();
    drawGrid();
  }

  // A steady colour per category, so the tiles read as groups without turning into a rainbow.
  function toneOf(key) {
    let n = 0;
    for (const ch of String(key || '')) n += ch.codePointAt(0);
    return n % 4;
  }

  function categoryChips() {
    const counts = new Map();
    for (const p of state.catalog) {
      const key = p.categoryId || '';
      counts.set(key, (counts.get(key) || 0) + 1);
    }
    const named = [...counts.keys()].filter(Boolean)
      .map((id) => ({ id, label: state.catNames.get(id) || 'تصنيف', count: counts.get(id), hue: itemVisual(state.catalog.find((p) => p.categoryId === id)?.name, state.catNames.get(id)).hue }))
      .sort((a, b) => a.label.localeCompare(b.label, 'ar'));
    const chips = [{ id: 'all', label: 'الكل', count: state.catalog.length }, ...named];
    if (counts.has('')) chips.push({ id: 'none', label: 'بدون تصنيف', count: counts.get('') });
    return chips;
  }

  function drawCategories() {
    $('#pos-cats').innerHTML = categoryChips().map((c) => `
      <button type="button" class="pos-cat ${state.activeCat === c.id ? 'is-on' : ''}" data-cat="${escapeHtml(c.id)}">
        <i class="pos-cat-dot" style="--h:${c.hue ?? 45}"></i><span>${escapeHtml(c.label)}</span><span class="pos-cat-count">${c.count}</span>
      </button>`).join('');
  }

  function visibleProducts() {
    const q = state.term.trim().toLowerCase();
    return state.catalog.filter((p) => {
      if (state.activeCat !== 'all' && (p.categoryId || 'none') !== state.activeCat) return false;
      if (!q) return true;
      return [p.name, p.code, p.partNumber, p.barcode].some((v) => v && String(v).toLowerCase().includes(q));
    });
  }

  function drawGrid() {
    const rows = visibleProducts().slice(0, 200);
    $('#pos-grid').innerHTML = rows.map((p) => {
      const v = itemVisual(p.name, state.catNames.get(p.categoryId));
      return `
      <button type="button" class="pos-tile" style="--h:${v.hue}" data-add="${escapeHtml(p.id)}" aria-label="${escapeHtml(p.name)}">
        <span class="pos-tile-top">
          <span class="pos-tile-icon">${v.svg}</span>
          <span class="pos-stock ${p.onHand > 0 ? '' : 'is-out'}">${p.onHand > 0 ? `متاح ${p.onHand}` : 'خلص'}</span>
        </span>
        <span class="pos-tile-name">${escapeHtml(p.name)}</span>
        <span class="pos-tile-code">${escapeHtml(p.code || '')}</span>
        <span class="pos-tile-price">${escapeHtml(formatMoney(p.priceSalePiastres))}</span>
      </button>`;
    }).join('');
    $('#pos-grid-empty').hidden = rows.length > 0;
  }

  async function addToCart(productId) {
    const p = await db.products.get(productId);
    if (!p || p.status !== 'active') { showToast('الصنف غير متاح للبيع', 'error'); return; }
    const onHand = (await listProducts(db, p.code, { limit: 1 }))[0]?.onHand ?? 0;
    const existing = state.cart.find((l) => l.productId === p.id);
    if (existing) existing.qty += 1;
    else state.cart.push({ productId: p.id, name: p.name, unitPrice: p.priceSalePiastres, discount: 0, qty: 1, onHand });
    renderCart();
  }

  // One tap for the common case: put the rest of the bill on cash.
  function fillExact() {
    const t = totals();
    const other = Object.entries(state.payments)
      .filter(([k]) => k !== 'cash')
      .reduce((a, [, v]) => a + (parseEgpToPiastres(v) ?? 0), 0);
    const need = Math.max(0, t.subtotal - other);
    state.payments.cash = (need / 100).toFixed(2);
    const el = root.querySelector('[data-pay="cash"]');
    if (el) el.value = state.payments.cash;
    renderTotals();
  }

  function setLastSaleActions(saleId) {
    state.lastSaleId = saleId;
    $('#pos-after').innerHTML = `
      <div class="banner banner-ok">
        <strong>تم اعتماد الفاتورة</strong>
        <div class="row-2">
          <button type="button" class="btn btn-small btn-ghost" data-out="pdf">حفظ PDF</button>
          <button type="button" class="btn btn-small btn-ghost" data-out="share">مشاركة (واتساب)</button>
          <button type="button" class="btn btn-small btn-ghost" data-out="bt80">بلوتوث 80mm</button>
          <button type="button" class="btn btn-small btn-ghost" data-out="bt58">بلوتوث 58mm</button>
        </div>
        <p class="muted small" id="pos-out-status"></p>
      </div>`;
  }

  async function outputSale(saleId, kind) {
    const status = (t) => { $('#pos-out-status').textContent = t; };
    status('جارٍ التجهيز...');
    try {
      const { detail, settings } = await loadInvoiceForOutput(db, saleId);
      if (kind === 'pdf') status(`تم حفظ الملف: ${await savePdf(detail, settings)}`);
      else if (kind === 'share') {
        const r = await sharePdf(detail, settings);
        status(r === 'shared' ? 'تمت المشاركة' : r === 'downloaded' ? 'المشاركة غير مدعومة هنا، تم حفظ الملف' : '');
      } else {
        await printBluetooth(detail, settings, kind === 'bt58' ? '58' : '80');
        status('أُرسلت الفاتورة للطابعة');
      }
    } catch (err) {
      status(friendlyErrorMessage(err));
      showToast(friendlyErrorMessage(err), 'error');
    }
  }

  async function post() {
    if (state.busy) return;
    if (!state.cart.length) { showToast('السلة فارغة.', 'error'); return; }
    const payments = METHODS.map(([k]) => ({ method: k, amountPiastres: parseEgpToPiastres(state.payments[k]) ?? 0 }))
      .filter((p) => p.amountPiastres > 0);
    state.busy = true;
    $('#pos-post').disabled = true;
    state.requestId ||= crypto.randomUUID();
    try {
      const res = await postSale(db, {
        lines: state.cart.map((l) => ({ productId: l.productId, qty: l.qty, unitPricePiastres: l.unitPrice, discountPiastres: l.discount })),
        customerId: state.customerId || null,
        payments,
        clientRequestId: state.requestId,
      });
      showToast(res.duplicate ? 'هذه الفاتورة مسجلة بالفعل' : `تم اعتماد ${res.serial}`, 'success');
      state.cart = [];
      state.payments = { cash: '', card: '', transfer: '', wallet: '' };
      state.requestId = null;
      root.querySelectorAll('[data-pay]').forEach((el) => { el.value = ''; });
      $('#pos-search').value = '';
      state.term = '';
      await loadCatalog();
      renderCart();
      setLastSaleActions(res.saleId);
      await loadCustomers(state.customerId);
    } catch (err) {
      showToast(friendlyErrorMessage(err), 'error');
    } finally {
      state.busy = false;
      $('#pos-post').disabled = false;
    }
  }

  // ----- events -----
  let searchTimer = null;
  $('#pos-search').addEventListener('input', (e) => {
    clearTimeout(searchTimer);
    const value = e.target.value;
    searchTimer = setTimeout(() => { state.term = value; drawGrid(); }, 120);
  });
  $('#pos-search').addEventListener('keydown', async (e) => {
    if (e.key !== 'Enter') return;
    e.preventDefault();
    const q = e.target.value.trim();
    const byBarcode = await findByBarcode(db, q);
    if (byBarcode) {
      await addToCart(byBarcode.id);
      e.target.value = '';
      state.term = '';
      drawGrid();
    }
  });
  $('#pos-grid').addEventListener('click', (e) => {
    const tile = e.target.closest('[data-add]');
    if (!tile) return;
    tile.classList.add('is-added');
    setTimeout(() => tile.classList.remove('is-added'), 320);
    addToCart(tile.dataset.add);
  });
  $('#pos-cats').addEventListener('click', (e) => {
    const id = e.target.closest('[data-cat]')?.dataset.cat;
    if (!id || id === state.activeCat) return;
    state.activeCat = id;
    drawCategories();
    drawGrid();
  });
  $('#pos-jump').addEventListener('click', () => {
    $('#pos-panel').scrollIntoView({ behavior: 'smooth', block: 'start' });
  });
  $('#pos-pay-exact').addEventListener('click', fillExact);
  $('#pos-clear').addEventListener('click', async () => {
    if (!state.cart.length) return;
    const ok = await confirmModal({ title: 'إفراغ السلة', message: 'هتتشال كل الأصناف من السلة. متابعة؟', confirmText: 'إفراغ' });
    if (!ok) return;
    state.cart = [];
    renderCart();
  });
  $('#pos-cart').addEventListener('click', (e) => {
    const t = e.target;
    if (t.dataset.qty) {
      const l = state.cart[Number(t.dataset.i)];
      l.qty = Math.max(1, l.qty + Number(t.dataset.qty));
      renderCart();
    } else if (t.dataset.rm !== undefined) {
      state.cart.splice(Number(t.dataset.rm), 1);
      renderCart();
    }
  });
  $('#pos-cart').addEventListener('change', (e) => {
    const t = e.target;
    if (t.dataset.price !== undefined) {
      const v = parseEgpToPiastres(t.value);
      if (v === null) { showToast('السعر غير صالح', 'error'); renderCart(); return; }
      state.cart[Number(t.dataset.price)].unitPrice = v;
    } else if (t.dataset.disc !== undefined) {
      const v = parseEgpToPiastres(t.value);
      if (v === null) { showToast('الخصم غير صالح', 'error'); renderCart(); return; }
      state.cart[Number(t.dataset.disc)].discount = v;
    }
    renderCart();
  });
  root.querySelectorAll('[data-pay]').forEach((el) => el.addEventListener('input', (e) => {
    state.payments[e.target.dataset.pay] = e.target.value;
    renderTotals();
  }));
  $('#pos-customer').addEventListener('change', (e) => { state.customerId = e.target.value; renderTotals(); });
  $('#new-cust-save').addEventListener('click', async () => {
    try {
      const id = await createCustomer(db, { name: $('#new-cust-name').value, phone: $('#new-cust-phone').value });
      state.customerId = id;
      $('#new-cust-name').value = ''; $('#new-cust-phone').value = '';
      await loadCustomers(id);
      renderTotals();
      showToast('تم إضافة العميل', 'success');
    } catch (err) { showToast(err.message, 'error'); }
  });
  $('#pos-post').addEventListener('click', post);
  $('#pos-hold').addEventListener('click', async () => {
    if (!state.cart.length) { showToast('لا يوجد ما يُعلَّق', 'error'); return; }
    try {
      await holdCart(db, { lines: state.cart.map((l) => ({ productId: l.productId, qty: l.qty, unitPricePiastres: l.unitPrice, discountPiastres: l.discount })), customerId: state.customerId || null });
      state.cart = [];
      renderCart();
      showToast('تم تعليق الفاتورة', 'success');
    } catch (err) { showToast(friendlyErrorMessage(err), 'error'); }
  });
  async function drawHeld() {
    const held = await listHeldCarts(db);
    const box = $('#pos-held');
    box.innerHTML = held.length
      ? held.map((h) => `<li><button type="button" class="list-row list-button" data-resume="${escapeHtml(h.id)}"><span>فاتورة معلقة (${h.heldLines.length} صنف)</span><span class="chevron">‹</span></button></li>`).join('')
      : '<li class="muted">لا توجد فواتير معلقة</li>';
  }
  $('#pos-resume-toggle').addEventListener('click', async () => {
    const box = $('#pos-held');
    box.hidden = !box.hidden;
    if (!box.hidden) await drawHeld();
  });
  $('#pos-held').addEventListener('click', async (e) => {
    const id = e.target.closest('[data-resume]')?.dataset.resume;
    if (!id) return;
    if (state.cart.length) {
      const ok = await confirmModal({ title: 'استرجاع فاتورة معلقة', message: 'السلة الحالية ستُستبدل بالفاتورة المعلقة. متابعة؟', confirmText: 'متابعة' });
      if (!ok) return;
    }
    try {
      const back = await resumeHeldCart(db, id);
      state.cart = [];
      for (const l of back.lines) {
        const p = await db.products.get(l.productId);
        if (!p) continue;
        state.cart.push({ productId: p.id, name: p.name, unitPrice: l.unitPricePiastres, discount: l.discountPiastres, qty: l.qty, onHand: 0 });
      }
      state.customerId = back.customerId || '';
      await loadCustomers(state.customerId);
      renderCart();
      $('#pos-held').hidden = true;
      showToast('تم استرجاع الفاتورة المعلقة', 'success');
    } catch (err) { showToast(friendlyErrorMessage(err), 'error'); }
  });
  $('#pos-after').addEventListener('click', (e) => {
    const kind = e.target.dataset.out;
    if (kind && state.lastSaleId) outputSale(state.lastSaleId, kind);
  });

  await loadCustomers();
  await loadCatalog();
  renderCart();
  // A cashier on a tablet or desktop scans with a keyboard, so the search box starts focused there.
  if (window.matchMedia && window.matchMedia('(min-width: 900px)').matches) $('#pos-search').focus();
}
