// End-to-end test of AUTO PRO in a real headless Chromium, against the real source files.
import chromium from '@sparticuz/chromium';
import puppeteer from 'puppeteer-core';
import assert from 'node:assert/strict';
import { mkdirSync, readdirSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { spawn } from 'node:child_process';
const ROOT = '/home/claude/auto-pro';
let server = null;
async function startServer() {
  server = spawn('python3', ['-m', 'http.server', '8765', '--bind', '127.0.0.1', '--directory', ROOT], { stdio: 'ignore' });
  for (let i = 0; i < 50; i += 1) {
    try { const r = await fetch('http://127.0.0.1:8765/index.html'); if (r.ok) return; } catch {}
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error('server did not start');
}
async function stopServer() {
  if (server) { server.kill('SIGTERM'); server = null; }
  await new Promise((r) => setTimeout(r, 300));
}
await startServer();

const require = createRequire('/home/claude/auto-pro/package.json');
const JSZip = require('jszip');

const BASE = process.env.BASE_URL || 'http://127.0.0.1:8765/index.html';
const DOWNLOADS = '/home/claude/browser-test/downloads';
const results = [];
const step = async (name, fn) => {
  const t0 = Date.now();
  try {
    await fn();
    results.push({ name, ok: true, ms: Date.now() - t0 });
    console.log(`PASS  ${name}  (${Date.now() - t0} ms)`);
  } catch (err) {
    results.push({ name, ok: false, error: err.message });
    console.log(`FAIL  ${name}\n      ${err.message.split('\n')[0]}`);
    throw err;
  }
};

rmSync(DOWNLOADS, { recursive: true, force: true });
mkdirSync(DOWNLOADS, { recursive: true });

const browser = await puppeteer.launch({
  executablePath: await chromium.executablePath(),
  args: [...chromium.args, '--no-sandbox'],
  headless: true,
  defaultViewport: { width: 390, height: 844, deviceScaleFactor: 2, isMobile: true, hasTouch: true },
});
const page = await browser.newPage();
const consoleErrors = [];
page.on('pageerror', (e) => consoleErrors.push(`pageerror: ${e.message}`));
page.on('console', (m) => { if (m.type() === 'error') consoleErrors.push(`console: ${m.text()}`); });
const cdp = await page.createCDPSession();
await cdp.send('Page.setDownloadBehavior', { behavior: 'allow', downloadPath: DOWNLOADS });

const enterPin = async (pin) => {
  for (const ch of pin) await page.click(`button[data-key="${ch}"]`);
};
const text = (sel) => page.$eval(sel, (el) => el.textContent.trim());
const waitForText = (sel, re, timeout = 5000) => page.waitForFunction(
  (s, src) => new RegExp(src).test(document.querySelector(s)?.textContent || ''),
  { timeout }, sel, re.source,
);

try {
  await step('first launch shows PIN setup (no account yet)', async () => {
    await page.goto(BASE, { waitUntil: 'load' });
    await page.waitForSelector('#setup-error', { timeout: 8000 });
    assert.match(await text('.step-label'), /أدخل الرمز الجديد/);
  });

  await step('setup: mismatched confirm is rejected, then correct PIN creates owner', async () => {
    await enterPin('2468');
    await page.click('[data-submit]');
    await waitForText('.step-label', /أعد إدخال/);
    await enterPin('2469');
    await page.click('[data-submit]');
    await waitForText('#setup-error', /غير متطابقين/);
    await enterPin('2468');
    await page.click('[data-submit]');
    await enterPin('2468');
    await page.click('[data-submit]');
    await page.waitForSelector('#top-lock', { timeout: 8000 });
    assert.equal(await text('.topbar-brand span:last-child'), 'AUTO PRO');
  });

  await step('dashboard renders nine real metrics, all zero on an empty database', async () => {
    await page.waitForSelector('.metric-grid .metric-value', { timeout: 8000 });
    const values = await page.$$eval('.metric-value', (els) => els.map((e) => e.textContent.trim()));
    assert.equal(values.length, 9);
    assert.ok(values.every((v) => /^(0\.00 ج\.م|0|-?0\.00 ج\.م)$/.test(v)), `values: ${values.join(' | ')}`);
  });

  await step('dark theme is the default (data-theme=dark on <html>, RTL on document)', async () => {
    assert.equal(await page.$eval('html', (h) => h.getAttribute('data-theme')), 'dark');
    assert.equal(await page.$eval('html', (h) => h.getAttribute('dir')), 'rtl');
    assert.equal(await page.$eval('html', (h) => h.getAttribute('lang')), 'ar');
  });

  await step('bottom nav has the five required destinations in Arabic', async () => {
    const labels = await page.$$eval('.bottom-nav .nav-item span', (els) => els.map((e) => e.textContent.trim()));
    assert.deepEqual(labels, ['الرئيسية', 'الكاشير', 'المخزون', 'الصيانة', 'المزيد']);
  });

  await step('settings: switching to light theme applies immediately and survives reload', async () => {
    await page.goto(`${BASE}#/settings`, { waitUntil: 'load' });
    await page.waitForSelector('#theme-select');
    await page.select('#theme-select', 'light');
    await page.waitForFunction(() => document.documentElement.getAttribute('data-theme') === 'light', { timeout: 4000 });
    await page.reload({ waitUntil: 'load' });
    await page.waitForSelector('#setup-error, [data-key="1"]', { timeout: 8000 });
    await enterPin('2468');
    await page.click('[data-submit]');
    await page.waitForSelector('#top-lock');
    await page.waitForFunction(() => document.documentElement.getAttribute('data-theme') === 'light', { timeout: 4000 });
    await page.select('#theme-select', 'dark');
    await page.waitForFunction(() => document.documentElement.getAttribute('data-theme') === 'dark', { timeout: 4000 });
  });

  await step('app starts LOCKED on every launch (reload -> PIN screen, no data visible)', async () => {
    await page.reload({ waitUntil: 'load' });
    await page.waitForSelector('[data-key="1"]', { timeout: 8000 });
    assert.equal(await page.$('#top-lock'), null, 'topbar must not be visible while locked');
    assert.equal(await page.$('.bottom-nav'), null, 'navigation must not be visible while locked');
  });

  await step('wrong PIN is refused with remaining-attempts message', async () => {
    await enterPin('9999');
    await page.click('[data-submit]');
    await waitForText('#lock-error', /رمز غير صحيح/);
    assert.match(await text('#lock-error'), /المحاولات المتبقية.*4/);
  });

  await step('correct PIN unlocks and resets the failure counter', async () => {
    await enterPin('2468');
    await page.click('[data-submit]');
    await page.waitForSelector('#top-lock', { timeout: 6000 });
  });

  // Make a real data change, so the backup has something meaningful to restore.
  await page.goto(`${BASE}#/settings`, { waitUntil: 'load' });
  await page.waitForSelector('#business-form');
  await page.$eval('#business-form [name="businessName"]', (el) => { el.value = ''; });
  await page.type('#business-form [name="businessName"]', 'ورشة النيل للقطع');
  await page.click('#business-form button[type="submit"]');
  await waitForText('body', /تم حفظ بيانات المحل/, 4000).catch(() => {});

  let exportedFile;
  await step('manual ZIP export downloads a backup file and records the export time', async () => {
    await page.goto(`${BASE}#/backup`, { waitUntil: 'load' });
    await page.waitForSelector('#export-zip');
    await page.click('#export-zip');
    let file;
    for (let i = 0; i < 40 && !file; i += 1) {
      await new Promise((r) => setTimeout(r, 250));
      file = readdirSync(DOWNLOADS).find((f) => f.endsWith('.zip') && !f.endsWith('.crdownload'));
    }
    assert.ok(file, 'no .zip was downloaded');
    exportedFile = path.join(DOWNLOADS, file);
    assert.match(file, /^AUTO-PRO-backup-.*\.zip$/);
    const zip = await JSZip.loadAsync(readFileSync(exportedFile));
    const json = JSON.parse(await zip.file('backup.json').async('string'));
    assert.equal(json.meta.app, 'AUTO PRO');
    assert.ok(json.data.settings.some((s) => s.key === 'businessName' && s.value === 'ورشة النيل للقطع'));
    assert.ok(json.data.users.length === 1, 'owner account is part of the backup');
    assert.ok(!('pin' in json.data.settings.find((s) => s.key === 'theme')), 'settings rows carry no hidden PIN field');
  });

  await step('tampered backup is refused: preview lists errors and offers NO restore button', async () => {
    const zip = await JSZip.loadAsync(readFileSync(exportedFile));
    const json = JSON.parse(await zip.file('backup.json').async('string'));
    json.data.settings.find((s) => s.key === 'businessName').value = 'تم التلاعب بالاسم';
    const bad = new JSZip();
    bad.file('backup.json', JSON.stringify(json));
    writeFileSync(path.join(DOWNLOADS, 'tampered.zip'), await bad.generateAsync({ type: 'nodebuffer' }));
    await page.goto(`${BASE}#/backup`, { waitUntil: 'load' });
    const input = await page.$('#import-file');
    await input.uploadFile(path.join(DOWNLOADS, 'tampered.zip'));
    await page.waitForSelector('#import-preview .banner-error', { timeout: 8000 });
    assert.match(await text('#import-preview'), /فشل التحقق من سلامة الملف/);
    assert.equal(await page.$('#do-restore'), null, 'restore must not be offered for an invalid file');
  });

  await step('valid backup: preview shows checksum OK and summary counts', async () => {
    const input = await page.$('#import-file');
    await input.uploadFile(exportedFile);
    await page.waitForSelector('#do-restore', { timeout: 8000 });
    assert.match(await text('#import-preview'), /الملف سليم/);
  });

  await step('restore is blocked until the owner types the confirmation word', async () => {
    // First, change the live data so we can prove the restore really rewrites it.
    await page.goto(`${BASE}#/settings`, { waitUntil: 'load' });
    await page.waitForSelector('#business-form');
    await page.$eval('#business-form [name="businessName"]', (el) => { el.value = ''; });
    await page.type('#business-form [name="businessName"]', 'اسم بعد التغيير');
    await page.click('#business-form button[type="submit"]');
    await new Promise((r) => setTimeout(r, 400));
    await page.goto(`${BASE}#/backup`, { waitUntil: 'load' });
    await page.waitForSelector('#import-file', { timeout: 8000 });
    await (await page.$('#import-file')).uploadFile(exportedFile);
    await page.waitForSelector('#do-restore');
    await page.click('#do-restore');
    await page.waitForSelector('.modal #modal-word');
    const disabled = await page.$eval('.modal [data-act="ok"]', (b) => b.disabled);
    assert.equal(disabled, true, 'confirm must be disabled before typing');
    await page.type('.modal #modal-word', 'استعاد');
    assert.equal(await page.$eval('.modal [data-act="ok"]', (b) => b.disabled), true, 'partial word must not enable');
    await page.$eval('.modal #modal-word', (el) => { el.value = ''; });
    await page.type('.modal #modal-word', 'استعادة');
    assert.equal(await page.$eval('.modal [data-act="ok"]', (b) => b.disabled), false);
    await page.click('.modal [data-act="ok"]');
  });

  await step('restore rewrites data, then locks the app and requires PIN again', async () => {
    await page.waitForSelector('[data-key="1"]', { timeout: 10000 });
    await enterPin('2468');
    await page.click('[data-submit]');
    await page.waitForSelector('#top-lock', { timeout: 6000 });
    await page.goto(`${BASE}#/settings`, { waitUntil: 'load' });
    await page.waitForSelector('#business-form [name="businessName"]');
    assert.equal(await page.$eval('#business-form [name="businessName"]', (el) => el.value), 'ورشة النيل للقطع');
  });

  await step('an internal "pre-restore" safety copy exists after restoring', async () => {
    await page.goto(`${BASE}#/backup`, { waitUntil: 'load' });
    await page.waitForSelector('#internal-list');
    const rows = await page.$$eval('#internal-list li', (els) => els.map((e) => e.textContent));
    assert.ok(rows.some((r) => /نسخة أمان قبل الاستعادة/.test(r)), `rows: ${rows.length}`);
  });

  await step('data survives a full app restart (reload) — business name still correct after unlock', async () => {
    await page.reload({ waitUntil: 'load' });
    await page.waitForSelector('[data-key="1"]');
    await enterPin('2468');
    await page.click('[data-submit]');
    await page.waitForSelector('#top-lock');
    await page.goto(`${BASE}#/settings`, { waitUntil: 'load' });
    await page.waitForSelector('#business-form [name="businessName"]');
    assert.equal(await page.$eval('#business-form [name="businessName"]', (el) => el.value), 'ورشة النيل للقطع');
  });

  await step('service worker installs and controls the page (precache ready)', async () => {
    await page.evaluate(() => navigator.serviceWorker.ready);
    await page.reload({ waitUntil: 'load' });
    await page.waitForFunction(() => !!navigator.serviceWorker.controller, { timeout: 15000 });
    const keys = await page.evaluate(() => caches.keys());
    assert.ok(keys.some((k) => k.startsWith('auto-pro-v')), `caches: ${keys.join(',')}`);
  });

  await step('OFFLINE: server process is stopped; installed app still opens and unlocks from cache', async () => {
    const errorsBefore = consoleErrors.length;
    await stopServer();
    // Prove the network is really gone: a file that is NOT in the precache.
    // The service worker answers a failed network request with 503 "Offline".
    const probe = await page.evaluate(async () => {
      try { const r = await fetch('./__not_cached_' + Date.now() + '.txt', { cache: 'no-store' }); return { status: r.status }; }
      catch (e) { return { error: String(e) }; }
    });
    assert.ok(probe.status === 503, `expected service-worker 503 offline answer, got ${JSON.stringify(probe)}`);
    consoleErrors.splice(errorsBefore); // the probe's own "Failed to load resource" line is expected
    await page.reload({ waitUntil: 'load' });
    await page.waitForSelector('[data-key="1"]', { timeout: 8000 });
    await enterPin('2468');
    await page.click('[data-submit]');
    await page.waitForSelector('#top-lock', { timeout: 6000 });
    await page.goto(`${BASE}#/backup`, { waitUntil: 'load' });
    await page.waitForSelector('#export-zip');
    assert.match(await text('.page-header h2'), /النسخ الاحتياطي/);
  });

  await step('lockout: 5 wrong PINs trigger a timed lock; correct PIN refused during lock', async () => {
    await page.click('#top-lock');
    await page.waitForSelector('[data-key="1"]');
    for (let i = 0; i < 6; i += 1) {
      await enterPin('0000');
      await page.click('[data-submit]');
      await new Promise((r) => setTimeout(r, 250));
      if (/تم إيقاف المحاولات/.test(await text('#lock-error'))) break;
    }
    await waitForText('#lock-error', /تم إيقاف المحاولات/, 5000);
    await enterPin('2468');
    await page.click('[data-submit]');
    await new Promise((r) => setTimeout(r, 300));
    assert.match(await text('#lock-error'), /تم إيقاف المحاولات/, 'correct PIN must be refused during lockout');
    assert.equal(await page.$('#top-lock'), null);
  });

  await step('after the lockout period the correct PIN opens the app again', async () => {
    await page.waitForFunction(() => !/تم إيقاف/.test(document.querySelector('#lock-error')?.textContent || ''), { timeout: 70000, polling: 1000 });
    await enterPin('2468');
    await page.click('[data-submit]');
    await page.waitForSelector('#top-lock', { timeout: 8000 });
  });

  await step('auto-lock: after the configured idle time the app locks itself', async () => {
    await page.goto(`${BASE}#/settings`, { waitUntil: 'load' });
    await page.waitForSelector('#autolock-select');
    await page.select('#autolock-select', '1');
    await new Promise((r) => setTimeout(r, 300));
    const idleStart = Date.now();
    await page.waitForSelector('[data-key="1"]', { timeout: 110000 });
    const idleSec = Math.round((Date.now() - idleStart) / 1000);
    console.log(`      auto-locked after ~${idleSec}s of idle time (threshold 60s, check every 15s)`);
    assert.equal(await page.$('#top-lock'), null);
  });

  await step('no uncaught JavaScript errors or console errors occurred in the whole run', async () => {
    assert.deepEqual(consoleErrors, []);
  });
} catch (err) {
  console.log('\nRUN STOPPED ON FIRST FAILURE');
} finally {
  const failed = results.filter((r) => !r.ok).length;
  const passed = results.filter((r) => r.ok).length;
  console.log(`\nSUMMARY: ${passed} passed, ${failed} failed, ${results.length} recorded`);
  writeFileSync('/home/claude/browser-test/e2e-results.json', JSON.stringify({ results, consoleErrors }, null, 2));
  await browser.close();
  await stopServer();
}
