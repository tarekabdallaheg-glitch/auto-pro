// AUTO PRO phase 3 - shared UI pieces for the new screens.
// New file: nothing in the phase 1 / phase 2 screens imports from here or is changed by it.
import { escapeHtml, formatMoney, parseEgpToPiastres, friendlyErrorMessage } from '../../core/utilities.js';
import { showToast } from '../../components/notifications/toast.js';
import { METHOD_LABELS, METHODS } from './common.js';

export function money(piastres) {
  const value = piastres || 0;
  const text = escapeHtml(formatMoney(value));
  // A negative amount needs an explicit direction, or RTL shows "20.00-" instead of "-20.00".
  return value < 0 ? `<bdi dir="ltr">${text}</bdi>` : `<bdi>${text}</bdi>`;
}

// Money for the big metric values, e.g. "1,250.50" with thousands separators, like the tables.
export function egp(piastres) {
  return formatMoney(piastres || 0);
}

export function cell(value) {
  return escapeHtml(String(value ?? ''));
}

export function page(title, body, { subtitle = '' } = {}) {
  return `
    <section class="page">
      <header class="page-header">
        <h2>${escapeHtml(title)}</h2>
        ${subtitle ? `<p class="muted small">${escapeHtml(subtitle)}</p>` : ''}
      </header>
      ${body}
    </section>`;
}

export function methodOptions(selected = 'cash') {
  return METHODS.map((m) => `<option value="${m}" ${m === selected ? 'selected' : ''}>${escapeHtml(METHOD_LABELS[m])}</option>`).join('');
}

export function methodField(id, label, selected = 'cash') {
  return `<label class="field"><span>${escapeHtml(label)}</span>
    <select id="${id}">${methodOptions(selected)}</select></label>`;
}

export function amountField(id, label, placeholder = '0') {
  return `<label class="field"><span>${escapeHtml(label)}</span>
    <input id="${id}" inputmode="decimal" autocomplete="off" placeholder="${escapeHtml(placeholder)}" /></label>`;
}

export function textField(id, label, placeholder = '', maxlength = 200) {
  return `<label class="field"><span>${escapeHtml(label)}</span>
    <input id="${id}" type="text" autocomplete="off" maxlength="${maxlength}" placeholder="${escapeHtml(placeholder)}" /></label>`;
}

export function stats(items) {
  return `<div class="metric-grid">${items.map((i) => `
    <div class="metric ${i.tone ? `tone-${i.tone}` : ''}">
      <span class="metric-label">${escapeHtml(i.label)}</span>
      <span class="metric-value">${escapeHtml(i.value)}</span>
      ${i.hint ? `<span class="metric-hint">${escapeHtml(i.hint)}</span>` : ''}
    </div>`).join('')}</div>`;
}

// Cells are HTML already escaped by the caller (use cell() for plain text).
export function table(headers, rows, empty = 'لا توجد بيانات في هذه الفترة.') {
  if (!rows.length) return `<p class="muted small">${escapeHtml(empty)}</p>`;
  const th = headers.map((h) => `<th style="text-align:start;padding:6px 8px;font-size:12px;color:var(--muted);border-bottom:1px solid var(--border);white-space:nowrap">${escapeHtml(h)}</th>`).join('');
  const tr = rows.map((r) => `<tr>${r.map((c) => `<td style="padding:6px 8px;font-size:13px;border-bottom:1px solid var(--border);vertical-align:top">${c}</td>`).join('')}</tr>`).join('');
  return `<div style="overflow-x:auto"><table style="width:100%;border-collapse:collapse">
    <thead><tr>${th}</tr></thead><tbody>${tr}</tbody></table></div>`;
}

export function rangeButtons(idPrefix, selected = 'month') {
  const items = [['today', 'اليوم'], ['week', '٧ أيام'], ['month', 'هذا الشهر'], ['all', 'الكل']];
  return `<div class="inline-form">${items.map(([k, label]) => `
    <button type="button" class="btn btn-small ${k === selected ? 'btn-primary' : 'btn-ghost'}"
      data-range="${k}" data-range-group="${idPrefix}">${label}</button>`).join('')}</div>`;
}

export function piastresOrNull(input) {
  const v = parseEgpToPiastres(input);
  return v === null ? null : v;
}

export function notifyOk(message) {
  showToast(message, 'success');
}

export function notifyError(err) {
  showToast(friendlyErrorMessage(err), 'error');
}

export function notifyInfo(message) {
  showToast(message, 'info');
}

// Small text prompt in a modal, for things like a cancellation reason. Resolves to a trimmed
// string, or null when cancelled. The reason is required by the services that use it.
export function askText({ title, label, placeholder = '', confirmText = 'تأكيد', required = true }) {
  return new Promise((resolve) => {
    const overlay = document.createElement('div');
    overlay.className = 'modal-overlay';
    overlay.innerHTML = `
      <div class="modal" role="dialog" aria-modal="true">
        <h3>${escapeHtml(title)}</h3>
        <label class="field"><span>${escapeHtml(label)}</span>
          <input id="ask-text" type="text" autocomplete="off" maxlength="120" placeholder="${escapeHtml(placeholder)}" /></label>
        <div class="modal-actions">
          <button type="button" class="btn btn-ghost" data-act="cancel">إلغاء</button>
          <button type="button" class="btn btn-primary" data-act="ok">${escapeHtml(confirmText)}</button>
        </div>
      </div>`;
    document.body.appendChild(overlay);
    const input = overlay.querySelector('#ask-text');
    const okBtn = overlay.querySelector('[data-act="ok"]');
    if (required) okBtn.disabled = true;
    input.addEventListener('input', () => { if (required) okBtn.disabled = !input.value.trim(); });
    const close = (value) => {
      overlay.remove();
      document.removeEventListener('keydown', onKey);
      resolve(value);
    };
    const onKey = (e) => { if (e.key === 'Escape') close(null); };
    document.addEventListener('keydown', onKey);
    overlay.addEventListener('click', (e) => { if (e.target === overlay) close(null); });
    overlay.querySelector('[data-act="cancel"]').addEventListener('click', () => close(null));
    okBtn.addEventListener('click', () => close(input.value.trim()));
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !okBtn.disabled) { e.preventDefault(); close(input.value.trim()); }
    });
    input.focus();
  });
}

// Local CSV download. Works offline: the blob is made in the page, no network involved.
export function downloadCsv(fileName, csvText) {
  const blob = new Blob([csvText], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function todayInputValue(now = new Date()) {
  const d = new Date(now);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
