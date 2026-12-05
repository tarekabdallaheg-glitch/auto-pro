// AUTO PRO - application entry point.
// Responsibilities: start the database, decide between setup / lock / app shell,
// route between screens, enforce auto-lock, and register the offline service worker.

import { createAppDatabase } from './core/database.js';
import { seedDefaultSettings, getSetting, setSetting, applyTheme } from './core/settings.js';
import { autoBackupIfDue } from './core/backup.js';
import { friendlyErrorMessage, escapeHtml } from './core/utilities.js';
import { hasOwnerAccount, shouldAutoLock } from './modules/auth/auth-service.js';
import { renderSetup, renderLock } from './modules/auth/auth-view.js';
import { renderDashboard } from './modules/dashboard/dashboard-view.js';
import { renderSettings } from './modules/settings/settings-view.js';
import { renderBackup } from './modules/backup/backup-view.js';
import { renderMore, renderPlaceholder } from './modules/more/more-view.js';
import { renderInventory } from './modules/inventory/inventory-view.js';
import { renderPos } from './modules/pos/pos-view.js';
import { renderPurchases } from './modules/purchases/purchases-view.js';
import { renderInvoices } from './modules/invoices/invoices-view.js';
import { ensureDefaultWarehouse } from './modules/inventory/stock-service.js';
import { renderBottomNav } from './components/navigation/bottom-nav.js';
import { showToast } from './components/notifications/toast.js';
import { PHASE3_ROUTES, renderPhase3 } from './modules/phase3/registry.js';

const ROUTES = ['dashboard', 'pos', 'inventory', 'workshop', 'more', 'settings', 'backup', 'purchases', 'invoices',
  ...PHASE3_ROUTES.map((r) => r.route)];
const AUTO_LOCK_CHECK_MS = 15_000;

const state = {
  db: null,
  unlocked: false,
  lastActivityAt: Date.now(),
  renderToken: 0,
  autoLockTimer: null,
};

const appEl = () => document.getElementById('app');

function currentRoute() {
  const name = (location.hash || '').replace(/^#\/?/, '').split('?')[0];
  return ROUTES.includes(name) ? name : 'dashboard';
}

function fatal(message) {
  appEl().innerHTML = `
    <section class="auth-screen">
      <div class="auth-card">
        <h2>تعذّر تشغيل التطبيق</h2>
        <p class="error-line" role="alert">${escapeHtml(message)}</p>
        <p class="muted small">لن تُحفظ أي بيانات في هذه الحالة. أعد تحميل الصفحة، فإن تكرر الخطأ فتواصل مع الدعم.</p>
      </div>
    </section>`;
}

// One-time: an install still sitting on the old dark default moves to the bright theme.
// After this runs the theme is the cashier's own choice, so the switch in settings sticks.
async function migrateTheme(db) {
  if (await getSetting(db, 'themeMigrated')) return;
  if ((await getSetting(db, 'theme')) === 'dark') await setSetting(db, 'theme', 'light');
  await setSetting(db, 'themeMigrated', true);
}

// Decide what to show: setup, lock screen, or the app shell.
async function render() {
  const token = ++state.renderToken;
  const db = state.db;
  await migrateTheme(db);
  applyTheme(await getSetting(db, 'theme'));
  const hasAccount = await hasOwnerAccount(db);
  if (token !== state.renderToken) return;

  if (!hasAccount) {
    renderSetup(appEl(), { db, onDone: () => { state.unlocked = true; touch(); render(); startBackgroundTasks(); } });
    return;
  }
  if (!state.unlocked) {
    renderLock(appEl(), { db, onUnlock: () => { state.unlocked = true; touch(); render(); startBackgroundTasks(); } });
    return;
  }
  await renderShell(token);
}

async function renderShell(token) {
  const route = currentRoute();
  const businessName = await getSetting(state.db, 'businessName');
  if (token !== state.renderToken) return;

  appEl().innerHTML = `
    <header class="topbar">
      <div class="topbar-brand">
        <span class="brand-mark-sm" aria-hidden="true">AP</span>
        <span>${escapeHtml(businessName)}</span>
      </div>
      <button type="button" class="icon-btn" id="top-lock" aria-label="قفل التطبيق">🔒</button>
    </header>
    <main class="content" id="content"></main>
    ${renderBottomNav(route)}`;

  appEl().querySelector('#top-lock').addEventListener('click', lockNow);

  const content = appEl().querySelector('#content');
  const ctx = { db: state.db, navigate: (r) => { location.hash = `#/${r}`; }, onLock: lockNow, onRestored: onRestored };
  try {
    if (route === 'dashboard') await renderDashboard(content, ctx);
    else if (route === 'settings') await renderSettings(content, ctx);
    else if (route === 'backup') await renderBackup(content, ctx);
    else if (route === 'more') renderMore(content, ctx);
    else if (route === 'inventory') await renderInventory(content, ctx);
    else if (route === 'pos') await renderPos(content, ctx);
    else if (route === 'purchases') await renderPurchases(content, ctx);
    else if (route === 'invoices') await renderInvoices(content, ctx);
    else if (PHASE3_ROUTES.some((r) => r.route === route)) await renderPhase3(content, route, ctx);
    else renderPlaceholder(content, route);
  } catch (err) {
    content.innerHTML = `<div class="banner banner-error" role="alert">${escapeHtml(friendlyErrorMessage(err))}</div>`;
  }
}

function lockNow() {
  state.unlocked = false;
  stopAutoLockTimer();
  render();
}

function onRestored() {
  // Restored data can carry a different PIN, so the owner must sign in again.
  lockNow();
}

function touch() {
  state.lastActivityAt = Date.now();
}

function startAutoLockTimer() {
  stopAutoLockTimer();
  state.autoLockTimer = setInterval(checkAutoLock, AUTO_LOCK_CHECK_MS);
}

function stopAutoLockTimer() {
  if (state.autoLockTimer) clearInterval(state.autoLockTimer);
  state.autoLockTimer = null;
}

async function checkAutoLock() {
  if (!state.unlocked) return;
  const minutes = await getSetting(state.db, 'autoLockMinutes');
  if (shouldAutoLock({ unlocked: state.unlocked, lastActivityAt: state.lastActivityAt, autoLockMinutes: minutes })) {
    lockNow();
  }
}

// Runs once after each unlock: check auto-backup schedule without blocking the UI.
async function startBackgroundTasks() {
  startAutoLockTimer();
  try {
    const result = await autoBackupIfDue(state.db);
    if (result.done) showToast('تم إنشاء نسخة داخلية تلقائياً', 'info');
  } catch (err) {
    showToast(`تعذّر إنشاء النسخة التلقائية: ${friendlyErrorMessage(err)}`, 'error');
  }
}

function bindActivityTracking() {
  const mark = () => { if (state.unlocked) touch(); };
  ['pointerdown', 'keydown', 'touchstart'].forEach((evt) => document.addEventListener(evt, mark, { passive: true }));
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') {
      // Background timers are throttled on Android; check the elapsed time directly.
      checkAutoLock();
    }
  });
}

function registerServiceWorker() {
  if (!('serviceWorker' in navigator)) return;
  if (location.protocol !== 'https:' && location.hostname !== 'localhost' && location.hostname !== '127.0.0.1') return;
  navigator.serviceWorker.register('./service-worker.js').catch((err) => {
    console.error('Service worker registration failed', err);
  });
}

async function boot() {
  if (!globalThis.Dexie) return fatal('مكتبة قاعدة البيانات (Dexie) غير موجودة في الملفات.');
  if (!globalThis.JSZip) return fatal('مكتبة ZIP غير موجودة في الملفات.');
  if (!globalThis.indexedDB) return fatal('المتصفح لا يدعم قاعدة البيانات المحلية (IndexedDB).');

  try {
    state.db = createAppDatabase();
    await state.db.open();
    await seedDefaultSettings(state.db);
    await ensureDefaultWarehouse(state.db);
    applyTheme(await getSetting(state.db, 'theme'));
  } catch (err) {
    return fatal(`فشل فتح قاعدة البيانات: ${friendlyErrorMessage(err)}`);
  }

  bindActivityTracking();
  window.addEventListener('hashchange', () => { if (state.unlocked) render(); });
  registerServiceWorker();
  await render();
}

boot();
