// Confirmation dialog. For destructive actions (restore, delete) pass `requireWord`:
// the confirm button stays disabled until the user types that exact word.
import { escapeHtml } from '../../core/utilities.js';

export function confirmModal({ title, message, confirmText = 'تأكيد', cancelText = 'إلغاء', requireWord = null, danger = false }) {
  return new Promise((resolve) => {
    const overlay = document.createElement('div');
    overlay.className = 'modal-overlay';
    overlay.innerHTML = `
      <div class="modal" role="dialog" aria-modal="true" aria-labelledby="modal-title">
        <h3 id="modal-title">${escapeHtml(title)}</h3>
        <p class="modal-message">${escapeHtml(message)}</p>
        ${requireWord ? `
          <label class="field">
            <span>اكتب <strong>${escapeHtml(requireWord)}</strong> للتأكيد</span>
            <input id="modal-word" type="text" autocomplete="off" />
          </label>` : ''}
        <div class="modal-actions">
          <button type="button" class="btn btn-ghost" data-act="cancel">${escapeHtml(cancelText)}</button>
          <button type="button" class="btn ${danger ? 'btn-danger' : 'btn-primary'}" data-act="ok" ${requireWord ? 'disabled' : ''}>${escapeHtml(confirmText)}</button>
        </div>
      </div>`;
    document.body.appendChild(overlay);

    const okBtn = overlay.querySelector('[data-act="ok"]');
    const wordInput = overlay.querySelector('#modal-word');
    if (wordInput) {
      wordInput.addEventListener('input', () => {
        okBtn.disabled = wordInput.value.trim() !== requireWord;
      });
    }

    const close = (result) => {
      overlay.remove();
      document.removeEventListener('keydown', onKey);
      resolve(result);
    };
    const onKey = (e) => {
      if (e.key === 'Escape') close(false);
    };
    document.addEventListener('keydown', onKey);
    overlay.addEventListener('click', (e) => {
      if (e.target === overlay) close(false);
    });
    overlay.querySelector('[data-act="cancel"]').addEventListener('click', () => close(false));
    okBtn.addEventListener('click', () => close(true));
    (wordInput || okBtn).focus();
  });
}
