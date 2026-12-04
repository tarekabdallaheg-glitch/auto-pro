// AUTO PRO - local database (IndexedDB through Dexie.js).
//
// Rules enforced here and in the modules that use it:
//  - Every multi-table operation runs inside ONE Dexie transaction: all of it is written or none.
//  - Migrations are declared as successive db.version(n) blocks. Never edit a past version;
//    add a new one. Dexie upgrades existing installs automatically on open.
//  - Sequential document numbers come from the `counters` table, read and written inside the
//    same transaction as the document, so two saves can never receive the same number.
//  - Every financial or stock-affecting action writes an audit log entry in the same transaction.

import { uuid } from './utilities.js';

export const DB_NAME = 'AutoProDB';

// Tables that exist in the current schema version. Phase 1 uses: users, settings, counters,
// auditLogs, internalBackups. The others are created now so later phases need no migration
// for their basic shape; their business logic arrives with their modules.
export const TABLE_SCHEMA_V1 = {
  users: 'id, &username',
  settings: 'key',
  counters: 'key',
  auditLogs: 'id, action, entityType, entityId, createdAt',
  internalBackups: 'id, createdAt, reason',
  backupHistory: 'id, createdAt, kind',

  categories: 'id, &name',
  brands: 'id, &name',
  warehouses: 'id, &name',
  products: 'id, &code, barcode, partNumber, name, categoryId, brandId, status',
  vehicleCompatibility: 'id, productId, brand, model, year, engineType',
  stock: 'id, &[productId+warehouseId], productId, warehouseId',
  stockMovements: 'id, productId, warehouseId, type, refType, refId, createdAt',

  customers: 'id, name, phone, createdAt',
  vehicles: 'id, customerId, plate, chassis, brand',
  suppliers: 'id, name, phone',

  purchases: 'id, &number, supplierId, status, date',
  purchaseItems: 'id, purchaseId, productId',
  purchaseReturns: 'id, purchaseId, createdAt',

  sales: 'id, &serial, customerId, status, createdAt',
  saleItems: 'id, saleId, productId',
  salesReturns: 'id, saleId, createdAt',

  workOrders: 'id, &number, customerId, vehicleId, status, receivedAt',
  workOrderItems: 'id, workOrderId, productId',
  services: 'id, workOrderId, createdAt',

  cashTransactions: 'id, type, direction, refType, refId, createdAt',
  expenses: 'id, category, expenseDate',
  customerPayments: 'id, customerId, createdAt',
  supplierPayments: 'id, supplierId, createdAt',
  invoices: 'id, &number, refType, refId, createdAt',
  shifts: 'id, status, openedAt',
};

// Migration log. Each entry documents why a version exists. Dexie needs the matching
// db.version(n) call below; this list is the human-readable history.
export const MIGRATION_HISTORY = [
  { version: 1, description: 'المخطط الأولي: المستخدمون والإعدادات والعدادات وسجل التدقيق والنسخ، وجميع جداول الأعمال.' },
];

export const CURRENT_SCHEMA_VERSION = 1;

// Create the database object. Called once by app.js; tests call it with their own name.
export function createAppDatabase(name = DB_NAME) {
  const Dexie = globalThis.Dexie;
  if (!Dexie) {
    throw new Error('مكتبة قاعدة البيانات (Dexie) غير محمّلة.');
  }
  const db = new Dexie(name);
  db.version(1).stores(TABLE_SCHEMA_V1);

  // Future migrations go here, for example:
  // db.version(2).stores({ products: '...updated schema...' }).upgrade(async (tx) => { ... });

  return db;
}

// Sequential numbers, e.g. "INV-000001". Safe to call inside a larger transaction.
export async function nextNumber(db, key, prefix, padLength = 6) {
  return db.transaction('rw', db.counters, async () => {
    const row = await db.counters.get(key);
    const value = (row?.value ?? 0) + 1;
    await db.counters.put({ key, value });
    return `${prefix}-${String(value).padStart(padLength, '0')}`;
  });
}

// Append an audit entry. Call it inside the transaction of the action being logged.
export async function logAudit(db, { action, entityType, entityId = null, details = null }) {
  await db.auditLogs.add({
    id: uuid(),
    action,
    entityType,
    entityId,
    details,
    createdAt: new Date().toISOString(),
  });
}

// Names of every table this schema owns, used by backup validation.
export function tableNames(db) {
  return db.tables.map((t) => t.name);
}
