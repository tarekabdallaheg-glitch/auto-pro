// AUTO PRO - purchases screen: receive stock from a supplier, list purchases, pay suppliers.
import { escapeHtml, formatMoney, formatDateTime, parseEgpToPiastres, friendlyErrorMessage } from '../../core/utilities.js';
import { listProducts } from '../inventory/products-service.js';
import { postPurchase, paySupplier, listPurchases } from './purchases-service.js';
import { listSuppliers, createSupplier } from '../customers/parties-service.js';
import { showToast } from '../../components/notifications/toast.js';

export async function renderPurchases(root, { db }) {
  const state = { lines: [], supplierId: '', busy: false };

  root.innerHTML = `
    <section class="page">
      <header class="page-header"><h2>المشتريات</h2></header>

      <h3 class="section-title">فاتورة شراء جديدة</h3>
      <div class="form-card">
        <label class="field"><span>المورد</span><select id="pu-supplier"></select></label>
        <details class="small"><summary class="muted">إضافة مورد جديد</summary>
          <div class="inline-form">
            <input id="pu-sup-name" placeholder="اسم المورد" maxlength="80" />
            <input id="pu-sup-phone" placeholder="الهاتف" inputmode="tel" maxlength="30" />
            <button type="button" class="btn btn-small btn-ghost" id="pu-sup-save">حفظ</button>
          </div>
        </details>
        <label class="field"><span>رقم فاتورة المورد (اختياري)</span><input id="pu-sup-inv" maxlength="60" /></label>
        <label class="field"><span>ابحث عن صنف لإضافته</span><input id="pu-search" type="search" placeholder="اسم أو كود أو باركود" /></label>
        <ul class="list" id="pu-results"></ul>
        <ul class="list" id="pu-lines"></ul>
        <label class="field"><span>المدفوع نقداً (ج.م)</span><input id="pu-paid" inputmode="decimal" placeholder="0" /></label>
        <div class="totals-box" id="pu-totals"></div>
        <button type="button" class="btn btn-primary btn-block" id="pu-post">اعتماد فاتورة الشراء</button>
      </div>

      <h3 class="section-title">سداد لمورد</h3>
      <div class="form-card" id="pu-pay-box"></div>

      <h3 class="section-title">آخر المشتريات</h3>
      <ul class="list" id="pu-history"></ul>
    </section>`;
  const $ = (s) => root.querySelector(s);

  async function loadSuppliers(selected = '') {
    const list = await listSuppliers(db);
    $('#pu-supplier').innerHTML = `<option value="">— اختر المورد —</option>` + list.map((s) =>
      `<option value="${escapeHtml(s.id)}" ${s.id === selected ? 'selected' : ''}>${escapeHtml(s.name)}${s.balancePiastres > 0 ? ` - مستحق ${escapeHtml(formatMoney(s.balancePiastres))}` : ''}</option>`).join('');
    state.supplierId = selected || state.supplierId;
    drawPayBox(list);
  }

  function lineTotal(l) { return l.qty * l.unitCost - l.discount; }

  function drawTotals() {
    const total = state.lines.reduce((a, l) => a + lineTotal(l), 0);
    const paid = parseEgpToPiastres($('#pu-paid').value) ?? 0;
    const due = total - paid;
    $('#pu-totals').innerHTML = `
      <div><span>الإجمالي</span><strong>${escapeHtml(formatMoney(total))}</strong></div>
      <div><span>المتبقي للمورد (آجل)</span><span class="${due < 0 ? 'error-text' : ''}">${escapeHtml(formatMoney(due))}</span></div>`;
  }

  function drawLines() {
    $('#pu-lines').innerHTML = state.lines.length ? state.lines.map((l, i) => `
      <li class="cart-row">
        <div class="cart-head"><strong>${escapeHtml(l.name)}</strong><button type="button" class="btn btn-small btn-danger" data-rm="${i}">حذف</button></div>
        <div class="cart-controls">
          <label class="mini"><span>الكمية</span><input data-qty="${i}" inputmode="numeric" value="${l.qty}" /></label>
          <label class="mini"><span>سعر الشراء</span><input data-cost="${i}" inputmode="decimal" value="${(l.unitCost / 100).toFixed(2)}" /></label>
          <label class="mini"><span>خصم</span><input data-disc="${i}" inputmode="decimal" value="${(l.discount / 100).toFixed(2)}" /></label>
        </div>
      </li>`).join('') : '<li class="muted">لم تُضَف أصناف بعد</li>';
    drawTotals();
  }

  function drawPayBox(suppliers) {
    $('#pu-pay-box').innerHTML = suppliers.length ? `
      <label class="field"><span>المورد</span>
        <select id="pay-supplier">${suppliers.map((s) => `<option value="${escapeHtml(s.id)}">${escapeHtml(s.name)} - مستحق ${escapeHtml(formatMoney(s.balancePiastres || 0))}</option>`).join('')}</select></label>
      <label class="field"><span>المبلغ (ج.م)</span><input id="pay-amount" inputmode="decimal" /></label>
      <button type="button" class="btn btn-ghost btn-block" id="pay-go">تسجيل السداد</button>` : '<p class="muted">لا يوجد موردون بعد.</p>';
  }

  async function drawHistory() {
    const rows = (await listPurchases(db)).slice(0, 20);
    const suppliers = new Map((await db.suppliers.toArray()).map((s) => [s.id, s.name]));
    $('#pu-history').innerHTML = rows.length ? rows.map((p) => `
      <li class="list-row"><div><strong>${escapeHtml(p.number)}</strong> · ${escapeHtml(suppliers.get(p.supplierId) || '—')}
        <div class="muted small">${escapeHtml(formatDateTime(p.createdAt))}</div></div>
        <div class="small">${escapeHtml(formatMoney(p.totalPiastres))}${p.duePiastres > 0 ? `<div class="error-text">متبقي ${escapeHtml(formatMoney(p.duePiastres))}</div>` : ''}</div></li>`).join('')
      : '<li class="muted">لا توجد مشتريات بعد</li>';
  }

  let timer = null;
  $('#pu-search').addEventListener('input', (e) => {
    clearTimeout(timer);
    timer = setTimeout(async () => {
      const q = e.target.value.trim();
      if (!q) { $('#pu-results').innerHTML = ''; return; }
      const rows = await listProducts(db, q, { limit: 10, activeOnly: true });
      $('#pu-results').innerHTML = rows.map((p) => `<li><button type="button" class="list-row list-button" data-add="${escapeHtml(p.id)}"><span>${escapeHtml(p.name)} <span class="muted small">${escapeHtml(p.code)}</span></span><span class="small">مخزون ${p.onHand}</span></button></li>`).join('')
        || '<li class="muted">لا توجد نتائج</li>';
    }, 150);
  });
  $('#pu-results').addEventListener('click', async (e) => {
    const id = e.target.closest('[data-add]')?.dataset.add;
    if (!id) return;
    const p = await db.products.get(id);
    if (state.lines.some((l) => l.productId === id)) { showToast('الصنف مضاف بالفعل. عدّل كميته في السطر.', 'error'); return; }
    state.lines.push({ productId: id, name: p.name, qty: 1, unitCost: p.lastPurchaseCostPiastres || p.avgCostPiastres || 0, discount: 0 });
    drawLines();
  });
  $('#pu-lines').addEventListener('click', (e) => {
    if (e.target.dataset.rm !== undefined) { state.lines.splice(Number(e.target.dataset.rm), 1); drawLines(); }
  });
  $('#pu-lines').addEventListener('change', (e) => {
    const t = e.target;
    const i = Number(t.dataset.qty ?? t.dataset.cost ?? t.dataset.disc);
    const l = state.lines[i];
    if (!l) return;
    if (t.dataset.qty !== undefined) {
      const q = Number(t.value);
      if (!Number.isInteger(q) || q <= 0) { showToast('الكمية يجب أن تكون عدداً صحيحاً', 'error'); return; }
      l.qty = q;
    } else {
      const v = parseEgpToPiastres(t.value);
      if (v === null) { showToast('القيمة غير صالحة', 'error'); return; }
      if (t.dataset.cost !== undefined) l.unitCost = v; else l.discount = v;
    }
    drawLines();
  });
  $('#pu-paid').addEventListener('input', drawTotals);
  $('#pu-supplier').addEventListener('change', (e) => { state.supplierId = e.target.value; });
  $('#pu-sup-save').addEventListener('click', async () => {
    try {
      const id = await createSupplier(db, { name: $('#pu-sup-name').value, phone: $('#pu-sup-phone').value });
      $('#pu-sup-name').value = ''; $('#pu-sup-phone').value = '';
      await loadSuppliers(id);
      showToast('تم إضافة المورد', 'success');
    } catch (err) { showToast(err.message, 'error'); }
  });

  $('#pu-post').addEventListener('click', async () => {
    if (state.busy) return;
    state.busy = true;
    $('#pu-post').disabled = true;
    try {
      const paid = parseEgpToPiastres($('#pu-paid').value) ?? 0;
      const res = await postPurchase(db, {
        supplierId: $('#pu-supplier').value,
        supplierInvoiceNo: $('#pu-sup-inv').value,
        lines: state.lines.map((l) => ({ productId: l.productId, qty: l.qty, unitCostPiastres: l.unitCost, discountPiastres: l.discount })),
        paidPiastres: paid,
      });
      showToast(`تم اعتماد ${res.number} وزيادة المخزون`, 'success');
      state.lines = [];
      $('#pu-paid').value = '';
      $('#pu-sup-inv').value = '';
      drawLines();
      await loadSuppliers($('#pu-supplier').value);
      await drawHistory();
    } catch (err) {
      showToast(friendlyErrorMessage(err), 'error');
    } finally {
      state.busy = false;
      $('#pu-post').disabled = false;
    }
  });

  root.addEventListener('click', async (e) => {
    if (e.target.id !== 'pay-go') return;
    try {
      const amount = parseEgpToPiastres($('#pay-amount').value);
      if (amount === null || amount <= 0) throw new Error('أدخل مبلغاً صحيحاً.');
      await paySupplier(db, $('#pay-supplier').value, amount);
      $('#pay-amount').value = '';
      showToast('تم تسجيل السداد', 'success');
      await loadSuppliers($('#pay-supplier').value);
    } catch (err) { showToast(friendlyErrorMessage(err), 'error'); }
  });

  await loadSuppliers();
  drawLines();
  await drawHistory();
}
