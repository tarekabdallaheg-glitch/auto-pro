// Bottom navigation bar: the five destinations a counter reaches for all day.
import { PHASE3_ROUTE_NAMES } from '../../modules/phase3/registry.js';

const ICONS = {
  home: '<path d="M3 11.5 12 4l9 7.5V20a1 1 0 0 1-1 1h-5v-6h-6v6H4a1 1 0 0 1-1-1z"/>',
  pos: '<path d="M6 6h15l-1.5 8.5a2 2 0 0 1-2 1.5H9a2 2 0 0 1-2-1.6L5.2 3.8A1 1 0 0 0 4.2 3H2"/><circle cx="9" cy="20" r="1.4"/><circle cx="17" cy="20" r="1.4"/>',
  box: '<path d="M21 8 12 3 3 8v8l9 5 9-5z"/><path d="M3 8l9 5 9-5M12 13v8"/>',
  wrench: '<path d="M14.7 6.3a4 4 0 0 0 5 5L21 13l-3 3-5-5-4 4 5 5-2 2a4 4 0 0 1-5.7-5.7l2.7-2.7-2-2L3 11l3-3 2 2z"/>',
  more: '<circle cx="5" cy="12" r="1.8"/><circle cx="12" cy="12" r="1.8"/><circle cx="19" cy="12" r="1.8"/>',
  users: '<circle cx="9" cy="8" r="3.2"/><path d="M3 20a6 6 0 0 1 12 0"/><path d="M16.4 5.6a3.2 3.2 0 0 1 0 5.6"/><path d="M18 20a5.6 5.6 0 0 0-2.2-4.4"/>',
  cash: '<rect x="2.5" y="6" width="19" height="12" rx="2.5"/><circle cx="12" cy="12" r="2.6"/><path d="M6 12h.01M18 12h.01"/>',
  chart: '<path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/>',
  truck: '<path d="M3 7h11v9H3z"/><path d="M14 10h4l3 3v3h-7z"/><circle cx="7" cy="18" r="1.6"/><circle cx="17.5" cy="18" r="1.6"/>',
  receipt: '<path d="M6 3h12v18l-3-2-3 2-3-2-3 2z"/><path d="M9 8h6M9 12h6"/>',
  clock: '<circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/>',
};

// الكاشير first: the app opens on it. الصيانة is the working work-order screen, not the
// phase 4 placeholder, because that is where a car-parts and service shop spends its day.
export const NAV_ITEMS = [
  { route: 'pos', label: 'الكاشير', icon: 'pos' },
  { route: 'inventory', label: 'المخزون', icon: 'box' },
  { route: 'work-orders', label: 'الصيانة', icon: 'wrench' },
  { route: 'customers', label: 'العملاء', icon: 'users' },
  { route: 'more', label: 'المزيد', icon: 'more' },
];

// Reachable, but not from the bar: these light up المزيد instead.
const BAR_ROUTES = NAV_ITEMS.map((item) => item.route);
const MORE_ROUTES = ['dashboard', 'workshop', 'settings', 'backup', 'purchases', 'invoices', ...PHASE3_ROUTE_NAMES]
  .filter((route) => !BAR_ROUTES.includes(route));

export function navIcon(name, size = 22) {
  return `<svg viewBox="0 0 24 24" width="${size}" height="${size}" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[name] || ''}</svg>`;
}

export function renderBottomNav(activeRoute) {
  const items = NAV_ITEMS.map((item) => {
    const active = activeRoute === item.route || (item.route === 'more' && MORE_ROUTES.includes(activeRoute));
    return `
      <a href="#/${item.route}" class="nav-item ${active ? 'is-active' : ''}" ${active ? 'aria-current="page"' : ''}>
        ${navIcon(item.icon)}
        <span>${item.label}</span>
      </a>`;
  }).join('');
  return `<nav class="bottom-nav" aria-label="التنقل الرئيسي">${items}</nav>`;
}
