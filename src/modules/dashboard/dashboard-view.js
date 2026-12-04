import { escapeHtml, formatMoney, formatDateTime } from '../../core/utilities.js';
import { getSetting } from '../../core/settings.js';
import { externalExportReminderDue, EXTERNAL_REMINDER_MESSAGE } from '../../core/backup.js';
import { computeDashboardMetrics } from './dashboard-metrics.js';

function card(label, value, hint = '', tone = '') {
  return `
    <article class="metric ${tone}">
      <span class="metric-label">${escapeHtml(label)}</span>
      <strong class="metric-value">${value}</strong>
      ${hint ? `<span class="metric-hint">${escapeHtml(hint)}</span>` : ''}
    </article>`;
}

export async function renderDashboard(root, { db, navigate }) {
  const [m, lastBackup, reminderDue] = await Promise.all([
    computeDashboardMetrics(db),
    getSetting(db, 'lastInternalBackupAt'),
    externalExportReminderDue(db),
  ]);

  const banner = reminderDue
    ? `<div class="banner banner-warning">
         <span>${escapeHtml(EXTERNAL_REMINDER_MESSAGE)}</span>
         <button type="button" class="btn btn-small" data-go="backup">النسخ الاحتياطي</button>
       </div>`
    : '';

  root.innerHTML = `
    <section class="page">
      <header class="page-header">
        <h2>الرئيسية</h2>
        <p class="muted">بيانات اليوم من قاعدة البيانات المحلية</p>
      </header>
      ${banner}
      <div class="metric-grid">
        ${card('مبيعات اليوم', formatMoney(m.salesTotal), `${m.salesCount} فاتورة بيع`, 'tone-gold')}
        ${card('إيرادات الصيانة', formatMoney(m.maintenanceRevenue), 'أجور وقطع الصيانة')}
        ${card('عدد الفواتير اليوم', String(m.invoicesToday))}
        ${card('إجمالي المصروفات', formatMoney(m.expensesTotal), 'مصروفات اليوم')}
        ${card('صافي الربح', formatMoney(m.netProfit), 'ربح المبيعات بعد تكلفة البضاعة والمصروفات', m.netProfit < 0 ? 'tone-danger' : 'tone-good')}
        ${card('رصيد الخزينة', formatMoney(m.cashBalance), 'الرصيد الافتتاحي + الحركات')}
        ${card('أوامر الصيانة المفتوحة', String(m.openWorkOrders))}
        ${card('أصناف منخفضة المخزون', String(m.lowStockItems), m.lowStockItems ? 'تحتاج إعادة طلب' : '', m.lowStockItems ? 'tone-danger' : '')}
        ${card('مديونيات العملاء', formatMoney(m.receivables), 'مستحق على العملاء')}
      </div>
      <p class="muted small">
        آخر نسخة احتياطية داخلية: ${lastBackup ? escapeHtml(formatDateTime(lastBackup)) : 'لم تُنشأ بعد'}
      </p>
    </section>`;

  root.querySelector('[data-go]')?.addEventListener('click', (e) => {
    navigate(e.currentTarget.dataset.go);
  });
}
