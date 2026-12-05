// Screen tests: the real phase 3 screens, rendered in a real headless Chrome against a seeded
// database. No browser library is needed: the test speaks to Chrome's DevTools protocol over the
// WebSocket that ships with Node. When no Chrome is installed the suite skips with a clear message
// (set CHROME_PATH to point at one).
import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFile, mkdtemp, rm } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));

const CHROME_CANDIDATES = [
  process.env.CHROME_PATH,
  '/usr/bin/google-chrome',
  '/usr/bin/google-chrome-stable',
  '/usr/bin/chromium',
  '/usr/bin/chromium-browser',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
].filter(Boolean);
const CHROME = CHROME_CANDIDATES.find((p) => existsSync(p));
const skip = CHROME ? false : 'no Chrome found; set CHROME_PATH to run the screen tests';

const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8', '.png': 'image/png', '.woff2': 'font/woff2',
  '.svg': 'image/svg+xml',
};

function startServer() {
  const server = createServer(async (req, res) => {
    try {
      const url = new URL(req.url, 'http://127.0.0.1');
      const file = path.join(ROOT, decodeURIComponent(url.pathname));
      if (!file.startsWith(ROOT)) { res.writeHead(403).end(); return; }
      const body = await readFile(file);
      res.writeHead(200, { 'content-type': TYPES[path.extname(file)] || 'application/octet-stream' });
      res.end(body);
    } catch {
      res.writeHead(404, { 'content-type': 'text/plain' }).end('not found');
    }
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server)));
}

async function launchChrome() {
  const profile = await mkdtemp(path.join(tmpdir(), 'auto-pro-screens-'));
  const proc = spawn(CHROME, [
    '--headless=new', '--disable-gpu', '--no-sandbox', '--disable-dev-shm-usage',
    '--disable-extensions', '--no-first-run', '--remote-debugging-port=0',
    `--user-data-dir=${profile}`, 'about:blank',
  ], { stdio: 'ignore' });
  const portFile = path.join(profile, 'DevToolsActivePort');
  let port = null;
  for (let i = 0; i < 100 && !port; i += 1) {
    await new Promise((r) => setTimeout(r, 150));
    if (!existsSync(portFile)) continue;
    const text = await readFile(portFile, 'utf8').catch(() => '');
    const first = text.split('\n')[0].trim();
    if (first) port = Number(first);
  }
  if (!port) throw new Error('Chrome did not open a debugging port');
  return { proc, profile, port };
}

async function connect(port) {
  const json = async (p, method = 'GET') => (await fetch(`http://127.0.0.1:${port}${p}`, { method })).json();
  let target = null;
  for (let i = 0; i < 40 && !target; i += 1) {
    const list = await json('/json/list').catch(() => []);
    target = list.find((t) => t.type === 'page');
    if (!target) await new Promise((r) => setTimeout(r, 150));
  }
  if (!target) throw new Error('no page target in Chrome');
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = reject; });
  let id = 0;
  const pending = new Map();
  ws.onmessage = (event) => {
    const message = JSON.parse(event.data);
    if (message.id && pending.has(message.id)) {
      const { resolve, reject } = pending.get(message.id);
      pending.delete(message.id);
      if (message.error) reject(new Error(JSON.stringify(message.error)));
      else resolve(message.result);
    }
  };
  const send = (method, params = {}) => new Promise((resolve, reject) => {
    const messageId = (id += 1);
    pending.set(messageId, { resolve, reject });
    ws.send(JSON.stringify({ id: messageId, method, params }));
  });
  await send('Page.enable');
  await send('Runtime.enable');
  await send('Emulation.setDeviceMetricsOverride', { width: 430, height: 900, deviceScaleFactor: 1, mobile: true });

  const evaluate = async (expression) => {
    const result = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
    if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description || 'page error');
    return result.result ? result.result.value : undefined;
  };
  const waitFor = async (expression, timeoutMs = 12000) => {
    const started = Date.now();
    while (Date.now() - started < timeoutMs) {
      try { if (await evaluate(expression)) return true; } catch { /* navigation in flight */ }
      await new Promise((r) => setTimeout(r, 120));
    }
    return false;
  };
  const open = async (base, route) => {
    await send('Page.navigate', { url: `${base}/tests/screens/harness.html?route=${route}` });
    const ready = await waitFor("document.body.dataset.ready === '1' || document.title === 'error'");
    const error = await evaluate("(document.getElementById('harness-error')||{}).textContent || ''");
    assert.equal(error, '', `${route} threw while rendering:\n${error}`);
    assert.ok(ready, `${route} never finished rendering`);
    return {
      text: () => evaluate("(document.getElementById('app')||{}).innerText || ''"),
      has: async (needle) => (await evaluate("(document.getElementById('app')||{}).innerText || ''")).includes(needle),
      click: (selector) => evaluate(`(() => { const el = document.querySelector(${JSON.stringify(selector)}); if (!el) return false; el.click(); return true; })()`),
      type: (selector, value) => evaluate(`(() => {
        const el = document.querySelector(${JSON.stringify(selector)});
        if (!el) return false;
        const setter = Object.getOwnPropertyDescriptor(el.constructor.prototype, 'value').set;
        setter.call(el, ${JSON.stringify(value)});
        el.dispatchEvent(new Event('input', { bubbles: true }));
        el.dispatchEvent(new Event('change', { bubbles: true }));
        return true;
      })()`),
      waitFor,
      evaluate,
    };
  };
  return { open, evaluate, close: () => ws.close() };
}

const ROUTES = [
  ['phase3', 'وحدات المرحلة الثالثة'],
  ['shifts', 'الورديات'],
  ['cashier', 'كاشير سريع'],
  ['treasury', 'الخزينة'],
  ['expenses', 'المصروفات'],
  ['customers', 'العملاء والحسابات'],
  ['suppliers', 'الموردون'],
  ['vehicles', 'السيارات'],
  ['work-orders', 'أوامر الشغل'],
  ['reports', 'التقارير'],
];

test('phase 3 screens and the cashier', { skip, timeout: 180000 }, async (t) => {
  const server = await startServer();
  const base = `http://127.0.0.1:${server.address().port}`;
  const chrome = await launchChrome();
  const page = await connect(chrome.port);
  t.after(async () => {
    page.close();
    chrome.proc.kill('SIGKILL');
    await rm(chrome.profile, { recursive: true, force: true }).catch(() => {});
    await new Promise((r) => server.close(r));
  });

  await t.test('every screen renders its own heading and throws nothing', async () => {
    for (const [route, heading] of ROUTES) {
      const screen = await page.open(base, route);
      const text = await screen.text();
      assert.ok(text.includes(heading), `${route} should show "${heading}"`);
      assert.ok(text.length > 80, `${route} rendered almost nothing`);
    }
  });

  await t.test('shifts: the drawer total is opening cash + cash in - expenses', async () => {
    const screen = await page.open(base, 'shifts');
    const text = await screen.text();
    assert.ok(text.includes('SHF-00001'), 'the open shift is shown');
    // 500.00 opening + 525.00 cash sales - 150.00 expense
    assert.ok(text.includes('875.00'), `expected the 875.00 expected-cash figure, got:\n${text.slice(0, 400)}`);
  });

  await t.test('reports: revenue, gross profit and net profit add up', async () => {
    const screen = await page.open(base, 'reports');
    const text = await screen.text();
    // sales 1150.00 + workshop 1030.00 = 2180.00; gross 910.00; expenses 150.00; net 760.00
    assert.ok(text.includes('2,180.00'), 'revenue');
    assert.ok(text.includes('910.00'), 'gross profit');
    assert.ok(text.includes('760.00'), 'net profit');
  });

  await t.test('customers: opening a customer shows the statement and the debt', async () => {
    const screen = await page.open(base, 'customers');
    assert.ok(await screen.click('[data-cus]'), 'the customer list has rows');
    await screen.waitFor("document.querySelector('#cus-detail') && document.querySelector('#cus-detail').innerText.includes('تحصيل مبلغ')");
    const detail = await screen.evaluate("document.querySelector('#cus-detail').innerText");
    assert.ok(detail.includes('أحمد سيد'));
    assert.ok(detail.includes('INV-000001'), 'the invoice appears in the statement');
    assert.ok(detail.includes('175.00'), 'the outstanding balance appears');
  });

  await t.test('work orders: the order shows its parts, labour and total', async () => {
    const screen = await page.open(base, 'work-orders');
    await screen.evaluate("[...document.querySelectorAll('[data-wo]')].find((x) => x.textContent.includes('WO-000001')).click()");
    await screen.waitFor("document.querySelector('#wo-detail') && document.querySelector('#wo-detail').innerText.includes('القطع')");
    const detail = await screen.evaluate("document.querySelector('#wo-detail').innerText");
    assert.ok(detail.includes('تيل فرامل أمامي'), 'part line');
    assert.ok(detail.includes('تغيير تيل فرامل'), 'labour line');
    assert.ok(detail.includes('1,030.00'), 'the closed order total');
  });

  await t.test('cashier: product, 10% invoice discount and the change from 500', async () => {
    const screen = await page.open(base, 'cashier');
    await screen.type('#qc-search', 'فلتر');
    await screen.waitFor("!!document.querySelector('#qc-results [data-add]')");
    await screen.click('#qc-results [data-add]');
    await screen.waitFor("(document.querySelector('#qc-cart')||{}).innerText.includes('فلتر زيت')");
    await screen.type('#qc-discount-value', '10');
    await screen.type('[data-pay="cash"]', '500');
    await screen.waitFor("(document.querySelector('#qc-totals')||{}).innerText.includes('275.00')");
    const totals = await screen.evaluate("document.querySelector('#qc-totals').innerText");
    assert.ok(totals.includes('225.00'), `total after 10% off 250.00 should be 225.00:\n${totals}`);
    assert.ok(totals.includes('275.00'), `change from 500.00 should be 275.00:\n${totals}`);
  });

  await t.test('pos: searching, adding a product and reading the total', async () => {
    const screen = await page.open(base, 'pos');
    assert.ok(await screen.has('الكاشير'), 'the cashier screen renders');
    await screen.type('#pos-search', 'FLT-001');
    await screen.waitFor("document.querySelectorAll('#pos-grid [data-add]').length === 1");
    await screen.click('#pos-grid [data-add]');
    await screen.waitFor("(document.querySelector('#pos-cart')||{}).innerText.includes('250.00')");
    const cart = await screen.evaluate("document.querySelector('#pos-cart').innerText");
    assert.ok(cart.includes('فلتر زيت تويوتا'), `the product line:\n${cart}`);
    assert.ok(cart.includes('متاح 8'), `stock on hand should be 8:\n${cart}`);
    const totals = await screen.evaluate("document.querySelector('#pos-totals').innerText");
    assert.ok(totals.includes('250.00'), `one filter at 250.00:\n${totals}`);
  });

  await t.test('pos: the tile grid shows every product and the chips filter it by category', async () => {
    const screen = await page.open(base, 'pos');
    await screen.waitFor("document.querySelectorAll('#pos-grid [data-add]').length === 9");
    const chips = await screen.evaluate("[...document.querySelectorAll('#pos-cats [data-cat]')].map((b) => b.dataset.cat)");
    assert.deepEqual([...chips].sort(), ['all', 'cat1', 'cat2', 'cat3', 'cat4', 'cat5', 'cat6'], 'الكل plus one chip per category');
    await screen.click('[data-cat="cat2"]');
    await screen.waitFor("document.querySelectorAll('#pos-grid [data-add]').length === 1");
    const grid = await screen.evaluate("document.querySelector('#pos-grid').innerText");
    assert.ok(grid.includes('زيت موتور 5W30'), `the oils chip keeps only the oil:\n${grid}`);
    assert.ok(!grid.includes('فلتر زيت تويوتا'), `and drops the rest:\n${grid}`);
  });

  await t.test('pos: a resumed held cart shows live stock, not the zero it was stored with', async () => {
    const screen = await page.open(base, 'pos');
    await screen.type('#pos-search', 'FLT-001');
    await screen.waitFor("document.querySelectorAll('#pos-grid [data-add]').length === 1");
    await screen.click('#pos-grid [data-add]');
    await screen.waitFor("(document.querySelector('#pos-cart')||{}).innerText.includes('متاح 8')");
    await screen.click('#pos-hold');
    await screen.waitFor("!document.querySelector('#pos-cart').innerText.includes('فلتر')");
    // the stock drops while the cart sits on hold: 8 on hand become 3
    await screen.evaluate(`(async () => {
      const row = await window.__db.stock.where('productId').equals('p1').first();
      await window.__db.stock.put({ ...row, quantity: 3 });
      return true;
    })()`);
    await screen.click('#pos-resume-toggle');
    await screen.waitFor("!!document.querySelector('#pos-held [data-resume]')");
    await screen.click('#pos-held [data-resume]');
    await screen.waitFor("(document.querySelector('#pos-cart')||{}).innerText.includes('فلتر')");
    await screen.waitFor("(document.querySelector('#pos-cart')||{}).innerText.includes('متاح 3')");
    const cart = await screen.evaluate("document.querySelector('#pos-cart').innerText");
    assert.ok(cart.includes('متاح 3'), `the resumed line should show the live 3 on hand:\n${cart}`);
    assert.ok(!cart.includes('متاح 0'), `and never the stored zero:\n${cart}`);
    const heldClosed = await screen.waitFor("getComputedStyle(document.querySelector('#pos-held')).display === 'none'", 4000);
    assert.ok(heldClosed, 'the held-invoice list closes itself after the resume');
  });

  await t.test('pos: one payment field at a time, quick amounts, and the change on cash', async () => {
    const screen = await page.open(base, 'pos');
    await screen.waitFor("document.querySelectorAll('#pos-grid [data-add]').length === 9");
    await screen.click('#pos-grid [data-add]');
    await screen.waitFor("document.querySelectorAll('#pos-cart .pos-cart-row').length === 1");
    const openFields = () => screen.evaluate("[...document.querySelectorAll('[data-field-of]')].filter((f) => !f.hidden).map((f) => f.dataset.fieldOf)");
    const totalsText = () => screen.evaluate("document.querySelector('#pos-totals').innerText");
    // cash is the default and it is the only amount field on screen
    await screen.waitFor("!document.querySelector('[data-field-of=\"cash\"]').hidden");
    assert.deepEqual(await openFields(), ['cash'], 'only the cash field is open at first');
    // the first tap on a method puts the whole bill on it, the common case
    await screen.click('[data-method="card"]');
    await screen.waitFor("document.querySelector('[data-pay=\"card\"]').value !== ''");
    assert.deepEqual(await openFields(), ['card'], 'the card field replaces the cash field');
    const cardFilled = await screen.evaluate("document.querySelector('[data-pay=\"card\"]').value");
    const bill = Number(cardFilled);
    assert.ok(bill > 0, `the card field should start at the bill, got ${cardFilled}`);
    assert.ok((await totalsText()).includes('المبلغ مضبوط'), 'the whole bill on one method reads as settled');
    // the quick buttons add up from what the field holds, and the method button shows the amount
    await screen.click('[data-quick="clear"]');
    await screen.waitFor("document.querySelector('[data-pay=\"card\"]').value === ''");
    await screen.click('[data-quick="200"]');
    await screen.click('[data-quick="200"]');
    const twoTaps = await screen.evaluate("document.querySelector('[data-pay=\"card\"]').value");
    assert.equal(twoTaps, '400.00', `two +200 taps should read 400.00, got ${twoTaps}`);
    const cardChip = await screen.evaluate("document.querySelector('[data-amount-of=\"card\"]').textContent");
    assert.ok(cardChip.includes('400.00'), `the card button carries its amount: ${cardChip}`);
    // a second method picks up only what is still unpaid
    await screen.click('[data-method="cash"]');
    await screen.waitFor("document.querySelector('[data-pay=\"cash\"]').value !== ''");
    const cashFilled = await screen.evaluate("document.querySelector('[data-pay=\"cash\"]').value");
    assert.equal(Number(cashFilled), bill - 400, `cash should fill the ${bill - 400} the card left`);
    assert.ok((await totalsText()).includes('المبلغ مضبوط'), 'the two methods together cover the bill');
    // clear the card again, then overpay the cash: the change the cashier hands back shows
    await screen.click('[data-method="card"]');
    await screen.click('[data-quick="clear"]');
    await screen.waitFor("document.querySelector('[data-pay=\"card\"]').value === ''");
    await screen.click('[data-method="cash"]');
    await screen.type('[data-pay="cash"]', (bill + 200).toFixed(2));
    await screen.waitFor("(document.querySelector('#pos-totals')||{}).innerText.includes('الباقي للعميل')");
    const totals = await totalsText();
    assert.ok(totals.includes('المدفوع'), `the paid line:\n${totals}`);
    assert.ok(totals.includes('200.00'), `paying ${bill + 200} against ${bill} leaves 200.00:\n${totals}`);
  });

  await t.test('invoice: the printed page carries the brand mark and the right figures', async () => {
    const screen = await page.open(base, 'invoice-a4');
    const inner = await screen.evaluate("document.querySelector('#invoice-frame').contentDocument.body.innerText");
    assert.ok(inner.includes('AUTO PRO'), 'the shop name');
    assert.ok(inner.includes('INV-000001'), 'the invoice number');
    assert.ok(inner.includes('700.00'), `the net total:\n${inner.slice(0, 300)}`);
    const marks = await screen.evaluate("document.querySelectorAll('#invoice-frame').length");
    assert.equal(marks, 1, 'the invoice renders in its own paper frame');
    const svg = await screen.evaluate("document.querySelector('#invoice-frame').contentDocument.querySelectorAll('svg.brand-svg').length");
    assert.equal(svg, 1, 'one brand mark on the page');
  });
});
