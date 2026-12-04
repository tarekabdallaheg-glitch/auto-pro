// AUTO PRO - purchases from suppliers and supplier payments.
// Posting a purchase: stock up, weighted-average cost updated, supplier balance and cash updated, all in one transaction.
import { uuid, nowIso } from '../../core/utilities.js';
import { nextNumber, logAudit } from '../../core/database.js';
import { applyStockMovement, getTotalOnHand, weightedAverage, ensureDefaultWarehouse, DEFAULT_WAREHOUSE_ID } from '../inventory/stock-service.js';

const PURCHASE_TABLES = (db) => [
  db.products, db.stock, db.stockMovements, db.settings, db.counters, db.purchases,
  db.purchaseItems, db.cashTransactions, db.suppliers, db.auditLogs,
];

export async function postPurchase(db, { supplierId, supplierInvoiceNo = '', lines, paidPiastres = 0, note = null }) {
  if (!supplierId) throw new Error('اختر المورد أولاً.');
  if (!Array.isArray(lines) || lines.length === 0) throw new Error('أضف صنفاً واحداً على الأقل.');
  const paid = Number(paidPiastres);
  if (!Number.isInteger(paid) || paid < 0) throw new Error('المبلغ المدفوع غير صالح.');
  const clean = lines.map((l) => {
    const qty = Number(l.qty);
    const unitCost = Number(l.unitCostPiastres);
    const discount = Number(l.discountPiastres ?? 0);
    if (!l.productId) throw new Error('صنف غير محدد في السطر.');
    if (!Number.isInteger(qty) || qty <= 0) throw new Error('الكمية يجب أن تكون عدداً صحيحاً أكبر من صفر.');
    if (!Number.isInteger(unitCost) || unitCost < 0) throw new Error('سعر الشراء غير صالح.');
    if (!Number.isInteger(discount) || discount < 0) throw new Error('الخصم غير صالح.');
    return { productId: l.productId, qty, unitCost, discount };
  });
  if (new Set(clean.map((l) => l.productId)).size !== clean.length) {
    throw new Error('نفس الصنف مكرر في الفاتورة. ادمج الكميات في سطر واحد.');
  }
  await ensureDefaultWarehouse(db);

  return db.transaction('rw', PURCHASE_TABLES(db), async () => {
    const supplier = await db.suppliers.get(supplierId);
    if (!supplier) throw new Error('المورد غير موجود.');

    const purchaseId = uuid();
    const createdAt = nowIso();
    let total = 0;
    const itemRows = [];
    for (const l of clean) {
      const product = await db.products.get(l.productId);
      if (!product) throw new Error('صنف غير موجود.');
      const lineTotal = l.qty * l.unitCost - l.discount;
      if (lineTotal < 0) throw new Error(`الخصم أكبر من قيمة السطر للصنف "${product.name}".`);
      const effectiveUnit = Math.round(lineTotal / l.qty);

      const totalBefore = await getTotalOnHand(db, product.id);
      await applyStockMovement(db, {
        productId: product.id, delta: l.qty, type: 'purchase', refType: 'purchase', refId: purchaseId,
        unitCostPiastres: effectiveUnit, warehouseId: DEFAULT_WAREHOUSE_ID,
      });
      const newAvg = weightedAverage(totalBefore, product.avgCostPiastres || 0, l.qty, effectiveUnit);
      await db.products.update(product.id, { avgCostPiastres: newAvg, lastPurchaseCostPiastres: effectiveUnit, updatedAt: createdAt });

      total += lineTotal;
      itemRows.push({
        id: uuid(), purchaseId, productId: product.id, productName: product.name, qty: l.qty,
        unitCostPiastres: l.unitCost, discountPiastres: l.discount, lineTotalPiastres: lineTotal,
      });
    }

    const due = total - paid;
    if (due < 0) throw new Error('المبلغ المدفوع أكبر من إجمالي الفاتورة.');
    const number = await nextNumber(db, 'PUR', 'PUR', 6);
    await db.purchases.add({
      id: purchaseId, number, supplierId, supplierInvoiceNo: String(supplierInvoiceNo ?? '').trim() || null,
      status: 'posted', date: createdAt, totalPiastres: total, paidPiastres: paid, duePiastres: due,
      note, createdAt,
    });
    await db.purchaseItems.bulkAdd(itemRows);
    if (paid > 0) {
      await db.cashTransactions.add({
        id: uuid(), type: 'purchase', direction: 'out', amountPiastres: paid, method: 'cash',
        refType: 'purchase', refId: purchaseId, description: `شراء ${number}`, createdAt,
      });
    }
    if (due > 0) {
      await db.suppliers.update(supplierId, { balancePiastres: (supplier.balancePiastres || 0) + due });
    }
    await logAudit(db, { action: 'purchase.posted', entityType: 'purchase', entityId: purchaseId, details: { number, total, paid, due } });
    return { purchaseId, number, totalPiastres: total, paidPiastres: paid, duePiastres: due };
  });
}

// Pay part or all of what is owed to a supplier. Overpaying is refused.
export async function paySupplier(db, supplierId, amountPiastres, note = null) {
  const amount = Number(amountPiastres);
  if (!Number.isInteger(amount) || amount <= 0) throw new Error('مبلغ السداد غير صالح.');
  return db.transaction('rw', db.suppliers, db.supplierPayments, db.cashTransactions, db.auditLogs, async () => {
    const supplier = await db.suppliers.get(supplierId);
    if (!supplier) throw new Error('المورد غير موجود.');
    const owed = supplier.balancePiastres || 0;
    if (amount > owed) throw new Error('مبلغ السداد أكبر من المستحق للمورد.');
    const createdAt = nowIso();
    await db.supplierPayments.add({ id: uuid(), supplierId, amountPiastres: amount, note, createdAt });
    await db.suppliers.update(supplierId, { balancePiastres: owed - amount });
    await db.cashTransactions.add({
      id: uuid(), type: 'supplier_payment', direction: 'out', amountPiastres: amount, method: 'cash',
      refType: 'supplier', refId: supplierId, description: `سداد مورد ${supplier.name}`, createdAt,
    });
    await logAudit(db, { action: 'supplier.paid', entityType: 'supplier', entityId: supplierId, details: { amount } });
    return { remaining: owed - amount };
  });
}

export async function listPurchases(db) {
  return (await db.purchases.toArray()).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export async function getPurchaseDetail(db, id) {
  const p = await db.purchases.get(id);
  if (!p) return null;
  return { ...p, items: await db.purchaseItems.where('purchaseId').equals(id).toArray() };
}
