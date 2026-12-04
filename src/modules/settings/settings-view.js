import { escapeHtml } from '../../core/utilities.js';
import { getAllSettings, setSetting, applyTheme } from '../../core/settings.js';
import { renderChangePinForm } from '../auth/auth-view.js';
import { showToast } from '../../components/notifications/toast.js';

const AUTO_LOCK_OPTIONS = [
  [1, 'دقيقة واحدة'],
  [5, '5 دقائق'],
  [15, '15 دقيقة'],
  [30, '30 دقيقة'],
  [0, 'لا يقفل تلقائياً'],
];

const BACKUP_INTERVAL_OPTIONS = [
  [12, 'كل 12 ساعة'],
  [24, 'يومياً'],
  [72, 'كل 3 أيام'],
  [168, 'أسبوعياً'],
];

export async function renderSettings(root, { db, onLock }) {
  const s = await getAllSettings(db);

  root.innerHTML = `
    <section class="page">
      <header class="page-header"><h2>الإعدادات</h2></header>

      <h3 class="section-title">بيانات المحل</h3>
      <form class="form-card" id="business-form">
        <label class="field"><span>اسم المحل</span>
          <input name="businessName" value="${escapeHtml(s.businessName)}" maxlength="80" required /></label>
        <label class="field"><span>الوصف</span>
          <input name="businessSubtitle" value="${escapeHtml(s.businessSubtitle)}" maxlength="80" /></label>
        <label class="field"><span>رقم الهاتف</span>
          <input name="businessPhone" value="${escapeHtml(s.businessPhone)}" inputmode="tel" maxlength="30" /></label>
        <label class="field"><span>العنوان</span>
          <input name="businessAddress" value="${escapeHtml(s.businessAddress)}" maxlength="160" /></label>
        <button type="submit" class="btn btn-primary btn-block">حفظ بيانات المحل</button>
      </form>

      <h3 class="section-title">المظهر والأمان</h3>
      <div class="form-card">
        <label class="field"><span>الثيم</span>
          <select id="theme-select">
            <option value="dark" ${s.theme === 'dark' ? 'selected' : ''}>داكن</option>
            <option value="light" ${s.theme === 'light' ? 'selected' : ''}>فاتح</option>
          </select></label>
        <label class="field"><span>القفل التلقائي بعد الخمول</span>
          <select id="autolock-select">
            ${AUTO_LOCK_OPTIONS.map(([v, l]) => `<option value="${v}" ${Number(s.autoLockMinutes) === v ? 'selected' : ''}>${l}</option>`).join('')}
          </select></label>
        <button type="button" class="btn btn-ghost btn-block" id="lock-now">قفل التطبيق الآن</button>
      </div>

      <h3 class="section-title">تغيير رمز الدخول</h3>
      <div id="change-pin"></div>

      <h3 class="section-title">النسخ الاحتياطي التلقائي</h3>
      <div class="form-card">
        <label class="switch-row">
          <span>تفعيل النسخ الداخلي التلقائي</span>
          <input type="checkbox" id="auto-backup" ${s.autoBackupEnabled ? 'checked' : ''} />
        </label>
        <label class="field"><span>التكرار</span>
          <select id="backup-interval">
            ${BACKUP_INTERVAL_OPTIONS.map(([v, l]) => `<option value="${v}" ${Number(s.backupIntervalHours) === v ? 'selected' : ''}>${l}</option>`).join('')}
          </select></label>
        <p class="muted small">تحفظ النسخ الداخلية آخر 5 نسخ فقط. النسخة الخارجية (ZIP) تُصدَّر من شاشة النسخ الاحتياطي.</p>
      </div>

      <h3 class="section-title">سياسة المخزون</h3>
      <div class="form-card">
        <label class="switch-row">
          <span>السماح بالرصيد السالب للمخزون</span>
          <input type="checkbox" id="negative-stock" ${s.allowNegativeStock ? 'checked' : ''} />
        </label>
        <p class="muted small">مغلق افتراضياً. لن يُسمح ببيع قطعة أكثر من رصيدها الفعلي إلا إذا فعّلت هذا الخيار صراحةً.</p>
      </div>
    </section>`;

  renderChangePinForm(root.querySelector('#change-pin'), { db });

  root.querySelector('#business-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const fd = new FormData(e.currentTarget);
    const name = String(fd.get('businessName')).trim();
    if (!name) {
      showToast('اسم المحل مطلوب.', 'error');
      return;
    }
    try {
      for (const key of ['businessName', 'businessSubtitle', 'businessPhone', 'businessAddress']) {
        await setSetting(db, key, String(fd.get(key)).trim());
      }
      showToast('تم حفظ بيانات المحل', 'success');
    } catch (err) {
      showToast(err.message, 'error');
    }
  });

  const save = (key, transform = (v) => v, message = 'تم حفظ الإعداد') => async (value) => {
    try {
      await setSetting(db, key, transform(value));
      showToast(message, 'success');
    } catch (err) {
      showToast(err.message, 'error');
    }
  };

  root.querySelector('#theme-select').addEventListener('change', async (e) => {
    await save('theme')(e.target.value);
    applyTheme(e.target.value);
  });
  root.querySelector('#autolock-select').addEventListener('change', (e) => save('autoLockMinutes', Number)(e.target.value));
  root.querySelector('#auto-backup').addEventListener('change', (e) => save('autoBackupEnabled', Boolean)(e.target.checked));
  root.querySelector('#backup-interval').addEventListener('change', (e) => save('backupIntervalHours', Number)(e.target.value));
  root.querySelector('#negative-stock').addEventListener('change', (e) => save('allowNegativeStock', Boolean, 'تم تحديث سياسة المخزون')(e.target.checked));
  root.querySelector('#lock-now').addEventListener('click', () => onLock());
}
