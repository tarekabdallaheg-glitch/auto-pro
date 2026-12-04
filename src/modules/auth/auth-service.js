// AUTO PRO - authentication logic (no DOM here).
// One owner account only. Login is entirely local; no network is ever used.

import { hashPin, verifyPin, isValidPin, lockoutDelayMs, remainingLockoutMs, FREE_FAILED_ATTEMPTS } from '../../core/security.js';
import { getSetting, setSetting } from '../../core/settings.js';
import { logAudit } from '../../core/database.js';
import { uuid, nowIso } from '../../core/utilities.js';

export const OWNER_USERNAME = 'owner';

export async function hasOwnerAccount(db) {
  return (await db.users.count()) > 0;
}

export async function createOwnerAccount(db, pin, confirmPin) {
  if (!isValidPin(pin)) throw new Error('رمز الدخول يجب أن يكون من 4 إلى 8 أرقام.');
  if (pin !== confirmPin) throw new Error('الرمزان غير متطابقين.');
  if (await hasOwnerAccount(db)) throw new Error('الحساب موجود بالفعل.');
  const record = await hashPin(pin);
  const createdAt = nowIso();
  await db.transaction('rw', db.users, db.auditLogs, async () => {
    await db.users.add({ id: uuid(), username: OWNER_USERNAME, pin: record, createdAt, pinChangedAt: createdAt });
    await logAudit(db, { action: 'auth.account_created', entityType: 'user' });
  });
}

// Returns { ok: true } or { ok: false, reason, retryInMs?, attemptsLeft? }.
export async function attemptUnlock(db, pin, now = Date.now()) {
  const failed = Number(await getSetting(db, 'failedPinAttempts')) || 0;
  const lastFailedAt = await getSetting(db, 'lastFailedPinAt');
  const wait = remainingLockoutMs(failed, lastFailedAt, now);
  if (wait > 0) return { ok: false, reason: 'locked', retryInMs: wait };

  const user = await db.users.where('username').equals(OWNER_USERNAME).first();
  if (!user) return { ok: false, reason: 'no-account' };

  const valid = await verifyPin(pin, user.pin);
  if (valid) {
    await db.transaction('rw', db.settings, async () => {
      await setSetting(db, 'failedPinAttempts', 0);
      await setSetting(db, 'lastFailedPinAt', null);
    });
    return { ok: true };
  }

  const nextFailed = failed + 1;
  await db.transaction('rw', db.settings, db.auditLogs, async () => {
    await setSetting(db, 'failedPinAttempts', nextFailed);
    await setSetting(db, 'lastFailedPinAt', new Date(now).toISOString());
    await logAudit(db, { action: 'auth.failed_pin', entityType: 'user', details: { failedAttempts: nextFailed } });
  });
  const delay = lockoutDelayMs(nextFailed);
  return {
    ok: false,
    reason: 'wrong-pin',
    attemptsLeft: Math.max(0, FREE_FAILED_ATTEMPTS - nextFailed),
    retryInMs: delay,
  };
}

export async function changePin(db, currentPin, newPin, confirmPin) {
  const user = await db.users.where('username').equals(OWNER_USERNAME).first();
  if (!user) throw new Error('لا يوجد حساب.');
  if (!(await verifyPin(currentPin, user.pin))) throw new Error('رمز الدخول الحالي غير صحيح.');
  if (!isValidPin(newPin)) throw new Error('الرمز الجديد يجب أن يكون من 4 إلى 8 أرقام.');
  if (newPin !== confirmPin) throw new Error('الرمز الجديد والتأكيد غير متطابقين.');
  if (newPin === currentPin) throw new Error('الرمز الجديد يجب أن يختلف عن الحالي.');
  const record = await hashPin(newPin);
  const changedAt = nowIso();
  await db.transaction('rw', db.users, db.auditLogs, async () => {
    await db.users.update(user.id, { pin: record, pinChangedAt: changedAt });
    await logAudit(db, { action: 'auth.pin_changed', entityType: 'user', entityId: user.id });
  });
}

// Auto-lock timing. Returns true when the session should lock now.
export function shouldAutoLock({ unlocked, lastActivityAt, autoLockMinutes, now = Date.now() }) {
  if (!unlocked) return false;
  const minutes = Number(autoLockMinutes);
  if (!minutes || minutes <= 0) return false;
  return now - lastActivityAt >= minutes * 60_000;
}
