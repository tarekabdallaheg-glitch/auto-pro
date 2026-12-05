// AUTO PRO phase 3 - customers: search, add, edit, statement, and collecting old debts.
import { escapeHtml, formatDate } from '../../core/utilities.js';
import { listCustomers, createCustomer } from '../customers/parties-service.js';
import { updateCustomer, collectCustomerPayment, getCustomerStatement, listDebtors } from '../customers/customers-service.js';
import { WO_STATUS } from '../workshop/workshop-service.js';
import { METHOD_LABELS, toCsv } from './common.js';
import {
  page, stats, table, cell, money, methodField, amountField, textField,
  notifyOk, notifyError, piastresOrNull, downloadCsv,
} from './ui.js';

export async function renderCustomers(root, { db }) {
  const state = { query: '', selectedId: null };

  root.innerHTML = page('العملاء والحسابات', `
    <div id="cus-debtors"></div>
    <h3 class="section-title">العملاء</h3>
    <div class="form-card">
      <label class="field"><span>بحث بالاسم أو الهاتف</span>
        <input id="cus-search" type="search" autocomplete="off" placeholder="اكتب للبحث" /></label>
      <ul class="list" id="cus-list"></ul>
      <details class="small"><summary class="muted">إضافة عميل جديد</summary>
        <div class="inline-form">
          <input id="cus-new-name" placeholder="الاسم" maxlength="80" />
          <input id="cus-new-phone" placeholder="الهاتف" inputmode="tel" maxlength="30" />
          <button type="button" class="btn btn-small btn-ghost" id="cus-new-save">حفظ</button>
        </div>
      </details>
    </div>
    <div id="cus-detail"></div>`);

  const $ = (sel) => root.querySelector(sel);

  async function drawDebtors() {
    const debtors = await listDebtors(db);
    const total = debtors.reduce((a, c) => a + c.balancePiastres, 0);
    $('#cus-debtors').innerHTML = stats([
      { label: 'إجمالي المستحق على العملاء', value: `${(total / 100).toFixed(2)} ج.م`, tone: total > 0 ? 'danger' : 'good' },
      { label: 'عدد المدينين', value: String(debtors.length) },
    ]);
  }

  async function drawList() {
    const rows = (await listCustomers(db)).filter((c) => {
      const q = state.query.trim().toLowerCase();
      return !q || `${c.name} ${c.phone || ''}`.toLowerCase().includes(q);
    });
    $('#cus-list').innerHTML = rows.length
      ? rows.map((c) => `
        <li><button type="button" class="list-row list-button" data-cus="${escapeHtml(c.id)}">
          <span>${escapeHtml(c.name)}${c.phone ? `<small class="muted">${escapeHtml(c.phone)}</small>` : ''}</span>
          <span class="small ${c.balancePiastres > 0 ? 'error-text' : 'muted'}">${money(c.balancePiastres)}</span>
        </button></li>`).join('')
      : '<li class="muted small">لا يوجد عملاء مطابقون.</li>';
  }

  async function drawDetail() {
    const box = $('#cus-detail');
    if (!state.selectedId) { box.innerHTML = ''; return; }
    const st = await getCustomerStatement(db, state.selectedId);
    if (!st) { box.innerHTML = '<p class="muted small">العميل غير موجود.</p>'; return; }
    const { customer } = st;
    const salesRows = st.sales.map((s) => [
      cell(s.serial || ''),
      cell(formatDate(s.createdAt)),
      money(s.totalPiastres),
      money(s.duePiastres),
      cell(s.status === 'posted' ? 'معتمدة' : s.status),
    ]);
    const payRows = st.payments.map((p) => [
      cell(formatDate(p.createdAt)),
      money(p.amountPiastres),
      cell(METHOD_LABELS[p.method] || p.method),
      cell(p.note || ''),
    ]);
    const woRows = st.workOrders.map((w) => [
      cell(w.number),
      cell(formatDate(w.receivedAt)),
      cell(WO_STATUS[w.status] || w.status),
      money(w.totalPiastres || 0),
      money(w.duePiastres || 0),
    ]);

    box.innerHTML = `
      <h3 class="section-title">${escapeHtml(customer.name)}</h3>
      ${stats([
        { label: 'المستحق', value: `${((customer.balancePiastres || 0) / 100).toFixed(2)} ج.م`, tone: (customer.balancePiastres || 0) > 0 ? 'danger' : 'good' },
        { label: 'عدد الفواتير', value: String(st.sales.length) },
        { label: 'عدد أوامر الشغل', value: String(st.workOrders.length) },
      ])}
      <div class="form-card">
        <h4 class="section-title">تحصيل مبلغ</h4>
        ${amountField('cus-pay-amount', 'المبلغ (ج.م)')}
        ${methodField('cus-pay-method', 'الخزينة')}
        ${textField('cus-pay-note', 'ملاحظة (اختياري)')}
        <button type="button" class="btn btn-primary btn-block" id="cus-pay">تحصيل</button>
        <p class="muted small">يُخصم المبلغ من الأقدم فاتورة، ثم من أوامر الشغل المغلقة.</p>
      </div>
      <div class="form-card">
        <h4 class="section-title">تعديل البيانات</h4>
        ${textField('cus-edit-name', 'الاسم', '', 80)}
        ${textField('cus-edit-phone', 'الهاتف', '', 30)}
        <button type="button" class="btn btn-ghost btn-block" id="cus-edit-save">حفظ التعديل</button>
      </div>
      <h3 class="section-title">الفواتير</h3>
      ${table(['الفاتورة', 'التاريخ', 'الإجمالي', 'الباقي', 'الحالة'], salesRows, 'لا توجد فواتير.')}
      <h3 class="section-title">التحصيلات</h3>
      ${table(['التاريخ', 'المبلغ', 'الخزينة', 'ملاحظة'], payRows, 'لا توجد تحصيلات.')}
      <h3 class="section-title">أوامر الشغل</h3>
      ${table(['الأمر', 'الاستلام', 'الحالة', 'الإجمالي', 'الباقي'], woRows, 'لا توجد أوامر شغل.')}
      <h3 class="section-title">السيارات</h3>
      ${st.vehicles.length
        ? `<ul class="list">${st.vehicles.map((v) => `<li class="list-row list-row-disabled"><span>${escapeHtml(v.plate)}</span><span class="muted small">${escapeHtml([v.brand, v.model, v.year].filter(Boolean).join(' '))}</span></li>`).join('')}</ul>`
        : '<p class="muted small">لا توجد سيارات مسجلة لهذا العميل.</p>'}
      <button type="button" class="btn btn-small btn-ghost" id="cus-csv">تنزيل كشف الحساب CSV</button>`;

    box.querySelector('#cus-edit-name').value = customer.name;
    box.querySelector('#cus-edit-phone').value = customer.phone || '';

    box.querySelector('#cus-pay').addEventListener('click', async () => {
      const amount = piastresOrNull(box.querySelector('#cus-pay-amount').value);
      if (amount === null) { notifyError('المبلغ غير صالح.'); return; }
      try {
        const res = await collectCustomerPayment(db, customer.id, amount, {
          method: box.querySelector('#cus-pay-method').value,
          note: box.querySelector('#cus-pay-note').value,
        });
        notifyOk(`تم التحصيل - الباقي ${(res.remaining / 100).toFixed(2)} ج.م`);
        await drawDebtors();
        await drawList();
        await drawDetail();
      } catch (err) { notifyError(err); }
    });

    box.querySelector('#cus-edit-save').addEventListener('click', async () => {
      try {
        await updateCustomer(db, customer.id, {
          name: box.querySelector('#cus-edit-name').value,
          phone: box.querySelector('#cus-edit-phone').value,
        });
        notifyOk('تم حفظ البيانات');
        await drawList();
        await drawDetail();
      } catch (err) { notifyError(err); }
    });

    box.querySelector('#cus-csv').addEventListener('click', () => {
      const rows = [['النوع', 'المرجع', 'التاريخ', 'مدين', 'دائن']];
      for (const s of st.sales) rows.push(['فاتورة', s.serial || '', s.createdAt, (s.totalPiastres / 100).toFixed(2), '']);
      for (const w of st.workOrders) rows.push(['أمر شغل', w.number, w.receivedAt, (w.totalPiastres || 0) / 100, '']);
      for (const p of st.payments) rows.push(['تحصيل', '', p.createdAt, '', (p.amountPiastres / 100).toFixed(2)]);
      downloadCsv(`customer-${customer.name}.csv`, toCsv(rows));
    });
  }

  let timer = null;
  $('#cus-search').addEventListener('input', (e) => {
    state.query = e.target.value;
    clearTimeout(timer);
    timer = setTimeout(drawList, 150);
  });
  $('#cus-list').addEventListener('click', async (e) => {
    const id = e.target.closest('[data-cus]')?.dataset.cus;
    if (!id) return;
    state.selectedId = id;
    await drawDetail();
  });
  $('#cus-new-save').addEventListener('click', async () => {
    try {
      const id = await createCustomer(db, { name: $('#cus-new-name').value, phone: $('#cus-new-phone').value });
      $('#cus-new-name').value = '';
      $('#cus-new-phone').value = '';
      state.selectedId = id;
      notifyOk('تم إضافة العميل');
      await drawDebtors();
      await drawList();
      await drawDetail();
    } catch (err) { notifyError(err); }
  });

  await drawDebtors();
  await drawList();
  await drawDetail();
}
