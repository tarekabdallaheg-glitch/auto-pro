// AUTO PRO - point of sale screen (cart, customer, mixed payment, hold, print).
import { escapeHtml, formatMoney, parseEgpToPiastres, friendlyErrorMessage } from '../../core/utilities.js';
import { getAllSettings } from '../../core/settings.js';
import { listProducts, findByBarcode } from '../inventory/products-service.js';
import { getOnHandMap } from '../inventory/stock-service.js';
import { postSale, holdCart, listHeldCarts, resumeHeldCart, getSaleDetail } from './sales-service.js';
import { listCustomers, createCustomer } from '../customers/parties-service.js';
import { buildInvoiceHtml, printHtml } from '../invoices/invoice-printer.js';
import { loadInvoiceForOutput, savePdf, sharePdf, printBluetooth } from '../invoices/invoice-actions.js';
import { showToast } from '../../components/notifications/toast.js';
import { confirmModal } from '../../components/modals/confirm-modal.js';

const METHODS = [['cash', 'نقدي'], ['card', 'بطاقة'], ['transfer', 'InstaPay/تحويل'], ['wallet', 'محفظة']];

export async function renderPos(root, { db }) {
  const state = {
    cart: [], customerId: '', payments: { cash: '', card: '', transfer: '', wallet: '' },
    busy: false, requestId: null, lastSaleId: null,
  };

  root.innerHTML = `
    <section class="page">
      <header class="page-header"><h2>الكاشير</h2></header>
      <div class="form-card">
        <label class="field"><span>ابحث بالاسم أو الكود أو الباركود</span>
          <input id="pos-search" type="search" autocomplete="off" placeholder="اكتب أو امسح الباركود" /></label>
        <ul class="list" id="pos-results"></ul>
      </div>
      <h3 class="section-title">سلة البيع</h3>
      <ul class="list" id="pos-cart"></ul>
      <div class="form-card" id="pos-checkout">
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
        <div class="totals-box" id="pos-totals"></div>
        <button type="button" class="btn btn-primary btn-block" id="pos-post">اعتماد الفاتورة</button>
        <div class="row-2">
          <button type="button" class="btn btn-ghost" id="pos-hold">تعليق الفاتورة</button>
          <button type="button" class="btn btn-ghost" id="pos-resume-toggle">المعلقة</button>
        </div>
        <ul class="list" id="pos-held" hidden></ul>
        <div id="pos-after"></div>
      </div>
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
      <div><span>الإجمالي</span><strong>${escapeHtml(formatMoney(t.subtotal))}</strong></div>
      <div><span>المدفوع</span><span>${escapeHtml(formatMoney(t.paid))}</span></div>
      ${warn}${credit}`;
  }

  async function renderCart() {
    // Read the live stock on every draw, so a resumed held cart shows the real availability
    // instead of the "متاح 0" it was stored with.
    const onHandMap = await getOnHandMap(db);
    for (const line of state.cart) line.onHand = onHandMap.get(line.productId) || 0;
    const box = $('#pos-cart');
    if (!state.cart.length) {
      box.innerHTML = '<li class="muted">السلة فارغة. ابحث عن صنف لإضافته.</li>';
    } else {
      box.innerHTML = state.cart.map((l, i) => `
        <li class="cart-row">
          <div class="cart-head">
            <strong>${escapeHtml(l.name)}</strong>
            <span class="muted small">متاح ${l.onHand}</span>
          </div>
          <div class="cart-controls">
            <button type="button" class="btn btn-small btn-ghost" data-qty="-1" data-i="${i}">−</button>
            <span class="qty">${l.qty}</span>
            <button type="button" class="btn btn-small btn-ghost" data-qty="1" data-i="${i}">+</button>
            <label class="mini"><span>السعر</span><input data-price="${i}" inputmode="decimal" value="${(l.unitPrice / 100).toFixed(2)}" /></label>
            <label class="mini"><span>خصم</span><input data-disc="${i}" inputmode="decimal" value="${(l.discount / 100).toFixed(2)}" /></label>
            <button type="button" class="btn btn-small btn-danger" data-rm="${i}">حذف</button>
          </div>
          <div class="muted small">الإجمالي: ${escapeHtml(formatMoney(lineTotal(l)))}</div>
        </li>`).join('');
    }
    renderTotals();
  }

  async function renderResults(query) {
    const q = query.trim();
    if (!q) { $('#pos-results').innerHTML = ''; return; }
    const rows = await listProducts(db, q, { limit: 12, activeOnly: true });
    $('#pos-results').innerHTML = rows.length
      ? rows.map((p) => `
        <li><button type="button" class="list-row list-button" data-add="${escapeHtml(p.id)}">
          <span>${escapeHtml(p.name)} <span class="muted small">${escapeHtml(p.code)}</span></span>
          <span class="small ${p.onHand > 0 ? '' : 'error-text'}">${escapeHtml(formatMoney(p.priceSalePiastres))} · متاح ${p.onHand}</span>
        </button></li>`).join('')
      : '<li class="muted">لا توجد نتائج</li>';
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
      $('#pos-results').innerHTML = '';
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
    searchTimer = setTimeout(() => renderResults(e.target.value), 150);
  });
  $('#pos-search').addEventListener('keydown', async (e) => {
    if (e.key !== 'Enter') return;
    e.preventDefault();
    const q = e.target.value.trim();
    const byBarcode = await findByBarcode(db, q);
    if (byBarcode) {
      await addToCart(byBarcode.id);
      e.target.value = '';
      $('#pos-results').innerHTML = '';
    }
  });
  $('#pos-results').addEventListener('click', (e) => {
    const id = e.target.closest('[data-add]')?.dataset.add;
    if (id) addToCart(id);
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
  renderCart();
}
