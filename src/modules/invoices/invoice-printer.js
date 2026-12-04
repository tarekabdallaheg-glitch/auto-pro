// AUTO PRO - invoice and receipt HTML. Printing goes through the system print dialog,
// which also offers "Save as PDF". Bluetooth ESC/POS printing is NOT implemented yet.
import { escapeHtml, formatMoney, formatDateTime } from '../../core/utilities.js';

const PAPER_CSS = {
  a4: '@page{size:A4;margin:12mm} body{font-size:13px;max-width:180mm;margin:0 auto}',
  '80': '@page{size:80mm auto;margin:2mm} body{font-size:11px;width:72mm}',
  '58': '@page{size:58mm auto;margin:1mm} body{font-size:10px;width:54mm}',
};

const METHOD_LABEL = { cash: 'نقدي', card: 'بطاقة', transfer: 'تحويل/InstaPay', wallet: 'محفظة', credit: 'آجل' };

export function buildInvoiceHtml(sale, settings, paper = 'a4') {
  const css = PAPER_CSS[paper] || PAPER_CSS.a4;
  const rows = (sale.items || []).map((it) => `
    <tr>
      <td>${escapeHtml(it.productName)}<div class="muted">${escapeHtml(it.productCode || '')}</div></td>
      <td class="num">${it.qty}${it.qtyReturned ? ` <span class="muted">(مرتجع ${it.qtyReturned})</span>` : ''}</td>
      <td class="num">${escapeHtml(formatMoney(it.unitPricePiastres))}</td>
      <td class="num">${escapeHtml(formatMoney(it.lineTotalPiastres))}</td>
    </tr>`).join('');
  const original = sale.originalTotalPiastres ?? sale.totalPiastres;
  const returned = sale.returnedPiastres || 0;
  const payments = (sale.payments || []).map((p) => `<div>${escapeHtml(METHOD_LABEL[p.method] || p.method)}: ${escapeHtml(formatMoney(p.amountPiastres))}</div>`).join('');
  const cancelled = sale.status === 'cancelled'
    ? `<p class="stamp">ملغاة - السبب: ${escapeHtml(sale.cancelReason || '')}</p>` : '';
  return `<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8">
<title>فاتورة ${escapeHtml(sale.serial)}</title>
<style>
  ${css}
  body{font-family:Tahoma,'Arial',sans-serif;color:#000;background:#fff}
  h1{font-size:1.3em;margin:0 0 4px;text-align:center}
  .muted{color:#555;font-size:.85em}
  .center{text-align:center}
  table{width:100%;border-collapse:collapse;margin:8px 0}
  th,td{border-bottom:1px dashed #999;padding:3px 2px;text-align:right;vertical-align:top}
  th{font-weight:700}
  .num{text-align:left;white-space:nowrap}
  .totals{margin-top:6px}
  .totals div{display:flex;justify-content:space-between;padding:2px 0}
  .stamp{border:2px solid #900;color:#900;padding:4px;text-align:center;font-weight:700}
</style></head><body>
  <h1>${escapeHtml(settings.businessName || 'AUTO PRO')}</h1>
  <div class="center muted">${escapeHtml(settings.businessSubtitle || '')}</div>
  ${settings.businessPhone ? `<div class="center muted">${escapeHtml(settings.businessPhone)}</div>` : ''}
  ${settings.businessAddress ? `<div class="center muted">${escapeHtml(settings.businessAddress)}</div>` : ''}
  <hr />
  <div>رقم الفاتورة: <strong>${escapeHtml(sale.serial)}</strong></div>
  <div>التاريخ: ${escapeHtml(formatDateTime(sale.createdAt))}</div>
  ${sale.customerName ? `<div>العميل: ${escapeHtml(sale.customerName)}</div>` : '<div>العميل: نقدي</div>'}
  ${cancelled}
  <table>
    <thead><tr><th>الصنف</th><th class="num">الكمية</th><th class="num">السعر</th><th class="num">الإجمالي</th></tr></thead>
    <tbody>${rows}</tbody>
  </table>
  <div class="totals">
    <div><span>الإجمالي قبل المرتجعات</span><span>${escapeHtml(formatMoney(original))}</span></div>
    ${returned ? `<div><span>المرتجع</span><span>${escapeHtml(formatMoney(returned))}</span></div>` : ''}
    <div><strong><span>الصافي</span><span>${escapeHtml(formatMoney(sale.totalPiastres))}</span></strong></div>
    <div><span>المدفوع</span><span>${escapeHtml(formatMoney(sale.paidPiastres || 0))}</span></div>
    <div><span>المتبقي (آجل)</span><span>${escapeHtml(formatMoney(sale.duePiastres || 0))}</span></div>
  </div>
  <div class="muted">${payments}</div>
  <p class="center muted">شكراً لتعاملكم معنا</p>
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
