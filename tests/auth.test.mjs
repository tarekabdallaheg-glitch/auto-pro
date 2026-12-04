import { test } from 'node:test';
import assert from 'node:assert/strict';
import { freshDb, dropDb } from './helpers.mjs';
import { createOwnerAccount, attemptUnlock, changePin, hasOwnerAccount, shouldAutoLock, OWNER_USERNAME } from '../src/modules/auth/auth-service.js';
import { getSetting } from '../src/core/settings.js';

test('no account exists before setup; setup creates exactly one owner', async () => {
  const db = await freshDb();
  try {
    assert.equal(await hasOwnerAccount(db), false);
    await createOwnerAccount(db, '2468', '2468');
    assert.equal(await hasOwnerAccount(db), true);
    await assert.rejects(createOwnerAccount(db, '1357', '1357'), /موجود بالفعل/);
    assert.equal(await db.users.count(), 1);
  } finally {
    await dropDb(db);
  }
});

test('setup rejects mismatched or invalid PINs and stores nothing', async () => {
  const db = await freshDb();
  try {
    await assert.rejects(createOwnerAccount(db, '2468', '2469'), /غير متطابقين/);
    await assert.rejects(createOwnerAccount(db, '12', '12'), /4 إلى 8/);
    assert.equal(await db.users.count(), 0);
  } finally {
    await dropDb(db);
  }
});

test('the stored PIN record is a hash, not the PIN', async () => {
  const db = await freshDb();
  try {
    await createOwnerAccount(db, '555555', '555555');
    const user = await db.users.where('username').equals(OWNER_USERNAME).first();
    assert.ok(!JSON.stringify(user).includes('555555'));
    assert.equal(user.pin.algorithm, 'PBKDF2-SHA256');
  } finally {
    await dropDb(db);
  }
});

test('correct PIN unlocks and resets failure counter', async () => {
  const db = await freshDb();
  try {
    await createOwnerAccount(db, '1111', '1111');
    assert.equal((await attemptUnlock(db, '0000')).ok, false);
    assert.equal(await getSetting(db, 'failedPinAttempts'), 1);
    assert.deepEqual(await attemptUnlock(db, '1111'), { ok: true });
    assert.equal(await getSetting(db, 'failedPinAttempts'), 0);
  } finally {
    await dropDb(db);
  }
});

test('after 5 wrong PINs the app locks out for 30 seconds and logs every failure', async () => {
  const db = await freshDb();
  try {
    await createOwnerAccount(db, '1111', '1111');
    let t = Date.now();
    let last;
    for (let i = 1; i <= 5; i += 1) {
      last = await attemptUnlock(db, '9999', t);
      assert.equal(last.reason, 'wrong-pin');
      t += 1000;
    }
    assert.equal(last.attemptsLeft, 0);
    assert.equal(last.retryInMs, 30_000);

    const blocked = await attemptUnlock(db, '1111', t);
    assert.equal(blocked.reason, 'locked', 'even the correct PIN is refused during lockout');
    assert.ok(blocked.retryInMs > 0);

    const afterWait = await attemptUnlock(db, '1111', t + 31_000);
    assert.equal(afterWait.ok, true);
    assert.equal(await db.auditLogs.where('action').equals('auth.failed_pin').count(), 5);
  } finally {
    await dropDb(db);
  }
});

test('lockout survives an app restart because the counter lives in the database', async () => {
  const { createAppDatabase } = await import('../src/core/database.js');
  const name = `AuthPersist_${Date.now()}`;
  let db = createAppDatabase(name);
  await db.open();
  await createOwnerAccount(db, '1111', '1111');
  const t = Date.now();
  for (let i = 0; i < 5; i += 1) await attemptUnlock(db, '0000', t);
  db.close();

  db = createAppDatabase(name);
  await db.open();
  try {
    const r = await attemptUnlock(db, '1111', t + 1000);
    assert.equal(r.reason, 'locked');
  } finally {
    await dropDb(db);
  }
});

test('changePin requires the current PIN and a new different PIN', async () => {
  const db = await freshDb();
  try {
    await createOwnerAccount(db, '1111', '1111');
    await assert.rejects(changePin(db, '0000', '2222', '2222'), /الحالي غير صحيح/);
    await assert.rejects(changePin(db, '1111', '2222', '2223'), /غير متطابقين/);
    await assert.rejects(changePin(db, '1111', '1111', '1111'), /يختلف/);
    await changePin(db, '1111', '3333', '3333');
    assert.equal((await attemptUnlock(db, '1111')).reason, 'wrong-pin');
    assert.equal((await attemptUnlock(db, '3333')).ok, true);
  } finally {
    await dropDb(db);
  }
});

test('auto-lock triggers only after the idle timeout and never when disabled', () => {
  const t0 = 1_000_000_000_000;
  assert.equal(shouldAutoLock({ unlocked: true, lastActivityAt: t0, autoLockMinutes: 5, now: t0 + 4 * 60_000 }), false);
  assert.equal(shouldAutoLock({ unlocked: true, lastActivityAt: t0, autoLockMinutes: 5, now: t0 + 5 * 60_000 }), true);
  assert.equal(shouldAutoLock({ unlocked: true, lastActivityAt: t0, autoLockMinutes: 0, now: t0 + 99 * 60_000 }), false);
  assert.equal(shouldAutoLock({ unlocked: false, lastActivityAt: t0, autoLockMinutes: 1, now: t0 + 99 * 60_000 }), false);
});
