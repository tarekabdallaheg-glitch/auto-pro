// Phase 2 browser test: product -> purchase -> cash sale -> credit sale -> hold/resume -> partial return -> cancel -> dashboard.
import chromium from '@sparticuz/chromium';
import puppeteer from 'puppeteer-core';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { writeFileSync } from 'node:fs';

const ROOT = '/home/claude/auto-pro';
const BASE = 'http://127.0.0.1:8765/index.html';
let server = null;
async function startServer() {
  server = spawn('python3', ['-m', 'http.server', '8765', '--bind', '127.0.0.1', '--directory', ROOT], { stdio: 'ignore' });
  for (let i = 0; i < 50; i += 1) {
    try { const r = await fetch(BASE); if (r.ok) return; } catch {}
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error('server did not start');
}
async function stopServer() { if (server) { server.kill('SIGTERM'); server = null; } }

const results = [];
const step = async (name, fn) => {
  const t0 = Date.now();
  try { await fn(); results.push({ name, ok: true }); console.log(`PASS  ${name}  (${Date.now() - t0} ms)`); }
  catch (err) { results.push({ name, ok: false, error: err.message }); console.log(`FAIL  ${name}\n      ${err.message.split('\n')[0]}`); throw err; }
};

await startServer();
const browser = await puppeteer.launch({
  executablePath: await chromium.executablePath(),
  args: [...chromium.args, '--no-sandbox'],
  headless: true,
  defaultViewport: { width: 390, height: 844, deviceScaleFactor: 2, isMobile: true, hasTouch: true },
});
const page = await browser.newPage();
const cdpDl = await page.createCDPSession();
await cdpDl.send('Page.setDownloadBehavior', { behavior: 'allow', downloadPath: '/home/claude/browser-test/dl2' });
const consoleErrors = [];
page.on('pageerror', (e) => consoleErrors.push(`pageerror: ${e.message}`));
page.on('console', (m) => { if (m.type() === 'error') consoleErrors.push(`console: ${m.text()}`); });

const openDetailsOf = (sel) => page.$eval(sel, (el) => { el.closest('details') && (el.closest('details').open = true); });
const tap = async (sel) => { await page.$eval(sel, (el) => el.scrollIntoView({ block: 'center' })); await page.click(sel); };
const openInvoice = async (serial) => {
  await page.evaluate((sr) => [...document.querySelectorAll('[data-open]')].find((b) => b.textContent.includes(sr)).click(), serial);
  await page.waitForFunction((sr) => document.querySelector('#inv-detail h3')?.textContent.includes(sr), { timeout: 6000 }, serial);
};
const enterPin = async (pin) => { for (const ch of pin) await tap(`button[data-key="${ch}"]`); };
const text = (sel) => page.$eval(sel, (el) => el.textContent.trim());
const allText = (sel) => page.$$eval(sel, (els) => els.map((e) => e.textContent.trim()));
const setInput = (sel, value) => page.$eval(sel, (el, v) => {
  el.value = v;
  el.dispatchEvent(new Event('input', { bubbles: true }));
  el.dispatchEvent(new Event('change', { bubbles: true }));
}, value);
const waitForText = (sel, re, timeout = 6000) => page.waitForFunction(
  (s, src) => new RegExp(src).test(document.querySelector(s)?.textContent || ''), { timeout }, sel, re.source);
const toastHas = (re) => page.waitForFunction(
  (src) => [...document.querySelectorAll('.toast')].some((t) => new RegExp(src).test(t.textContent)), { timeout: 6000 }, re.source);
const go = async (hash) => {
  await page.evaluate((h) => { location.hash = `#/${h}`; }, hash);
  await page.waitForFunction((h) => location.hash === `#/${h}`, {}, hash);
  await page.waitForFunction((h) => document.querySelector('.bottom-nav') && (document.querySelector('#content')?.dataset.route === h || document.querySelector('#content .page-header')), {}, hash);
  await new Promise((r) => setTimeout(r, 400));
};

try {
  await step('setup owner PIN and open the app', async () => {
    await page.goto(BASE, { waitUntil: 'load' });
    await page.waitForSelector('[data-key="1"]', { timeout: 8000 });
    await enterPin('2468'); await tap('[data-submit]');
    await page.waitForSelector('[data-key="2"]', { timeout: 8000 });
    await enterPin('2468'); await tap('[data-submit]');
    await page.waitForSelector('#top-lock', { timeout: 8000 });
  });

  await step('inventory: create product "فلتر زيت" at 20.00 EGP with minimum 3', async () => {
    await go('inventory');
    await tap('#inv-new');
    await page.waitForSelector('#inv-form [name="name"]');
    await setInput('#inv-form [name="name"]', 'فلتر زيت');
    await setInput('#inv-form [name="price"]', '20.00');
    await setInput('#inv-form [name="minStock"]', '3');
    await setInput('#inv-form [name="partNumber"]', 'OF-123');
    await tap('#inv-form button[type="submit"]');
    await toastHas(/تمت إضافة الصنف/);
    await waitForText('#inv-list', /فلتر زيت/);
    assert.match((await allText('#inv-list')).join(' '), /PRD-00001/);
  });

  await step('purchases: supplier created inline; purchase of 10 units at 10.00 with 100.00 paid', async () => {
    await go('purchases');
    await page.waitForSelector('#pu-sup-name');
    await openDetailsOf('#pu-sup-name');
    await setInput('#pu-sup-name', 'مورد الجيزة');
    await tap('#pu-sup-save');
    await toastHas(/تم إضافة المورد/);
    await page.waitForSelector('#pu-search');
    await setInput('#pu-search', 'فلتر');
    await page.waitForSelector('#pu-results [data-add]', { timeout: 6000 });
    await tap('#pu-results [data-add]');
    await page.waitForSelector('[data-cost="0"]');
    await setInput('[data-qty="0"]', '10');
    await setInput('[data-cost="0"]', '10.00');
    await setInput('#pu-paid', '100.00');
    await tap('#pu-post');
    await toastHas(/PUR-000001/);
    await waitForText('#pu-history', /PUR-000001/);
  });

  await step('POS: cash sale of 2 units (40.00) issues INV-000001 and deducts stock', async () => {
    await go('pos');
    await page.waitForSelector('#pos-search');
    await setInput('#pos-search', 'فلتر');
    await page.waitForSelector('#pos-results [data-add]', { timeout: 6000 });
    await tap('#pos-results [data-add]');
    await new Promise((r) => setTimeout(r, 600));
    await page.waitForSelector('[data-qty="1"][data-i="0"]');
    await tap('[data-qty="1"][data-i="0"]');
    await setInput('[data-pay="cash"]', '40.00');
    await tap('#pos-post');
    await page.waitForSelector('#pos-after .banner-ok', { timeout: 8000 });
    await toastHas(/INV-000001/);
    assert.equal(await page.$$eval('#pos-after [data-out]', (b) => b.length), 4, 'PDF, share, Bluetooth 80mm and 58mm');
  });

  await step('POS: hold a cart, then resume it from the held list', async () => {
    await page.waitForSelector('#pos-search');
    await setInput('#pos-search', 'فلتر');
    await page.waitForSelector('#pos-results [data-add]', { timeout: 6000 });
    await tap('#pos-results [data-add]');
    await tap('#pos-hold');
    await toastHas(/تم تعليق/);
    assert.equal((await allText('#pos-cart')).length, 1);
    await tap('#pos-resume-toggle');
    await page.waitForSelector('#pos-held [data-resume]');
    await tap('#pos-held [data-resume]');
    await toastHas(/استرجاع/);
    await page.waitForSelector('[data-qty="1"][data-i="0"]');
    assert.match((await allText('#pos-cart')).join(' '), /فلتر زيت/);
    // clear the resumed cart so the next sale starts clean
    await tap('[data-rm="0"]');
  });

  await step('POS: credit sale to a new customer leaves 20.00 owed', async () => {
    await go('pos');
    await page.waitForSelector('#new-cust-save');
    await openDetailsOf('#new-cust-name');
    await setInput('#new-cust-name', 'علي حسن');
    await setInput('#new-cust-phone', '0100000000');
    await tap('#new-cust-save');
    await toastHas(/تم إضافة العميل/);
    await page.waitForSelector('#pos-search');
    await setInput('#pos-search', 'فلتر');
    await page.waitForSelector('#pos-results [data-add]', { timeout: 6000 });
    await tap('#pos-results [data-add]');
    await page.waitForSelector('[data-qty="1"][data-i="0"]');
    await tap('#pos-post');
    await page.waitForSelector('#pos-after .banner-ok', { timeout: 8000 });
    await toastHas(/INV-000002/);
  });

  await step('invoices: partial return of 1 unit refunds 20.00 in cash and restores stock', async () => {
    await go('invoices');
    await page.waitForSelector('[data-open]', { timeout: 6000 });
    await openInvoice('INV-000001');
    await page.waitForSelector('#inv-detail [data-ret]');
    await setInput('#inv-detail [data-ret]', '1');
    await setInput('#ret-reason', 'عيب في الصنف');
    await tap('#ret-go');
    await toastHas(/تم المرتجع/);
    await waitForText('#inv-detail', /مرتجع 1/);
  });

  await step('invoices: cancelling needs a reason; cancel asks to confirm, then reverses everything', async () => {
    await openInvoice('INV-000001');
    await tap('#cancel-go');
    await toastHas(/اكتب سبب الإلغاء/);
    await setInput('#cancel-reason', 'العميل ألغى');
    await tap('#cancel-go');
    await page.waitForSelector('.modal [data-act="ok"]');
    await tap('.modal [data-act="ok"]');
    await toastHas(/تم إلغاء الفاتورة/);
    await waitForText('#inv-detail', /ملغاة/);
  });

  await step('inventory shows the right stock after every movement (10 - 2 + 1 - 1 + 1 = 9)', async () => {
    await go('inventory');
    await new Promise((r) => setTimeout(r, 500));
    await waitForText('#inv-list', /مخزون 9/);
  });

  await step('dashboard: sales today 20.00 (cancelled invoice excluded), receivables 20.00, cash -100.00', async () => {
    await go('dashboard');
    await page.waitForSelector('.metric-grid .metric-value');
    await page.waitForFunction(() => document.querySelectorAll('.metric-value').length === 9);
    const v = await allText('.metric-value');
    const label = await allText('.metric-label');
    const get = (name) => v[label.indexOf(name)];
    assert.equal(get('مبيعات اليوم'), '20.00 ج.م', `sales today was ${get('مبيعات اليوم')}`);
    assert.equal(get('مديونيات العملاء'), '20.00 ج.م', `receivables ${get('مديونيات العملاء')}`);
    assert.equal(get('رصيد الخزينة'), '-100.00 ج.م', `cash ${get('رصيد الخزينة')}`);
  });

  await step('invoice output: PDF downloads a real PDF file; Bluetooth reports clearly when unsupported', async () => {
    await go('invoices');
    await page.waitForSelector('[data-open]', { timeout: 6000 });
    await openInvoice('INV-000001');
    await tap('[data-out="pdf"]');
    let pdf;
    for (let i = 0; i < 60 && !pdf; i += 1) {
      await new Promise((r) => setTimeout(r, 250));
      pdf = (await import('node:fs')).readdirSync('/home/claude/browser-test/dl2').find((f) => f.endsWith('.pdf'));
    }
    assert.ok(pdf, 'no PDF was downloaded');
    assert.match(pdf, /^INV-000001\.pdf$/);
    const head = (await import('node:fs')).readFileSync('/home/claude/browser-test/dl2/' + pdf).subarray(0, 8).toString('latin1');
    assert.ok(head.startsWith('%PDF-1.4'), `header was ${head}`);
    await tap('[data-out="bt80"]');
    await waitForText('#out-status', /Bluetooth|المتصفح|لا يدعم/, 6000);
  });

  await step('no uncaught errors (the only expected console line is none)', async () => {
    assert.deepEqual(consoleErrors, []);
  });
} catch (err) {
  console.log('\nRUN STOPPED ON FIRST FAILURE');
} finally {
  const ok = results.filter((r) => r.ok).length;
  console.log(`\nSUMMARY: ${ok} passed, ${results.length - ok} failed`);
  writeFileSync('/home/claude/browser-test/e2e-phase2-results.json', JSON.stringify({ results, consoleErrors }, null, 2));
  await browser.close();
  await stopServer();
}
