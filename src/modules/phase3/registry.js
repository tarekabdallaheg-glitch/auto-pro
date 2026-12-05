// AUTO PRO phase 3 - route registry for the new screens.
// app.js only needs to spread PHASE3_ROUTES into its ROUTES array and call renderPhase3()
// for a matching route; see PHASE3-WIRING.md for the exact three-line change.
import { renderPhase3Hub } from './hub-view.js';
import { renderShifts } from './shifts-view.js';
import { renderCashier } from './cashier-view.js';
import { renderTreasury } from './treasury-view.js';
import { renderExpenses } from './expenses-view.js';
import { renderCustomers } from './customers-view.js';
import { renderSuppliers } from './suppliers-view.js';
import { renderVehicles } from './vehicles-view.js';
import { renderWorkshopOrders } from './workshop-view.js';
import { renderReports } from './reports-view.js';

export const PHASE3_ROUTES = [
  { route: 'phase3', title: 'وحدات المرحلة الثالثة', hint: 'كل الشاشات الجديدة في مكان واحد', render: renderPhase3Hub },
  { route: 'shifts', title: 'الورديات', hint: 'فتح وإغلاق وردية الكاشير وفرق الدرج', render: renderShifts },
  { route: 'cashier', title: 'كاشير سريع', hint: 'الباقي، خصم الفاتورة، والطباعة', render: renderCashier },
  { route: 'treasury', title: 'الخزينة', hint: 'أرصدة الخزائن، إيداع وسحب، تحويلات، دفتر الحركة', render: renderTreasury },
  { route: 'expenses', title: 'المصروفات', hint: 'تسجيل المصروفات وإلغاؤها', render: renderExpenses },
  { route: 'customers', title: 'العملاء والحسابات', hint: 'كشف حساب وتحصيل المديونيات', render: renderCustomers },
  { route: 'suppliers', title: 'الموردون', hint: 'السداد، كشف الحساب، ومرتجع المشتريات', render: renderSuppliers },
  { route: 'vehicles', title: 'السيارات', hint: 'تسجيل السيارات وسجل الصيانة', render: renderVehicles },
  { route: 'work-orders', title: 'أوامر الشغل', hint: 'قطع وخدمات وإغلاق بفاتورة', render: renderWorkshopOrders },
  { route: 'reports', title: 'التقارير', hint: 'أرباح، أفضل الأصناف، المخزون، الحسابات', render: renderReports },
];

export const PHASE3_ROUTE_NAMES = PHASE3_ROUTES.map((r) => r.route);

export function isPhase3Route(route) {
  return PHASE3_ROUTE_NAMES.includes(route);
}

export async function renderPhase3(root, route, ctx) {
  const entry = PHASE3_ROUTES.find((r) => r.route === route);
  if (!entry) {
    root.innerHTML = '<section class="page"><p class="muted">هذه الشاشة غير موجودة.</p></section>';
    return;
  }
  await entry.render(root, ctx);
}
