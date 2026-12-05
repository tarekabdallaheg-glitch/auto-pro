// "المزيد" menu and placeholder screens for modules that belong to later phases.
// Placeholders contain no buttons or forms: nothing on them pretends to work.
import { escapeHtml } from '../../core/utilities.js';
import { navIcon } from '../../components/navigation/bottom-nav.js';
import { PHASE3_ROUTES } from '../phase3/registry.js';

// The screens the bar has no room for, as a launcher grid: one tap, big targets.
const MAIN_TILES = [
  { route: 'dashboard', label: 'الرئيسية', icon: 'home' },
  { route: 'reports', label: 'التقارير', icon: 'chart' },
  { route: 'work-orders', label: 'الصيانة وأوامر الشغل', icon: 'wrench' },
  { route: 'suppliers', label: 'الموردون', icon: 'truck' },
  { route: 'expenses', label: 'المصروفات', icon: 'receipt' },
  { route: 'shifts', label: 'الورديات', icon: 'clock' },
];

const OTHER_ROWS = [
  { route: 'vehicles', label: 'السيارات' },
  { route: 'purchases', label: 'المشتريات' },
  { route: 'invoices', label: 'الفواتير والمرتجعات والطباعة' },
  { route: 'cashier', label: 'كاشير سريع (شاشة بديلة)' },
  { route: 'phase3', label: 'كل شاشات المرحلة الثالثة' },
];

const SYSTEM_ROWS = [
  { route: 'settings', label: 'الإعدادات' },
  { route: 'backup', label: 'النسخ الاحتياطي والاستعادة' },
];

export function renderMore(root, { onLock }) {
  const tiles = MAIN_TILES.map((t) => `
    <a class="more-tile" href="#/${t.route}">
      <span class="more-tile-icon">${navIcon(t.icon, 24)}</span>
      <span class="more-tile-label">${escapeHtml(t.label)}</span>
    </a>`).join('');

  const rows = (list) => list.map((r) => `
    <li><a class="list-row" href="#/${r.route}"><span>${escapeHtml(r.label)}</span><span class="chevron">‹</span></a></li>`).join('');

  root.innerHTML = `
    <section class="page">
      <header class="page-header"><h2>المزيد</h2></header>
      <h3 class="section-title">الشاشات</h3>
      <div class="more-grid">${tiles}</div>
      <h3 class="section-title">المخزون والمشتريات</h3>
      <ul class="list">${rows(OTHER_ROWS)}</ul>
      <h3 class="section-title">النظام</h3>
      <ul class="list">
        ${rows(SYSTEM_ROWS)}
        <li><button type="button" class="list-row list-button" id="more-lock"><span>قفل التطبيق</span><span class="chevron">‹</span></button></li>
      </ul>
    </section>`;
  root.querySelector('#more-lock').addEventListener('click', () => onLock());
}

const PLACEHOLDERS = {
  workshop: { title: 'الصيانة', phase: 4, text: 'أوامر الشغل وفواتير الصيانة تُبنى في المرحلة الرابعة.' },
};

export function renderPlaceholder(root, route) {
  const info = PLACEHOLDERS[route] || { title: 'قريباً', phase: '—', text: 'هذه الوحدة غير متاحة بعد.' };

  root.innerHTML = `
    <section class="page page-center">
      <header class="page-header"><h2>${escapeHtml(info.title)}</h2></header>
      <div class="card empty-state">
        <p>${escapeHtml(info.text)}</p>
        <span class="badge">المرحلة ${escapeHtml(String(info.phase))}</span>
      </div>
    </section>`;
}
