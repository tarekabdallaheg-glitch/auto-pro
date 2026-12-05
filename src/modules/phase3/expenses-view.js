// AUTO PRO phase 3 - expenses: add, list by period, totals per category, void with a reason.
import { escapeHtml, formatDate } from '../../core/utilities.js';
import { addExpense, voidExpense, listExpenses, expenseTotals, EXPENSE_CATEGORIES } from '../expenses/expenses-service.js';
import { resolveRange, METHOD_LABELS, toCsv } from './common.js';
import {
  page, stats, table, cell, money, methodField, amountField, textField, rangeButtons,
  notifyOk, notifyError, piastresOrNull, askText, downloadCsv, todayInputValue,
} from './ui.js';

export async function renderExpenses(root, { db }) {
  const state = { range: 'month' };

  root.innerHTML = page('المصروفات', `
    <h3 class="section-title">مصروف جديد</h3>
    <div class="form-card">
      <label class="field"><span>البند</span>
        <select id="exp-cat">
          ${Object.entries(EXPENSE_CATEGORIES).map(([k, v]) => `<option value="${k}">${escapeHtml(v)}</option>`).join('')}
        </select></label>
      ${amountField('exp-amount', 'المبلغ (ج.م)')}
      ${methodField('exp-method', 'الدفع من')}
      <label class="field"><span>التاريخ</span><input id="exp-date" type="date" value="${todayInputValue()}" /></label>
      ${textField('exp-note', 'ملاحظة (اختياري)')}
      <button type="button" class="btn btn-primary btn-block" id="exp-save">تسجيل المصروف</button>
      <p class="muted small">كل مصروف يُخصم من الخزينة المختارة ويظهر في تقرير الأرباح.</p>
    </div>
    <h3 class="section-title">الفترة</h3>
    ${rangeButtons('exp', state.range)}
    <div id="exp-totals"></div>
    <div id="exp-list"></div>
    <button type="button" class="btn btn-small btn-ghost" id="exp-csv">تنزيل CSV</button>`);

  const $ = (sel) => root.querySelector(sel);

  async function draw() {
    const range = resolveRange(state.range);
    const [totals, rows] = await Promise.all([expenseTotals(db, range), listExpenses(db, { range, includeVoided: true })]);
    const catRows = Object.entries(totals.byCategory)
      .sort((a, b) => b[1] - a[1])
      .map(([k, v]) => `<li class="list-row list-row-disabled"><span>${escapeHtml(EXPENSE_CATEGORIES[k] || k)}</span><span>${money(v)}</span></li>`)
      .join('');
    $('#exp-totals').innerHTML = `
      ${stats([
        { label: 'إجمالي المصروفات', value: `${(totals.total / 100).toFixed(2)} ج.م`, tone: 'danger' },
        { label: 'عدد الحركات', value: String(totals.count) },
      ])}
      <ul class="list">${catRows || '<li class="list-row list-row-disabled"><span class="muted">لا توجد مصروفات</span></li>'}</ul>`;

    $('#exp-list').innerHTML = table(
      ['التاريخ', 'البند', 'الملاحظة', 'الخزينة', 'المبلغ', ''],
      rows.map((e) => [
        cell(formatDate(e.expenseDate)),
        cell(EXPENSE_CATEGORIES[e.category] || e.category),
        cell(e.status === 'voided' ? `ملغى: ${e.voidReason || ''}` : (e.note || '')),
        cell(METHOD_LABELS[e.method] || e.method),
        `<span class="${e.status === 'voided' ? 'muted' : ''}" style="${e.status === 'voided' ? 'text-decoration:line-through' : ''}">${money(e.amountPiastres)}</span>`,
        e.status === 'active' ? `<button type="button" class="btn btn-small btn-danger" data-void="${escapeHtml(e.id)}">إلغاء</button>` : '',
      ]),
      'لا توجد مصروفات في هذه الفترة.');
  }

  root.querySelectorAll('[data-range-group="exp"]').forEach((btn) => btn.addEventListener('click', async (e) => {
    state.range = e.target.dataset.range;
    root.querySelectorAll('[data-range-group="exp"]').forEach((b) => {
      b.className = `btn btn-small ${b.dataset.range === state.range ? 'btn-primary' : 'btn-ghost'}`;
    });
    await draw();
  }));

  $('#exp-save').addEventListener('click', async () => {
    const amount = piastresOrNull($('#exp-amount').value);
    if (amount === null) { notifyError('المبلغ غير صالح.'); return; }
    try {
      await addExpense(db, {
        category: $('#exp-cat').value,
        amountPiastres: amount,
        method: $('#exp-method').value,
        note: $('#exp-note').value,
        expenseDate: $('#exp-date').value || null,
      });
      $('#exp-amount').value = '';
      $('#exp-note').value = '';
      notifyOk('تم تسجيل المصروف');
      await draw();
    } catch (err) { notifyError(err); }
  });

  $('#exp-list').addEventListener('click', async (e) => {
    const id = e.target.closest('[data-void]')?.dataset.void;
    if (!id) return;
    const reason = await askText({ title: 'إلغاء المصروف', label: 'سبب الإلغاء', confirmText: 'إلغاء المصروف' });
    if (!reason) return;
    try {
      await voidExpense(db, id, reason);
      notifyOk('تم إلغاء المصروف وإرجاع المبلغ للخزينة');
      await draw();
    } catch (err) { notifyError(err); }
  });

  $('#exp-csv').addEventListener('click', async () => {
    const rows = await listExpenses(db, { range: resolveRange(state.range), includeVoided: true });
    downloadCsv('expenses.csv', toCsv([
      ['التاريخ', 'البند', 'الملاحظة', 'الخزينة', 'المبلغ', 'الحالة'],
      ...rows.map((e) => [
        e.expenseDate, EXPENSE_CATEGORIES[e.category] || e.category, e.note || '',
        METHOD_LABELS[e.method] || e.method, (e.amountPiastres / 100).toFixed(2),
        e.status === 'voided' ? `ملغى: ${e.voidReason || ''}` : 'ساري',
      ]),
    ]));
  });

  await draw();
}
