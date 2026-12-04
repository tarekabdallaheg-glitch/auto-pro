// AUTO PRO phase 3 - customer accounts: edit, collect debt payments, statement.
// Phase 2 only creates/lists customers; everything here is additive.
import { uuid, nowIso } from '../../core/utilities.js';
import { logAudit } from '../../core/database.js';
import { positiveInt, checkMethod, cleanText } from '../phase3/common.js';

export async function updateCustomer(db, id, { name, phone = '', note = null }) {
  const clean = cleanText(name, { required: true, message: 'الاسم مطلوب.', max: 80 });
  await db.transaction('rw', [db.customers, db.auditLogs], async () => {
    if (!(await db.customers.get(id))) throw new Error('العميل غير موجود.');
    await db.customers.update(id, { name: clean, phone: cleanText(phone, { max: 30 }), note: cleanText(note) });
    await logAudit(db, { action: 'customer.updated', entityType: 'customer', entityId: id });
  });
}

// Collect a payment from a customer. It lowers the balance, is allocated to the oldest unpaid
// invoices / work orders first, and is recorded in the cash ledger. Overpaying is refused.
export async function collectCustomerPayment(db, customerId, amountPiastres, { method = 'cash', note = null } = {}) {
  const amount = positiveInt(amountPiastres, 'مبلغ التحصيل غير صالح.');
  checkMethod(method);
  return db.transaction('rw', [db.customers, db.customerPayments, db.cashTransactions, db.sales, db.workOrders, db.auditLogs], async () => {
    const customer = await db.customers.get(customerId);
    if (!customer) throw new Error('العميل غير موجود.');
    const owed = customer.balancePiastres || 0;
    if (amount > owed) throw new Error('المبلغ أكبر من المستحق على العميل.');

    const open = [
      ...(await db.sales.where('customerId').equals(customerId).toArray())
        .filter((s) => s.status === 'posted' && (s.duePiastres || 0) > 0)
        .map((s) => ({ table: 'sales', refType: 'sale', row: s, at: s.createdAt })),
      ...(await db.workOrders.where('customerId').equals(customerId).toArray())
        .filter((w) => w.status === 'closed' && (w.duePiastres || 0) > 0)
        .map((w) => ({ table: 'workOrders', refType: 'workorder', row: w, at: w.closedAt || w.receivedAt })),
    ].sort((a, b) => a.at.localeCompare(b.at));

    let left = amount;
    const allocations = [];
    for (const item of open) {
      if (left <= 0) break;
      const take = Math.min(left, item.row.duePiastres);
      await db[item.table].update(item.row.id, {
        duePiastres: item.row.duePiastres - take,
        paidPiastres: (item.row.paidPiastres || 0) + take,
      });
      allocations.push({ refType: item.refType, refId: item.row.id, number: item.row.serial || item.row.number, amountPiastres: take });
      left -= take;
    }

    const createdAt = nowIso();
    const id = uuid();
    await db.customerPayments.add({ id, customerId, amountPiastres: amount, method, note: cleanText(note), allocations, createdAt });
    await db.customers.update(customerId, { balancePiastres: owed - amount });
    await db.cashTransactions.add({
      id: uuid(), type: 'customer_payment', direction: 'in', amountPiastres: amount, method,
      refType: 'customer', refId: customerId, description: `تحصيل من ${customer.name}`, createdAt,
    });
    await logAudit(db, { action: 'customer.paid', entityType: 'customer', entityId: customerId, details: { amount, method } });
    return { paymentId: id, remaining: owed - amount, allocations };
  });
}

export async function getCustomerStatement(db, customerId) {
  const customer = await db.customers.get(customerId);
  if (!customer) return null;
  const sales = (await db.sales.where('customerId').equals(customerId).toArray()).filter((s) => s.serial);
  const payments = await db.customerPayments.where('customerId').equals(customerId).toArray();
  const workOrders = await db.workOrders.where('customerId').equals(customerId).toArray();
  const vehicles = await db.vehicles.where('customerId').equals(customerId).toArray();
  const byDate = (a, b) => b.createdAt.localeCompare(a.createdAt);
  return {
    customer,
    sales: sales.sort(byDate),
    payments: payments.sort(byDate),
    workOrders: workOrders.sort((a, b) => b.receivedAt.localeCompare(a.receivedAt)),
    vehicles,
  };
}

export async function listDebtors(db) {
  return (await db.customers.toArray()).filter((c) => (c.balancePiastres || 0) > 0)
    .sort((a, b) => b.balancePiastres - a.balancePiastres);
}
