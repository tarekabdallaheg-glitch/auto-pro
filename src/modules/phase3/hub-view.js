// AUTO PRO phase 3 - a small index of the new screens, so they can be reached from one place.
import { escapeHtml } from '../../core/utilities.js';
import { page } from './ui.js';
import { PHASE3_ROUTES } from './registry.js';

export async function renderPhase3Hub(root) {
  const items = PHASE3_ROUTES.filter((r) => r.route !== 'phase3').map((r) => `
    <li><a class="list-row" href="#/${escapeHtml(r.route)}">
      <span>${escapeHtml(r.title)}${r.hint ? `<small class="muted">${escapeHtml(r.hint)}</small>` : ''}</span>
      <span class="chevron">‹</span>
    </a></li>`).join('');

  root.innerHTML = page('وحدات المرحلة الثالثة', `
    <div class="banner banner-warning">
      <strong>هذه الشاشات جديدة</strong>
      <p class="small">لم يتم تعديل أي ملف من المرحلتين الأولى والثانية. الروابط تعمل بعد تركيب التوصيلات
      الموجودة في ملف PHASE3-WIRING.md فقط.</p>
    </div>
    <ul class="list">${items}</ul>`);
}
