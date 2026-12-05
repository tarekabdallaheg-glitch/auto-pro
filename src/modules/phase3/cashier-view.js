// AUTO PRO phase 3 - quick cashier: change calculation, percentage and invoice-level discounts,
// and printing straight from the sale screen. It posts through the phase 2 postSale service,
// so stock, cost and the customer balance behave exactly as they do in the phase 2 cashier.
import { escapeHtml, formatMoney, parseEgpToPiastres } from '../../core/utilities.js';
import { getAllSettings } from '../../core/settings.js';
import { listProducts, findByBarcode } from '../inventory/products-service.js';
import { listCustomers, createCustomer } from '../customers/parties-service.js';
import { postSale, getSaleDetail } from '../pos/sales-service.js';
import { computeChange, percentOf, spreadInvoiceDiscount } from '../pos/cashier-math.js';
import { buildInvoiceHtml, printHtml } from '../invoices/invoice-printer.js';
import { METHOD_LABELS, METHODS } from './common.js';
import { page, money, notifyOk, notifyError, piastresOrNull } from './ui.js';

export async function renderCashier(root, { db }) {
  const state = {
    cart: [], customerId: '', payments: { cash: '', card: '', transfer: '', wallet: '' },
    invoiceDiscount: 0, discountMode: 'percent', discountValue: '', busy: false, requestId: null, lastSaleId: null,
  };

  root.innerHTML = page('كاشير سريع (مع الباقي والخصم والطباعة)', `
    <div class="form-card">
      <label class="field"><span>ابحث بالاسم أو الكود أو امسح الباركود</span>
        <input id="qc-search" type="search" autocomplete="off" placeholder="اكتب أو امسح الباركود" /></label>
      <ul class="list" id="qc-results"></ul>
    </div>
    <h3 class="section-title">السلة</h3>
    <ul class="list" id="qc-cart"></ul>
    <div class="form-card">
      <label class="field"><span>العميل</span><select id="qc-customer"></select></label>
      <details class="small"><summary class="muted">إضافة عميل جديد</summary>
        <div class="inline-form">
          <input id="qc-new-name" placeholder="الاسم" maxlength="80" />
          <input id="qc-new-phone" placeholder="الهاتف" inputmode="tel" maxlength="30" />
          <button type="button" class="btn btn-small btn-ghost" id="qc-new-save">حفظ</button>
        </div>
      </details>
      <div class="row-2">
        <label class="field"><span>خصم الفاتورة</span>
          <select id="qc-discount-mode">
            <option value="percent">نسبة %</option>
            <option value="amount">مبلغ ج.م</option>
          </select></label>
        <label class="field"><span>القيمة</span>
          <input id="qc-discount-value" inputmode="decimal" placeholder="0" /></label>
      </div>
      <div class="pay-grid">
        ${METHODS.map((m) => `<label class="field"><span>${escapeHtml(METHOD_LABELS[m])} (ج.م)</span>
          <input inputmode="decimal" data-pay="${m}" placeholder="0" /></label>`).join('')}
      </div>
      <div class="totals-box" id="qc-totals"></div>
      <button type="button" class="btn btn-primary btn-block" id="qc-post">اعتماد الفاتورة</button>
      <div id="qc-after"></div>
    </div>`);

  const $ = (sel) => root.querySelector(sel);

  async function loadCustomers(selectedId = '') {
    const customers = await listCustomers(db);
    $('#qc-customer').innerHTML = `<option value="">نقدي (بدون عميل)</option>` + customers.map((c) =>
      `<option value="${escapeHtml(c.id)}" ${c.id === selectedId ? 'selected' : ''}>${escapeHtml(c.name)}${c.balancePiastres > 0 ? ` - مستحق ${escapeHtml(formatMoney(c.balancePiastres))}` : ''}</option>`).join('');
  }

  const lineNet = (l) => l.qty * l.unitPrice - l.discount;

  function totals() {
    const subtotal = state.cart.reduce((a, l) => a + lineNet(l), 0);
    const gross = state.cart.reduce((a, l) => a + l.qty * l.unitPrice, 0);
    let invoiceDiscount = 0;
    try {
      const raw = state.discountMode === 'percent'
        ? percentOf(subtotal, Number(state.discountValue || 0))
        : (parseEgpToPiastres(state.discountValue) ?? 0);
      invoiceDiscount = Math.min(Math.max(0, raw), subtotal);
    } catch { invoiceDiscount = 0; }
    const total = subtotal - invoiceDiscount;
    const other = ['card', 'transfer', 'wallet'].reduce((a, m) => a + (parseEgpToPiastres(state.payments[m]) ?? 0), 0);
    const cashTendered = parseEgpToPiastres(state.payments.cash) ?? 0;
    const beforeCash = Math.max(0, total - other);
    const cashApplied = Math.min(cashTendered, beforeCash);
    const paid = other + cashApplied;
    const { change } = computeChange(total, other + cashTendered);
    return { gross, subtotal, invoiceDiscount, total, paid, due: total - paid, change, cashApplied };
  }

  function renderTotals() {
    const t = totals();
    $('#qc-totals').innerHTML = `
      <div><span>الإجمالي قبل الخصم</span><span>${money(t.gross)}</span></div>
      <div><span>خصم الفاتورة</span><span>${money(t.invoiceDiscount)}</span></div>
      <div><span>المطلوب</span><strong>${money(t.total)}</strong></div>
      <div><span>المدفوع</span><span>${money(t.paid)}</span></div>
      ${t.change > 0 ? `<div class="banner banner-ok"><strong>الباقي للعميل: ${money(t.change)}</strong></div>` : ''}
      ${t.due > 0 ? `<p class="muted small">باقي ${escapeHtml(formatMoney(t.due))} سيُسجَّل آجلاً على العميل${state.customerId ? '' : ' (اختر عميلاً)'}.</p>` : ''}
      ${t.due < 0 ? '<p class="error-line">المدفوع أكبر من المطلوب</p>' : ''}`;
  }

  function renderCart() {
    const box = $('#qc-cart');
    box.innerHTML = state.cart.length
      ? state.cart.map((l, i) => `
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
          <div class="muted small">الإجمالي: ${escapeHtml(formatMoney(lineNet(l)))}</div>
        </li>`).join('')
      : '<li class="muted">السلة فارغة. ابحث عن صنف لإضافته.</li>';
    renderTotals();
  }

  async function renderResults(query) {
    const q = query.trim();
    if (!q) { $('#qc-results').innerHTML = ''; return; }
    const rows = await listProducts(db, q, { limit: 12, activeOnly: true });
    $('#qc-results').innerHTML = rows.length
      ? rows.map((p) => `
        <li><button type="button" class="list-row list-button" data-add="${escapeHtml(p.id)}">
          <span>${escapeHtml(p.name)} <span class="muted small">${escapeHtml(p.code)}</span></span>
          <span class="small ${p.onHand > 0 ? '' : 'error-text'}">${escapeHtml(formatMoney(p.priceSalePiastres))} · متاح ${p.onHand}</span>
        </button></li>`).join('')
      : '<li class="muted">لا توجد نتائج</li>';
  }

  async function addToCart(productId) {
    const p = await db.products.get(productId);
    if (!p || p.status !== 'active') { notifyError('الصنف غير متاح للبيع.'); return; }
    const onHand = (await listProducts(db, p.code, { limit: 1 }))[0]?.onHand ?? 0;
    const existing = state.cart.find((l) => l.productId === p.id);
    if (existing) existing.qty += 1;
    else state.cart.push({ productId: p.id, name: p.name, unitPrice: p.priceSalePiastres, discount: 0, qty: 1, onHand });
    renderCart();
  }

  async function printSale(saleId, paper) {
    const settings = await getAllSettings(db);
    const detail = await getSaleDetail(db, saleId);
    printHtml(buildInvoiceHtml(detail, settings, paper));
  }

  function showAfter(saleId, changePiastres) {
    state.lastSaleId = saleId;
    $('#qc-after').innerHTML = `
      <div class="banner banner-ok">
        <strong>تم اعتماد الفاتورة${changePiastres > 0 ? ` - الباقي ${escapeHtml(formatMoney(changePiastres))}` : ''}</strong>
        <div class="row-2">
          <button type="button" class="btn btn-small btn-ghost" data-print="a4">طباعة A4</button>
          <button type="button" class="btn btn-small btn-ghost" data-print="80">طباعة 80mm</button>
          <button type="button" class="btn btn-small btn-ghost" data-print="58">طباعة 58mm</button>
        </div>
      </div>`;
  }

  async function post() {
    if (state.busy) return;
    if (!state.cart.length) { notifyError('السلة فارغة.'); return; }
    const t = totals();
    if (t.due < 0) { notifyError('المدفوع أكبر من المطلوب.'); return; }
    // Invoice-level discount is spread over the lines, because postSale takes per-line discounts.
    let discounts;
    try {
      discounts = spreadInvoiceDiscount(
        state.cart.map((l) => ({ qty: l.qty, unitPrice: l.unitPrice, discount: l.discount })),
        t.invoiceDiscount,
      );
    } catch (err) { notifyError(err); return; }

    const payments = [
      { method: 'cash', amountPiastres: t.cashApplied },
      ...['card', 'transfer', 'wallet'].map((m) => ({ method: m, amountPiastres: parseEgpToPiastres(state.payments[m]) ?? 0 })),
    ].filter((p) => p.amountPiastres > 0);

    state.busy = true;
    $('#qc-post').disabled = true;
    state.requestId ||= crypto.randomUUID();
    try {
      const res = await postSale(db, {
        lines: state.cart.map((l, i) => ({
          productId: l.productId, qty: l.qty, unitPricePiastres: l.unitPrice, discountPiastres: discounts[i],
        })),
        customerId: state.customerId || null,
        payments,
        clientRequestId: state.requestId,
      });
      const change = t.change;
      notifyOk(res.duplicate ? 'هذه الفاتورة مسجلة بالفعل' : `تم اعتماد ${res.serial}`);
      state.cart = [];
      state.payments = { cash: '', card: '', transfer: '', wallet: '' };
      state.requestId = null;
      state.discountValue = '';
      root.querySelectorAll('[data-pay]').forEach((el) => { el.value = ''; });
      $('#qc-discount-value').value = '';
      $('#qc-search').value = '';
      $('#qc-results').innerHTML = '';
      renderCart();
      showAfter(res.saleId, change);
      await loadCustomers(state.customerId);
    } catch (err) {
      notifyError(err);
    } finally {
      state.busy = false;
      $('#qc-post').disabled = false;
    }
  }

  // ----- events -----
  let searchTimer = null;
  $('#qc-search').addEventListener('input', (e) => {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => renderResults(e.target.value), 150);
  });
  $('#qc-search').addEventListener('keydown', async (e) => {
    if (e.key !== 'Enter') return;
    e.preventDefault();
    const byBarcode = await findByBarcode(db, e.target.value.trim());
    if (byBarcode) {
      await addToCart(byBarcode.id);
      e.target.value = '';
      $('#qc-results').innerHTML = '';
    }
  });
  $('#qc-results').addEventListener('click', (e) => {
    const id = e.target.closest('[data-add]')?.dataset.add;
    if (id) addToCart(id);
  });
  $('#qc-cart').addEventListener('click', (e) => {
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
  $('#qc-cart').addEventListener('change', (e) => {
    const t = e.target;
    if (t.dataset.price !== undefined) {
      const v = parseEgpToPiastres(t.value);
      if (v === null) { notifyError('السعر غير صالح.'); renderCart(); return; }
      state.cart[Number(t.dataset.price)].unitPrice = v;
    } else if (t.dataset.disc !== undefined) {
      const v = parseEgpToPiastres(t.value);
      if (v === null) { notifyError('الخصم غير صالح.'); renderCart(); return; }
      state.cart[Number(t.dataset.disc)].discount = v;
    }
    renderCart();
  });
  root.querySelectorAll('[data-pay]').forEach((el) => el.addEventListener('input', (e) => {
    state.payments[e.target.dataset.pay] = e.target.value;
    renderTotals();
  }));
  $('#qc-discount-mode').addEventListener('change', (e) => { state.discountMode = e.target.value; renderTotals(); });
  $('#qc-discount-value').addEventListener('input', (e) => { state.discountValue = e.target.value; renderTotals(); });
  $('#qc-customer').addEventListener('change', (e) => { state.customerId = e.target.value; renderTotals(); });
  $('#qc-new-save').addEventListener('click', async () => {
    try {
      const id = await createCustomer(db, { name: $('#qc-new-name').value, phone: $('#qc-new-phone').value });
      state.customerId = id;
      $('#qc-new-name').value = '';
      $('#qc-new-phone').value = '';
      await loadCustomers(id);
      renderTotals();
      notifyOk('تم إضافة العميل');
    } catch (err) { notifyError(err); }
  });
  $('#qc-post').addEventListener('click', post);
  $('#qc-after').addEventListener('click', async (e) => {
    const paper = e.target.dataset.print;
    if (!paper || !state.lastSaleId) return;
    try { await printSale(state.lastSaleId, paper); } catch (err) { notifyError(err); }
  });

  await loadCustomers();
  renderCart();
}
