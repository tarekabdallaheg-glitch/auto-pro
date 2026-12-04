// AUTO PRO phase 3 - shared helpers (money validation, payment methods, date ranges, CSV).
import { startOfTodayIso, endOfTodayIso } from '../../core/utilities.js';

export const METHOD_LABELS = { cash: 'نقدي', card: 'بطاقة', transfer: 'InstaPay/تحويل', wallet: 'محفظة' };
export const METHODS = Object.keys(METHOD_LABELS);

export function positiveInt(value, message) {
  const n = Number(value);
  if (!Number.isInteger(n) || n <= 0) throw new Error(message);
  return n;
}

export function nonNegativeInt(value, message) {
  const n = Number(value);
  if (!Number.isInteger(n) || n < 0) throw new Error(message);
  return n;
}

export function checkMethod(method) {
  if (!METHODS.includes(method)) throw new Error('طريقة دفع غير معروفة.');
  return method;
}

export function cleanText(value, { required = false, message = 'هذا الحقل مطلوب.', max = 200 } = {}) {
  const text = String(value ?? '').trim().slice(0, max);
  if (required && !text) throw new Error(message);
  return text || null;
}

// Date ranges as ISO strings. kind: today | week (last 7 days) | month (since the 1st) | all.
export function resolveRange(kind, now = new Date()) {
  if (kind === 'all') return { from: null, to: null };
  const to = endOfTodayIso(now);
  if (kind === 'today') return { from: startOfTodayIso(now), to };
  if (kind === 'week') {
    const d = new Date(now);
    d.setDate(d.getDate() - 6);
    return { from: startOfTodayIso(d), to };
  }
  if (kind === 'month') {
    const d = new Date(now);
    d.setDate(1);
    return { from: startOfTodayIso(d), to };
  }
  throw new Error('فترة غير معروفة.');
}

export function inRange(iso, range) {
  if (!range) return true;
  if (!iso) return false;
  if (range.from && iso < range.from) return false;
  if (range.to && iso > range.to) return false;
  return true;
}

// Local calendar day (YYYY-MM-DD) of an ISO timestamp.
export function localDay(iso) {
  const d = new Date(iso);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

// CSV text with a BOM so Excel opens Arabic correctly. Values starting with = + - @ are
// prefixed with an apostrophe so a spreadsheet never runs them as a formula.
export function toCsv(rows) {
  const cell = (v) => {
    let s = v === null || v === undefined ? '' : String(v);
    if (/^[=+\-@]/.test(s) && Number.isNaN(Number(s))) s = `'${s}`;
    return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return `\uFEFF${rows.map((r) => r.map(cell).join(',')).join('\r\n')}`;
}

export function piastresToEgpString(p) {
  return (p / 100).toFixed(2);
}
