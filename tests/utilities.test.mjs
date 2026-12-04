import { test } from 'node:test';
import assert from 'node:assert/strict';
import './helpers.mjs';
import { parseEgpToPiastres, formatMoney, escapeHtml, uuid, friendlyErrorMessage } from '../src/core/utilities.js';

test('parseEgpToPiastres converts EGP text to integer piastres without float drift', () => {
  assert.equal(parseEgpToPiastres('12.5'), 1250);
  assert.equal(parseEgpToPiastres('0.1'), 10);
  assert.equal(parseEgpToPiastres('0.3'), 30);
  assert.equal(parseEgpToPiastres('1234'), 123400);
  assert.equal(parseEgpToPiastres('10,75'), 1075);
});

test('parseEgpToPiastres rejects invalid input', () => {
  for (const bad of ['', 'abc', '-5', '1.234', '1..2', '12.', '.5']) {
    assert.equal(parseEgpToPiastres(bad), null, `should reject "${bad}"`);
  }
});

test('formatMoney renders piastres with grouping and two decimals', () => {
  assert.equal(formatMoney(0), '0.00 ج.م');
  assert.equal(formatMoney(5), '0.05 ج.م');
  assert.equal(formatMoney(125050), '1,250.50 ج.م');
  assert.equal(formatMoney(-1999), '-19.99 ج.م');
  assert.equal(formatMoney(undefined), '0.00 ج.م');
});

test('escapeHtml neutralises markup characters', () => {
  assert.equal(escapeHtml('<img src=x onerror="a">'), '&lt;img src=x onerror=&quot;a&quot;&gt;');
  assert.equal(escapeHtml("O'Neil & Co"), 'O&#39;Neil &amp; Co');
});

test('uuid returns v4-shaped unique identifiers', () => {
  const a = uuid();
  const b = uuid();
  assert.notEqual(a, b);
  assert.match(a, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
});

test('friendlyErrorMessage explains storage-full in Arabic', () => {
  const err = Object.assign(new Error('x'), { name: 'QuotaExceededError' });
  assert.match(friendlyErrorMessage(err), /ممتلئة/);
});
