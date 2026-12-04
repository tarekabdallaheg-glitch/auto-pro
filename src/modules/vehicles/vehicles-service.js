// AUTO PRO phase 3 - customer vehicles.
import { uuid, nowIso } from '../../core/utilities.js';
import { logAudit } from '../../core/database.js';
import { cleanText } from '../phase3/common.js';

const normPlate = (p) => String(p ?? '').replace(/\s+/g, ' ').trim().toUpperCase();

function clean(input) {
  const plate = normPlate(input.plate);
  if (!plate) throw new Error('رقم اللوحة مطلوب.');
  const year = input.year === '' || input.year == null ? null : Number(input.year);
  if (year !== null && (!Number.isInteger(year) || year < 1950 || year > new Date().getFullYear() + 1)) {
    throw new Error('سنة الصنع غير صالحة.');
  }
  const odometer = input.odometer === '' || input.odometer == null ? null : Number(input.odometer);
  if (odometer !== null && (!Number.isInteger(odometer) || odometer < 0)) throw new Error('قراءة العداد غير صالحة.');
  return {
    plate,
    brand: cleanText(input.brand, { max: 40 }),
    model: cleanText(input.model, { max: 40 }),
    year, odometer,
    color: cleanText(input.color, { max: 30 }),
    chassis: cleanText(input.chassis, { max: 40 })?.toUpperCase() || null,
    note: cleanText(input.note),
  };
}

async function assertUnique(db, data, exceptId = null) {
  for (const v of await db.vehicles.toArray()) {
    if (v.id === exceptId) continue;
    if (normPlate(v.plate) === data.plate) throw new Error('رقم اللوحة مسجل لسيارة أخرى.');
    if (data.chassis && v.chassis && v.chassis === data.chassis) throw new Error('رقم الشاسيه مسجل لسيارة أخرى.');
  }
}

export async function createVehicle(db, { customerId = null, ...input }) {
  const data = clean(input);
  const id = uuid();
  await db.transaction('rw', [db.vehicles, db.customers, db.auditLogs], async () => {
    if (customerId && !(await db.customers.get(customerId))) throw new Error('العميل غير موجود.');
    await assertUnique(db, data);
    await db.vehicles.add({ id, customerId: customerId || null, ...data, createdAt: nowIso() });
    await logAudit(db, { action: 'vehicle.created', entityType: 'vehicle', entityId: id, details: { plate: data.plate } });
  });
  return id;
}

export async function updateVehicle(db, id, { customerId, ...input }) {
  const data = clean(input);
  await db.transaction('rw', [db.vehicles, db.customers, db.auditLogs], async () => {
    if (!(await db.vehicles.get(id))) throw new Error('السيارة غير موجودة.');
    if (customerId && !(await db.customers.get(customerId))) throw new Error('العميل غير موجود.');
    await assertUnique(db, data, id);
    await db.vehicles.update(id, { customerId: customerId || null, ...data });
    await logAudit(db, { action: 'vehicle.updated', entityType: 'vehicle', entityId: id });
  });
}

export async function listVehicles(db, { customerId = null, query = '' } = {}) {
  const q = String(query).trim().toLowerCase();
  const customers = new Map((await db.customers.toArray()).map((c) => [c.id, c.name]));
  return (await db.vehicles.toArray())
    .filter((v) => (!customerId || v.customerId === customerId)
      && (!q || [v.plate, v.brand, v.model, v.chassis, customers.get(v.customerId)].some((x) => String(x ?? '').toLowerCase().includes(q))))
    .map((v) => ({ ...v, customerName: customers.get(v.customerId) || null }))
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export async function getVehicleHistory(db, vehicleId) {
  const vehicle = await db.vehicles.get(vehicleId);
  if (!vehicle) return null;
  const orders = (await db.workOrders.where('vehicleId').equals(vehicleId).toArray())
    .sort((a, b) => b.receivedAt.localeCompare(a.receivedAt));
  return { vehicle, orders };
}
