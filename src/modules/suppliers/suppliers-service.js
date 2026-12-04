// AUTO PRO phase 3 - suppliers: edit, pay by any method, statement, purchase returns.
import { uuid, nowIso } from '../../core/utilities.js';
import { logAudit } from '../../core/database.js';
import { applyStockMovement, DEFAULT_WAREHOUSE_ID } from '../inventory/stock-service.js';
import { positiveInt, checkMethod, cleanText } from '../phase3/common.js';

export async function updateSupplier(db, id, { name, phone = '', note = null }) {
  const clean = cleanText(name, { required: true, message: 'الاسم مطلوب.', max: 80 });
  await db.transaction('rw', [db.suppliers, db.auditLogs], async () => {
    if (!(await db.suppliers.get(id))) throw new Error('المورد غير موجود.');
    await db.suppliers.update(id, { name: clean, phone: cleanText(phone, { max: 30 }), note: cleanText(note) });
    await logAudit(db, { action: 'supplier.updated', entityType: 'supplier', entityId: id });
  });
}

// Like phase 2 paySupplier, but the money can come out of any treasury (cash, card, transfer, wallet).
export async function paySupplierBy(db, supplierId, amountPiastres, { method = 'cash', note = null } = {}) {
  const amount = positiveInt(amountPiastres, 'مبلغ السداد غير صالح.');
  checkMethod(method);
  return db.transaction('rw', [db.suppliers, db.supplierPayments, db.purchases, db.cashTransactions, db.auditLogs], async () => {
    const supplier = await db.suppliers.get(supplierId);
    if (!supplier) throw new Error('المورد غير موجود.');
    const owed = supplier.balancePiastres || 0;
    if (amount > owed) throw new Error('مبلغ السداد أكبر من المستحق للمورد.');
    // Settle the oldest unpaid purchases first.
    let left = amount;
    const open = (await db.purchases.where('supplierId').equals(supplierId).toArray())
      .filter((p) => p.status === 'posted' && (p.duePiastres || 0) > 0)
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
    for (const p of open) {
      if (left <= 0) break;
      const take = Math.min(left, p.duePiastres);
      await db.purchases.update(p.id, { duePiastres: p.duePiastres - take, paidPiastres: (p.paidPiastres || 0) + take });
      left -= take;
    }
    const createdAt = nowIso();
    await db.supplierPayments.add({ id: uuid(), supplierId, amountPiastres: amount, method, note: cleanText(note), createdAt });
    await db.suppliers.update(supplierId, { balancePiastres: owed - amount });
    await db.cashTransactions.add({
      id: uuid(), type: 'supplier_payment', direction: 'out', amountPiastres: amount, method,
      refType: 'supplier', refId: supplierId, description: `سداد مورد ${supplier.name}`, createdAt,
    });
    await logAudit(db, { action: 'supplier.paid', entityType: 'supplier', entityId: supplierId, details: { amount, method } });
    return { remaining: owed - amount };
  });
}

export async function getSupplierStatement(db, supplierId) {
  const supplier = await db.suppliers.get(supplierId);
  if (!supplier) return null;
  const purchases = await db.purchases.where('supplierId').equals(supplierId).toArray();
  const payments = await db.supplierPayments.where('supplierId').equals(supplierId).toArray();
  const byDate = (a, b) => b.createdAt.localeCompare(a.createdAt);
  return { supplier, purchases: purchases.sort(byDate), payments: payments.sort(byDate) };
}

export async function listCreditors(db) {
  return (await db.suppliers.toArray()).filter((s) => (s.balancePiastres || 0) > 0)
    .sort((a, b) => b.balancePiastres - a.balancePiastres);
}

// Return goods to a supplier (full or partial). Stock goes down; what the supplier is still
// owed is reduced first, the rest comes back as cash in. Average cost is left as it was.
export async function returnPurchaseItems(db, purchaseId, items, { reason = '' } = {}) {
  const tables = [db.products, db.stock, db.stockMovements, db.settings, db.purchases, db.purchaseItems,
    db.purchaseReturns, db.cashTransactions, db.suppliers, db.auditLogs];
  return db.transaction('rw', tables, async () => {
    const purchase = await db.purchases.get(purchaseId);
    if (!purchase) throw new Error('فاتورة الشراء غير موجودة.');
    if (purchase.status !== 'posted') throw new Error('لا يمكن إرجاع هذه الفاتورة.');
    const rows = new Map((await db.purchaseItems.where('purchaseId').equals(purchaseId).toArray()).map((r) => [r.id, { ...r }]));
    const requests = (items || []).map((i) => ({ id: i.purchaseItemId, qty: Number(i.qty) })).filter((i) => i.qty > 0);
    if (!requests.length) throw new Error('اكتب كمية مرتجع لصنف واحد على الأقل.');

    const seen = new Set();
    let refund = 0;
    const lines = [];
    for (const req of requests) {
      if (seen.has(req.id)) throw new Error('الصنف مكرر في طلب المرتجع.');
      seen.add(req.id);
      const row = rows.get(req.id);
      if (!row) throw new Error('سطر الفاتورة غير موجود.');
      if (!Number.isInteger(req.qty)) throw new Error('كمية المرتجع يجب أن تكون عدداً صحيحاً.');
      const remaining = row.qty - (row.qtyReturned || 0);
      if (req.qty > remaining) throw new Error(`الكمية المرتجعة أكبر من المتاح للإرجاع (${remaining}) للصنف "${row.productName}".`);
      const amount = req.qty === remaining
        ? row.lineTotalPiastres - (row.returnedPiastres || 0)
        : Math.round((row.lineTotalPiastres * req.qty) / row.qty);
      await applyStockMovement(db, {
        productId: row.productId, delta: -req.qty, type: 'adjustment', refType: 'purchase_return', refId: purchaseId,
        unitCostPiastres: Math.round(row.lineTotalPiastres / row.qty), note: reason || 'مرتجع مشتريات', warehouseId: DEFAULT_WAREHOUSE_ID,
      });
      await db.purchaseItems.update(row.id, { qtyReturned: (row.qtyReturned || 0) + req.qty, returnedPiastres: (row.returnedPiastres || 0) + amount });
      row.qtyReturned = (row.qtyReturned || 0) + req.qty;
      refund += amount;
      lines.push({ purchaseItemId: row.id, productName: row.productName, qty: req.qty, amountPiastres: amount });
    }

    const reduceDue = Math.min(refund, purchase.duePiastres || 0);
    const cashIn = refund - reduceDue;
    if (reduceDue > 0) {
      const supplier = await db.suppliers.get(purchase.supplierId);
      if (supplier) await db.suppliers.update(supplier.id, { balancePiastres: Math.max(0, (supplier.balancePiastres || 0) - reduceDue) });
    }
    const createdAt = nowIso();
    if (cashIn > 0) {
      await db.cashTransactions.add({
        id: uuid(), type: 'purchase_return', direction: 'in', amountPiastres: cashIn, method: 'cash',
        refType: 'purchase', refId: purchaseId, description: `مرتجع مشتريات ${purchase.number}`, createdAt,
      });
    }
    const allReturned = [...rows.values()].every((r) => (r.qtyReturned || 0) === r.qty);
    await db.purchases.update(purchaseId, {
      status: allReturned ? 'returned' : 'posted',
      totalPiastres: purchase.totalPiastres - refund,
      duePiastres: (purchase.duePiastres || 0) - reduceDue,
      returnedPiastres: (purchase.returnedPiastres || 0) + refund,
    });
    await db.purchaseReturns.add({ id: uuid(), purchaseId, amountPiastres: refund, reason: cleanText(reason), lines, createdAt });
    await logAudit(db, { action: 'purchase.returned', entityType: 'purchase', entityId: purchaseId, details: { number: purchase.number, refund, reduceDue, cashIn } });
    return { refund, reduceDue, cashIn, status: allReturned ? 'returned' : 'posted' };
  });
}
