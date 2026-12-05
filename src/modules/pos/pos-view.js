// AUTO PRO - point of sale screen: item tile grid on one side, cart and payment on the other.
import { escapeHtml, formatMoney, parseEgpToPiastres, friendlyErrorMessage } from '../../core/utilities.js';
import { getAllSettings } from '../../core/settings.js';
import { listProducts, findByBarcode } from '../inventory/products-service.js';
import { itemVisual, categoryVisual } from './item-icons.js';
import { getOnHandMap } from '../inventory/stock-service.js';
import { postSale, holdCart, listHeldCarts, resumeHeldCart, getSaleDetail } from './sales-service.js';
import { listCustomers, createCustomer } from '../customers/parties-service.js';
import { buildInvoiceHtml, printHtml } from '../invoices/invoice-printer.js';
import { loadInvoiceForOutput, savePdf, sharePdf, printBluetooth } from '../invoices/invoice-actions.js';
import { showToast } from '../../components/notifications/toast.js';
import { confirmModal } from '../../components/modals/confirm-modal.js';
import { navIcon } from '../../components/navigation/bottom-nav.js';

const METHODS = [['cash', 'نقدي'], ['card', 'بطاقة'], ['transfer', 'InstaPay'], ['wallet', 'محفظة']];
const METHOD_HUE = { cash: 145, card: 212, transfer: 275, wallet: 24 };
// Colourful generic payment marks, drawn inline. They look like what they stand for (banknote, bank card,
// instant-transfer badge, mobile wallet) without copying any official logo.
const METHOD_GLYPH = {
  cash: `<svg viewBox="0 0 48 32"><rect x="1.5" y="3" width="45" height="26" rx="4" fill="#3fbf6f" stroke="#1d7a43" stroke-width="2"/><rect x="5" y="6.5" width="38" height="19" rx="2.5" fill="none" stroke="#b7f0c9" stroke-width="1"/><circle cx="24" cy="16" r="6.5" fill="#e9fbe9" stroke="#1d7a43" stroke-width="1.5"/><text x="24" y="19.6" text-anchor="middle" font-size="9" font-weight="700" fill="#1d7a43" font-family="Arial">E£</text><circle cx="9" cy="16" r="2" fill="#b7f0c9"/><circle cx="39" cy="16" r="2" fill="#b7f0c9"/></svg>`,
  card: `<svg viewBox="0 0 48 32"><defs><linearGradient id="pmc" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#2b5fd9"/><stop offset="1" stop-color="#14307a"/></linearGradient></defs><rect x="1.5" y="2.5" width="45" height="27" rx="4.5" fill="url(#pmc)"/><rect x="6" y="8" width="9" height="7" rx="1.6" fill="#f2c94c"/><path d="M6 11.5h9M10.5 8v7" stroke="#b8902a" stroke-width=".8"/><circle cx="31" cy="21" r="5.2" fill="#eb3b3b" opacity=".95"/><circle cx="37" cy="21" r="5.2" fill="#f7a41d" opacity=".9"/><rect x="6" y="19" width="14" height="2.2" rx="1.1" fill="#fff" opacity=".6"/><rect x="6" y="23" width="9" height="2" rx="1" fill="#fff" opacity=".4"/></svg>`,
  transfer: `<svg viewBox="0 0 48 32"><defs><linearGradient id="pmi" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#a24bff"/><stop offset="1" stop-color="#5b1fc4"/></linearGradient></defs><rect x="1.5" y="1.5" width="45" height="29" rx="8" fill="url(#pmi)"/><path d="M27 5 15 18h8l-3 9 13-14h-8z" fill="#ffd54a" stroke="#fff3b0" stroke-width=".8" stroke-linejoin="round"/><path d="M34 9h6m-3-3 3 3-3 3" fill="none" stroke="#fff" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>`,
  wallet: `<svg viewBox="0 0 48 32"><rect x="3" y="6" width="38" height="22" rx="5" fill="#e0793a" stroke="#8a3f12" stroke-width="1.6"/><path d="M6 6.5 33 3.5a3 3 0 0 1 3.3 3" fill="#f7b267" stroke="#8a3f12" stroke-width="1.4"/><rect x="29" y="12" width="17" height="10" rx="4" fill="#ffd9a8" stroke="#8a3f12" stroke-width="1.6"/><circle cx="35" cy="17" r="1.9" fill="#8a3f12"/><rect x="7" y="10" width="14" height="2" rx="1" fill="#fff" opacity=".35"/></svg>`,
};
const QUICK = [50, 100, 200, 500];

const SEARCH_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><circle cx="11" cy="11" r="7"></circle><path d="M16.5 16.5 21 21"></path></svg>';

export async function renderPos(root, { db }) {
  const state = {
    cart: [], customerId: '', payments: { cash: '', card: '', transfer: '', wallet: '' },
    busy: false, requestId: null, lastSaleId: null,
    catalog: [], catNames: new Map(), activeCat: 'all', term: '', method: 'cash',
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
            <h3><span class="pos-head-icon">${navIcon('pos', 20)}</span>سلة البيع <span class="pos-pill" id="pos-cart-count">0</span></h3>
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
            <div class="pos-methods">
              ${METHODS.map(([k, label]) => `
                <button type="button" class="pos-method ${k === 'cash' ? 'is-on' : ''}" style="--h:${METHOD_HUE[k]}" data-method="${k}">
                  <span class="pos-method-icon">${METHOD_GLYPH[k]}</span>
                  <span class="pos-method-label">${label}</span>
                  <span class="pos-method-amount" data-amount-of="${k}"></span>
                </button>`).join('')}
            </div>
            ${METHODS.map(([k, label]) => `
              <label class="field pos-payfield" data-field-of="${k}" ${k === 'cash' ? '' : 'hidden'}>
                <span>المبلغ ${label} (ج.م)</span>
                <input inputmode="decimal" data-pay="${k}" placeholder="0" />
              </label>`).join('')}
            <div class="pos-quick">
              <button type="button" class="pos-quick-btn is-exact" data-quick="exact">المتبقي كله</button>
              ${QUICK.map((v) => `<button type="button" class="pos-quick-btn" data-quick="${v}">+${v}</button>`).join('')}
              <button type="button" class="pos-quick-btn is-clear" data-quick="clear">مسح</button>
            </div>
            <div class="pos-post-bar">
              <div class="totals-box pos-totals" id="pos-totals"></div>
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
    const change = t.due < 0 ? -t.due : 0;
    let status = '';
    if (!state.cart.length) status = '';
    else if (change > 0) status = `<div class="pos-change">الباقي للعميل <strong>${escapeHtml(formatMoney(change))}</strong></div>`;
    else if (t.due > 0 && t.paid > 0) status = `<div class="pos-due">باقي ${escapeHtml(formatMoney(t.due))}${state.customerId ? ' آجل على العميل' : ' (اختر عميلاً للآجل)'}</div>`;
    else if (t.due === 0 && t.paid > 0) status = `<div class="pos-exactok">المبلغ مضبوط ✓</div>`;
    $('#pos-totals').innerHTML = `
      <div class="pos-total-main"><span>الإجمالي</span><strong>${escapeHtml(formatMoney(t.subtotal))}</strong></div>
      ${t.paid > 0 ? `<div class="pos-paid"><span>المدفوع</span><span>${escapeHtml(formatMoney(t.paid))}</span></div>` : ''}
      ${status}`;
    for (const [k] of METHODS) {
      const v = parseEgpToPiastres(state.payments[k]) ?? 0;
      const el = root.querySelector(`[data-amount-of="${k}"]`);
      if (el) el.textContent = v > 0 ? formatMoney(v) : '';
    }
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
      // Empty means empty: the panel keeps its shape and shows nothing inside it. The lines
      // appear only when a product tile is tapped.
      box.innerHTML = '';
    } else {
      box.innerHTML = state.cart.map((l, i) => {
        const prod = state.catalog.find((c) => c.id === l.productId);
        const v = itemVisual(l.name, state.catNames.get(prod?.categoryId));
        return `
        <li class="cart-row pos-cart-row" style="--h:${v.hue}">
          <div class="cart-head">
            <span class="pos-cart-icon">${v.svg}</span>
            <strong class="pos-cart-name">${escapeHtml(l.name)}</strong>
            <span class="pos-cart-meta">
              <span class="small muted pos-cart-code">${escapeHtml(prod?.code || '')}</span>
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
          <div class="pos-line-total"><span>${l.qty} × ${escapeHtml(formatMoney(l.unitPrice))}</span><strong>${escapeHtml(formatMoney(lineTotal(l)))}</strong></div>
        </li>`;
      }).join('');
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
    $('#pos-cats').innerHTML = categoryChips().map((c) => {
      const v = categoryVisual(c.label);
      return `
      <button type="button" class="pos-cat ${state.activeCat === c.id ? 'is-on' : ''}" data-cat="${escapeHtml(c.id)}">
        <i class="pos-cat-dot" style="--h:${c.hue ?? 45}"></i><i class="pos-cat-icon" style="--h:${v.hue}">${v.svg}</i><span>${escapeHtml(c.label)}</span><span class="pos-cat-count">${c.count}</span>
      </button>`;
    }).join('');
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

  function setMethod(k) {
    state.method = k;
    root.querySelectorAll('[data-method]').forEach((b) => b.classList.toggle('is-on', b.dataset.method === k));
    root.querySelectorAll('[data-field-of]').forEach((f) => { f.hidden = f.dataset.fieldOf !== k; });
    const input = root.querySelector(`[data-pay="${k}"]`);
    // First tap on an empty method puts the rest of the bill on it, the common case.
    if (input && !String(input.value).trim() && state.cart.length) quick('exact');
    else renderTotals();
    keepFieldInView(k);
  }

  // The totals bar sticks to the bottom of the panel, so nudge the amount field clear of it.
  function keepFieldInView(k) {
    const field = root.querySelector(`[data-field-of="${k}"]`);
    if (!field || typeof field.scrollIntoView !== 'function') return;
    const run = () => {
      const bar = root.querySelector('.pos-post-bar');
      const box = field.getBoundingClientRect();
      const limit = bar ? bar.getBoundingClientRect().top : window.innerHeight;
      if (box.bottom > limit - 8 || box.top < 8) field.scrollIntoView({ block: 'center', behavior: 'smooth' });
    };
    if (typeof requestAnimationFrame === 'function') requestAnimationFrame(run);
    else run();
  }

  function writeAmount(k, piastres) {
    state.payments[k] = piastres > 0 ? (piastres / 100).toFixed(2) : '';
    const el = root.querySelector(`[data-pay="${k}"]`);
    if (el) el.value = state.payments[k];
  }

  function quick(kind) {
    const k = state.method;
    const current = parseEgpToPiastres(state.payments[k]) ?? 0;
    const others = METHODS.filter(([m]) => m !== k)
      .reduce((a, [m]) => a + (parseEgpToPiastres(state.payments[m]) ?? 0), 0);
    if (kind === 'clear') writeAmount(k, 0);
    else if (kind === 'exact') writeAmount(k, Math.max(0, totals().subtotal - others));
    else writeAmount(k, current + Number(kind) * 100);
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
    // Cash handed over beyond the total is change: record only what the shop keeps, and keep the
    // cash the customer actually handed over so the invoice and the drawer can show it.
    const cashEnteredPiastres = payments.find((p) => p.method === 'cash')?.amountPiastres ?? 0;
    const excess = payments.reduce((a, p) => a + p.amountPiastres, 0) - totals().subtotal;
    if (excess > 0) {
      const cash = payments.find((p) => p.method === 'cash');
      if (!cash || cash.amountPiastres < excess) { showToast('المدفوع أكبر من الإجمالي', 'error'); return; }
      cash.amountPiastres -= excess;
      if (cash.amountPiastres === 0) payments.splice(payments.indexOf(cash), 1);
    }
    state.busy = true;
    $('#pos-post').disabled = true;
    state.requestId ||= crypto.randomUUID();
    try {
      const res = await postSale(db, {
        lines: state.cart.map((l) => ({ productId: l.productId, qty: l.qty, unitPricePiastres: l.unitPrice, discountPiastres: l.discount })),
        customerId: state.customerId || null,
        payments,
        cashReceivedPiastres: cashEnteredPiastres,
        clientRequestId: state.requestId,
      });
      showToast(res.duplicate ? 'هذه الفاتورة مسجلة بالفعل' : `تم اعتماد ${res.serial}`, 'success');
      state.cart = [];
      state.payments = { cash: '', card: '', transfer: '', wallet: '' };
      state.requestId = null;
      root.querySelectorAll('[data-pay]').forEach((el) => { el.value = ''; });
      setMethod('cash');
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
  root.querySelectorAll('[data-method]').forEach((b) => b.addEventListener('click', () => setMethod(b.dataset.method)));
  root.querySelectorAll('[data-quick]').forEach((b) => b.addEventListener('click', () => quick(b.dataset.quick)));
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
  // The floating cart pill is only useful while the cart is off screen.
  if ('IntersectionObserver' in window) {
    new IntersectionObserver(([entry]) => $('#pos-jump').classList.toggle('is-away', entry.isIntersecting), { threshold: 0.25 })
      .observe($('#pos-panel'));
  }
  // A cashier on a tablet or desktop scans with a keyboard, so the search box starts focused there.
  if (window.matchMedia && window.matchMedia('(min-width: 900px)').matches) $('#pos-search').focus();
}
