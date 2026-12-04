import { test } from 'node:test';
import assert from 'node:assert/strict';
import './helpers.mjs';
import { hashPin, verifyPin, isValidPin, lockoutDelayMs, remainingLockoutMs, PBKDF2_ITERATIONS } from '../src/core/security.js';

test('isValidPin accepts 4 to 8 digits only', () => {
  for (const ok of ['1234', '12345678', '000000']) assert.equal(isValidPin(ok), true, ok);
  for (const bad of ['123', '123456789', '12a4', '', ' 1234', '1234.']) assert.equal(isValidPin(bad), false, bad);
});

test('hashPin never stores the PIN in plain text and uses PBKDF2-SHA256 with a random salt', async () => {
  const rec = await hashPin('4821');
  assert.equal(rec.algorithm, 'PBKDF2-SHA256');
  assert.equal(rec.iterations, PBKDF2_ITERATIONS);
  assert.ok(!JSON.stringify(rec).includes('4821'), 'PIN must not appear in the record');
  const rec2 = await hashPin('4821');
  assert.notEqual(rec.salt, rec2.salt, 'each hash gets a fresh salt');
  assert.notEqual(rec.hash, rec2.hash);
});

test('verifyPin accepts the correct PIN and rejects wrong ones', async () => {
  const rec = await hashPin('987654');
  assert.equal(await verifyPin('987654', rec), true);
  assert.equal(await verifyPin('987655', rec), false);
  assert.equal(await verifyPin('98765', rec), false);
  assert.equal(await verifyPin('', rec), false);
  assert.equal(await verifyPin('987654', null), false);
  assert.equal(await verifyPin('987654', { ...rec, algorithm: 'MD5' }), false);
});

test('hashPin refuses invalid PINs', async () => {
  await assert.rejects(hashPin('12'), /4 إلى 8/);
  await assert.rejects(hashPin('123456789'), /4 إلى 8/);
});

test('lockout: 5 free attempts, then exponential delay capped at 15 minutes', () => {
  assert.equal(lockoutDelayMs(4), 0);
  assert.equal(lockoutDelayMs(5), 30_000);
  assert.equal(lockoutDelayMs(6), 60_000);
  assert.equal(lockoutDelayMs(7), 120_000);
  assert.equal(lockoutDelayMs(50), 15 * 60_000);
});

test('remainingLockoutMs counts down from the last failure time', () => {
  const failedAt = new Date('2026-12-05T10:00:00Z').toISOString();
  const t0 = new Date('2026-12-05T10:00:00Z').getTime();
  assert.equal(remainingLockoutMs(5, failedAt, t0 + 10_000), 20_000);
  assert.equal(remainingLockoutMs(5, failedAt, t0 + 31_000), 0);
  assert.equal(remainingLockoutMs(2, failedAt, t0), 0);
});
