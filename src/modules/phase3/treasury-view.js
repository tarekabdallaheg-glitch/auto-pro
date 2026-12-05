// AUTO PRO phase 3 - treasury: balances per method, owner deposits and withdrawals, transfers, ledger.
import { escapeHtml, formatDateTime } from '../../core/utilities.js';
import { getBalances, addCashEntry, transferBetween, getLedger, summarizeLedger, ENTRY_KINDS, TYPE_LABELS } from '../treasury/treasury-service.js';
import { resolveRange, METHOD_LABELS, METHODS, toCsv } from './common.js';
import {
  page, stats, table, cell, money, methodField, amountField, textField, rangeButtons,
  notifyOk, notifyError, piastresOrNull, downloadCsv,
} from './ui.js';

export async function renderTreasury(root, { db }) {
  const state = { range: 'month', type: '', method: '' };

  root.innerHTML = page('الخزينة', `
    <div id="trs-balances"></div>
    <h3 class="section-title">إيداع أو سحب للمالك</h3>
    <div class="form-card">
      <label class="field"><span>نوع الحركة</span>
        <select id="trs-kind">
          ${Object.entries(ENTRY_KINDS).map(([k, v]) => `<option value="${k}">${escapeHtml(v.label)}</option>`).join('')}
        </select></label>
      ${amountField('trs-amount', 'المبلغ (ج.م)')}
      ${methodField('trs-method', 'الخزينة')}
      ${textField('trs-note', 'البيان (اختياري)')}
      <button type="button" class="btn btn-primary btn-block" id="trs-save">تسجيل الحركة</button>
    </div>
    <h3 class="section-title">تحويل بين الخزائن</h3>
    <div class="form-card">
      <div class="row-2">
        ${methodField('trs-from', 'من', 'cash')}
        ${methodField('trs-to', 'إلى', 'transfer')}
      </div>
      ${amountField('trs-move-amount', 'المبلغ (ج.م)')}
      <button type="button" class="btn btn-ghost btn-block" id="trs-move">تنفيذ التحويل</button>
    </div>
    <h3 class="section-title">دفتر الحركة</h3>
    ${rangeButtons('trs', state.range)}
    <div class="inline-form">
      <label class="field"><span>النوع</span><select id="trs-filter-type">
        <option value="">الكل</option>
        ${Object.entries(TYPE_LABELS).map(([k, v]) => `<option value="${k}">${escapeHtml(v)}</option>`).join('')}
      </select></label>
      <label class="field"><span>الخزينة</span><select id="trs-filter-method">
        <option value="">الكل</option>
        ${METHODS.map((m) => `<option value="${m}">${escapeHtml(METHOD_LABELS[m])}</option>`).join('')}
      </select></label>
    </div>
    <div id="trs-summary"></div>
    <div id="trs-ledger"></div>
    <button type="button" class="btn btn-small btn-ghost" id="trs-csv">تنزيل CSV</button>`);

  const $ = (sel) => root.querySelector(sel);

  async function drawBalances() {
    const b = await getBalances(db);
    $('#trs-balances').innerHTML = stats([
      { label: 'نقدي', value: `${(b.cash / 100).toFixed(2)} ج.م`, tone: 'gold' },
      { label: 'بطاقة', value: `${(b.card / 100).toFixed(2)} ج.م` },
      { label: 'InstaPay/تحويل', value: `${(b.transfer / 100).toFixed(2)} ج.م` },
      { label: 'محفظة', value: `${(b.wallet / 100).toFixed(2)} ج.م` },
      { label: 'الإجمالي', value: `${(b.total / 100).toFixed(2)} ج.م`, hint: 'يشمل رصيد بداية الخزينة من الإعدادات' },
    ]);
  }

  async function drawLedger() {
    const range = resolveRange(state.range);
    const [rows, sum] = await Promise.all([
      getLedger(db, { range, type: state.type || null, method: state.method || null, limit: 200 }),
      summarizeLedger(db, range),
    ]);
    $('#trs-summary').innerHTML = stats([
      { label: 'داخل', value: `${(sum.in / 100).toFixed(2)} ج.م`, tone: 'good' },
      { label: 'خارج', value: `${(sum.out / 100).toFixed(2)} ج.م`, tone: 'danger' },
      { label: 'الصافي', value: `${(sum.net / 100).toFixed(2)} ج.م` },
    ]);
    $('#trs-ledger').innerHTML = table(
      ['التاريخ', 'النوع', 'البيان', 'الخزينة', 'داخل', 'خارج'],
      rows.map((r) => [
        cell(formatDateTime(r.createdAt)),
        cell(TYPE_LABELS[r.type] || r.type),
        cell(r.description || ''),
        cell(METHOD_LABELS[r.method] || r.method),
        r.direction === 'in' ? money(r.amountPiastres) : '—',
        r.direction === 'out' ? money(r.amountPiastres) : '—',
      ]),
      'لا توجد حركة في هذه الفترة.');
    return rows;
  }

  root.querySelectorAll('[data-range-group="trs"]').forEach((btn) => btn.addEventListener('click', async (e) => {
    state.range = e.target.dataset.range;
    root.querySelectorAll('[data-range-group="trs"]').forEach((b) => {
      b.className = `btn btn-small ${b.dataset.range === state.range ? 'btn-primary' : 'btn-ghost'}`;
    });
    await drawLedger();
  }));
  $('#trs-filter-type').addEventListener('change', async (e) => { state.type = e.target.value; await drawLedger(); });
  $('#trs-filter-method').addEventListener('change', async (e) => { state.method = e.target.value; await drawLedger(); });

  $('#trs-save').addEventListener('click', async () => {
    const amount = piastresOrNull($('#trs-amount').value);
    if (amount === null) { notifyError('المبلغ غير صالح.'); return; }
    try {
      await addCashEntry(db, {
        kind: $('#trs-kind').value,
        amountPiastres: amount,
        method: $('#trs-method').value,
        note: $('#trs-note').value,
      });
      $('#trs-amount').value = '';
      $('#trs-note').value = '';
      notifyOk('تم تسجيل الحركة');
      await drawBalances();
      await drawLedger();
    } catch (err) { notifyError(err); }
  });

  $('#trs-move').addEventListener('click', async () => {
    const amount = piastresOrNull($('#trs-move-amount').value);
    if (amount === null) { notifyError('المبلغ غير صالح.'); return; }
    try {
      await transferBetween(db, { from: $('#trs-from').value, to: $('#trs-to').value, amountPiastres: amount });
      $('#trs-move-amount').value = '';
      notifyOk('تم التحويل');
      await drawBalances();
      await drawLedger();
    } catch (err) { notifyError(err); }
  });

  $('#trs-csv').addEventListener('click', async () => {
    const range = resolveRange(state.range);
    const rows = await getLedger(db, { range, type: state.type || null, method: state.method || null, limit: 5000 });
    const csv = toCsv([
      ['التاريخ', 'النوع', 'البيان', 'الخزينة', 'داخل', 'خارج'],
      ...rows.map((r) => [
        r.createdAt, TYPE_LABELS[r.type] || r.type, r.description || '', METHOD_LABELS[r.method] || r.method,
        r.direction === 'in' ? (r.amountPiastres / 100).toFixed(2) : '',
        r.direction === 'out' ? (r.amountPiastres / 100).toFixed(2) : '',
      ]),
    ]);
    downloadCsv('treasury-ledger.csv', csv);
  });

  await drawBalances();
  await drawLedger();
}
