// AUTO PRO - shared utilities.
// Conventions:
//  - Every monetary amount is stored as an INTEGER number of piastres (1 EGP = 100 piastres).
//    Floats are never stored, to avoid rounding drift in balances and stock valuation.
//  - Every date is stored as an ISO-8601 string (UTC). Display converts to local time.

export function uuid() {
  if (globalThis.crypto && typeof globalThis.crypto.randomUUID === 'function') {
    return globalThis.crypto.randomUUID();
  }
  // Fallback for non-secure contexts where randomUUID is unavailable.
  const bytes = new Uint8Array(16);
  globalThis.crypto.getRandomValues(bytes);
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

export function nowIso() {
  return new Date().toISOString();
}

export function startOfTodayIso(now = new Date()) {
  const d = new Date(now);
  d.setHours(0, 0, 0, 0);
  return d.toISOString();
}

export function endOfTodayIso(now = new Date()) {
  const d = new Date(now);
  d.setHours(23, 59, 59, 999);
  return d.toISOString();
}

export function formatDateTime(iso) {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString('ar-EG', { dateStyle: 'medium', timeStyle: 'short' });
}

export function formatDate(iso) {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleDateString('ar-EG', { dateStyle: 'medium' });
}

// Parse a user-entered EGP amount (e.g. "12.5") into integer piastres.
// Returns null when the input is not a valid non-negative amount.
export function parseEgpToPiastres(input) {
  const text = String(input ?? '').trim().replace(/,/g, '.');
  if (!/^\d+(\.\d{1,2})?$/.test(text)) return null;
  const [whole, frac = ''] = text.split('.');
  return Number(whole) * 100 + Number(frac.padEnd(2, '0'));
}

// Format integer piastres for display, e.g. 125050 -> "1,250.50 ج.م".
export function formatMoney(piastres) {
  const value = Number.isFinite(piastres) ? piastres : 0;
  const negative = value < 0;
  const abs = Math.abs(value);
  const whole = Math.floor(abs / 100);
  const frac = String(abs % 100).padStart(2, '0');
  const grouped = String(whole).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return `${negative ? '-' : ''}${grouped}.${frac} ج.م`;
}

export function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function $(selector, root = document) {
  return root.querySelector(selector);
}

export function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function bytesToHuman(bytes) {
  if (!Number.isFinite(bytes)) return '—';
  if (bytes < 1024) return `${bytes} بايت`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} ك.ب`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} م.ب`;
}

// Arabic-friendly error text for storage problems (quota exceeded, etc.).
export function friendlyErrorMessage(error) {
  const name = error?.name || '';
  if (name === 'QuotaExceededError') {
    return 'مساحة التخزين على الجهاز ممتلئة. احذف ملفات أو نسخاً قديمة ثم أعد المحاولة.';
  }
  if (name === 'InvalidStateError' || name === 'AbortError') {
    return 'انقطعت عملية الحفظ قبل اكتمالها، ولم يتم تسجيل أي تغيير جزئي.';
  }
  return error?.message || 'حدث خطأ غير متوقع.';
}
