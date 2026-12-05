// AUTO PRO phase 3 - suppliers: edit, pay from any treasury, statement, and returning goods.
import { escapeHtml, formatDate } from '../../core/utilities.js';
import { listSuppliers, createSupplier } from '../customers/parties-service.js';
import { updateSupplier, paySupplierBy, getSupplierStatement, listCreditors, returnPurchaseItems } from '../suppliers/suppliers-service.js';
import { METHOD_LABELS, toCsv } from './common.js';
import {
  page, stats, table, cell, money, methodField, amountField, textField,
  notifyOk, notifyError, piastresOrNull, downloadCsv,
} from './ui.js';

export async function renderSuppliers(root, { db }) {
  const state = { query: '', selectedId: null };

  root.innerHTML = page('الموردون', `
    <div id="sup-creditors"></div>
    <h3 class="section-title">الموردون</h3>
    <div class="form-card">
      <label class="field"><span>بحث بالاسم أو الهاتف</span>
        <input id="sup-search" type="search" autocomplete="off" placeholder="اكتب للبحث" /></label>
      <ul class="list" id="sup-list"></ul>
      <details class="small"><summary class="muted">إضافة مورد جديد</summary>
        <div class="inline-form">
          <input id="sup-new-name" placeholder="الاسم" maxlength="80" />
          <input id="sup-new-phone" placeholder="الهاتف" inputmode="tel" maxlength="30" />
          <button type="button" class="btn btn-small btn-ghost" id="sup-new-save">حفظ</button>
        </div>
      </details>
    </div>
    <div id="sup-detail"></div>`);

  const $ = (sel) => root.querySelector(sel);

  async function drawCreditors() {
    const creditors = await listCreditors(db);
    const total = creditors.reduce((a, s) => a + s.balancePiastres, 0);
    $('#sup-creditors').innerHTML = stats([
      { label: 'إجمالي المستحق للموردين', value: `${(total / 100).toFixed(2)} ج.م`, tone: total > 0 ? 'danger' : 'good' },
      { label: 'عدد الموردين المدينين لهم', value: String(creditors.length) },
    ]);
  }

  async function drawList() {
    const rows = (await listSuppliers(db)).filter((s) => {
      const q = state.query.trim().toLowerCase();
      return !q || `${s.name} ${s.phone || ''}`.toLowerCase().includes(q);
    });
    $('#sup-list').innerHTML = rows.length
      ? rows.map((s) => `
        <li><button type="button" class="list-row list-button" data-sup="${escapeHtml(s.id)}">
          <span>${escapeHtml(s.name)}${s.phone ? `<small class="muted">${escapeHtml(s.phone)}</small>` : ''}</span>
          <span class="small ${s.balancePiastres > 0 ? 'error-text' : 'muted'}">${money(s.balancePiastres)}</span>
        </button></li>`).join('')
      : '<li class="muted small">لا يوجد موردون مطابقون.</li>';
  }

  async function drawDetail() {
    const box = $('#sup-detail');
    if (!state.selectedId) { box.innerHTML = ''; return; }
    const st = await getSupplierStatement(db, state.selectedId);
    if (!st) { box.innerHTML = '<p class="muted small">المورد غير موجود.</p>'; return; }
    const { supplier } = st;
    const posted = st.purchases.filter((p) => p.status === 'posted');

    box.innerHTML = `
      <h3 class="section-title">${escapeHtml(supplier.name)}</h3>
      ${stats([
        { label: 'المستحق للمورد', value: `${((supplier.balancePiastres || 0) / 100).toFixed(2)} ج.م`, tone: (supplier.balancePiastres || 0) > 0 ? 'danger' : 'good' },
        { label: 'عدد فواتير الشراء', value: String(st.purchases.length) },
      ])}
      <div class="form-card">
        <h4 class="section-title">سداد للمورد</h4>
        ${amountField('sup-pay-amount', 'المبلغ (ج.م)')}
        ${methodField('sup-pay-method', 'الدفع من')}
        ${textField('sup-pay-note', 'ملاحظة (اختياري)')}
        <button type="button" class="btn btn-primary btn-block" id="sup-pay">سداد</button>
        <p class="muted small">يُخصم من أقدم فاتورة شراء غير مسددة.</p>
      </div>
      <div class="form-card">
        <h4 class="section-title">تعديل البيانات</h4>
        ${textField('sup-edit-name', 'الاسم', '', 80)}
        ${textField('sup-edit-phone', 'الهاتف', '', 30)}
        <button type="button" class="btn btn-ghost btn-block" id="sup-edit-save">حفظ التعديل</button>
      </div>
      <h3 class="section-title">فواتير الشراء</h3>
      ${table(['الفاتورة', 'التاريخ', 'الإجمالي', 'الباقي', 'الحالة'],
        st.purchases.map((p) => [
          cell(p.number), cell(formatDate(p.createdAt)), money(p.totalPiastres), money(p.duePiastres),
          cell(p.status === 'posted' ? 'معتمدة' : p.status === 'returned' ? 'مرتجعة' : p.status),
        ]), 'لا توجد فواتير شراء.')}
      <h3 class="section-title">السدادات</h3>
      ${table(['التاريخ', 'المبلغ', 'الخزينة', 'ملاحظة'],
        st.payments.map((p) => [cell(formatDate(p.createdAt)), money(p.amountPiastres), cell(METHOD_LABELS[p.method] || p.method), cell(p.note || '')]),
        'لا توجد سدادات.')}
      <h3 class="section-title">مرتجع مشتريات</h3>
      <div class="form-card">
        <label class="field"><span>فاتورة الشراء</span>
          <select id="sup-return-purchase">
            <option value="">اختر فاتورة</option>
            ${posted.map((p) => `<option value="${escapeHtml(p.id)}">${escapeHtml(p.number)} - ${escapeHtml(formatDate(p.createdAt))}</option>`).join('')}
          </select></label>
        <div id="sup-return-items"></div>
        ${textField('sup-return-reason', 'سبب الإرجاع (اختياري)')}
        <button type="button" class="btn btn-danger btn-block" id="sup-return-save">تنفيذ المرتجع</button>
        <p class="muted small">الكميات تُخصم من المخزون، ويُخصم المبلغ من المستحق للمورد أولاً والباقي يعود نقداً.</p>
      </div>
      <button type="button" class="btn btn-small btn-ghost" id="sup-csv">تنزيل كشف الحساب CSV</button>`;

    box.querySelector('#sup-edit-name').value = supplier.name;
    box.querySelector('#sup-edit-phone').value = supplier.phone || '';

    box.querySelector('#sup-pay').addEventListener('click', async () => {
      const amount = piastresOrNull(box.querySelector('#sup-pay-amount').value);
      if (amount === null) { notifyError('المبلغ غير صالح.'); return; }
      try {
        const res = await paySupplierBy(db, supplier.id, amount, {
          method: box.querySelector('#sup-pay-method').value,
          note: box.querySelector('#sup-pay-note').value,
        });
        notifyOk(`تم السداد - الباقي ${(res.remaining / 100).toFixed(2)} ج.م`);
        await drawCreditors();
        await drawList();
        await drawDetail();
      } catch (err) { notifyError(err); }
    });

    box.querySelector('#sup-edit-save').addEventListener('click', async () => {
      try {
        await updateSupplier(db, supplier.id, {
          name: box.querySelector('#sup-edit-name').value,
          phone: box.querySelector('#sup-edit-phone').value,
        });
        notifyOk('تم حفظ البيانات');
        await drawList();
        await drawDetail();
      } catch (err) { notifyError(err); }
    });

    const purchaseSelect = box.querySelector('#sup-return-purchase');
    const itemsBox = box.querySelector('#sup-return-items');
    purchaseSelect.addEventListener('change', async () => {
      const purchaseId = purchaseSelect.value;
      if (!purchaseId) { itemsBox.innerHTML = ''; return; }
      const items = await db.purchaseItems.where('purchaseId').equals(purchaseId).toArray();
      itemsBox.innerHTML = table(['الصنف', 'الكمية', 'المتبقي للإرجاع', 'كمية المرتجع'],
        items.map((it) => [
          cell(it.productName),
          cell(String(it.qty)),
          cell(String(it.qty - (it.qtyReturned || 0))),
          `<input data-return-item="${escapeHtml(it.id)}" inputmode="numeric" style="width:80px"
             ${it.qty - (it.qtyReturned || 0) <= 0 ? 'disabled' : ''} placeholder="0" />`,
        ]), 'لا توجد أصناف في هذه الفاتورة.');
    });

    box.querySelector('#sup-return-save').addEventListener('click', async () => {
      const purchaseId = purchaseSelect.value;
      if (!purchaseId) { notifyError('اختر فاتورة الشراء.'); return; }
      const items = [...box.querySelectorAll('[data-return-item]')]
        .map((el) => ({ purchaseItemId: el.dataset.returnItem, qty: Number(el.value || 0) }))
        .filter((i) => i.qty > 0);
      if (!items.length) { notifyError('اكتب كمية مرتجع لصنف واحد على الأقل.'); return; }
      try {
        const res = await returnPurchaseItems(db, purchaseId, items, { reason: box.querySelector('#sup-return-reason').value });
        notifyOk(`تم المرتجع بقيمة ${(res.refund / 100).toFixed(2)} ج.م`);
        await drawCreditors();
        await drawList();
        await drawDetail();
      } catch (err) { notifyError(err); }
    });

    box.querySelector('#sup-csv').addEventListener('click', () => {
      const rows = [['النوع', 'المرجع', 'التاريخ', 'مدين', 'دائن']];
      for (const p of st.purchases) rows.push(['فاتورة شراء', p.number, p.createdAt, '', (p.totalPiastres / 100).toFixed(2)]);
      for (const p of st.payments) rows.push(['سداد', '', p.createdAt, (p.amountPiastres / 100).toFixed(2), '']);
      downloadCsv(`supplier-${supplier.name}.csv`, toCsv(rows));
    });
  }

  let timer = null;
  $('#sup-search').addEventListener('input', (e) => {
    state.query = e.target.value;
    clearTimeout(timer);
    timer = setTimeout(drawList, 150);
  });
  $('#sup-list').addEventListener('click', async (e) => {
    const id = e.target.closest('[data-sup]')?.dataset.sup;
    if (!id) return;
    state.selectedId = id;
    await drawDetail();
  });
  $('#sup-new-save').addEventListener('click', async () => {
    try {
      const id = await createSupplier(db, { name: $('#sup-new-name').value, phone: $('#sup-new-phone').value });
      $('#sup-new-name').value = '';
      $('#sup-new-phone').value = '';
      state.selectedId = id;
      notifyOk('تم إضافة المورد');
      await drawCreditors();
      await drawList();
      await drawDetail();
    } catch (err) { notifyError(err); }
  });

  await drawCreditors();
  await drawList();
  await drawDetail();
}
