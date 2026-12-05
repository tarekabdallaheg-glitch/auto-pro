// AUTO PRO phase 3 - cashier shifts: open a shift, follow the drawer, close it and see the difference.
import { escapeHtml, formatDateTime } from '../../core/utilities.js';
import { getSetting } from '../../core/settings.js';
import { getOpenShift, openShift, closeShift, getShiftTotals, listShifts } from '../shifts/shifts-service.js';
import { METHOD_LABELS, METHODS } from './common.js';
import { page, stats, money, amountField, textField, notifyOk, notifyError, piastresOrNull, egp } from './ui.js';

export async function renderShifts(root, { db }) {
  root.innerHTML = page('الورديات', `
    <div id="shf-body"><p class="muted small">جارٍ التحميل...</p></div>
    <h3 class="section-title">آخر الورديات</h3>
    <div id="shf-history"></div>`);

  const body = root.querySelector('#shf-body');
  const history = root.querySelector('#shf-history');

  async function draw() {
    const shift = await getOpenShift(db);
    if (!shift) {
      const opening = Number(await getSetting(db, 'openingCashPiastres')) || 0;
      body.innerHTML = `
        <div class="form-card">
          <p class="small muted">لا توجد وردية مفتوحة. افتح وردية لتتابع درج النقدية والمبيعات من لحظة الافتتاح.</p>
          ${amountField('shf-open-cash', 'رصيد بداية الوردية (ج.م)')}
          ${textField('shf-cashier', 'اسم الكاشير (اختياري)', '', 60)}
          <button type="button" class="btn btn-primary btn-block" id="shf-open">فتح الوردية</button>
          <p class="muted small">الافتراضي من الإعدادات: ${escapeHtml(String(opening / 100))} ج.م</p>
        </div>`;
      const input = body.querySelector('#shf-open-cash');
      if (input) input.value = (opening / 100).toFixed(2);
      body.querySelector('#shf-open').addEventListener('click', async () => {
        const cash = piastresOrNull(body.querySelector('#shf-open-cash').value);
        if (cash === null) { notifyError('رصيد البداية غير صالح.'); return; }
        try {
          const res = await openShift(db, {
            openingCashPiastres: cash,
            cashier: body.querySelector('#shf-cashier').value,
          });
          notifyOk(`تم فتح الوردية ${res.number}`);
          await draw();
          await drawHistory();
        } catch (err) { notifyError(err); }
      });
      return;
    }

    const totals = await getShiftTotals(db, shift);
    const methodRows = METHODS.map((m) => `<li class="list-row list-row-disabled">
        <span>${escapeHtml(METHOD_LABELS[m])}</span>
        <span class="small">داخل ${money(totals.byMethod[m].in)} · خارج ${money(totals.byMethod[m].out)}</span>
      </li>`).join('');
    body.innerHTML = `
      <div class="banner banner-ok">
        <strong>وردية مفتوحة ${escapeHtml(shift.number)}</strong>
        <p class="small">بدأت ${escapeHtml(formatDateTime(shift.openedAt))}${shift.cashier ? ` - ${escapeHtml(shift.cashier)}` : ''}</p>
      </div>
      ${stats([
        { label: 'المبيعات', value: `${egp(totals.salesTotalPiastres)}` },
        { label: 'الكاش اللي دخل', value: `${egp(totals.cashReceivedPiastres)}` },
        { label: 'الباقي اللي خرج', value: `${egp(totals.changePiastres)}` },
        { label: 'مصروفات الوردية', value: `${egp(totals.expensesPiastres)}` },
        { label: 'رصيد بداية الوردية', value: `${egp(shift.openingCashPiastres || 0)}` },
        { label: 'عدد الفواتير', value: String(totals.salesCount) },
        { label: 'الصافي اللي المفروض يبقى في الدرج', value: `${egp(totals.expectedCashPiastres)}`, tone: 'gold' },
      ])}
      <div class="card">
        <h3 class="section-title">حركة الخزائن</h3>
        <ul class="list">${methodRows}</ul>
        <button type="button" class="btn btn-small btn-ghost" id="shf-refresh">تحديث الأرقام</button>
      </div>
      <div class="form-card">
        <h3 class="section-title">إغلاق الوردية</h3>
        ${amountField('shf-counted', 'النقدية المعدودة في الدرج (ج.م)')}
        ${textField('shf-close-note', 'ملاحظة (اختياري)')}
        <button type="button" class="btn btn-primary btn-block" id="shf-close">إغلاق الوردية</button>
        <p class="muted small">الفرق بين المعدود والمتوقع يُسجَّل تلقائياً في الوردية.</p>
      </div>`;

    body.querySelector('#shf-refresh').addEventListener('click', draw);
    body.querySelector('#shf-close').addEventListener('click', async () => {
      const counted = piastresOrNull(body.querySelector('#shf-counted').value);
      if (counted === null) { notifyError('اكتب المبلغ المعدود.'); return; }
      try {
        const res = await closeShift(db, shift.id, {
          countedCashPiastres: counted,
          note: body.querySelector('#shf-close-note').value,
        });
        const diff = res.variancePiastres;
        notifyOk(diff === 0 ? 'تم إغلاق الوردية بدون فرق' : `تم الإغلاق - الفرق ${egp(diff)}`);
        await draw();
        await drawHistory();
      } catch (err) { notifyError(err); }
    });
  }

  async function drawHistory() {
    const rows = await listShifts(db, 30);
    if (!rows.length) {
      history.innerHTML = '<p class="muted small">لا توجد ورديات مسجلة بعد.</p>';
      return;
    }
    history.innerHTML = `<ul class="list">${rows.map((s) => `
      <li class="list-row list-row-disabled">
        <span>${escapeHtml(s.number)} - ${escapeHtml(s.status === 'closed' ? 'مغلقة' : 'مفتوحة')}
          <small class="muted">${escapeHtml(formatDateTime(s.openedAt))}${s.closedAt ? ` ← ${escapeHtml(formatDateTime(s.closedAt))}` : ''}</small>
        </span>
        <span class="small">بداية ${money(s.openingCashPiastres)}${s.status === 'closed'
          ? ` · متوقع ${money(s.expectedCashPiastres)} · معدود ${money(s.countedCashPiastres)}`
          : ''}${s.status === 'closed' && s.variancePiastres
          ? ` · <span class="error-text">فرق ${money(s.variancePiastres)}</span>` : ''}</span>
      </li>`).join('')}</ul>`;
  }

  await draw();
  await drawHistory();
}
