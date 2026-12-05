import { test } from 'node:test';
import assert from 'node:assert/strict';
import { freshDb, dropDb } from './helpers.mjs';
import { createProduct } from '../src/modules/inventory/products-service.js';
import { getTotalOnHand, ensureDefaultWarehouse } from '../src/modules/inventory/stock-service.js';
import { postSale, returnSaleItems } from '../src/modules/pos/sales-service.js';
import { postPurchase } from '../src/modules/purchases/purchases-service.js';
import { createCustomer, createSupplier } from '../src/modules/customers/parties-service.js';
import { setSetting } from '../src/core/settings.js';
import { computeChange, percentOf, spreadInvoiceDiscount } from '../src/modules/pos/cashier-math.js';
import { openShift, closeShift, getOpenShift, getShiftTotals } from '../src/modules/shifts/shifts-service.js';
import { getBalances, addCashEntry, transferBetween, getLedger, summarizeLedger } from '../src/modules/treasury/treasury-service.js';
import { addExpense, voidExpense, listExpenses, expenseTotals } from '../src/modules/expenses/expenses-service.js';
import { collectCustomerPayment, getCustomerStatement, updateCustomer, listDebtors } from '../src/modules/customers/customers-service.js';
import { paySupplierBy, returnPurchaseItems, getSupplierStatement, updateSupplier } from '../src/modules/suppliers/suppliers-service.js';
import { createVehicle, updateVehicle, listVehicles, getVehicleHistory } from '../src/modules/vehicles/vehicles-service.js';
import * as ws from '../src/modules/workshop/workshop-service.js';
import { getSummary, getTopProducts, getDailySales, getInventoryReport, getAccountsReport } from '../src/modules/reports/reports-service.js';
import { resolveRange, toCsv } from '../src/modules/phase3/common.js';

async function setup() {
  const db = await freshDb();
  await ensureDefaultWarehouse(db);
  const filterId = await createProduct(db, { name: 'فلتر زيت', priceSalePiastres: 2000, minStock: 3 });
  const oilId = await createProduct(db, { name: 'زيت محرك', priceSalePiastres: 5000, minStock: 1 });
  const supplierId = await createSupplier(db, { name: 'مورد' });
  const customerId = await createCustomer(db, { name: 'أحمد', phone: '0100' });
  await postPurchase(db, { supplierId, lines: [
    { productId: filterId, qty: 20, unitCostPiastres: 1000 }, { productId: oilId, qty: 10, unitCostPiastres: 3000 }], paidPiastres: 50000 });
  return { db, filterId, oilId, supplierId, customerId };
}

// ---------- cashier maths ----------
test('computeChange gives change or shortfall, never both', () => {
  assert.deepEqual(computeChange(8000, 10000), { change: 2000, shortfall: 0 });
  assert.deepEqual(computeChange(8000, 5000), { change: 0, shortfall: 3000 });
  assert.deepEqual(computeChange(0, 0), { change: 0, shortfall: 0 });
});

test('percentOf rounds to piastres and rejects bad percentages', () => {
  assert.equal(percentOf(10050, 10), 1005);
  assert.equal(percentOf(333, 50), 167);
  assert.throws(() => percentOf(100, 101), /النسبة/);
  assert.throws(() => percentOf(100, -1), /النسبة/);
});

test('spreadInvoiceDiscount always adds up exactly and never exceeds a line', () => {
  const lines = [{ qty: 1, unitPrice: 333, discount: 0 }, { qty: 2, unitPrice: 1000, discount: 100 }, { qty: 1, unitPrice: 1, discount: 0 }];
  for (const extra of [0, 1, 7, 100, 999, 2233, 2234]) {
    const d = spreadInvoiceDiscount(lines, extra);
    const base = lines.reduce((a, l) => a + (l.discount || 0), 0);
    assert.equal(d.reduce((a, b) => a + b, 0) - base, extra, `extra ${extra}`);
    d.forEach((x, i) => assert.ok(x <= lines[i].qty * lines[i].unitPrice));
  }
  assert.throws(() => spreadInvoiceDiscount(lines, 2235), /أكبر/);
});

test('a spread discount posts through the unchanged phase 2 postSale', async () => {
  const { db, filterId, oilId } = await setup();
  try {
    const lines = [{ productId: filterId, qty: 2, unitPrice: 2000, discount: 0 }, { productId: oilId, qty: 1, unitPrice: 5000, discount: 0 }];
    const d = spreadInvoiceDiscount(lines, 900);
    const res = await postSale(db, {
      lines: lines.map((l, i) => ({ productId: l.productId, qty: l.qty, unitPricePiastres: l.unitPrice, discountPiastres: d[i] })),
      payments: [{ method: 'cash', amountPiastres: 8100 }],
    });
    assert.equal(res.totalPiastres, 8100);
  } finally { await dropDb(db); }
});

// ---------- shifts ----------
test('shift: expected cash = opening + cash in - cash out, variance is counted - expected', async () => {
  const { db, filterId } = await setup();
  try {
    const { shiftId } = await openShift(db, { openingCashPiastres: 10000, cashier: 'منى' });
    await assert.rejects(openShift(db, {}), /مفتوحة/);
    assert.equal((await getOpenShift(db)).id, shiftId);
    await postSale(db, { lines: [{ productId: filterId, qty: 3, unitPricePiastres: 2000 }], payments: [{ method: 'cash', amountPiastres: 4000 }, { method: 'card', amountPiastres: 2000 }] });
    await addExpense(db, { category: 'supplies', amountPiastres: 500 });
    const open = await db.shifts.get(shiftId);
    const t = await getShiftTotals(db, open);
    assert.equal(t.expectedCashPiastres, 10000 + 4000 - 500);
    assert.equal(t.byMethod.card.in, 2000);
    assert.equal(t.salesCount, 1);
    const r = await closeShift(db, shiftId, { countedCashPiastres: 13400 });
    assert.equal(r.variancePiastres, -100);
    assert.equal((await getOpenShift(db)), null);
    await assert.rejects(closeShift(db, shiftId, { countedCashPiastres: 1 }), /مغلقة/);
    await assert.rejects(openShift(db, { openingCashPiastres: -5 }), /غير صالح/);
  } finally { await dropDb(db); }
});

// ---------- treasury and expenses ----------
test('treasury balances follow every ledger row and cannot go negative on withdrawal', async () => {
  const { db, filterId } = await setup();
  try {
    await setSetting(db, 'openingCashPiastres', 100000);
    // purchase in setup paid 50000 cash out
    await postSale(db, { lines: [{ productId: filterId, qty: 1, unitPricePiastres: 2000 }], payments: [{ method: 'wallet', amountPiastres: 2000 }] });
    let b = await getBalances(db);
    assert.equal(b.cash, 100000 - 50000);
    assert.equal(b.wallet, 2000);
    await addCashEntry(db, { kind: 'owner_deposit', amountPiastres: 7000 });
    await assert.rejects(addCashEntry(db, { kind: 'owner_withdrawal', amountPiastres: 999999 }), /غير كافٍ/);
    await assert.rejects(addCashEntry(db, { kind: 'nope', amountPiastres: 1 }), /غير معروف/);
    await transferBetween(db, { from: 'cash', to: 'transfer', amountPiastres: 10000 });
    await assert.rejects(transferBetween(db, { from: 'cash', to: 'cash', amountPiastres: 1 }), /مختلفتين/);
    await assert.rejects(transferBetween(db, { from: 'wallet', to: 'cash', amountPiastres: 5000 }), /غير كافٍ/);
    b = await getBalances(db);
    assert.equal(b.cash, 100000 - 50000 + 7000 - 10000);
    assert.equal(b.transfer, 10000);
    assert.equal(b.total, b.cash + b.card + b.transfer + b.wallet);
    const s = await summarizeLedger(db);
    assert.equal(s.net, b.total - 100000);
    assert.ok((await getLedger(db, { type: 'owner_deposit' })).length === 1);
  } finally { await dropDb(db); }
});

test('expenses write cash out, can be voided with a reason and the cash comes back', async () => {
  const { db } = await setup();
  try {
    const before = (await getBalances(db)).cash;
    const id = await addExpense(db, { category: 'rent', amountPiastres: 300000, note: 'إيجار ديسمبر' });
    assert.equal((await getBalances(db)).cash, before - 300000);
    await assert.rejects(addExpense(db, { category: 'nope', amountPiastres: 5 }), /بند/);
    await assert.rejects(addExpense(db, { category: 'rent', amountPiastres: 0 }), /غير صالح/);
    await assert.rejects(addExpense(db, { category: 'rent', amountPiastres: 1.5 }), /غير صالح/);
    await addExpense(db, { category: 'rent', amountPiastres: 100, method: 'card' });
    assert.equal((await expenseTotals(db)).byCategory.rent, 300100);
    await assert.rejects(voidExpense(db, id, ''), /سبب/);
    await voidExpense(db, id, 'سجلت بالغلط');
    assert.equal((await getBalances(db)).cash, before);
    await assert.rejects(voidExpense(db, id, 'تاني'), /ملغى/);
    assert.equal((await listExpenses(db)).length, 1);
    assert.equal((await listExpenses(db, { includeVoided: true })).length, 2);
  } finally { await dropDb(db); }
});

// ---------- customers ----------
test('customer payment settles oldest invoices first and lowers the balance', async () => {
  const { db, filterId, customerId } = await setup();
  try {
    const a = await postSale(db, { lines: [{ productId: filterId, qty: 2, unitPricePiastres: 2000 }], customerId, payments: [{ method: 'cash', amountPiastres: 1000 }] });
    await new Promise((r) => setTimeout(r, 5));
    const b = await postSale(db, { lines: [{ productId: filterId, qty: 1, unitPricePiastres: 2000 }], customerId, payments: [] });
    assert.equal((await db.customers.get(customerId)).balancePiastres, 3000 + 2000);
    const cash0 = (await getBalances(db)).cash;
    const r = await collectCustomerPayment(db, customerId, 4000, { method: 'cash' });
    assert.equal(r.remaining, 1000);
    assert.equal((await db.sales.get(a.saleId)).duePiastres, 0);
    assert.equal((await db.sales.get(b.saleId)).duePiastres, 1000);
    assert.equal((await getBalances(db)).cash, cash0 + 4000);
    await assert.rejects(collectCustomerPayment(db, customerId, 1001), /أكبر/);
    await assert.rejects(collectCustomerPayment(db, customerId, 0), /غير صالح/);
    await assert.rejects(collectCustomerPayment(db, customerId, 5, { method: 'x' }), /طريقة/);
    assert.equal((await listDebtors(db)).length, 1);
    const st = await getCustomerStatement(db, customerId);
    assert.equal(st.payments.length, 1);
    assert.equal(st.sales.length, 2);
    // a return after payment refunds cash, not debt
    const ret = await returnSaleItems(db, a.saleId, [{ saleItemId: (await db.saleItems.where('saleId').equals(a.saleId).first()).id, qty: 1 }], {});
    assert.equal(ret.cashOut, 2000 - 0);
    await collectCustomerPayment(db, customerId, 1000);
    assert.equal((await db.customers.get(customerId)).balancePiastres, 0);
    await updateCustomer(db, customerId, { name: 'أحمد علي', phone: '0111' });
    assert.equal((await db.customers.get(customerId)).name, 'أحمد علي');
    await assert.rejects(updateCustomer(db, customerId, { name: ' ' }), /الاسم/);
  } finally { await dropDb(db); }
});

// ---------- suppliers ----------
test('paying a supplier by card works, is allocated and refuses overpaying', async () => {
  const { db, filterId, supplierId } = await setup();
  try {
    const p = await postPurchase(db, { supplierId, lines: [{ productId: filterId, qty: 5, unitCostPiastres: 1000 }], paidPiastres: 1000 });
    const owedBefore = (await db.suppliers.get(supplierId)).balancePiastres;
    await paySupplierBy(db, supplierId, 2000, { method: 'card' });
    assert.equal((await db.suppliers.get(supplierId)).balancePiastres, owedBefore - 2000);
    assert.equal((await getBalances(db)).card, -2000);
    assert.equal((await db.purchases.get(p.purchaseId)).duePiastres, 4000 - 2000, 'allocated to the new purchase');
    await assert.rejects(paySupplierBy(db, supplierId, owedBefore), /أكبر/);
    assert.equal((await getSupplierStatement(db, supplierId)).payments.length, 1);
    await updateSupplier(db, supplierId, { name: 'مورد الجيزة', phone: '02' });
    assert.equal((await db.suppliers.get(supplierId)).name, 'مورد الجيزة');
  } finally { await dropDb(db); }
});

test('purchase return lowers stock, cuts the supplier debt first, then refunds cash', async () => {
  const { db, filterId, supplierId } = await setup();
  try {
    const p = await postPurchase(db, { supplierId, lines: [{ productId: filterId, qty: 10, unitCostPiastres: 1000 }], paidPiastres: 6000 });
    const row = await db.purchaseItems.where('purchaseId').equals(p.purchaseId).first();
    const stock0 = await getTotalOnHand(db, filterId);
    const owed0 = (await db.suppliers.get(supplierId)).balancePiastres;
    const cash0 = (await getBalances(db)).cash;
    const r = await returnPurchaseItems(db, p.purchaseId, [{ purchaseItemId: row.id, qty: 5 }], { reason: 'عيب' });
    assert.equal(r.refund, 5000);
    assert.equal(r.reduceDue, 4000);
    assert.equal(r.cashIn, 1000);
    assert.equal(await getTotalOnHand(db, filterId), stock0 - 5);
    assert.equal((await db.suppliers.get(supplierId)).balancePiastres, owed0 - 4000);
    assert.equal((await getBalances(db)).cash, cash0 + 1000);
    await assert.rejects(returnPurchaseItems(db, p.purchaseId, [{ purchaseItemId: row.id, qty: 6 }]), /أكبر/);
    await assert.rejects(returnPurchaseItems(db, p.purchaseId, []), /كمية/);
    const r2 = await returnPurchaseItems(db, p.purchaseId, [{ purchaseItemId: row.id, qty: 5 }]);
    assert.equal(r2.status, 'returned');
    assert.equal((await db.purchases.get(p.purchaseId)).totalPiastres, 0);
  } finally { await dropDb(db); }
});

test('purchase return is refused when the goods are no longer in stock', async () => {
  const { db, filterId, supplierId } = await setup();
  try {
    const p = await postPurchase(db, { supplierId, lines: [{ productId: filterId, qty: 3, unitCostPiastres: 1000 }], paidPiastres: 3000 });
    await postSale(db, { lines: [{ productId: filterId, qty: 23, unitPricePiastres: 2000 }], payments: [{ method: 'cash', amountPiastres: 46000 }] });
    const row = await db.purchaseItems.where('purchaseId').equals(p.purchaseId).first();
    await assert.rejects(returnPurchaseItems(db, p.purchaseId, [{ purchaseItemId: row.id, qty: 3 }]), /غير كافٍ/);
    assert.equal((await db.purchases.get(p.purchaseId)).returnedPiastres ?? 0, 0, 'nothing half-written');
  } finally { await dropDb(db); }
});

// ---------- vehicles ----------
test('vehicles: plate required and unique, linked to a customer, searchable', async () => {
  const { db, customerId } = await setup();
  try {
    const id = await createVehicle(db, { customerId, plate: ' ا ب ج 123 ', brand: 'تويوتا', model: 'كورولا', year: '2015', odometer: '120000' });
    assert.equal((await db.vehicles.get(id)).plate, 'ا ب ج 123');
    await assert.rejects(createVehicle(db, { plate: 'ا ب ج 123' }), /اللوحة/);
    await assert.rejects(createVehicle(db, { plate: '' }), /مطلوب/);
    await assert.rejects(createVehicle(db, { plate: 'X1', year: 1800 }), /سنة/);
    await assert.rejects(createVehicle(db, { plate: 'X2', odometer: -1 }), /العداد/);
    await assert.rejects(createVehicle(db, { plate: 'X3', customerId: 'ghost' }), /العميل/);
    const id2 = await createVehicle(db, { plate: 'ك م ن 9', chassis: 'abc123' });
    await assert.rejects(createVehicle(db, { plate: 'ك م ن 10', chassis: 'ABC123' }), /الشاسيه/);
    await updateVehicle(db, id2, { plate: 'ك م ن 9', brand: 'هيونداي', customerId });
    assert.equal((await listVehicles(db, { customerId })).length, 2);
    assert.equal((await listVehicles(db, { query: 'كورولا' })).length, 1);
    assert.deepEqual((await getVehicleHistory(db, id)).orders, []);
    assert.equal(await getVehicleHistory(db, 'ghost'), null);
  } finally { await dropDb(db); }
});

// ---------- workshop ----------
test('work order: parts leave stock, labour is added, closing invoices and records payment', async () => {
  const { db, filterId, oilId, customerId } = await setup();
  try {
    const vehicleId = await createVehicle(db, { customerId, plate: 'W 1' });
    const { workOrderId, number } = await ws.createWorkOrder(db, { vehicleId, complaint: 'تغيير زيت', odometer: 130000 });
    assert.equal(number, 'WO-000001');
    assert.equal((await db.vehicles.get(vehicleId)).odometer, 130000);
    const stock0 = await getTotalOnHand(db, oilId);
    const part = await ws.addPart(db, workOrderId, { productId: oilId, qty: 2 });
    await ws.addPart(db, workOrderId, { productId: filterId, qty: 1, discountPiastres: 500 });
    assert.equal(await getTotalOnHand(db, oilId), stock0 - 2);
    await ws.addLabour(db, workOrderId, { description: 'أجرة اليد', pricePiastres: 3000 });
    await ws.setWorkOrderStatus(db, workOrderId, 'in_progress');
    let d = await ws.getWorkOrderDetail(db, workOrderId);
    assert.equal(d.totals.partsTotal, 10000 + 1500);
    assert.equal(d.totals.total, 14500);
    await ws.setWorkOrderDiscount(db, workOrderId, 500);
    await assert.rejects(ws.setWorkOrderDiscount(db, workOrderId, 99999), /أكبر/);
    await ws.removePart(db, part.itemId);
    assert.equal(await getTotalOnHand(db, oilId), stock0, 'removed part returns to stock');
    await ws.addPart(db, workOrderId, { productId: oilId, qty: 1 });
    d = await ws.getWorkOrderDetail(db, workOrderId);
    assert.equal(d.totals.total, 5000 + 1500 + 3000 - 500);
    await assert.rejects(ws.closeWorkOrder(db, workOrderId, { payments: [{ method: 'cash', amountPiastres: 99999 }] }), /أكبر/);
    const cash0 = (await getBalances(db)).cash;
    const r = await ws.closeWorkOrder(db, workOrderId, { payments: [{ method: 'cash', amountPiastres: 5000 }] });
    assert.equal(r.totalPiastres, 9000);
    assert.equal(r.duePiastres, 4000);
    assert.match(r.invoiceNumber, /^INV-\d{6}$/);
    assert.equal((await db.customers.get(customerId)).balancePiastres, 4000);
    assert.equal((await getBalances(db)).cash, cash0 + 5000);
    assert.equal((await db.invoices.where('number').equals(r.invoiceNumber).count()), 1);
    await assert.rejects(ws.addPart(db, workOrderId, { productId: oilId, qty: 1 }), /مغلق/);
    await assert.rejects(ws.cancelWorkOrder(db, workOrderId, 'x'), /مغلق/);
    // customer pays the rest through the customers module
    await collectCustomerPayment(db, customerId, 4000);
    assert.equal((await db.workOrders.get(workOrderId)).duePiastres, 0);
    assert.equal((await getVehicleHistory(db, vehicleId)).orders.length, 1);
    // sale and work order never share an invoice number
    const sale = await postSale(db, { lines: [{ productId: filterId, qty: 1, unitPricePiastres: 2000 }], payments: [{ method: 'cash', amountPiastres: 2000 }] });
    assert.notEqual(sale.serial, r.invoiceNumber);
  } finally { await dropDb(db); }
});

test('work order rules: stock shortage, cancel returns parts, walk-in cannot owe, empty cannot close', async () => {
  const { db, filterId, customerId } = await setup();
  try {
    await assert.rejects(ws.createWorkOrder(db, {}), /اختر/);
    const walk = await ws.createWorkOrder(db, { customerId });
    const stock0 = await getTotalOnHand(db, filterId);
    await assert.rejects(ws.addPart(db, walk.workOrderId, { productId: filterId, qty: 999 }), /غير كافٍ/);
    assert.equal(await getTotalOnHand(db, filterId), stock0, 'failed add leaves stock unchanged');
    await assert.rejects(ws.closeWorkOrder(db, walk.workOrderId, {}), /أضف/);
    await assert.rejects(ws.addPart(db, walk.workOrderId, { productId: filterId, qty: 0 }), /الكمية/);
    await assert.rejects(ws.addLabour(db, walk.workOrderId, { description: '', pricePiastres: 5 }), /وصف/);
    await ws.addPart(db, walk.workOrderId, { productId: filterId, qty: 4 });
    assert.equal(await getTotalOnHand(db, filterId), stock0 - 4);
    await assert.rejects(ws.cancelWorkOrder(db, walk.workOrderId, ''), /سبب/);
    await ws.cancelWorkOrder(db, walk.workOrderId, 'العميل اعتذر');
    assert.equal(await getTotalOnHand(db, filterId), stock0);
    assert.equal((await db.workOrders.get(walk.workOrderId)).status, 'cancelled');
    await assert.rejects(ws.setWorkOrderStatus(db, walk.workOrderId, 'ready'), /مغلق|ملغي/);
    await assert.rejects(ws.setWorkOrderStatus(db, walk.workOrderId, 'weird'), /حالة/);
    // only-vehicle-without-customer order cannot go on credit
    const vId = await createVehicle(db, { plate: 'NOCUST' });
    const wo = await ws.createWorkOrder(db, { vehicleId: vId });
    await ws.addLabour(db, wo.workOrderId, { description: 'فحص', pricePiastres: 1000 });
    await assert.rejects(ws.closeWorkOrder(db, wo.workOrderId, { payments: [{ method: 'cash', amountPiastres: 400 }] }), /عميل/);
    const ok = await ws.closeWorkOrder(db, wo.workOrderId, { payments: [{ method: 'cash', amountPiastres: 1000 }] });
    assert.equal(ok.duePiastres, 0);
    assert.equal((await ws.listWorkOrders(db, { status: 'closed' })).length, 1);
  } finally { await dropDb(db); }
});

// ---------- reports ----------
test('reports: profit and loss ties out to sales, workshop and expenses', async () => {
  const { db, filterId, oilId, customerId } = await setup();
  try {
    await postSale(db, { lines: [{ productId: filterId, qty: 4, unitPricePiastres: 2000 }, { productId: oilId, qty: 1, unitPricePiastres: 5000 }], payments: [{ method: 'cash', amountPiastres: 10000 }, { method: 'card', amountPiastres: 3000 }] });
    const wo = await ws.createWorkOrder(db, { customerId });
    await ws.addPart(db, wo.workOrderId, { productId: oilId, qty: 1 });
    await ws.addLabour(db, wo.workOrderId, { description: 'أجرة', pricePiastres: 2000 });
    await ws.closeWorkOrder(db, wo.workOrderId, { payments: [{ method: 'cash', amountPiastres: 7000 }] });
    await addExpense(db, { category: 'rent', amountPiastres: 1500 });
    const s = await getSummary(db, resolveRange('today'));
    assert.equal(s.sales.netPiastres, 13000);
    assert.equal(s.sales.cogsPiastres, 4 * 1000 + 3000);
    assert.equal(s.sales.byMethod.card, 3000);
    assert.equal(s.workshop.revenuePiastres, 7000);
    assert.equal(s.workshop.cogsPiastres, 3000);
    assert.equal(s.expenses.totalPiastres, 1500);
    assert.equal(s.grossProfitPiastres, (13000 - 7000) + (7000 - 3000));
    assert.equal(s.netProfitPiastres, s.grossProfitPiastres - 1500);
    assert.equal((await getSummary(db, { from: '2000-01-01T00:00:00.000Z', to: '2000-01-02T00:00:00.000Z' })).revenuePiastres, 0);
    const top = await getTopProducts(db, null);
    assert.equal(top[0].name, 'فلتر زيت');
    assert.equal(top.reduce((a, t) => a + t.revenuePiastres, 0), 13000);
    const daily = await getDailySales(db);
    assert.equal(daily.length, 1);
    assert.equal(daily[0].totalPiastres, 13000);
  } finally { await dropDb(db); }
});

test('reports: returns reduce sales, inventory value and low stock and accounts are right', async () => {
  const { db, filterId, oilId, supplierId, customerId } = await setup();
  try {
    const sale = await postSale(db, { lines: [{ productId: filterId, qty: 2, unitPricePiastres: 2000 }], customerId, payments: [] });
    const item = await db.saleItems.where('saleId').equals(sale.saleId).first();
    await returnSaleItems(db, sale.saleId, [{ saleItemId: item.id, qty: 1 }], {});
    const s = await getSummary(db, null);
    assert.equal(s.sales.netPiastres, 2000);
    assert.equal(s.sales.returnedPiastres, 2000);
    const inv = await getInventoryReport(db);
    assert.equal(inv.valuationPiastres, 19 * 1000 + 10 * 3000);
    assert.equal(inv.low.length, 0);
    await postSale(db, { lines: [{ productId: oilId, qty: 9, unitPricePiastres: 5000 }], payments: [{ method: 'cash', amountPiastres: 45000 }] });
    assert.deepEqual((await getInventoryReport(db)).low.map((l) => l.name), ['زيت محرك']);
    const a = await getAccountsReport(db);
    assert.equal(a.receivablesPiastres, 2000);
    assert.equal(a.payablesPiastres, (await db.suppliers.get(supplierId)).balancePiastres);
  } finally { await dropDb(db); }
});

test('csv export escapes quotes, commas and spreadsheet formulas', () => {
  const csv = toCsv([['اسم', 'قيمة'], ['a,b', '"q"'], ['=1+1', '-5'], ['+cmd', '@x']]);
  assert.ok(csv.startsWith('\uFEFF'));
  assert.ok(csv.includes('"a,b","""q"""'));
  assert.ok(csv.includes("'=1+1,-5"), 'formula neutralised, plain negative numbers untouched');
  assert.ok(csv.includes("'+cmd,'@x"));
});

test('resolveRange covers today, week and month boundaries', () => {
  const now = new Date(2026, 11, 15, 13, 0, 0);
  const t = resolveRange('today', now);
  assert.ok(new Date(t.from).getHours() === 0 && new Date(t.to).getHours() === 23);
  assert.equal(new Date(resolveRange('week', now).from).getDate(), 9);
  assert.equal(new Date(resolveRange('month', now).from).getDate(), 1);
  assert.deepEqual(resolveRange('all'), { from: null, to: null });
  assert.throws(() => resolveRange('x'), /فترة/);
});

test('shift totals report the cash received and the change given, and the drawer keeps the net', async () => {
  const { db, filterId } = await setup();
  try {
    const { shiftId } = await openShift(db, { openingCashPiastres: 0 });
    await postSale(db, {
      lines: [{ productId: filterId, qty: 1, unitPricePiastres: 2000 }],
      payments: [{ method: 'cash', amountPiastres: 2000 }],
      cashReceivedPiastres: 3000,
    });
    const t = await getShiftTotals(db, await db.shifts.get(shiftId));
    assert.equal(t.cashReceivedPiastres, 3000);
    assert.equal(t.changePiastres, 1000);
    assert.equal(t.expectedCashPiastres, 2000, 'the drawer holds the net, not what was handed over');
  } finally { await dropDb(db); }
});
