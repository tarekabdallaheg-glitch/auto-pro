// AUTO PRO - service worker.
// Precaches the complete application shell at install, so the app opens and works with no
// network after the first load. Only same-origin GET requests are handled. Application data
// lives in IndexedDB and is never touched by this worker.
//
// When you change ANY file in the shell, bump CACHE_VERSION so clients receive the new files.

const CACHE_VERSION = 'auto-pro-v1.3.2';
const CACHE_NAME = `${CACHE_VERSION}`;

const APP_SHELL = [
  './',
  './index.html',
  './manifest.json',
  './src/app.js',
  './src/core/database.js',
  './src/core/utilities.js',
  './src/core/security.js',
  './src/core/settings.js',
  './src/core/backup.js',
  './src/modules/auth/auth-service.js',
  './src/modules/auth/auth-view.js',
  './src/modules/dashboard/dashboard-metrics.js',
  './src/modules/dashboard/dashboard-view.js',
  './src/modules/settings/settings-view.js',
  './src/modules/backup/backup-view.js',
  './src/modules/more/more-view.js',
  './src/modules/inventory/stock-service.js',
  './src/modules/inventory/products-service.js',
  './src/modules/inventory/inventory-view.js',
  './src/modules/pos/sales-service.js',
  './src/modules/pos/pos-view.js',
  './src/modules/pos/item-icons.js',
  './src/modules/purchases/purchases-service.js',
  './src/modules/purchases/purchases-view.js',
  './src/modules/invoices/invoice-printer.js',
  './src/modules/invoices/invoices-view.js',
  './src/modules/invoices/invoice-canvas.js',
  './src/modules/invoices/pdf-writer.js',
  './src/modules/invoices/bluetooth-printer.js',
  './src/modules/invoices/invoice-actions.js',
  './src/modules/customers/parties-service.js',
  './src/components/navigation/bottom-nav.js',
  './src/components/notifications/toast.js',
  './src/components/modals/confirm-modal.js',
  './src/modules/phase3/common.js',
  './src/modules/phase3/ui.js',
  './src/modules/phase3/registry.js',
  './src/modules/phase3/hub-view.js',
  './src/modules/phase3/shifts-view.js',
  './src/modules/phase3/cashier-view.js',
  './src/modules/phase3/treasury-view.js',
  './src/modules/phase3/expenses-view.js',
  './src/modules/phase3/customers-view.js',
  './src/modules/phase3/suppliers-view.js',
  './src/modules/phase3/vehicles-view.js',
  './src/modules/phase3/workshop-view.js',
  './src/modules/phase3/reports-view.js',
  './src/modules/shifts/shifts-service.js',
  './src/modules/treasury/treasury-service.js',
  './src/modules/expenses/expenses-service.js',
  './src/modules/customers/customers-service.js',
  './src/modules/suppliers/suppliers-service.js',
  './src/modules/vehicles/vehicles-service.js',
  './src/modules/workshop/workshop-service.js',
  './src/modules/reports/reports-service.js',
  './src/modules/pos/cashier-math.js',
  './src/styles/main.css',
  './src/assets/vendor/dexie.min.js',
  './src/assets/vendor/jszip.min.js',
  './src/assets/vendor/cairo-400.woff2',
  './src/assets/vendor/cairo-700.woff2',
  './src/assets/icons/icon-192.png',
  './src/assets/icons/icon-512.png',
  './src/assets/icons/icon-maskable-512.png',
];

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE_NAME);
    // addAll fails as a whole if any file is missing, so a broken build never half-installs.
    await cache.addAll(APP_SHELL);
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const names = await caches.keys();
    await Promise.all(
      names
        .filter((n) => n.startsWith('auto-pro-') && n !== CACHE_NAME)
        .map((n) => caches.delete(n)),
    );
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return; // Never proxy external requests.

  event.respondWith((async () => {
    const cache = await caches.open(CACHE_NAME);
    const cached = await cache.match(request, { ignoreSearch: true });
    if (cached) return cached;

    if (request.mode === 'navigate') {
      const shell = await cache.match('./index.html');
      if (shell) return shell;
    }

    try {
      const response = await fetch(request);
      if (response.ok) cache.put(request, response.clone());
      return response;
    } catch (err) {
      return new Response('غير متاح بدون إنترنت', { status: 503, statusText: 'Offline' });
    }
  })());
});
