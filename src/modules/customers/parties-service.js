// AUTO PRO - minimal customer and supplier records (full screens come in phase 3).
import { uuid, nowIso } from '../../core/utilities.js';
import { logAudit } from '../../core/database.js';

function requireName(name) {
  const clean = String(name ?? '').trim();
  if (!clean) throw new Error('الاسم مطلوب.');
  return clean;
}

export async function createCustomer(db, { name, phone = '' }) {
  const clean = requireName(name);
  const id = uuid();
  await db.transaction('rw', db.customers, db.auditLogs, async () => {
    await db.customers.add({ id, name: clean, phone: String(phone).trim() || null, balancePiastres: 0, createdAt: nowIso() });
    await logAudit(db, { action: 'customer.created', entityType: 'customer', entityId: id });
  });
  return id;
}

export async function createSupplier(db, { name, phone = '' }) {
  const clean = requireName(name);
  const id = uuid();
  await db.transaction('rw', db.suppliers, db.auditLogs, async () => {
    await db.suppliers.add({ id, name: clean, phone: String(phone).trim() || null, balancePiastres: 0, createdAt: nowIso() });
    await logAudit(db, { action: 'supplier.created', entityType: 'supplier', entityId: id });
  });
  return id;
}

export async function listCustomers(db) {
  return (await db.customers.toArray()).sort((a, b) => a.name.localeCompare(b.name, 'ar'));
}

export async function listSuppliers(db) {
  return (await db.suppliers.toArray()).sort((a, b) => a.name.localeCompare(b.name, 'ar'));
}
