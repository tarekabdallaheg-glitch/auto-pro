import { escapeHtml, formatDateTime, bytesToHuman, friendlyErrorMessage } from '../../core/utilities.js';
import { getSetting } from '../../core/settings.js';
import {
  createInternalBackup,
  listInternalBackups,
  restoreInternalBackup,
  exportExternalZip,
  readBackupFile,
  validateSnapshot,
  restoreSnapshot,
  externalExportReminderDue,
} from '../../core/backup.js';
import { confirmModal } from '../../components/modals/confirm-modal.js';
import { showToast } from '../../components/notifications/toast.js';

const RESTORE_WORD = 'استعادة';

function downloadBlob(blob, fileName) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

async function storageInfo() {
  try {
    const est = await navigator.storage?.estimate?.();
    if (!est) return null;
    return { used: est.usage || 0, quota: est.quota || 0 };
  } catch {
    return null;
  }
}

export async function renderBackup(root, { db, onRestored }) {
  const [internal, lastInternal, lastExternal, reminderDue, storage] = await Promise.all([
    listInternalBackups(db),
    getSetting(db, 'lastInternalBackupAt'),
    getSetting(db, 'lastExternalExportAt'),
    externalExportReminderDue(db),
    storageInfo(),
  ]);

  const internalRows = internal.length
    ? internal.map((b) => `
        <li class="list-row">
          <div>
            <strong>${escapeHtml(formatDateTime(b.createdAt))}</strong>
            <span class="muted small">${escapeHtml(reasonLabel(b.reason))} · ${escapeHtml(bytesToHuman(b.sizeBytes))}</span>
          </div>
          <button type="button" class="btn btn-small btn-ghost" data-restore-internal="${escapeHtml(b.id)}">استعادة</button>
        </li>`).join('')
    : '<li class="muted">لا توجد نسخ داخلية بعد.</li>';

  root.innerHTML = `
    <section class="page">
      <header class="page-header">
        <h2>النسخ الاحتياطي</h2>
        <p class="muted">آخر نسخة داخلية: ${lastInternal ? escapeHtml(formatDateTime(lastInternal)) : 'لم تُنشأ'}<br />
        آخر تصدير خارجي: ${lastExternal ? escapeHtml(formatDateTime(lastExternal)) : 'لم يُصدَّر'}</p>
      </header>

      ${reminderDue ? `<div class="banner banner-warning"><span>صدّر نسخة خارجية الآن واحفظها خارج الجهاز. النسخ الداخلية وحدها لا تكفي.</span></div>` : ''}

      <h3 class="section-title">نسخة خارجية (تُحفظ خارج التطبيق)</h3>
      <div class="form-card">
        <p class="muted small">تنتج ملف ZIP يحتوي على كل بيانات المحل. احفظه على Google Drive أو بريدك أو جهاز آخر.</p>
        <button type="button" class="btn btn-primary btn-block" id="export-zip">تصدير نسخة ZIP</button>
      </div>

      <h3 class="section-title">استعادة من ملف خارجي</h3>
      <div class="form-card">
        <p class="muted small">الاستعادة تستبدل كل البيانات الحالية بالنسخة. قبل الاستعادة يُحفظ نسخة أمان داخلية من البيانات الحالية.</p>
        <label class="field"><span>اختر ملف النسخة (.zip أو .json)</span>
          <input type="file" id="import-file" accept=".zip,.json,application/zip,application/json" /></label>
        <div id="import-preview"></div>
      </div>

      <h3 class="section-title">نسخ داخلية</h3>
      <div class="form-card">
        <button type="button" class="btn btn-ghost btn-block" id="internal-now">إنشاء نسخة داخلية الآن</button>
        <ul class="list" id="internal-list">${internalRows}</ul>
        <p class="muted small">يُحتفظ بآخر 5 نسخ داخلية. يتم إنشاؤها تلقائياً حسب إعدادات التكرار.</p>
      </div>

      ${storage ? `<p class="muted small">مساحة التخزين المستخدمة: ${escapeHtml(bytesToHuman(storage.used))} من ${escapeHtml(bytesToHuman(storage.quota))}</p>` : ''}
    </section>`;

  root.querySelector('#export-zip').addEventListener('click', async (e) => {
    const btn = e.currentTarget;
    btn.disabled = true;
    try {
      const { blob, fileName } = await exportExternalZip(db);
      downloadBlob(blob, fileName);
      showToast('تم تجهيز النسخة. احفظ الملف خارج الجهاز.', 'success');
      await renderBackup(root, { db, onRestored });
    } catch (err) {
      showToast(friendlyErrorMessage(err), 'error');
    } finally {
      btn.disabled = false;
    }
  });

  root.querySelector('#internal-now').addEventListener('click', async () => {
    try {
      await createInternalBackup(db, 'manual');
      showToast('تم إنشاء نسخة داخلية', 'success');
      await renderBackup(root, { db, onRestored });
    } catch (err) {
      showToast(friendlyErrorMessage(err), 'error');
    }
  });

  root.querySelectorAll('[data-restore-internal]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const ok = await confirmModal({
        title: 'استعادة نسخة داخلية',
        message: 'سيتم استبدال البيانات الحالية بهذه النسخة. سيُحفظ نسخة أمان قبل الاستعادة.',
        requireWord: RESTORE_WORD,
        confirmText: 'استعادة',
        danger: true,
      });
      if (!ok) return;
      try {
        await restoreInternalBackup(db, btn.dataset.restoreInternal);
        showToast('تمت الاستعادة. سيُقفل التطبيق لتسجيل الدخول من جديد.', 'success');
        onRestored();
      } catch (err) {
        showToast(friendlyErrorMessage(err), 'error');
      }
    });
  });

  root.querySelector('#import-file').addEventListener('change', (e) => handleImport(e.target.files?.[0], root, db, onRestored));
}

async function handleImport(file, root, db, onRestored) {
  const preview = root.querySelector('#import-preview');
  preview.innerHTML = '';
  if (!file) return;
  let snapshot;
  try {
    snapshot = await readBackupFile(file);
  } catch (err) {
    preview.innerHTML = `<p class="error-line" role="alert">تعذّر قراءة الملف: ${escapeHtml(err.message)}</p>`;
    return;
  }

  const validation = await validateSnapshot(snapshot, db);
  if (!validation.ok) {
    preview.innerHTML = `
      <div class="banner banner-error" role="alert">
        <strong>الملف غير صالح ولن تتم استعادته:</strong>
        <ul>${validation.errors.map((x) => `<li>${escapeHtml(x)}</li>`).join('')}</ul>
      </div>`;
    return;
  }

  const counts = validation.summary.counts;
  const interesting = ['products', 'customers', 'sales', 'workOrders', 'auditLogs'];
  const lines = interesting.filter((k) => counts[k] !== undefined)
    .map((k) => `<li>${escapeHtml(k)}: ${counts[k]}</li>`).join('');
  preview.innerHTML = `
    <div class="banner banner-ok">
      <strong>الملف سليم ✔</strong>
      <p class="small">تاريخ الإنشاء: ${escapeHtml(formatDateTime(validation.summary.createdAt))}</p>
      <ul class="small">${lines}</ul>
    </div>
    <button type="button" class="btn btn-danger btn-block" id="do-restore">استعادة هذه النسخة</button>`;

  preview.querySelector('#do-restore').addEventListener('click', async () => {
    const ok = await confirmModal({
      title: 'تأكيد الاستعادة',
      message: 'سيتم استبدال كل البيانات الحالية بالبيانات في هذا الملف. لا يمكن التراجع إلا من نسخة الأمان الداخلية.',
      requireWord: RESTORE_WORD,
      confirmText: 'استعادة الآن',
      danger: true,
    });
    if (!ok) return;
    try {
      await createInternalBackup(db, 'pre-restore');
      await restoreSnapshot(db, snapshot);
      showToast('تمت الاستعادة بنجاح. سيُقفل التطبيق لتسجيل الدخول من جديد.', 'success');
      onRestored();
    } catch (err) {
      showToast(friendlyErrorMessage(err), 'error');
    }
  });
}

function reasonLabel(reason) {
  return {
    manual: 'يدوية',
    auto: 'تلقائية',
    'pre-restore': 'نسخة أمان قبل الاستعادة',
  }[reason] || reason;
}
