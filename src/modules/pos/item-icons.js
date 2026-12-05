// AUTO PRO - illustrated icons for the cashier tiles. Inline SVG, drawn here, no files, works offline.
// Each item type gets a drawing and a hue; unknown items fall back to a wrench on a colour from the category.

const S = 'fill="none" stroke="#fff" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"';
const SOLID = 'fill="#fff" stroke="none"';

const DRAWINGS = {
  oil: `<path ${S} d="M12 3.2c3.2 4.2 6 7.2 6 10.8a6 6 0 0 1-12 0c0-3.6 2.8-6.6 6-10.8z"/><path ${S} d="M9.3 14.2a2.8 2.8 0 0 0 2.2 2.6" opacity=".8"/>`,
  filter: `<rect ${S} x="6" y="7" width="12" height="12" rx="2.2"/><path ${S} d="M8 7V5h8v2M6 11h12M6 15h12"/><path ${SOLID} d="M10 3.5h4v1.5h-4z" opacity=".8"/>`,
  battery: `<rect ${S} x="3" y="8" width="18" height="11" rx="2.4"/><path ${S} d="M7 8V5.5h3V8M14 8V5.5h3V8M7 13.5h3M15.5 12v3M14 13.5h3"/>`,
  brake: `<circle ${S} cx="12" cy="12" r="8.5"/><circle ${S} cx="12" cy="12" r="2.6"/><circle ${SOLID} cx="12" cy="6.6" r="1"/><circle ${SOLID} cx="17.2" cy="12" r="1"/><circle ${SOLID} cx="12" cy="17.4" r="1"/><circle ${SOLID} cx="6.8" cy="12" r="1"/><path ${S} d="M17.5 4.5a9 9 0 0 1 2.4 3" opacity=".9"/>`,
  spark: `<path ${S} d="M9 3h6v4H9zM10 7v4h4V7M8.5 11h7l-1 3h-5zM12 14v4.5l-1.2 2.2"/><path ${S} d="M12 18.5l1.4 2.2" opacity=".8"/>`,
  belt: `<circle ${S} cx="7" cy="12" r="3.8"/><circle ${S} cx="17" cy="12" r="2.8"/><path ${S} d="M7.6 8.2l8.8 1.3M7.6 15.8l8.8-1.3"/><circle ${SOLID} cx="7" cy="12" r="1"/><circle ${SOLID} cx="17" cy="12" r=".9"/>`,
  wiper: `<path ${S} d="M3 18.5C6 9 18 9 21 18.5"/><path ${S} d="M12 18.5L16.6 9.2"/><circle ${SOLID} cx="12" cy="18.5" r="1.4"/><path ${S} d="M5.8 6.2c3.8-2.6 8.6-2.6 12.4 0" opacity=".7"/>`,
  clutch: `<circle ${S} cx="12" cy="12" r="6.2"/><circle ${S} cx="12" cy="12" r="2.4"/><path ${S} d="M12 3v3M12 18v3M3 12h3M18 12h3M5.6 5.6l2.1 2.1M16.3 16.3l2.1 2.1M18.4 5.6l-2.1 2.1M7.7 16.3l-2.1 2.1"/>`,
  tool: `<path ${S} d="M14.5 6.2a4 4 0 0 0-5 5L4 16.7 7.3 20l5.5-5.5a4 4 0 0 0 5-5l-2.4 2.4-2.3-.6-.6-2.3z"/>`,
  grid: `<rect ${S} x="3.5" y="3.5" width="7" height="7" rx="1.7"/><rect ${S} x="13.5" y="3.5" width="7" height="7" rx="1.7"/><rect ${S} x="3.5" y="13.5" width="7" height="7" rx="1.7"/><rect ${S} x="13.5" y="13.5" width="7" height="7" rx="1.7"/>`,
};

// [pattern, drawing, hue]. The first match wins, so "oil filter" is a filter, not oil.
const RULES = [
  [/فلتر|filter/i, 'filter', 212],
  [/زيت|oil/i, 'oil', 38],
  [/بطار|battery/i, 'battery', 145],
  [/فرامل|تيل|فحمات|brake/i, 'brake', 4],
  [/بوج|شمع|spark/i, 'spark', 275],
  [/سير|كاتين|belt/i, 'belt', 172],
  [/مساح|wiper/i, 'wiper', 190],
  [/دبرياج|كلتش|clutch/i, 'clutch', 24],
];

const FALLBACK_HUES = [330, 95, 255, 52, 200, 15];

function hueFromText(text) {
  let n = 0;
  for (const ch of String(text || '')) n += ch.codePointAt(0);
  return FALLBACK_HUES[n % FALLBACK_HUES.length];
}

// Category chips wear the same drawings and hues as the tiles. The tile rules match product
// names, so the plural category names get their own list here (زيوت, فلاتر ...), and only
// "الكل" and the accessories bucket need a drawing of their own.
const CATEGORY_KINDS = [
  [/^الكل$|^all$/i, 'grid', 45],
  [/فلاتر|فلتر|filter/i, 'filter', 212],
  [/زيوت|زيت|oil/i, 'oil', 38],
  [/فرامل|تيل|فحمات|brake/i, 'brake', 4],
  [/كهرب|بوج|شمع|spark|electric/i, 'spark', 275],
  [/ميكانيك|دبرياج|كلتش|clutch|mechanic/i, 'clutch', 24],
  [/بطار|battery/i, 'battery', 145],
  [/سيور|سير|كاتين|belt/i, 'belt', 172],
  [/مساح|wiper/i, 'wiper', 190],
  [/إكسسوار|اكسسوار|accessor/i, 'tool', 330],
];

export function categoryVisual(label) {
  const own = CATEGORY_KINDS.find(([re]) => re.test(label || ''));
  if (!own) return itemVisual('', label || '');
  return { kind: own[1], hue: own[2], svg: `<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">${DRAWINGS[own[1]]}</svg>` };
}

// What to draw for one product. The name wins; the category name is the second clue.
export function itemVisual(name, categoryName = '') {
  const text = `${name || ''} ${categoryName || ''}`;
  const own = RULES.find(([re]) => re.test(name || '')) || RULES.find(([re]) => re.test(text));
  const kind = own ? own[1] : 'tool';
  const hue = own ? own[2] : hueFromText(categoryName || name);
  return { kind, hue, svg: `<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">${DRAWINGS[kind]}</svg>` };
}
