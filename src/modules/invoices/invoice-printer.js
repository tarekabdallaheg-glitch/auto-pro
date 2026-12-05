// AUTO PRO - invoice and receipt HTML. Printing goes through the system print dialog,
// which also offers "Save as PDF". Bluetooth ESC/POS printing is NOT implemented yet.
//
// The printed page carries the AUTO PRO brand: a wheel-rim mark, the shop details from
// settings, a gold rule and a clear totals block. Same markup for A4, 80mm and 58mm paper;
// the paper only changes sizes and spacing, so a receipt looks like a small version of the invoice.
import { escapeHtml, formatMoney, formatDateTime } from '../../core/utilities.js';

// The invoice prints dates with Latin digits so the whole sheet uses one numeral style.
function invoiceDate(iso) {
  try {
    return new Date(iso).toLocaleString('ar-EG-u-nu-latn', {
      year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
    });
  } catch {
    return formatDateTime(iso);
  }
}

const PAPER_CSS = {
  a4: '@page{size:A4;margin:12mm} body{font-size:13px;max-width:180mm;min-height:272mm;display:flex;flex-direction:column;margin:0 auto}',
  '80': '@page{size:80mm auto;margin:3mm} body{font-size:11px;width:72mm}',
  '58': '@page{size:58mm auto;margin:1.5mm} body{font-size:10px;width:54mm}',
};

const METHOD_LABEL = { cash: 'نقدي', card: 'بطاقة', transfer: 'تحويل/InstaPay', wallet: 'محفظة', credit: 'آجل' };

// The brand mark: a wheel rim with five spokes and a gold hub. Drawn as inline SVG so it prints
// offline, stays sharp at any size, and needs no image file. On thermal paper it drops the navy
// badge and prints as clean line art, which keeps a receipt readable and saves ink.
function brandMark(paper) {
  const mono = paper !== 'a4';
  const ink = mono ? '#000' : '#c9a54a';
  const badge = mono ? '' : '<rect x="1" y="1" width="46" height="46" rx="12" fill="#0b1a2e"/>';
  const spokes = Array.from({ length: 5 }, (_, i) => {
    const a = (Math.PI * 2 * i) / 5 - Math.PI / 2;
    const x1 = (24 + Math.cos(a) * 7).toFixed(1);
    const y1 = (24 + Math.sin(a) * 7).toFixed(1);
    const x2 = (24 + Math.cos(a) * 13.2).toFixed(1);
    const y2 = (24 + Math.sin(a) * 13.2).toFixed(1);
    return `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="${ink}" stroke-width="2.4" stroke-linecap="round"/>`;
  }).join('');
  return `<svg class="brand-svg" viewBox="0 0 48 48" role="img" aria-label="AUTO PRO">
    ${badge}
    <circle cx="24" cy="24" r="13.6" fill="none" stroke="${ink}" stroke-width="3"/>
    ${spokes}
    <circle cx="24" cy="24" r="5" fill="${ink}"/>
    <circle cx="24" cy="24" r="1.7" fill="${mono ? '#fff' : '#0b1a2e'}"/>
  </svg>`;
}

export function buildInvoiceHtml(sale, settings, paper = 'a4') {
  const css = PAPER_CSS[paper] || PAPER_CSS.a4;
  const mono = paper !== 'a4';
  const rows = (sale.items || []).map((it) => `
    <tr>
      <td>${escapeHtml(it.productName)}<div class="muted">${escapeHtml(it.productCode || '')}</div></td>
      <td class="num">${it.qty}${it.qtyReturned ? ` <span class="muted">(مرتجع ${it.qtyReturned})</span>` : ''}</td>
      <td class="num">${escapeHtml(formatMoney(it.unitPricePiastres))}</td>
      <td class="num">${escapeHtml(formatMoney(it.lineTotalPiastres))}</td>
    </tr>`).join('');
  const original = sale.originalTotalPiastres ?? sale.totalPiastres;
  const returned = sale.returnedPiastres || 0;
  const payRows = sale.payments || [];
  // When change was given, the cash line shows what the customer handed over, so it agrees with
  // the المدفوع line above it; a lone cash row would only repeat that line, so it is dropped.
  const showPayRows = !(payRows.length === 1 && payRows[0].method === 'cash' && sale.changePiastres > 0);
  const payList = !showPayRows ? [] : payRows.map((p) => (p.method === 'cash' && sale.changePiastres > 0 && sale.cashReceivedPiastres
    ? { ...p, amountPiastres: sale.cashReceivedPiastres }
    : p));
  const paySummary = payRows.length ? payRows.map((p) => METHOD_LABEL[p.method] || p.method).join(' + ') : '—';
  const cancelled = sale.status === 'cancelled'
    ? `<p class="stamp">ملغاة - السبب: ${escapeHtml(sale.cancelReason || '')}</p>` : '';
  const contact = [settings.businessPhone, settings.businessAddress].filter(Boolean).map((v) => escapeHtml(v)).join(' · ');

  return `<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8">
<title>فاتورة ${escapeHtml(sale.serial)}</title>
<style>
  ${css}
  *{box-sizing:border-box}
  body{font-family:Tahoma,'Segoe UI','Arial',sans-serif;color:#000;background:#fff;-webkit-print-color-adjust:exact;print-color-adjust:exact;margin:0 auto;padding:0}
  .muted{color:#555;font-size:.85em}
  .center{text-align:center}

  /* brand header */
  .brand{display:flex;flex-direction:column;align-items:center;gap:${mono ? '2px' : '4px'};padding:${mono ? '0 0 4px' : '2px 0 8px'}}
  .brand-svg{width:${mono ? '38px' : '72px'};height:${mono ? '38px' : '72px'};display:block}
  .brand-name{font-size:${mono ? '1.15em' : '1.7em'};font-weight:700;letter-spacing:.06em}
  .brand-sub{font-size:${mono ? '.8em' : '.95em'};color:#444}
  .brand-contact{font-size:${mono ? '.78em' : '.9em'};color:#444;text-align:center}
  .rule{height:${mono ? '1px' : '3px'};background:${mono ? '#000' : '#c9a54a'};margin:${mono ? '4px 0 6px' : '6px 0 10px'};border-radius:2px}

  /* invoice meta */
  .meta{display:grid;grid-template-columns:${mono ? '1fr' : '1fr 1fr'};gap:${mono ? '1px' : '4px 18px'};margin:0 0 ${mono ? '6px' : '12px'};font-size:${mono ? '.85em' : '.95em'}}
  .meta div{display:flex;justify-content:space-between;gap:10px;padding:${mono ? '1px 0' : '4px 0'};border-bottom:${mono ? '0' : '1px solid #eee'}}
  .meta .label{color:#555}
  .meta strong{font-weight:700}

  table{width:100%;border-collapse:collapse;margin:${mono ? '4px 0' : '10px 0 14px'}}
  th,td{border-bottom:${mono ? '1px dashed #999' : '1px solid #e2e2e2'};padding:${mono ? '3px 2px' : '7px 6px'};text-align:right;vertical-align:top}
  th{font-weight:700;background:${mono ? 'transparent' : '#0b1a2e'};color:${mono ? '#000' : '#fff'};font-size:${mono ? '.95em' : '.95em'}}
  tbody tr:nth-child(even) td{background:${mono ? 'transparent' : '#f7f8fa'}}
  .num{text-align:left;white-space:nowrap}

  /* totals */
  .totals{margin:${mono ? '4px 0' : '0 0 10px'};margin-inline-start:auto;width:${mono ? '100%' : '62mm'};border-top:${mono ? '1px dashed #999' : '2px solid #0b1a2e'};padding-top:6px}
  .totals div{display:flex;justify-content:space-between;padding:${mono ? '2px 0' : '4px 0'};font-size:${mono ? '.9em' : '.95em'}}
  .totals .net{border-top:${mono ? '1px solid #000' : '2px solid #c9a54a'};margin-top:4px;padding-top:${mono ? '3px' : '6px'};font-size:${mono ? '1.05em' : '1.25em'};font-weight:700}
  .stamp{border:2px solid #900;color:#900;padding:4px;text-align:center;font-weight:700;margin:6px 0}

  /* footer */
  .foot{margin-top:${mono ? '6px' : '16px'};text-align:center}
  .foot-thanks{font-weight:700;font-size:${mono ? '.95em' : '1.05em'}}
  .foot-note{color:#555;font-size:${mono ? '.75em' : '.8em'};margin-top:2px}
  .foot-bar{height:3px;background:#c9a54a;border-radius:2px;margin:${mono ? '5px auto 0' : '8px auto 0'};width:${mono ? '40%' : '30mm'}}
  ${mono ? '' : '.foot{margin-top:auto}'}
</style></head><body>
  <div class="brand">
    ${brandMark(paper)}
    <div class="brand-name">${escapeHtml(settings.businessName || 'AUTO PRO')}</div>
    ${settings.businessSubtitle ? `<div class="brand-sub">${escapeHtml(settings.businessSubtitle)}</div>` : ''}
    ${contact ? `<div class="brand-contact">${contact}</div>` : ''}
  </div>
  <div class="rule"></div>

  <div class="meta">
    <div><span class="label">رقم الفاتورة</span><strong>${escapeHtml(sale.serial)}</strong></div>
    <div><span class="label">التاريخ</span><span>${escapeHtml(invoiceDate(sale.createdAt))}</span></div>
    <div><span class="label">العميل</span><span>${sale.customerName ? escapeHtml(sale.customerName) : 'نقدي'}</span></div>
    <div><span class="label">طريقة الدفع</span><span>${escapeHtml(paySummary)}</span></div>
  </div>
  ${cancelled}

  <table>
    <thead><tr><th>الصنف</th><th class="num">الكمية</th><th class="num">السعر</th><th class="num">الإجمالي</th></tr></thead>
    <tbody>${rows}</tbody>
  </table>

  <div class="totals">
    <div><span>الإجمالي قبل المرتجعات</span><span>${escapeHtml(formatMoney(original))}</span></div>
    ${returned ? `<div><span>المرتجع</span><span>${escapeHtml(formatMoney(returned))}</span></div>` : ''}
    <div class="net"><span>الصافي</span><span>${escapeHtml(formatMoney(sale.totalPiastres))}</span></div>
    <div><span>المدفوع</span><span>${escapeHtml(formatMoney(sale.changePiastres > 0 ? (sale.cashReceivedPiastres || sale.paidPiastres || 0) : (sale.paidPiastres || 0)))}</span></div>
    ${sale.changePiastres > 0 ? `<div><span>الباقي</span><span>${escapeHtml(formatMoney(sale.changePiastres))}</span></div>` : ''}
    <div><span>المتبقي (آجل)</span><span>${escapeHtml(formatMoney(sale.duePiastres || 0))}</span></div>
    ${payList.map((p) => `<div class="muted"><span>${escapeHtml(METHOD_LABEL[p.method] || p.method)}</span><span>${escapeHtml(formatMoney(p.amountPiastres))}</span></div>`).join('')}
  </div>

  <div class="foot">
    <div class="foot-thanks">شكراً لتعاملكم معنا</div>
    <div class="foot-note">${escapeHtml(settings.businessName || 'AUTO PRO')} · فاتورة إلكترونية</div>
    <div class="foot-bar"></div>
  </div>
</body></html>`;
}

// Print by loading the HTML into a hidden iframe. The browser's print dialog handles paper and PDF.
export function printHtml(html) {
  const frame = document.createElement('iframe');
  frame.setAttribute('aria-hidden', 'true');
  Object.assign(frame.style, { position: 'fixed', right: '0', bottom: '0', width: '0', height: '0', border: '0' });
  document.body.appendChild(frame);
  const doc = frame.contentWindow.document;
  doc.open();
  doc.write(html);
  doc.close();
  setTimeout(() => {
    try {
      frame.contentWindow.focus();
      frame.contentWindow.print();
    } finally {
      setTimeout(() => frame.remove(), 1500);
    }
  }, 300);
}
