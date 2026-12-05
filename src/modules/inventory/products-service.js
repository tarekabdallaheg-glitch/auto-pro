// AUTO PRO - product catalogue (no quantity changes here; those go through stock-service).
import { uuid, nowIso } from '../../core/utilities.js';
import { nextNumber, logAudit } from '../../core/database.js';
import { getTotalOnHand, getOnHandMap, ensureDefaultWarehouse, applyStockMovement, DEFAULT_WAREHOUSE_ID } from './stock-service.js';

const TOUCHED = (db) => [db.products, db.categories, db.brands, db.counters, db.auditLogs, db.vehicleCompatibility];

export function validateProductInput(input) {
  const name = String(input.name ?? '').trim();
  if (!name) throw new Error('اسم القطعة مطلوب.');
  const price = Number(input.priceSalePiastres);
  if (!Number.isInteger(price) || price < 0) throw new Error('سعر البيع غير صالح.');
  const minStock = Number(input.minStock ?? 0);
  if (!Number.isInteger(minStock) || minStock < 0) throw new Error('الحد الأدنى للمخزون غير صالح.');
  const status = input.status === 'inactive' ? 'inactive' : 'active';
  const compatibility = (input.compatibility || [])
    .map((c) => ({
      brand: String(c.brand ?? '').trim(), model: String(c.model ?? '').trim(),
      year: String(c.year ?? '').trim(), engineType: String(c.engineType ?? '').trim(),
    }))
    .filter((c) => c.brand || c.model);
  return {
    name,
    priceSalePiastres: price,
    minStock,
    status,
    partNumber: String(input.partNumber ?? '').trim() || null,
    barcode: String(input.barcode ?? '').trim() || null,
    description: String(input.description ?? '').trim() || null,
    location: String(input.location ?? '').trim() || null,
    categoryName: String(input.categoryName ?? '').trim() || null,
    brandName: String(input.brandName ?? '').trim() || null,
    compatibility,
  };
}

async function getOrCreateByName(table, name) {
  if (!name) return null;
  const found = await table.where('name').equals(name).first();
  if (found) return found.id;
  const id = uuid();
  await table.add({ id, name, createdAt: nowIso() });
  return id;
}

async function assertBarcodeFree(db, barcode, exceptId = null) {
  if (!barcode) return;
  const rows = await db.products.where('barcode').equals(barcode).toArray();
  if (rows.some((r) => r.id !== exceptId)) throw new Error('هذا الباركود مستخدم لصنف آخر.');
}

async function writeCompatibility(db, productId, compatibility) {
  await db.vehicleCompatibility.where('productId').equals(productId).delete();
  if (compatibility.length) {
    await db.vehicleCompatibility.bulkAdd(compatibility.map((c) => ({ id: uuid(), productId, ...c })));
  }
}

export async function createProduct(db, input) {
  const data = validateProductInput(input);
  await ensureDefaultWarehouse(db);
  return db.transaction('rw', TOUCHED(db), async () => {
    await assertBarcodeFree(db, data.barcode);
    const code = await nextNumber(db, 'PRD', 'PRD', 5);
    const id = uuid();
    const now = nowIso();
    const manualCost = Number.isInteger(input.costPiastres) && input.costPiastres >= 0 ? input.costPiastres : 0;
    await db.products.add({
      id, code, ...stripCompat(data),
      categoryId: await getOrCreateByName(db.categories, data.categoryName),
      brandId: await getOrCreateByName(db.brands, data.brandName),
      avgCostPiastres: manualCost, lastPurchaseCostPiastres: manualCost,
      createdAt: now, updatedAt: now,
    });
    await writeCompatibility(db, id, data.compatibility);
    await logAudit(db, { action: 'product.created', entityType: 'product', entityId: id, details: { code, name: data.name } });
    return id;
  });
}

export async function updateProduct(db, id, input) {
  const data = validateProductInput(input);
  return db.transaction('rw', TOUCHED(db), async () => {
    const existing = await db.products.get(id);
    if (!existing) throw new Error('الصنف غير موجود.');
    await assertBarcodeFree(db, data.barcode, id);
    const patch = { ...stripCompat(data) };
    // A hand-typed purchase price is the cost used for profit until a purchase invoice recalculates it.
    if (Number.isInteger(input.costPiastres) && input.costPiastres >= 0) {
      patch.avgCostPiastres = input.costPiastres;
      patch.lastPurchaseCostPiastres = input.costPiastres;
    }
    await db.products.update(id, {
      ...patch,
      categoryId: await getOrCreateByName(db.categories, data.categoryName),
      brandId: await getOrCreateByName(db.brands, data.brandName),
      updatedAt: nowIso(),
    });
    await writeCompatibility(db, id, data.compatibility);
    await logAudit(db, { action: 'product.updated', entityType: 'product', entityId: id });
  });
}

// Used by product form and POS. Returns products with on-hand quantity.
export async function listProducts(db, query = '', { limit = 200, activeOnly = false } = {}) {
  const q = String(query ?? '').trim().toLowerCase();
  const [products, onHand] = await Promise.all([db.products.toArray(), getOnHandMap(db)]);
  let rows = products.filter((p) => !activeOnly || p.status === 'active');
  if (q) {
    rows = rows.filter((p) =>
      [p.name, p.code, p.partNumber, p.barcode].some((v) => v && String(v).toLowerCase().includes(q)));
  }
  rows.sort((a, b) => a.name.localeCompare(b.name, 'ar'));
  return rows.slice(0, limit).map((p) => ({ ...p, onHand: onHand.get(p.id) || 0 }));
}

export async function findByBarcode(db, barcode) {
  const code = String(barcode ?? '').trim();
  if (!code) return null;
  return (await db.products.where('barcode').equals(code).first()) || null;
}

export async function getProductDetail(db, id) {
  const product = await db.products.get(id);
  if (!product) return null;
  const compatibility = await db.vehicleCompatibility.where('productId').equals(id).toArray();
  return { ...product, compatibility, onHand: await getTotalOnHand(db, id) };
}

// Stock count: sets on-hand to the counted quantity through an adjustment movement.
export async function adjustStockToCount(db, productId, countedQty, note = 'جرد') {
  const counted = Number(countedQty);
  if (!Number.isInteger(counted) || counted < 0) throw new Error('الكمية المجرودة يجب أن تكون صفراً أو عدداً صحيحاً موجباً.');
  return db.transaction('rw', db.products, db.stock, db.stockMovements, db.settings, db.auditLogs, async () => {
    const product = await db.products.get(productId);
    if (!product) throw new Error('الصنف غير موجود.');
    const current = await getTotalOnHand(db, productId);
    const delta = counted - current;
    if (delta === 0) return { delta: 0 };
    await applyStockMovement(db, {
      productId, delta, type: 'adjustment', refType: 'count', refId: productId,
      unitCostPiastres: product.avgCostPiastres || 0, note, warehouseId: DEFAULT_WAREHOUSE_ID,
    });
    await logAudit(db, { action: 'stock.adjusted', entityType: 'product', entityId: productId, details: { from: current, to: counted } });
    return { delta };
  });
}

function stripCompat(data) {
  const { compatibility, categoryName, brandName, ...rest } = data;
  return rest;
}
