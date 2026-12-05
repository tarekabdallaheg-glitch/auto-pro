// Phase 3 wiring guard.
// The phase 3 work lives in new files only; the small edits needed in existing files are
// documented in PHASE3-WIRING.md. These tests make sure the document and the code stay in step.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const read = (rel) => readFileSync(path.join(root, rel), 'utf8');
const doc = read('PHASE3-WIRING.md');

const PHASE3_DIRS = ['phase3', 'shifts', 'treasury', 'expenses', 'vehicles', 'workshop', 'reports'];

function phase3Files() {
  const files = [];
  for (const dir of PHASE3_DIRS) {
    const abs = path.join(root, 'src/modules', dir);
    if (!existsSync(abs)) continue;
    for (const name of readdirSync(abs)) {
      if (name.endsWith('.js')) files.push(`src/modules/${dir}/${name}`);
    }
  }
  files.push('src/modules/customers/customers-service.js');
  files.push('src/modules/suppliers/suppliers-service.js');
  files.push('src/modules/pos/cashier-math.js');
  files.push('tests/phase3.test.mjs');
  return files.sort();
}

test('every phase 3 file exists and is listed in PHASE3-WIRING.md', () => {
  const files = phase3Files();
  assert.ok(files.length >= 20, `expected the phase 3 modules, found ${files.length}`);
  const missing = files.filter((f) => !doc.includes(f));
  assert.deepEqual(missing, [], `not documented in PHASE3-WIRING.md: ${missing.join(', ')}`);
});

test('every phase 3 path mentioned in the wiring document exists', () => {
  const mentioned = [...doc.matchAll(/`(src\/[^`]+\.js|tests\/[^`]+\.mjs)`/g)].map((m) => m[1]);
  const unique = [...new Set(mentioned)];
  assert.ok(unique.length > 10);
  const missing = unique.filter((p) => !existsSync(path.join(root, p)));
  assert.deepEqual(missing, [], `documented but missing on disk: ${missing.join(', ')}`);
});

test('the registry exposes the phase 3 routes and each one has a render function', async () => {
  const { PHASE3_ROUTES, PHASE3_ROUTE_NAMES, isPhase3Route, renderPhase3 } = await import('../src/modules/phase3/registry.js');
  assert.equal(PHASE3_ROUTES.length, 10);
  assert.equal(new Set(PHASE3_ROUTE_NAMES).size, PHASE3_ROUTES.length, 'route names must be unique');
  for (const r of PHASE3_ROUTES) {
    assert.equal(typeof r.route, 'string');
    assert.ok(r.route.length > 0);
    assert.equal(typeof r.title, 'string');
    assert.equal(typeof r.render, 'function', `${r.route} needs a render function`);
    assert.equal(isPhase3Route(r.route), true);
  }
  assert.equal(isPhase3Route('pos'), false);
  assert.equal(typeof renderPhase3, 'function');
  for (const name of ['phase3', 'shifts', 'cashier', 'treasury', 'expenses', 'customers', 'suppliers', 'vehicles', 'work-orders', 'reports']) {
    assert.ok(PHASE3_ROUTE_NAMES.includes(name), `route ${name} is missing`);
  }
});

test('every view module can be imported and exports a render function', async () => {
  const views = {
    'hub-view.js': 'renderPhase3Hub',
    'shifts-view.js': 'renderShifts',
    'cashier-view.js': 'renderCashier',
    'treasury-view.js': 'renderTreasury',
    'expenses-view.js': 'renderExpenses',
    'customers-view.js': 'renderCustomers',
    'suppliers-view.js': 'renderSuppliers',
    'vehicles-view.js': 'renderVehicles',
    'workshop-view.js': 'renderWorkshopOrders',
    'reports-view.js': 'renderReports',
  };
  for (const [file, fn] of Object.entries(views)) {
    const mod = await import(`../src/modules/phase3/${file}`);
    assert.equal(typeof mod[fn], 'function', `${file} must export ${fn}`);
  }
});

test('the four existing files are either all untouched or all wired', () => {
  const files = {
    app: read('src/app.js'),
    more: read('src/modules/more/more-view.js'),
    nav: read('src/components/navigation/bottom-nav.js'),
    sw: read('service-worker.js'),
  };
  const wired = Object.values(files).map((text) => /phase3|PHASE3/.test(text));
  const allWired = wired.every(Boolean);
  assert.ok(allWired || wired.every((v) => !v), 'apply the whole patch or none of it');
  if (allWired) {
    assert.ok(files.app.includes('...PHASE3_ROUTES.map((r) => r.route)'));
    assert.ok(files.app.includes('renderPhase3(content, route, ctx)'));
    assert.ok(files.nav.includes('PHASE3_ROUTE_NAMES'));
    // The cache version is bumped on every shell change, so match its shape, not one value.
    assert.match(files.sw, /CACHE_VERSION = 'auto-pro-v\d+\.\d+\.\d+'/);
  }
});

test('the wiring document explains how to apply the patch', () => {
  assert.ok(doc.includes('phase3-wiring.patch'));
  assert.ok(doc.includes('git apply phase3-wiring.patch'));
  assert.ok(doc.includes('CACHE_VERSION'));
});
