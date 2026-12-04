// AUTO PRO phase 3 - pure cashier maths (no database): change, percentage and invoice-level discounts.
// Phase 2 postSale takes per-line discounts, so an invoice-level discount is spread over the lines.

export function computeChange(totalDuePiastres, cashTenderedPiastres) {
  const due = Math.max(0, Math.round(totalDuePiastres));
  const given = Math.max(0, Math.round(cashTenderedPiastres));
  return { change: Math.max(0, given - due), shortfall: Math.max(0, due - given) };
}

export function percentOf(amountPiastres, percent) {
  const p = Number(percent);
  if (!Number.isFinite(p) || p < 0 || p > 100) throw new Error('النسبة يجب أن تكون بين 0 و 100.');
  return Math.round((amountPiastres * p) / 100);
}

// lines: [{ qty, unitPrice, discount }]. Returns new per-line discounts (existing discount + share).
// Shares are proportional to each line's net value; the last line absorbs the rounding remainder.
export function spreadInvoiceDiscount(lines, invoiceDiscountPiastres) {
  const extra = Math.round(invoiceDiscountPiastres || 0);
  if (extra < 0) throw new Error('الخصم غير صالح.');
  const nets = lines.map((l) => l.qty * l.unitPrice - (l.discount || 0));
  const subtotal = nets.reduce((a, n) => a + n, 0);
  if (extra > subtotal) throw new Error('الخصم أكبر من إجمالي الفاتورة.');
  if (extra === 0 || subtotal === 0) return lines.map((l) => l.discount || 0);
  const shares = nets.map((n) => Math.floor((n * extra) / subtotal));
  let left = extra - shares.reduce((a, b) => a + b, 0);
  // Hand out the leftover piastres one by one to lines that still have room.
  for (let i = shares.length - 1; left > 0; i = (i - 1 + shares.length) % shares.length) {
    if (shares[i] < nets[i]) { shares[i] += 1; left -= 1; }
  }
  return lines.map((l, i) => (l.discount || 0) + shares[i]);
}
