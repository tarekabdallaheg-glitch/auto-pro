// AUTO PRO - stock movements and weighted-average cost.
// Rule: on-hand quantities change ONLY through applyStockMovement, which writes a ledger row.
// Callers must run it inside a transaction that includes db.stock, db.stockMovements, db.settings.
import { uuid, nowIso } from '../../core/utilities.js';
import { getSetting } from '../../core/settings.js';

export const DEFAULT_WAREHOUSE_ID = 'warehouse-main';
export const MOVEMENT_TYPES = ['purchase', 'sale', 'sale_return', 'adjustment'];

export async function ensureDefaultWarehouse(db) {
  const existing = await db.warehouses.get(DEFAULT_WAREHOUSE_ID);
  if (!existing) {
    await db.warehouses.put({ id: DEFAULT_WAREHOUSE_ID, name: 'المخزن الرئيسي', createdAt: nowIso() });
  }
}

// New average cost after receiving addQty at addUnitCost. Integer piastres, rounded.
export function weightedAverage(oldQty, oldAvg, addQty, addUnitCost) {
  const base = Math.max(0, oldQty);
  const total = base + addQty;
  if (total <= 0 || base === 0) return Math.round(addUnitCost);
  return Math.round((base * oldAvg + addQty * addUnitCost) / total);
}

export async function getTotalOnHand(db, productId) {
  const rows = await db.stock.where('productId').equals(productId).toArray();
  return rows.reduce((acc, r) => acc + (Number(r.quantity) || 0), 0);
}

export async function getOnHandMap(db) {
  const rows = await db.stock.toArray();
  const map = new Map();
  for (const r of rows) map.set(r.productId, (map.get(r.productId) || 0) + (Number(r.quantity) || 0));
  return map;
}

export async function applyStockMovement(db, {
  productId, delta, type, refType = null, refId = null,
  unitCostPiastres = 0, note = null, warehouseId = DEFAULT_WAREHOUSE_ID,
}) {
  if (!Number.isInteger(delta) || delta === 0) {
    throw new Error('كمية الحركة يجب أن تكون عدداً صحيحاً غير صفري.');
  }
  if (!MOVEMENT_TYPES.includes(type)) throw new Error(`نوع حركة مخزون غير معروف: ${type}`);

  const stockId = `${productId}__${warehouseId}`;
  const row = await db.stock.get(stockId);
  const before = row?.quantity ?? 0;
  const after = before + delta;
  if (after < 0 && !(await getSetting(db, 'allowNegativeStock'))) {
    throw new Error(`الرصيد غير كافٍ: المتاح ${before} والمطلوب ${-delta}.`);
  }
  await db.stock.put({ id: stockId, productId, warehouseId, quantity: after });
  await db.stockMovements.add({
    id: uuid(), productId, warehouseId, type, quantity: delta,
    unitCostPiastres, balanceAfter: after, refType, refId, note, createdAt: nowIso(),
  });
  return after;
}
