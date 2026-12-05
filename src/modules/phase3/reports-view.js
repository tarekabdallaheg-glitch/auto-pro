// AUTO PRO phase 3 - reports: profit and loss, top products, daily sales, stock value, accounts.
import { escapeHtml } from '../../core/utilities.js';
import {
  getSummary, getTopProducts, getDailySales, getInventoryReport, getAccountsReport,
} from '../reports/reports-service.js';
import { resolveRange, METHOD_LABELS, METHODS, toCsv } from './common.js';
import { EXPENSE_CATEGORIES } from '../expenses/expenses-service.js';
import {
  page, stats, table, cell, money, rangeButtons, notifyOk, downloadCsv,
} from './ui.js';

export async function renderReports(root, { db }) {
  const state = { range: 'month' };

  root.innerHTML = page('التقارير', `
    ${rangeButtons('rpt', state.range)}
    <div id="rpt-summary"></div>
    <h3 class="section-title">أفضل الأصناف</h3>
    <div id="rpt-top"></div>
    <h3 class="section-title">المبيعات اليومية</h3>
    <div id="rpt-daily"></div>
    <h3 class="section-title">المخزون</h3>
    <div id="rpt-stock"></div>
    <h3 class="section-title">الحسابات</h3>
    <div id="rpt-accounts"></div>
    <div class="row-2">
      <button type="button" class="btn btn-small btn-ghost" id="rpt-csv-summary">تنزيل ملخص CSV</button>
      <button type="button" class="btn btn-small btn-ghost" id="rpt-csv-daily">تنزيل المبيعات اليومية CSV</button>
    </div>`);

  const $ = (sel) => root.querySelector(sel);

  async function draw() {
    const range = resolveRange(state.range);
    const [sum, top, daily, stock, accounts] = await Promise.all([
      getSummary(db, range),
      getTopProducts(db, range, 10),
      getDailySales(db, range),
      getInventoryReport(db),
      getAccountsReport(db),
    ]);

    $('#rpt-summary').innerHTML = `
      ${stats([
        { label: 'الإيراد', value: `${(sum.revenuePiastres / 100).toFixed(2)} ج.م`, hint: `مبيعات ${(sum.sales.netPiastres / 100).toFixed(2)} + صيانة ${(sum.workshop.revenuePiastres / 100).toFixed(2)}` },
        { label: 'مجمل الربح', value: `${(sum.grossProfitPiastres / 100).toFixed(2)} ج.م`, tone: 'good' },
        { label: 'المصروفات', value: `${(sum.expenses.totalPiastres / 100).toFixed(2)} ج.م`, tone: 'danger' },
        { label: 'صافي الربح', value: `${(sum.netProfitPiastres / 100).toFixed(2)} ج.م`, tone: sum.netProfitPiastres >= 0 ? 'good' : 'danger' },
        { label: 'فواتير البيع', value: String(sum.sales.count) },
        { label: 'أوامر شغل مغلقة', value: String(sum.workshop.count) },
      ])}
      <div class="card">
        <h4 class="section-title">التحصيل حسب طريقة الدفع</h4>
        <ul class="list">${METHODS.map((m) => `<li class="list-row list-row-disabled"><span>${escapeHtml(METHOD_LABELS[m])}</span><span>${money(sum.sales.byMethod[m])}</span></li>`).join('')}</ul>
      </div>
      <div class="card">
        <h4 class="section-title">المصروفات حسب البند</h4>
        ${Object.keys(sum.expenses.byCategory).length
          ? `<ul class="list">${Object.entries(sum.expenses.byCategory).sort((a, b) => b[1] - a[1]).map(([k, v]) => `
            <li class="list-row list-row-disabled"><span>${escapeHtml(EXPENSE_CATEGORIES[k] || k)}</span><span>${money(v)}</span></li>`).join('')}</ul>`
          : '<p class="muted small">لا توجد مصروفات في هذه الفترة.</p>'}
      </div>`;

    $('#rpt-top').innerHTML = table(['الصنف', 'الكمية', 'الإيراد'],
      top.map((p) => [cell(p.name), cell(String(p.qty)), money(p.revenuePiastres)]),
      'لا توجد مبيعات في هذه الفترة.');

    $('#rpt-daily').innerHTML = table(['اليوم', 'عدد الفواتير', 'الإجمالي'],
      daily.map((d) => [cell(d.date), cell(String(d.count)), money(d.totalPiastres)]),
      'لا توجد مبيعات في هذه الفترة.');

    $('#rpt-stock').innerHTML = `
      ${stats([
        { label: 'قيمة المخزون بالتكلفة', value: `${(stock.valuationPiastres / 100).toFixed(2)} ج.م`, tone: 'gold' },
        { label: 'عدد الأصناف النشطة', value: String(stock.productCount) },
        { label: 'أصناف عند الحد الأدنى', value: String(stock.low.length), tone: stock.low.length ? 'danger' : 'good' },
      ])}
      ${table(['الكود', 'الصنف', 'المتاح', 'الحد الأدنى'],
        stock.low.map((p) => [cell(p.code), cell(p.name), cell(String(p.onHand)), cell(String(p.minStock))]),
        'لا توجد أصناف عند الحد الأدنى.')}`;

    $('#rpt-accounts').innerHTML = `
      ${stats([
        { label: 'مستحق على العملاء', value: `${(accounts.receivablesPiastres / 100).toFixed(2)} ج.م`, tone: 'danger' },
        { label: 'مستحق للموردين', value: `${(accounts.payablesPiastres / 100).toFixed(2)} ج.م`, tone: 'warning' },
      ])}
      <h4 class="section-title">أكبر المدينين</h4>
      ${table(['العميل', 'المستحق'], accounts.debtors.map((c) => [cell(c.name), money(c.balancePiastres)]), 'لا يوجد مدينون.')}
      <h4 class="section-title">أكبر الموردين</h4>
      ${table(['المورد', 'المستحق'], accounts.creditors.map((s) => [cell(s.name), money(s.balancePiastres)]), 'لا يوجد مستحق للموردين.')}`;

    state.cache = { sum, top, daily, stock, accounts };
  }

  root.querySelectorAll('[data-range-group="rpt"]').forEach((btn) => btn.addEventListener('click', async (e) => {
    state.range = e.target.dataset.range;
    root.querySelectorAll('[data-range-group="rpt"]').forEach((b) => {
      b.className = `btn btn-small ${b.dataset.range === state.range ? 'btn-primary' : 'btn-ghost'}`;
    });
    await draw();
  }));

  $('#rpt-csv-summary').addEventListener('click', () => {
    const { sum } = state.cache;
    downloadCsv('report-summary.csv', toCsv([
      ['البند', 'القيمة'],
      ['إيراد المبيعات', (sum.sales.netPiastres / 100).toFixed(2)],
      ['تكلفة المبيعات', (sum.sales.cogsPiastres / 100).toFixed(2)],
      ['ربح المبيعات', (sum.sales.grossProfitPiastres / 100).toFixed(2)],
      ['إيراد الصيانة', (sum.workshop.revenuePiastres / 100).toFixed(2)],
      ['ربح الصيانة', (sum.workshop.grossProfitPiastres / 100).toFixed(2)],
      ['المصروفات', (sum.expenses.totalPiastres / 100).toFixed(2)],
      ['صافي الربح', (sum.netProfitPiastres / 100).toFixed(2)],
    ]));
    notifyOk('تم تجهيز الملف');
  });

  $('#rpt-csv-daily').addEventListener('click', () => {
    const { daily } = state.cache;
    downloadCsv('report-daily.csv', toCsv([
      ['اليوم', 'عدد الفواتير', 'الإجمالي'],
      ...daily.map((d) => [d.date, d.count, (d.totalPiastres / 100).toFixed(2)]),
    ]));
    notifyOk('تم تجهيز الملف');
  });

  await draw();
}
