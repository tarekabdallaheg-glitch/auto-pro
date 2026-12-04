// AUTO PRO - draws an invoice onto a canvas. The browser shapes Arabic text correctly here,
// so the same drawing feeds the PDF writer (A4) and the thermal printer (58mm / 80mm).
import { formatMoney, formatDateTime } from '../../core/utilities.js';

const METHOD_LABEL = { cash: 'نقدي', card: 'بطاقة', transfer: 'تحويل/InstaPay', wallet: 'محفظة', credit: 'آجل' };
export const PAPER_WIDTH = { a4: 1240, '58': 384, '80': 576 };

export async function renderInvoiceCanvas(sale, settings, kind = 'a4') {
  const isA4 = kind === 'a4';
  const W = PAPER_WIDTH[kind] || PAPER_WIDTH.a4;
  const pad = isA4 ? 70 : 14;
  const base = isA4 ? 26 : (kind === '58' ? 20 : 23);
  const font = (size, bold = false) => `${bold ? '700' : '400'} ${size}px "Cairo AP", Tahoma, Arial, sans-serif`;
  try {
    await Promise.all([document.fonts.load(font(20)), document.fonts.load(font(20, true))]);
  } catch { /* fall back to system fonts */ }

  const H0 = 8000;
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H0;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, W, H0);
  ctx.fillStyle = '#000';
  ctx.textBaseline = 'top';
  const L = pad;
  const R = W - pad;
  const C = W / 2;
  let y = pad;
  const lineH = (size) => Math.round(size * 1.5);

  const wrap = (str, size, maxW, bold = false) => {
    ctx.font = font(size, bold);
    const words = String(str ?? '').split(/\s+/).filter(Boolean);
    const lines = [];
    let cur = '';
    for (const w of words) {
      const t = cur ? `${cur} ${w}` : w;
      if (ctx.measureText(t).width <= maxW) cur = t;
      else { if (cur) lines.push(cur); cur = w; }
    }
    if (cur) lines.push(cur);
    return lines.length ? lines : [''];
  };
  const draw = (str, x, size, align, bold = false) => {
    ctx.font = font(size, bold);
    ctx.textAlign = align;
    ctx.fillText(String(str), x, y);
  };
  const center = (str, size, bold = false) => { draw(str, C, size, 'center', bold); y += lineH(size); };
  const para = (str, size, { maxW = R - L, bold = false, x = R, align = 'right' } = {}) => {
    for (const ln of wrap(str, size, maxW, bold)) { draw(ln, x, size, align, bold); y += lineH(size); }
  };
  const hr = () => {
    ctx.strokeStyle = '#000';
    ctx.lineWidth = 2;
    ctx.setLineDash(isA4 ? [] : [5, 5]);
    ctx.beginPath(); ctx.moveTo(L, y); ctx.lineTo(R, y); ctx.stroke();
    ctx.setLineDash([]);
    y += Math.round(base * 0.7);
  };
  const pair = (label, value, { bold = false, size = base } = {}) => {
    draw(label, R, size, 'right', bold);
    draw(value, L, size, 'left', bold);
    y += lineH(size);
  };

  // Header
  center(settings.businessName || 'AUTO PRO', base + 10, true);
  if (settings.businessSubtitle) center(settings.businessSubtitle, base - 4);
  if (settings.businessPhone) center(settings.businessPhone, base - 4);
  if (settings.businessAddress) center(settings.businessAddress, base - 4);
  y += 6; hr();

  // Document info
  pair('رقم الفاتورة', sale.serial, { bold: true });
  pair('التاريخ', formatDateTime(sale.createdAt));
  pair('العميل', sale.customerName || 'نقدي');
  if (sale.status === 'cancelled') {
    y += 4;
    center(`ملغاة - ${sale.cancelReason || ''}`, base, true);
  }
  y += 6; hr();

  // Items
  if (isA4) {
    const nameMax = W * 0.42;
    draw('الصنف', R, base, 'right', true);
    draw('الكمية', W * 0.56, base, 'center', true);
    draw('السعر', W * 0.80, base, 'right', true);
    draw('الإجمالي', L, base, 'left', true);
    y += lineH(base); hr();
    for (const it of sale.items || []) {
      const rowTop = y;
      const nameLines = wrap(it.productName, base, nameMax);
      nameLines.forEach((ln, i) => { y = rowTop + i * lineH(base); draw(ln, R, base, 'right'); });
      const endName = rowTop + nameLines.length * lineH(base);
      y = rowTop;
      draw(`${it.qty}${it.qtyReturned ? ` (مرتجع ${it.qtyReturned})` : ''}`, W * 0.56, base, 'center');
      draw(formatMoney(it.unitPricePiastres), W * 0.80, base, 'right');
      draw(formatMoney(it.lineTotalPiastres), L, base, 'left');
      y = endName + Math.round(base * 0.3);
    }
  } else {
    for (const it of sale.items || []) {
      para(it.productName, base, { bold: true });
      draw(`${it.qty} × ${formatMoney(it.unitPricePiastres)}${it.qtyReturned ? ` (مرتجع ${it.qtyReturned})` : ''}`, R, base - 2, 'right');
      draw(formatMoney(it.lineTotalPiastres), L, base - 2, 'left');
      y += lineH(base - 2) + 4;
    }
  }
  y += 4; hr();

  // Totals
  const original = sale.originalTotalPiastres ?? sale.totalPiastres;
  pair('الإجمالي قبل المرتجعات', formatMoney(original));
  if (sale.returnedPiastres) pair('المرتجع', formatMoney(sale.returnedPiastres));
  pair('الصافي', formatMoney(sale.totalPiastres), { bold: true, size: base + 4 });
  pair('المدفوع', formatMoney(sale.paidPiastres || 0));
  pair('المتبقي (آجل)', formatMoney(sale.duePiastres || 0));
  y += 4;
  for (const p of sale.payments || []) pair(METHOD_LABEL[p.method] || p.method, formatMoney(p.amountPiastres), { size: base - 2 });
  y += 10; hr();
  center('شكراً لتعاملكم معنا', base);

  // Crop the drawing to its real height
  const out = document.createElement('canvas');
  out.width = W;
  out.height = y + pad;
  const octx = out.getContext('2d');
  octx.fillStyle = '#fff';
  octx.fillRect(0, 0, W, out.height);
  octx.drawImage(canvas, 0, 0);
  return out;
}
