// AUTO PRO - sales, held sales, returns and cancellations.
// Every money or stock effect of a sale happens in ONE transaction: it all lands or none of it does.
import { uuid, nowIso } from '../../core/utilities.js';
import { nextNumber, logAudit } from '../../core/database.js';
import { applyStockMovement, ensureDefaultWarehouse, DEFAULT_WAREHOUSE_ID } from '../inventory/stock-service.js';

export const PAYMENT_METHODS = ['cash', 'card', 'transfer', 'wallet'];

const SALE_TABLES = (db) => [
  db.products, db.stock, db.stockMovements, db.settings, db.counters, db.sales, db.saleItems,
  db.invoices, db.cashTransactions, db.customers, db.auditLogs, db.salesReturns,
];

function validateLines(lines) {
  if (!Array.isArray(lines) || lines.length === 0) throw new Error('أضف صنفاً واحداً على الأقل.');
  return lines.map((l) => {
    const qty = Number(l.qty);
    const unitPricePiastres = Number(l.unitPricePiastres);
    const discountPiastres = Number(l.discountPiastres ?? 0);
    if (!l.productId) throw new Error('صنف غير محدد في السطر.');
    if (!Number.isInteger(qty) || qty <= 0) throw new Error('الكمية يجب أن تكون عدداً صحيحاً أكبر من صفر.');
    if (!Number.isInteger(unitPricePiastres) || unitPricePiastres < 0) throw new Error('السعر غير صالح.');
    if (!Number.isInteger(discountPiastres) || discountPiastres < 0) throw new Error('الخصم غير صالح.');
    return { productId: l.productId, qty, unitPricePiastres, discountPiastres };
  });
}

function validatePayments(payments) {
  return (payments || []).filter((p) => Number(p.amountPiastres) > 0).map((p) => {
    if (!PAYMENT_METHODS.includes(p.method)) throw new Error('طريقة دفع غير معروفة.');
    const amountPiastres = Number(p.amountPiastres);
    if (!Number.isInteger(amountPiastres) || amountPiastres <= 0) throw new Error('مبلغ الدفع غير صالح.');
    return { method: p.method, amountPiastres };
  });
}

// Split a refund across the payment methods the customer actually used, so the money goes back the
// way it came. `collected` is what is still refundable per method (already-returned money removed).
// Leftover piastres go to the method with the largest remainder, so the parts always add up exactly.
export function splitRefundByMethod(collected, amount) {
  const total = Object.values(collected).reduce((a, v) => a + v, 0);
  const out = {};
  if (amount <= 0 || total <= 0) return out;
  const entries = Object.entries(collected).filter(([, v]) => v > 0);
  if (amount >= total) {
    for (const [method, value] of entries) out[method] = value;
    return out;
  }
  const shares = entries.map(([method, value]) => [method, Math.floor((value * amount) / total), (value * amount) % total, value]);
  let left = amount - shares.reduce((a, s) => a + s[1], 0);
  for (const share of [...shares].sort((a, b) => b[2] - a[2])) {
    if (left <= 0) break;
    if (share[1] < share[3]) { share[1] += 1; left -= 1; }
  }
  for (const [method, value] of shares) if (value > 0) out[method] = value;
  return out;
}

// Post a sale. `clientRequestId` makes a double-tap harmless: the same request returns the same sale.
export async function postSale(db, { lines, customerId = null, payments = [], note = null, clientRequestId = null, cashReceivedPiastres = null }) {
  const cleanLines = validateLines(lines);
  const cleanPayments = validatePayments(payments);
  await ensureDefaultWarehouse(db);

  return db.transaction('rw', SALE_TABLES(db), async () => {
    if (clientRequestId) {
      const existing = await db.sales.filter((s) => s.clientRequestId === clientRequestId).first();
      if (existing) return { saleId: existing.id, serial: existing.serial, duplicate: true };
    }

    const saleId = uuid();
    const createdAt = nowIso();
    let subtotal = 0;
    let cogs = 0;
    const itemRows = [];

    for (const l of cleanLines) {
      const product = await db.products.get(l.productId);
      if (!product) throw new Error('صنف غير موجود.');
      if (product.status !== 'active') throw new Error(`الصنف "${product.name}" غير نشط.`);
      const lineTotal = l.qty * l.unitPricePiastres - l.discountPiastres;
      if (lineTotal < 0) throw new Error(`الخصم أكبر من سعر الصنف "${product.name}".`);
      const unitCost = product.avgCostPiastres || 0;
      await applyStockMovement(db, {
        productId: product.id, delta: -l.qty, type: 'sale', refType: 'sale', refId: saleId,
        unitCostPiastres: unitCost, warehouseId: DEFAULT_WAREHOUSE_ID,
      });
      subtotal += lineTotal;
      cogs += l.qty * unitCost;
      itemRows.push({
        id: uuid(), saleId, productId: product.id, productCode: product.code, productName: product.name,
        qty: l.qty, unitPricePiastres: l.unitPricePiastres, discountPiastres: l.discountPiastres,
        lineTotalPiastres: lineTotal, unitCostPiastres: unitCost, qtyReturned: 0, returnedPiastres: 0,
      });
    }

    const paid = cleanPayments.reduce((acc, p) => acc + p.amountPiastres, 0);
    const due = subtotal - paid;
    if (due < 0) throw new Error('المبلغ المدفوع أكبر من إجمالي الفاتورة.');
    // The sale keeps the net (paidPiastres) so returns and reports stay as they were; the cash
    // the customer handed over and the change given back are stored next to it for the drawer.
    const cashNet = cleanPayments.filter((p) => p.method === 'cash').reduce((acc, p) => acc + p.amountPiastres, 0);
    if (cashReceivedPiastres !== null && cashReceivedPiastres !== undefined) {
      if (!Number.isInteger(cashReceivedPiastres) || cashReceivedPiastres < cashNet) {
        throw new Error('المبلغ المستلم نقداً أقل من صافي النقد المسجل.');
      }
    }
    const cashReceived = cashReceivedPiastres === null || cashReceivedPiastres === undefined ? cashNet : cashReceivedPiastres;
    const change = cashReceived - cashNet;
    let customer = null;
    if (due > 0) {
      if (!customerId) throw new Error('يوجد باقٍ آجل: اختر عميلاً أولاً.');
      customer = await db.customers.get(customerId);
      if (!customer) throw new Error('العميل غير موجود.');
    }

    const serial = await nextNumber(db, 'INV', 'INV', 6);
    await db.sales.add({
      id: saleId, serial, status: 'posted', customerId: customerId || null, clientRequestId,
      totalPiastres: subtotal, originalTotalPiastres: subtotal, paidPiastres: paid, duePiastres: due,
      cashReceivedPiastres: cashReceived, changePiastres: change,
      returnedPiastres: 0, cogsPiastres: cogs, grossProfitPiastres: subtotal - cogs,
      payments: cleanPayments, note, createdAt,
    });
    await db.saleItems.bulkAdd(itemRows);
    await db.invoices.add({ id: uuid(), number: serial, refType: 'sale', refId: saleId, createdAt });
    for (const p of cleanPayments) {
      await db.cashTransactions.add({
        id: uuid(), type: 'sale', direction: 'in', amountPiastres: p.amountPiastres, method: p.method,
        refType: 'sale', refId: saleId, description: `بيع ${serial}`, createdAt,
      });
    }
    if (due > 0) {
      await db.customers.update(customerId, { balancePiastres: (customer.balancePiastres || 0) + due });
    }
    await logAudit(db, { action: 'sale.posted', entityType: 'sale', entityId: saleId, details: { serial, total: subtotal, paid, due, cashReceived, change } });
    return { saleId, serial, totalPiastres: subtotal, paidPiastres: paid, duePiastres: due, cashReceivedPiastres: cashReceived, changePiastres: change, duplicate: false };
  });
}

// Partial return, or full cancellation when cancel=true (cancel needs a reason and returns every remaining unit).
export async function returnSaleItems(db, saleId, items = [], { reason = '', cancel = false } = {}) {
  if (cancel && !String(reason).trim()) throw new Error('سبب الإلغاء مطلوب.');
  return db.transaction('rw', SALE_TABLES(db), async () => {
    const sale = await db.sales.get(saleId);
    if (!sale) throw new Error('الفاتورة غير موجودة.');
    if (sale.status !== 'posted') throw new Error(`لا يمكن تنفيذ مرتجع على فاتورة حالتها "${sale.status}".`);

    const rows = await db.saleItems.where('saleId').equals(saleId).toArray();
    const byId = new Map(rows.map((r) => [r.id, { ...r }]));

    let requests = items.map((i) => ({ saleItemId: i.saleItemId, qty: Number(i.qty) }));
    if (cancel) {
      requests = rows
        .filter((r) => r.qty - r.qtyReturned > 0)
        .map((r) => ({ saleItemId: r.id, qty: r.qty - r.qtyReturned }));
    }
    if (requests.length === 0) throw new Error('لا توجد كميات متبقية للاسترجاع.');

    const seen = new Set();
    let refund = 0;
    let returnedCost = 0;
    const returnLines = [];
    for (const req of requests) {
      if (seen.has(req.saleItemId)) throw new Error('الصنف مكرر في طلب المرتجع.');
      seen.add(req.saleItemId);
      const row = byId.get(req.saleItemId);
      if (!row) throw new Error('سطر الفاتورة غير موجود.');
      if (!Number.isInteger(req.qty) || req.qty <= 0) throw new Error('كمية المرتجع يجب أن تكون عدداً صحيحاً أكبر من صفر.');
      const remaining = row.qty - row.qtyReturned;
      if (req.qty > remaining) throw new Error(`الكمية المرتجعة (${req.qty}) أكبر من المتاح للاسترجاع (${remaining}) للصنف "${row.productName}".`);

      // Last unit of a line gets the rounding remainder, so the totals always add up exactly.
      const amount = req.qty === remaining
        ? row.lineTotalPiastres - row.returnedPiastres
        : Math.round((row.lineTotalPiastres * req.qty) / row.qty);

      await applyStockMovement(db, {
        productId: row.productId, delta: req.qty, type: 'sale_return', refType: 'sale', refId: saleId,
        unitCostPiastres: row.unitCostPiastres, note: reason || null, warehouseId: DEFAULT_WAREHOUSE_ID,
      });
      row.qtyReturned += req.qty;
      row.returnedPiastres += amount;
      byId.set(row.id, row);
      await db.saleItems.update(row.id, { qtyReturned: row.qtyReturned, returnedPiastres: row.returnedPiastres });
      refund += amount;
      returnedCost += req.qty * row.unitCostPiastres;
      returnLines.push({ saleItemId: row.id, productName: row.productName, qty: req.qty, amountPiastres: amount });
    }

    // Reduce what the customer still owes first; the rest goes back through the methods they paid with.
    const reduceDue = Math.min(refund, sale.duePiastres || 0);
    const cashOut = refund - reduceDue;
    if (reduceDue > 0) {
      const customer = await db.customers.get(sale.customerId);
      if (customer) await db.customers.update(customer.id, { balancePiastres: (customer.balancePiastres || 0) - reduceDue });
    }
    // Refund through the methods the customer paid with. Older return rows recorded cash only.
    const refunds = [];
    if (cashOut > 0) {
      const priorReturns = await db.salesReturns.where('saleId').equals(saleId).toArray();
      const alreadyRefunded = {};
      for (const r of priorReturns) {
        if (Array.isArray(r.refunds) && r.refunds.length) {
          for (const f of r.refunds) alreadyRefunded[f.method] = (alreadyRefunded[f.method] || 0) + f.amountPiastres;
        } else {
          alreadyRefunded.cash = (alreadyRefunded.cash || 0) + (r.amountPiastres || 0);
        }
      }
      const stillRefundable = {};
      for (const p of sale.payments || []) {
        stillRefundable[p.method] = (stillRefundable[p.method] || 0) + p.amountPiastres;
      }
      for (const method of Object.keys(stillRefundable)) {
        stillRefundable[method] -= alreadyRefunded[method] || 0;
        if (stillRefundable[method] <= 0) delete stillRefundable[method];
      }
      const byMethod = splitRefundByMethod(stillRefundable, cashOut);
      const allocated = Object.values(byMethod).reduce((a, v) => a + v, 0);
      if (cashOut - allocated > 0) byMethod.cash = (byMethod.cash || 0) + (cashOut - allocated);
      const createdAt = nowIso();
      for (const [method, amountPiastres] of Object.entries(byMethod)) {
        await db.cashTransactions.add({
          id: uuid(), type: 'refund', direction: 'out', amountPiastres, method,
          refType: 'sale', refId: saleId, description: `مرتجع ${sale.serial}`, createdAt,
        });
        refunds.push({ method, amountPiastres });
      }
    }

    const allReturned = [...byId.values()].every((r) => r.qtyReturned === r.qty);
    const newTotal = sale.totalPiastres - refund;
    const newCogs = sale.cogsPiastres - returnedCost;
    const newStatus = allReturned ? (cancel ? 'cancelled' : 'returned') : 'posted';
    await db.sales.update(saleId, {
      status: newStatus,
      totalPiastres: newTotal,
      duePiastres: (sale.duePiastres || 0) - reduceDue,
      returnedPiastres: (sale.returnedPiastres || 0) + refund,
      cogsPiastres: newCogs,
      grossProfitPiastres: newTotal - newCogs,
      ...(cancel ? { cancelReason: reason.trim(), cancelledAt: nowIso() } : {}),
    });
    await db.salesReturns.add({
      id: uuid(), saleId, amountPiastres: refund, reason: reason.trim() || null,
      cancel, lines: returnLines, refunds, createdAt: nowIso(),
    });
    await logAudit(db, {
      action: cancel ? 'sale.cancelled' : 'sale.returned', entityType: 'sale', entityId: saleId,
      details: { serial: sale.serial, refund, reduceDue, cashOut, refunds, reason: reason.trim() || null },
    });
    return { refund, reduceDue, cashOut, status: newStatus };
  });
}

export async function cancelSale(db, saleId, reason) {
  return returnSaleItems(db, saleId, [], { reason, cancel: true });
}

// Held sales: a cart saved for later. No stock, money or invoice number is touched.
export async function holdCart(db, { lines, customerId = null, note = null }) {
  const cleanLines = validateLines(lines);
  const id = uuid();
  await db.sales.add({ id, status: 'held', heldLines: cleanLines, customerId, note, createdAt: nowIso() });
  return id;
}

export async function listHeldCarts(db) {
  return (await db.sales.where('status').equals('held').toArray()).sort((a, b) => a.createdAt.localeCompare(b.createdAt));
}

export async function resumeHeldCart(db, id) {
  return db.transaction('rw', db.sales, async () => {
    const held = await db.sales.get(id);
    if (!held || held.status !== 'held') throw new Error('الفاتورة المعلقة غير موجودة.');
    await db.sales.delete(id);
    return { lines: held.heldLines, customerId: held.customerId, note: held.note };
  });
}

export async function listInvoices(db) {
  const rows = await db.sales.toArray();
  return rows.filter((s) => s.status !== 'held' && s.serial).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export async function getSaleDetail(db, saleId) {
  const sale = await db.sales.get(saleId);
  if (!sale) return null;
  const items = await db.saleItems.where('saleId').equals(saleId).toArray();
  const returns = await db.salesReturns.where('saleId').equals(saleId).toArray();
  return { ...sale, items, returns };
}
