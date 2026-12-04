// "المزيد" menu and placeholder screens for modules that belong to later phases.
// Placeholders contain no buttons or forms: nothing on them pretends to work.
import { escapeHtml } from '../../core/utilities.js';

const FUTURE_ITEMS = [
  { label: 'العملاء والسيارات', phase: 3 },
  { label: 'الموردون', phase: 3 },
  { label: 'المشتريات', phase: 2 },
  { label: 'الخزينة', phase: 3 },
  { label: 'المصروفات', phase: 3 },
  { label: 'التقارير', phase: 5 },
];

export function renderMore(root, { onLock }) {
  const future = FUTURE_ITEMS.map((i) => `
    <li class="list-row list-row-disabled" aria-disabled="true">
      <span>${escapeHtml(i.label)}</span>
      <span class="badge">المرحلة ${i.phase}</span>
    </li>`).join('');

  root.innerHTML = `
    <section class="page">
      <header class="page-header"><h2>المزيد</h2></header>
      <h3 class="section-title">متاح الآن</h3>
      <ul class="list">
        <li><a class="list-row" href="#/settings"><span>الإعدادات</span><span class="chevron">‹</span></a></li>
        <li><a class="list-row" href="#/backup"><span>النسخ الاحتياطي والاستعادة</span><span class="chevron">‹</span></a></li>
      </ul>
      <h3 class="section-title">قريباً</h3>
      <ul class="list">${future}</ul>
      <h3 class="section-title">الحساب</h3>
      <ul class="list">
        <li><button type="button" class="list-row list-button" id="more-lock"><span>قفل التطبيق</span><span class="chevron">‹</span></button></li>
      </ul>
    </section>`;
  root.querySelector('#more-lock').addEventListener('click', () => onLock());
}

const PLACEHOLDERS = {
  pos: { title: 'الكاشير', phase: 2, text: 'نظام البيع وإصدار الفواتير يُبنى في المرحلة الثانية، بعد اختبار المخزون والمشتريات.' },
  inventory: { title: 'المخزون', phase: 2, text: 'إدارة الأصناف وحركات المخزون تُبنى في المرحلة الثانية.' },
  workshop: { title: 'الصيانة', phase: 4, text: 'أوامر الشغل وفواتير الصيانة تُبنى في المرحلة الرابعة.' },
};

export function renderPlaceholder(root, route) {
  const info = PLACEHOLDERS[route] || { title: 'قريباً', phase: '—', text: 'هذه الوحدة غير متاحة بعد.' };
  root.innerHTML = `
    <section class="page page-center">
      <header class="page-header"><h2>${escapeHtml(info.title)}</h2></header>
      <div class="card empty-state">
        <p>${escapeHtml(info.text)}</p>
        <span class="badge">المرحلة ${escapeHtml(String(info.phase))}</span>
      </div>
    </section>`;
}
