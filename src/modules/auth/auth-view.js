// AUTO PRO - authentication screens (UI only; rules live in auth-service.js).
import { PIN_MIN_LENGTH, PIN_MAX_LENGTH } from '../../core/security.js';
import { createOwnerAccount, attemptUnlock, changePin } from './auth-service.js';
import { showToast } from '../../components/notifications/toast.js';

const BRAND = `
  <div class="brand">
    <div class="brand-mark" aria-hidden="true">AP</div>
    <h1>AUTO PRO</h1>
    <p>Automotive Parts &amp; Service</p>
  </div>`;

function keypadHtml() {
  const keys = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '', '0', 'back'];
  return `<div class="keypad">${keys.map((k) => {
    if (k === '') return '<span></span>';
    if (k === 'back') return '<button type="button" class="key key-ghost" data-key="back" aria-label="حذف">⌫</button>';
    return `<button type="button" class="key" data-key="${k}">${k}</button>`;
  }).join('')}</div>`;
}

function dotsHtml(length) {
  const shown = Math.max(PIN_MIN_LENGTH, length);
  let dots = '';
  for (let i = 0; i < PIN_MAX_LENGTH && i < shown; i += 1) {
    dots += `<span class="dot ${i < length ? 'filled' : ''}"></span>`;
  }
  return `<div class="pin-dots" aria-hidden="true">${dots}</div>`;
}

// Attach keypad behavior. onComplete receives the PIN when the user presses the confirm key
// (or automatically when PIN_MAX_LENGTH digits are entered).
function bindPinEntry(root, { onSubmit, autoSubmitAtMax = false }) {
  let value = '';
  const dotsBox = root.querySelector('[data-dots]');
  const update = () => {
    dotsBox.innerHTML = dotsHtml(value.length);
  };
  update();
  root.querySelectorAll('[data-key]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const key = btn.dataset.key;
      if (key === 'back') value = value.slice(0, -1);
      else if (value.length < PIN_MAX_LENGTH) value += key;
      update();
      if (autoSubmitAtMax && value.length === PIN_MAX_LENGTH) onSubmit(value);
    });
  });
  root.querySelector('[data-submit]')?.addEventListener('click', () => {
    if (value.length >= PIN_MIN_LENGTH) onSubmit(value);
    else showToast(`رمز الدخول يجب أن يكون ${PIN_MIN_LENGTH} أرقام على الأقل.`, 'error');
  });
  return { clear: () => { value = ''; update(); } };
}

export function renderSetup(container, { db, onDone }) {
  container.innerHTML = `
    <section class="auth-screen">
      ${BRAND}
      <div class="auth-card">
        <h2>إنشاء رمز الدخول</h2>
        <p class="muted">أنشئ رمز دخول من ${PIN_MIN_LENGTH} إلى ${PIN_MAX_LENGTH} أرقام. سيُحفظ مشفراً على هذا الجهاز فقط.</p>
        <p class="step-label" id="step-label">أدخل الرمز الجديد</p>
        <div data-dots></div>
        ${keypadHtml()}
        <button type="button" class="btn btn-primary btn-block" data-submit>التالي</button>
        <p class="error-line" id="setup-error" role="alert"></p>
      </div>
    </section>`;

  let first = null;
  const errorLine = container.querySelector('#setup-error');
  const stepLabel = container.querySelector('#step-label');
  const entry = bindPinEntry(container, {
    onSubmit: async (pin) => {
      if (first === null) {
        if (pin.length < PIN_MIN_LENGTH) return;
        first = pin;
        stepLabel.textContent = 'أعد إدخال الرمز للتأكيد';
        errorLine.textContent = '';
        entry.clear();
        return;
      }
      try {
        await createOwnerAccount(db, first, pin);
        showToast('تم إنشاء رمز الدخول بنجاح', 'success');
        onDone();
      } catch (err) {
        errorLine.textContent = err.message;
        first = null;
        stepLabel.textContent = 'أدخل الرمز الجديد';
        entry.clear();
      }
    },
  });
}

// Lock screen. Shows a countdown when the PIN is temporarily locked out.
export function renderLock(container, { db, onUnlock }) {
  container.innerHTML = `
    <section class="auth-screen">
      ${BRAND}
      <div class="auth-card">
        <h2>أدخل رمز الدخول</h2>
        <div data-dots></div>
        <p class="error-line" id="lock-error" role="alert"></p>
        ${keypadHtml()}
        <button type="button" class="btn btn-primary btn-block" data-submit>دخول</button>
      </div>
    </section>`;

  const errorLine = container.querySelector('#lock-error');
  let countdownTimer = null;
  let busy = false;

  function lockFor(ms) {
    const end = Date.now() + ms;
    const tick = () => {
      const left = Math.ceil((end - Date.now()) / 1000);
      if (left <= 0) {
        clearInterval(countdownTimer);
        errorLine.textContent = '';
        return;
      }
      errorLine.textContent = `تم إيقاف المحاولات مؤقتاً. حاول بعد ${left} ثانية.`;
    };
    clearInterval(countdownTimer);
    tick();
    countdownTimer = setInterval(tick, 500);
  }

  const submit = async (pin) => {
    if (busy) return;
    busy = true;
    try {
      const result = await attemptUnlock(db, pin);
      if (result.ok) {
        clearInterval(countdownTimer);
        onUnlock();
        return;
      }
      if (result.reason === 'locked' || (result.reason === 'wrong-pin' && result.retryInMs > 0)) {
        lockFor(result.retryInMs);
      } else if (result.reason === 'wrong-pin') {
        errorLine.textContent = `رمز غير صحيح. المحاولات المتبقية قبل الإيقاف المؤقت: ${result.attemptsLeft}`;
      } else if (result.reason === 'no-account') {
        errorLine.textContent = 'لا يوجد حساب. أعد تشغيل التطبيق لإنشاء رمز جديد.';
      }
      entry.clear();
    } finally {
      busy = false;
    }
  };

  const entry = bindPinEntry(container, { onSubmit: submit, autoSubmitAtMax: true });
}

// PIN change form, used inside Settings.
export function renderChangePinForm(container, { db, onDone }) {
  container.innerHTML = `
    <form class="form-card" id="change-pin-form" novalidate>
      <label class="field"><span>رمز الدخول الحالي</span>
        <input name="current" type="password" inputmode="numeric" maxlength="${PIN_MAX_LENGTH}" autocomplete="off" /></label>
      <label class="field"><span>الرمز الجديد (${PIN_MIN_LENGTH}–${PIN_MAX_LENGTH} أرقام)</span>
        <input name="next" type="password" inputmode="numeric" maxlength="${PIN_MAX_LENGTH}" autocomplete="off" /></label>
      <label class="field"><span>تأكيد الرمز الجديد</span>
        <input name="confirm" type="password" inputmode="numeric" maxlength="${PIN_MAX_LENGTH}" autocomplete="off" /></label>
      <p class="error-line" id="pin-error" role="alert"></p>
      <button type="submit" class="btn btn-primary btn-block">تغيير الرمز</button>
    </form>`;

  const form = container.querySelector('#change-pin-form');
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const fd = new FormData(form);
    const errorLine = container.querySelector('#pin-error');
    errorLine.textContent = '';
    try {
      await changePin(db, String(fd.get('current')), String(fd.get('next')), String(fd.get('confirm')));
      showToast('تم تغيير رمز الدخول', 'success');
      form.reset();
      onDone?.();
    } catch (err) {
      errorLine.textContent = err.message;
    }
  });
}

