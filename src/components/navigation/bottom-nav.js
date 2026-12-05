// Bottom navigation bar: the five primary destinations.
import { PHASE3_ROUTE_NAMES } from '../../modules/phase3/registry.js';
const ICONS = {
  home: '<path d="M3 11.5 12 4l9 7.5V20a1 1 0 0 1-1 1h-5v-6h-6v6H4a1 1 0 0 1-1-1z"/>',
  pos: '<path d="M6 6h15l-1.5 8.5a2 2 0 0 1-2 1.5H9a2 2 0 0 1-2-1.6L5.2 3.8A1 1 0 0 0 4.2 3H2"/><circle cx="9" cy="20" r="1.4"/><circle cx="17" cy="20" r="1.4"/>',
  box: '<path d="M21 8 12 3 3 8v8l9 5 9-5z"/><path d="M3 8l9 5 9-5M12 13v8"/>',
  wrench: '<path d="M14.7 6.3a4 4 0 0 0 5 5L21 13l-3 3-5-5-4 4 5 5-2 2a4 4 0 0 1-5.7-5.7l2.7-2.7-2-2L3 11l3-3 2 2z"/>',
  more: '<circle cx="5" cy="12" r="1.8"/><circle cx="12" cy="12" r="1.8"/><circle cx="19" cy="12" r="1.8"/>',
};

export const NAV_ITEMS = [
  { route: 'dashboard', label: 'الرئيسية', icon: 'home' },
  { route: 'pos', label: 'الكاشير', icon: 'pos' },
  { route: 'inventory', label: 'المخزون', icon: 'box' },
  { route: 'workshop', label: 'الصيانة', icon: 'wrench' },
  { route: 'more', label: 'المزيد', icon: 'more' },
];

function svg(name) {
  return `<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[name]}</svg>`;
}

export function renderBottomNav(activeRoute) {
  const items = NAV_ITEMS.map((item) => {
    const moreRoutes = ['settings', 'backup', 'purchases', 'invoices', ...PHASE3_ROUTE_NAMES];
    const active = activeRoute === item.route || (item.route === 'more' && moreRoutes.includes(activeRoute));
    return `
      <a href="#/${item.route}" class="nav-item ${active ? 'is-active' : ''}" ${active ? 'aria-current="page"' : ''}>
        ${svg(item.icon)}
        <span>${item.label}</span>
      </a>`;
  }).join('');
  return `<nav class="bottom-nav" aria-label="التنقل الرئيسي">${items}</nav>`;
}
