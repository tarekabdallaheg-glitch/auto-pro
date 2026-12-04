// AUTO PRO - PIN security.
// The PIN is never stored in plain text. It is hashed with PBKDF2-SHA256 (Web Crypto API,
// built into the browser, so no third-party code is needed) using a random 16-byte salt.
// The iteration count is stored with each hash, so it can be raised later without breaking
// existing PINs.

export const PBKDF2_ITERATIONS = 310000;
export const PIN_MIN_LENGTH = 4;
export const PIN_MAX_LENGTH = 8;
export const PIN_ALGORITHM = 'PBKDF2-SHA256';

const SALT_BYTES = 16;
const HASH_BITS = 256;

export function isValidPin(pin) {
  const regex = new RegExp(`^\\d{${PIN_MIN_LENGTH},${PIN_MAX_LENGTH}}$`);
  return regex.test(String(pin ?? ''));
}

function bytesToBase64(bytes) {
  let binary = '';
  for (const b of bytes) binary += String.fromCharCode(b);
  return globalThis.btoa(binary);
}

function base64ToBytes(b64) {
  const binary = globalThis.atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

async function derive(pin, saltBytes, iterations) {
  const subtle = globalThis.crypto.subtle;
  const keyMaterial = await subtle.importKey(
    'raw',
    new TextEncoder().encode(String(pin)),
    'PBKDF2',
    false,
    ['deriveBits'],
  );
  const bits = await subtle.deriveBits(
    { name: 'PBKDF2', salt: saltBytes, iterations, hash: 'SHA-256' },
    keyMaterial,
    HASH_BITS,
  );
  return new Uint8Array(bits);
}

// Returns a record that can be stored: { algorithm, iterations, salt, hash }.
export async function hashPin(pin, iterations = PBKDF2_ITERATIONS) {
  if (!isValidPin(pin)) {
    throw new Error(`رمز الدخول يجب أن يكون من ${PIN_MIN_LENGTH} إلى ${PIN_MAX_LENGTH} أرقام.`);
  }
  const salt = new Uint8Array(SALT_BYTES);
  globalThis.crypto.getRandomValues(salt);
  const hash = await derive(pin, salt, iterations);
  return {
    algorithm: PIN_ALGORITHM,
    iterations,
    salt: bytesToBase64(salt),
    hash: bytesToBase64(hash),
  };
}

// Constant-time comparison of the derived hash with the stored one.
export async function verifyPin(pin, record) {
  if (!record || record.algorithm !== PIN_ALGORITHM) return false;
  if (!isValidPin(pin)) return false;
  const expected = base64ToBytes(record.hash);
  const actual = await derive(pin, base64ToBytes(record.salt), record.iterations);
  if (actual.length !== expected.length) return false;
  let diff = 0;
  for (let i = 0; i < actual.length; i += 1) diff |= actual[i] ^ expected[i];
  return diff === 0;
}

// Brute-force protection. The first 5 wrong attempts are free. After that the app refuses
// new attempts for an increasing period: 30s, 60s, 120s ... capped at 15 minutes.
export const FREE_FAILED_ATTEMPTS = 5;
const BASE_LOCK_MS = 30_000;
const MAX_LOCK_MS = 15 * 60_000;

export function lockoutDelayMs(failedAttempts) {
  if (failedAttempts < FREE_FAILED_ATTEMPTS) return 0;
  const steps = failedAttempts - FREE_FAILED_ATTEMPTS;
  return Math.min(BASE_LOCK_MS * 2 ** steps, MAX_LOCK_MS);
}

// Given the failure count and the time of the last failure, how long is still left to wait?
export function remainingLockoutMs(failedAttempts, lastFailedAtIso, now = Date.now()) {
  const delay = lockoutDelayMs(failedAttempts);
  if (delay === 0 || !lastFailedAtIso) return 0;
  const elapsed = now - new Date(lastFailedAtIso).getTime();
  return Math.max(0, delay - elapsed);
}
