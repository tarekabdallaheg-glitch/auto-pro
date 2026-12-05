// "المزيد" menu and placeholder screens for modules that belong to later phases.
// Placeholders contain no buttons or forms: nothing on them pretends to work.
import { escapeHtml } from '../../core/utilities.js';
import { PHASE3_ROUTES } from '../phase3/registry.js';

const FUTURE_ITEMS = [];

export function renderMore(root, { onLock }) {
  const future = FUTURE_ITEMS.map((i) => `
    <li class="list-row list-row-disabled" aria-disabled="true">
      <span>${escapeHtml(i.label)}</span>
      <span class="badge">المرحلة ${i.phase}</span>
    </li>`).join('');

  const phase3 = PHASE3_ROUTES.filter((r) => r.route !== 'phase3').map((r) => `
    <li><a class="list-row" href="#/${r.route}"><span>${escapeHtml(r.title)}</span><span class="chevron">‹</span></a></li>`).join('');

  root.innerHTML = `
    <section class="page">
      <header class="page-header"><h2>المزيد</h2></header>
      <h3 class="section-title">متاح الآن</h3>
      <ul class="list">
        <li><a class="list-row" href="#/settings"><span>الإعدادات</span><span class="chevron">‹</span></a></li>
        <li><a class="list-row" href="#/purchases"><span>المشتريات والموردون</span><span class="chevron">‹</span></a></li>
        <li><a class="list-row" href="#/invoices"><span>الفواتير والمرتجعات والطباعة</span><span class="chevron">‹</span></a></li>
        <li><a class="list-row" href="#/backup"><span>النسخ الاحتياطي والاستعادة</span><span class="chevron">‹</span></a></li>
      </ul>
      <h3 class="section-title">وحدات المرحلة الثالثة</h3>
      <ul class="list">${phase3}</ul>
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
  workshop: { title: 'الصيانة', phase: 4, text: 'أوامر الشغل وفواتير الصيانة تُبنى في المرحلة الرابعة.' },
};

export function renderPlaceholder(root, route) {
  const info = PLACEHOLDERS[route] || { title: 'قريباً', phase: '—', text: 'هذه الوحدة غير متاحة بعد.' };
  const phase3 = PHASE3_ROUTES.filter((r) => r.route !== 'phase3').map((r) => `
    <li><a class="list-row" href="#/${r.route}"><span>${escapeHtml(r.title)}</span><span class="chevron">‹</span></a></li>`).join('');

  root.innerHTML = `
    <section class="page page-center">
      <header class="page-header"><h2>${escapeHtml(info.title)}</h2></header>
      <div class="card empty-state">
        <p>${escapeHtml(info.text)}</p>
        <span class="badge">المرحلة ${escapeHtml(String(info.phase))}</span>
      </div>
    </section>`;
}
