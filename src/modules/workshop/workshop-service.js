// AUTO PRO phase 3 - workshop: work orders with parts (taken from stock) and labour lines.
// Parts leave stock when they are added to the order and go back if removed or the order is cancelled.
// Closing the order creates the invoice, records payments and puts any remainder on the customer's account.
import { uuid, nowIso } from '../../core/utilities.js';
import { nextNumber, logAudit } from '../../core/database.js';
import { applyStockMovement, DEFAULT_WAREHOUSE_ID, ensureDefaultWarehouse } from '../inventory/stock-service.js';
import { positiveInt, nonNegativeInt, checkMethod, cleanText } from '../phase3/common.js';

export const WO_STATUS = { open: 'مفتوح', in_progress: 'جاري التنفيذ', ready: 'جاهز للتسليم', closed: 'مغلق (مفوتر)', cancelled: 'ملغي' };
const EDITABLE = ['open', 'in_progress', 'ready'];

const WO_TABLES = (db) => [
  db.workOrders, db.workOrderItems, db.services, db.products, db.stock, db.stockMovements, db.settings,
  db.counters, db.invoices, db.cashTransactions, db.customers, db.vehicles, db.auditLogs,
];

export function computeWorkOrderTotals(parts, labour, discountPiastres = 0) {
  const partsTotal = parts.reduce((a, p) => a + p.lineTotalPiastres, 0);
  const labourTotal = labour.reduce((a, l) => a + l.pricePiastres, 0);
  const gross = partsTotal + labourTotal;
  const discount = Math.min(Math.max(0, discountPiastres || 0), gross);
  return { partsTotal, labourTotal, gross, discount, total: gross - discount };
}

async function mustEdit(db, id) {
  const wo = await db.workOrders.get(id);
  if (!wo) throw new Error('أمر الشغل غير موجود.');
  if (!EDITABLE.includes(wo.status)) throw new Error('لا يمكن تعديل أمر شغل مغلق أو ملغي.');
  return wo;
}

export async function createWorkOrder(db, { customerId = null, vehicleId = null, complaint = '', odometer = null, mechanic = '' } = {}) {
  if (!customerId && !vehicleId) throw new Error('اختر العميل أو السيارة.');
  const km = odometer === '' || odometer == null ? null : nonNegativeInt(odometer, 'قراءة العداد غير صالحة.');
  const id = uuid();
  const number = await db.transaction('rw', WO_TABLES(db), async () => {
    let cid = customerId || null;
    if (vehicleId) {
      const v = await db.vehicles.get(vehicleId);
      if (!v) throw new Error('السيارة غير موجودة.');
      if (!cid) cid = v.customerId || null;
      if (km !== null) await db.vehicles.update(vehicleId, { odometer: km });
    }
    if (cid && !(await db.customers.get(cid))) throw new Error('العميل غير موجود.');
    const n = await nextNumber(db, 'WO', 'WO', 6);
    await db.workOrders.add({
      id, number: n, customerId: cid, vehicleId: vehicleId || null, status: 'open',
      complaint: cleanText(complaint), odometer: km, mechanic: cleanText(mechanic, { max: 60 }),
      discountPiastres: 0, receivedAt: nowIso(),
    });
    await logAudit(db, { action: 'workorder.created', entityType: 'workorder', entityId: id, details: { number: n } });
    return n;
  });
  return { workOrderId: id, number };
}

export async function addPart(db, workOrderId, { productId, qty, unitPricePiastres = null, discountPiastres = 0 }) {
  const q = positiveInt(qty, 'الكمية يجب أن تكون عدداً صحيحاً أكبر من صفر.');
  const disc = nonNegativeInt(discountPiastres, 'الخصم غير صالح.');
  await ensureDefaultWarehouse(db);
  return db.transaction('rw', WO_TABLES(db), async () => {
    await mustEdit(db, workOrderId);
    const product = await db.products.get(productId);
    if (!product) throw new Error('صنف غير موجود.');
    if (product.status !== 'active') throw new Error(`الصنف "${product.name}" غير نشط.`);
    const price = unitPricePiastres == null ? product.priceSalePiastres : nonNegativeInt(unitPricePiastres, 'السعر غير صالح.');
    const lineTotal = q * price - disc;
    if (lineTotal < 0) throw new Error('الخصم أكبر من سعر الصنف.');
    const id = uuid();
    const unitCost = product.avgCostPiastres || 0;
    await applyStockMovement(db, {
      productId, delta: -q, type: 'sale', refType: 'workorder', refId: workOrderId,
      unitCostPiastres: unitCost, warehouseId: DEFAULT_WAREHOUSE_ID,
    });
    await db.workOrderItems.add({
      id, workOrderId, productId, productCode: product.code, productName: product.name, qty: q,
      unitPricePiastres: price, discountPiastres: disc, lineTotalPiastres: lineTotal, unitCostPiastres: unitCost, createdAt: nowIso(),
    });
    return { itemId: id };
  });
}

export async function removePart(db, itemId) {
  return db.transaction('rw', WO_TABLES(db), async () => {
    const item = await db.workOrderItems.get(itemId);
    if (!item) throw new Error('القطعة غير موجودة في أمر الشغل.');
    await mustEdit(db, item.workOrderId);
    await applyStockMovement(db, {
      productId: item.productId, delta: item.qty, type: 'sale_return', refType: 'workorder', refId: item.workOrderId,
      unitCostPiastres: item.unitCostPiastres, note: 'إزالة قطعة من أمر شغل', warehouseId: DEFAULT_WAREHOUSE_ID,
    });
    await db.workOrderItems.delete(itemId);
  });
}

export async function addLabour(db, workOrderId, { description, pricePiastres }) {
  const text = cleanText(description, { required: true, message: 'اكتب وصف الخدمة.', max: 120 });
  const price = nonNegativeInt(pricePiastres, 'سعر الخدمة غير صالح.');
  return db.transaction('rw', [db.workOrders, db.services], async () => {
    await mustEdit(db, workOrderId);
    const id = uuid();
    await db.services.add({ id, workOrderId, description: text, pricePiastres: price, createdAt: nowIso() });
    return { serviceId: id };
  });
}

export async function removeLabour(db, serviceId) {
  await db.transaction('rw', [db.workOrders, db.services], async () => {
    const s = await db.services.get(serviceId);
    if (!s) throw new Error('الخدمة غير موجودة.');
    await mustEdit(db, s.workOrderId);
    await db.services.delete(serviceId);
  });
}

export async function setWorkOrderDiscount(db, workOrderId, discountPiastres) {
  const d = nonNegativeInt(discountPiastres, 'الخصم غير صالح.');
  await db.transaction('rw', [db.workOrders, db.workOrderItems, db.services], async () => {
    await mustEdit(db, workOrderId);
    const t = computeWorkOrderTotals(
      await db.workOrderItems.where('workOrderId').equals(workOrderId).toArray(),
      await db.services.where('workOrderId').equals(workOrderId).toArray(), 0);
    if (d > t.gross) throw new Error('الخصم أكبر من إجمالي أمر الشغل.');
    await db.workOrders.update(workOrderId, { discountPiastres: d });
  });
}

export async function setWorkOrderStatus(db, workOrderId, status) {
  if (!['open', 'in_progress', 'ready'].includes(status)) throw new Error('حالة غير صالحة.');
  await db.transaction('rw', [db.workOrders, db.auditLogs], async () => {
    await mustEdit(db, workOrderId);
    await db.workOrders.update(workOrderId, { status });
    await logAudit(db, { action: 'workorder.status', entityType: 'workorder', entityId: workOrderId, details: { status } });
  });
}

export async function getWorkOrderDetail(db, id) {
  const wo = await db.workOrders.get(id);
  if (!wo) return null;
  const parts = await db.workOrderItems.where('workOrderId').equals(id).toArray();
  const labour = await db.services.where('workOrderId').equals(id).toArray();
  const customer = wo.customerId ? await db.customers.get(wo.customerId) : null;
  const vehicle = wo.vehicleId ? await db.vehicles.get(wo.vehicleId) : null;
  return { ...wo, parts, labour, customer, vehicle, totals: computeWorkOrderTotals(parts, labour, wo.discountPiastres) };
}

export async function listWorkOrders(db, { status = null } = {}) {
  const customers = new Map((await db.customers.toArray()).map((c) => [c.id, c.name]));
  const vehicles = new Map((await db.vehicles.toArray()).map((v) => [v.id, v]));
  return (await db.workOrders.toArray())
    .filter((w) => !status || w.status === status)
    .map((w) => ({ ...w, customerName: customers.get(w.customerId) || null, plate: vehicles.get(w.vehicleId)?.plate || null }))
    .sort((a, b) => b.receivedAt.localeCompare(a.receivedAt));
}

// Close and invoice. payments: [{ method, amountPiastres }]. Any unpaid rest needs a customer.
export async function closeWorkOrder(db, workOrderId, { payments = [] } = {}) {
  const clean = (payments || []).filter((p) => Number(p.amountPiastres) > 0).map((p) => ({
    method: checkMethod(p.method), amountPiastres: positiveInt(p.amountPiastres, 'مبلغ الدفع غير صالح.'),
  }));
  return db.transaction('rw', WO_TABLES(db), async () => {
    const wo = await mustEdit(db, workOrderId);
    const parts = await db.workOrderItems.where('workOrderId').equals(workOrderId).toArray();
    const labour = await db.services.where('workOrderId').equals(workOrderId).toArray();
    if (!parts.length && !labour.length) throw new Error('أضف قطعة أو خدمة قبل الإغلاق.');
    const t = computeWorkOrderTotals(parts, labour, wo.discountPiastres);
    const paid = clean.reduce((a, p) => a + p.amountPiastres, 0);
    const due = t.total - paid;
    if (due < 0) throw new Error('المبلغ المدفوع أكبر من إجمالي أمر الشغل.');
    let customer = null;
    if (due > 0) {
      if (!wo.customerId) throw new Error('يوجد باقٍ آجل: اربط أمر الشغل بعميل.');
      customer = await db.customers.get(wo.customerId);
      if (!customer) throw new Error('العميل غير موجود.');
    }
    const createdAt = nowIso();
    const invoiceNumber = await nextNumber(db, 'INV', 'INV', 6);
    await db.invoices.add({ id: uuid(), number: invoiceNumber, refType: 'workorder', refId: workOrderId, createdAt });
    for (const p of clean) {
      await db.cashTransactions.add({
        id: uuid(), type: 'workorder', direction: 'in', amountPiastres: p.amountPiastres, method: p.method,
        refType: 'workorder', refId: workOrderId, description: `صيانة ${wo.number}`, createdAt,
      });
    }
    if (due > 0) await db.customers.update(wo.customerId, { balancePiastres: (customer.balancePiastres || 0) + due });
    const cogs = parts.reduce((a, p) => a + p.qty * p.unitCostPiastres, 0);
    await db.workOrders.update(workOrderId, {
      status: 'closed', closedAt: createdAt, invoiceNumber, payments: clean,
      totalPiastres: t.total, partsTotalPiastres: t.partsTotal, labourTotalPiastres: t.labourTotal,
      discountPiastres: t.discount, paidPiastres: paid, duePiastres: due, cogsPiastres: cogs,
      grossProfitPiastres: t.total - cogs,
    });
    await logAudit(db, { action: 'workorder.closed', entityType: 'workorder', entityId: workOrderId, details: { number: wo.number, invoiceNumber, total: t.total, paid, due } });
    return { invoiceNumber, totalPiastres: t.total, paidPiastres: paid, duePiastres: due };
  });
}

export async function cancelWorkOrder(db, workOrderId, reason) {
  const why = cleanText(reason, { required: true, message: 'سبب الإلغاء مطلوب.', max: 120 });
  return db.transaction('rw', WO_TABLES(db), async () => {
    const wo = await mustEdit(db, workOrderId);
    const parts = await db.workOrderItems.where('workOrderId').equals(workOrderId).toArray();
    for (const p of parts) {
      await applyStockMovement(db, {
        productId: p.productId, delta: p.qty, type: 'sale_return', refType: 'workorder', refId: workOrderId,
        unitCostPiastres: p.unitCostPiastres, note: `إلغاء أمر شغل: ${why}`, warehouseId: DEFAULT_WAREHOUSE_ID,
      });
    }
    await db.workOrders.update(workOrderId, { status: 'cancelled', cancelReason: why, cancelledAt: nowIso() });
    await logAudit(db, { action: 'workorder.cancelled', entityType: 'workorder', entityId: workOrderId, details: { number: wo.number, reason: why } });
  });
}
