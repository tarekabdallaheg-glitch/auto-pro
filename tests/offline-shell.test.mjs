// Static checks for the offline requirement: nothing may load from the internet at runtime.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync, existsSync } from 'node:fs';
import { join, relative } from 'node:path';

const root = new URL('..', import.meta.url).pathname;

function walk(dir, out = []) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, out);
    else out.push(p);
  }
  return out;
}

const isVendor = (f) => f.includes(`${join('src', 'assets', 'vendor')}`);
const allTextFiles = [...walk(join(root, 'src')), join(root, 'index.html'), join(root, 'service-worker.js'), join(root, 'manifest.json')]
  .filter((f) => /\.(js|css|html|json)$/.test(f));
// Our own code. Vendored libraries are checked separately below, because their licence
// comments and error-message hints contain URLs that are never requested at runtime.
const textFiles = allTextFiles.filter((f) => !isVendor(f));

test('no runtime code references a CDN or any remote http(s) host', () => {
  const offenders = [];
  for (const f of textFiles) {
    const text = readFileSync(f, 'utf8');
    // Allow the W3C/SVG namespace string and the licence/comment mention of Google in text.
    const matches = text.match(/https?:\/\/[^\s'")]+/g) || [];
    for (const m of matches) {
      if (m.includes('www.w3.org/2000/svg')) continue;
      offenders.push(`${relative(root, f)} -> ${m}`);
    }
  }
  assert.deepEqual(offenders, []);
});

test('no Google Fonts, jsDelivr, unpkg, cdnjs, or Firebase/Supabase references', () => {
  const banned = ['fonts.googleapis', 'fonts.gstatic', 'jsdelivr', 'unpkg', 'cdnjs', 'firebase', 'supabase'];
  for (const f of textFiles) {
    const text = readFileSync(f, 'utf8').toLowerCase();
    for (const b of banned) assert.equal(text.includes(b), false, `${b} found in ${relative(root, f)}`);
  }
});

test('index.html loads only local scripts and styles', () => {
  const html = readFileSync(join(root, 'index.html'), 'utf8');
  const srcs = [...html.matchAll(/(?:src|href)="([^"]+)"/g)].map((m) => m[1]);
  for (const s of srcs) {
    assert.ok(!/^https?:/.test(s) && !s.startsWith('//'), `remote asset: ${s}`);
    if (!s.startsWith('#')) assert.ok(existsSync(join(root, s)), `missing local asset: ${s}`);
  }
  assert.match(html, /dir="rtl"/);
  assert.match(html, /lang="ar"/);
});

test('vendored libraries make no network calls (only licence and error-message URLs)', () => {
  for (const f of allTextFiles.filter(isVendor)) {
    const code = readFileSync(f, 'utf8');
    assert.equal(/\bfetch\s*\(|XMLHttpRequest|WebSocket|sendBeacon|importScripts\s*\(/.test(code), false, relative(root, f));
  }
});

test('no network calls in application code (fetch / XMLHttpRequest / WebSocket / sendBeacon)', () => {
  const offenders = [];
  for (const f of textFiles.filter((x) => x.endsWith('.js'))) {
    if (f.endsWith('service-worker.js')) continue; // the SW's fetch handler serves local files only
    const text = readFileSync(f, 'utf8');
    if (/\bfetch\s*\(|XMLHttpRequest|WebSocket|sendBeacon/.test(text)) offenders.push(relative(root, f));
  }
  assert.deepEqual(offenders, []);
});

test('manifest declares standalone display, RTL Arabic, and both required icon sizes', () => {
  const m = JSON.parse(readFileSync(join(root, 'manifest.json'), 'utf8'));
  assert.equal(m.display, 'standalone');
  assert.equal(m.dir, 'rtl');
  assert.equal(m.lang, 'ar');
  const sizes = m.icons.map((i) => i.sizes);
  assert.ok(sizes.includes('192x192') && sizes.includes('512x512'));
  for (const icon of m.icons) assert.ok(existsSync(join(root, icon.src)), icon.src);
});
