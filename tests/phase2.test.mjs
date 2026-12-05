import { test } from 'node:test';
import assert from 'node:assert/strict';
import { freshDb, dropDb } from './helpers.mjs';
import { createProduct, updateProduct, listProducts, adjustStockToCount, findByBarcode } from '../src/modules/inventory/products-service.js';
import { weightedAverage, getTotalOnHand, ensureDefaultWarehouse, DEFAULT_WAREHOUSE_ID } from '../src/modules/inventory/stock-service.js';
import { buildInvoiceHtml } from '../src/modules/invoices/invoice-printer.js';
import { postSale, returnSaleItems, cancelSale, holdCart, resumeHeldCart, listHeldCarts, listInvoices, getSaleDetail } from '../src/modules/pos/sales-service.js';
import { postPurchase, paySupplier } from '../src/modules/purchases/purchases-service.js';
import { createCustomer, createSupplier } from '../src/modules/customers/parties-service.js';
import { setSetting } from '../src/core/settings.js';

async function setup() {
  const db = await freshDb();
  await ensureDefaultWarehouse(db);
  const filterId = await createProduct(db, { name: 'فلتر زيت', priceSalePiastres: 2000, minStock: 3, barcode: '6221000001' });
  const oilId = await createProduct(db, { name: 'زيت محرك', priceSalePiastres: 5000, minStock: 1 });
  const supplierId = await createSupplier(db, { name: 'مورد الجيزة' });
  return { db, filterId, oilId, supplierId };
}

test('weighted average cost: 10 @ 1000 then 5 @ 1600 gives 1200', () => {
  assert.equal(weightedAverage(10, 1000, 5, 1600), 1200);
  assert.equal(weightedAverage(0, 0, 4, 777), 777, 'first receipt takes its own cost');
  assert.equal(weightedAverage(-3, 500, 2, 900), 900, 'negative on-hand is treated as zero');
});

test('product codes are sequential and barcodes are unique', async () => {
  const { db, filterId } = await setup();
  try {
    const p = await db.products.get(filterId);
    assert.equal(p.code, 'PRD-00001');
    await assert.rejects(createProduct(db, { name: 'تقليد', priceSalePiastres: 100, barcode: '6221000001' }), /مستخدم/);
    assert.equal((await findByBarcode(db, '6221000001')).id, filterId);
    await assert.rejects(createProduct(db, { name: '', priceSalePiastres: 100 }), /اسم/);
    await assert.rejects(createProduct(db, { name: 'x', priceSalePiastres: 1.5 }), /سعر/);
  } finally { await dropDb(db); }
});

test('purchase raises stock, sets weighted average, records supplier debt and cash out', async () => {
  const { db, filterId, supplierId } = await setup();
  try {
    await postPurchase(db, { supplierId, lines: [{ productId: filterId, qty: 10, unitCostPiastres: 1000 }], paidPiastres: 4000 });
    const r = await postPurchase(db, { supplierId, lines: [{ productId: filterId, qty: 5, unitCostPiastres: 1600 }], paidPiastres: 0 });
    assert.equal(r.number, 'PUR-000002');
    assert.equal(await getTotalOnHand(db, filterId), 15);
    assert.equal((await db.products.get(filterId)).avgCostPiastres, 1200);
    assert.equal((await db.suppliers.get(supplierId)).balancePiastres, 6000 + 8000, 'debt = (10000-4000) + (8000-0)');
    const outs = (await db.cashTransactions.toArray()).filter((c) => c.direction === 'out');
    assert.equal(outs.reduce((a, c) => a + c.amountPiastres, 0), 4000);
  } finally { await dropDb(db); }
});

test('purchase: duplicate product line is refused; overpayment is refused', async () => {
  const { db, filterId, supplierId } = await setup();
  try {
    await assert.rejects(postPurchase(db, { supplierId, lines: [
      { productId: filterId, qty: 1, unitCostPiastres: 100 }, { productId: filterId, qty: 1, unitCostPiastres: 100 }] }), /مكرر/);
    await assert.rejects(postPurchase(db, { supplierId, lines: [{ productId: filterId, qty: 1, unitCostPiastres: 100 }], paidPiastres: 500 }), /أكبر/);
    assert.equal(await getTotalOnHand(db, filterId), 0, 'refused purchases change nothing');
  } finally { await dropDb(db); }
});

test('supplier payment reduces debt and cannot exceed it', async () => {
  const { db, filterId, supplierId } = await setup();
  try {
    await postPurchase(db, { supplierId, lines: [{ productId: filterId, qty: 2, unitCostPiastres: 1000 }], paidPiastres: 0 });
    await assert.rejects(paySupplier(db, supplierId, 2001), /أكبر من المستحق/);
    const r = await paySupplier(db, supplierId, 500);
    assert.equal(r.remaining, 1500);
    assert.equal((await db.suppliers.get(supplierId)).balancePiastres, 1500);
  } finally { await dropDb(db); }
});

test('sale deducts stock, records revenue, COGS and gross profit, and issues an invoice number', async () => {
  const { db, filterId, oilId, supplierId } = await setup();
  try {
    await postPurchase(db, { supplierId, lines: [{ productId: filterId, qty: 15, unitCostPiastres: 1200 }], paidPiastres: 18000 });
    const s = await postSale(db, { lines: [{ productId: filterId, qty: 4, unitPricePiastres: 2000 }], payments: [{ method: 'cash', amountPiastres: 8000 }] });
    assert.equal(s.serial, 'INV-000001');
    assert.equal(await getTotalOnHand(db, filterId), 11);
    const sale = await db.sales.get(s.saleId);
    assert.equal(sale.totalPiastres, 8000);
    assert.equal(sale.cogsPiastres, 4800);
    assert.equal(sale.grossProfitPiastres, 3200);
    assert.equal(sale.duePiastres, 0);
    assert.equal((await db.invoices.where('number').equals('INV-000001').count()), 1);
    const ins = (await db.cashTransactions.toArray()).filter((c) => c.type === 'sale');
    assert.equal(ins[0].amountPiastres, 8000);
    assert.equal(ins[0].direction, 'in');
  } finally { await dropDb(db); }
});

test('sale is refused when stock is insufficient, and nothing at all is written', async () => {
  const { db, filterId, supplierId } = await setup();
  try {
    await postPurchase(db, { supplierId, lines: [{ productId: filterId, qty: 2, unitCostPiastres: 100 }], paidPiastres: 200 });
    await assert.rejects(postSale(db, { lines: [{ productId: filterId, qty: 3, unitPricePiastres: 2000 }], payments: [{ method: 'cash', amountPiastres: 6000 }] }), /غير كافٍ/);
    assert.equal(await getTotalOnHand(db, filterId), 2);
    assert.equal(await db.sales.count(), 0);
    assert.equal(await db.invoices.count(), 0);
  } finally { await dropDb(db); }
});

test('atomicity: a failure on the SECOND line rolls back the first line stock and the invoice counter', async () => {
  const { db, filterId, oilId, supplierId } = await setup();
  try {
    await postPurchase(db, { supplierId, lines: [{ productId: filterId, qty: 5, unitCostPiastres: 100 }, { productId: oilId, qty: 5, unitCostPiastres: 100 }], paidPiastres: 0 });
    await db.products.update(oilId, { status: 'inactive' });
    await assert.rejects(postSale(db, { lines: [
      { productId: filterId, qty: 2, unitPricePiastres: 2000 }, { productId: oilId, qty: 1, unitPricePiastres: 5000 }],
      payments: [{ method: 'cash', amountPiastres: 9000 }] }), /غير نشط/);
    assert.equal(await getTotalOnHand(db, filterId), 5, 'first line stock restored by rollback');
    assert.equal(await db.sales.count(), 0);
    assert.equal(await db.cashTransactions.where('type').equals('sale').count(), 0);
    const next = await postSale(db, { lines: [{ productId: filterId, qty: 1, unitPricePiastres: 2000 }], payments: [{ method: 'cash', amountPiastres: 2000 }] });
    assert.equal(next.serial, 'INV-000001', 'invoice counter was not consumed by the failed sale');
  } finally { await dropDb(db); }
});

test('a double tap with the same clientRequestId creates ONE sale and deducts stock ONCE', async () => {
  const { db, filterId, supplierId } = await setup();
  try {
    await postPurchase(db, { supplierId, lines: [{ productId: filterId, qty: 5, unitCostPiastres: 100 }], paidPiastres: 0 });
    const args = { lines: [{ productId: filterId, qty: 2, unitPricePiastres: 2000 }], payments: [{ method: 'cash', amountPiastres: 4000 }], clientRequestId: 'req-1' };
    const [a, b] = await Promise.all([postSale(db, args), postSale(db, args)]);
    assert.equal(await db.sales.count(), 1);
    assert.equal(await getTotalOnHand(db, filterId), 3);
    assert.equal(a.saleId, b.saleId);
  } finally { await dropDb(db); }
});

test('credit sale: the unpaid part goes to the customer balance; a customer is required', async () => {
  const { db, filterId, supplierId } = await setup();
  try {
    await postPurchase(db, { supplierId, lines: [{ productId: filterId, qty: 5, unitCostPiastres: 100 }], paidPiastres: 0 });
    await assert.rejects(postSale(db, { lines: [{ productId: filterId, qty: 1, unitPricePiastres: 2000 }], payments: [] }), /اختر عميلاً/);
    const cust = await createCustomer(db, { name: 'أحمد' });
    const s = await postSale(db, { lines: [{ productId: filterId, qty: 3, unitPricePiastres: 2000 }], customerId: cust, payments: [{ method: 'cash', amountPiastres: 1000 }] });
    assert.equal(s.duePiastres, 5000);
    assert.equal((await db.customers.get(cust)).balancePiastres, 5000);
  } finally { await dropDb(db); }
});

test('partial return restores stock, refunds in cash, and keeps the totals exact (rounding remainder)', async () => {
  const { db, filterId, supplierId } = await setup();
  try {
    await postPurchase(db, { supplierId, lines: [{ productId: filterId, qty: 5, unitCostPiastres: 100 }], paidPiastres: 0 });
    const s = await postSale(db, { lines: [{ productId: filterId, qty: 3, unitPricePiastres: 1001 }], payments: [{ method: 'cash', amountPiastres: 3003 }] });
    const items = await db.saleItems.where('saleId').equals(s.saleId).toArray();
    const r1 = await returnSaleItems(db, s.saleId, [{ saleItemId: items[0].id, qty: 1 }], { reason: 'عيب' });
    assert.equal(r1.refund, 1001, 'one unit of a 1001 line refunds 1001');
    assert.equal(r1.cashOut, 1001);
    assert.equal(await getTotalOnHand(db, filterId), 3, 'bought 5, sold 3 (left 2), returned 1 (now 3)');
    const r2 = await returnSaleItems(db, s.saleId, [{ saleItemId: items[0].id, qty: 2 }], {});
    assert.equal(r2.refund, 2002, 'remaining two units refund 2002');
    assert.equal(r1.refund + r2.refund, 3003, 'the whole line refunds exactly');
    const sale = await db.sales.get(s.saleId);
    assert.equal(sale.status, 'returned');
    assert.equal(sale.totalPiastres, 0);
    assert.equal(sale.grossProfitPiastres, 0);
    await assert.rejects(returnSaleItems(db, s.saleId, [{ saleItemId: items[0].id, qty: 1 }]), /لا يمكن/);
  } finally { await dropDb(db); }
});

test('returning more than was sold is refused and changes nothing', async () => {
  const { db, filterId, supplierId } = await setup();
  try {
    await postPurchase(db, { supplierId, lines: [{ productId: filterId, qty: 5, unitCostPiastres: 100 }], paidPiastres: 0 });
    const s = await postSale(db, { lines: [{ productId: filterId, qty: 2, unitPricePiastres: 2000 }], payments: [{ method: 'cash', amountPiastres: 4000 }] });
    const [item] = await db.saleItems.where('saleId').equals(s.saleId).toArray();
    await assert.rejects(returnSaleItems(db, s.saleId, [{ saleItemId: item.id, qty: 3 }]), /أكبر من المتاح/);
    assert.equal(await getTotalOnHand(db, filterId), 3);
    assert.equal((await db.sales.get(s.saleId)).totalPiastres, 4000);
  } finally { await dropDb(db); }
});

test('cancelling an invoice needs a reason, reverses everything, and keeps the record (never deleted)', async () => {
  const { db, filterId, supplierId } = await setup();
  try {
    await postPurchase(db, { supplierId, lines: [{ productId: filterId, qty: 5, unitCostPiastres: 100 }], paidPiastres: 0 });
    const cust = await createCustomer(db, { name: 'سالم' });
    const s = await postSale(db, { lines: [{ productId: filterId, qty: 2, unitPricePiastres: 2000 }], customerId: cust, payments: [{ method: 'cash', amountPiastres: 1000 }] });
    await assert.rejects(cancelSale(db, s.saleId, '  '), /سبب/);
    const res = await cancelSale(db, s.saleId, 'العميل ألغى الطلب');
    assert.equal(res.status, 'cancelled');
    assert.equal(await getTotalOnHand(db, filterId), 5, 'stock fully restored');
    assert.equal((await db.customers.get(cust)).balancePiastres, 0, 'debt cleared');
    assert.equal(res.cashOut, 1000, 'cash that was paid is refunded');
    const sale = await db.sales.get(s.saleId);
    assert.equal(sale.status, 'cancelled');
    assert.equal(sale.cancelReason, 'العميل ألغى الطلب');
    assert.equal(await db.sales.count(), 1, 'invoice is kept, not deleted');
  } finally { await dropDb(db); }
});

test('held carts touch nothing and resume exactly once', async () => {
  const { db, filterId, supplierId } = await setup();
  try {
    await postPurchase(db, { supplierId, lines: [{ productId: filterId, qty: 5, unitCostPiastres: 100 }], paidPiastres: 0 });
    const id = await holdCart(db, { lines: [{ productId: filterId, qty: 2, unitPricePiastres: 2000 }] });
    assert.equal(await getTotalOnHand(db, filterId), 5);
    assert.equal((await listHeldCarts(db)).length, 1);
    assert.equal((await listInvoices(db)).length, 0, 'held carts are not invoices');
    const back = await resumeHeldCart(db, id);
    assert.equal(back.lines[0].qty, 2);
    await assert.rejects(resumeHeldCart(db, id), /غير موجودة/);
  } finally { await dropDb(db); }
});

test('stock count sets on-hand to the counted quantity with an adjustment movement', async () => {
  const { db, filterId, supplierId } = await setup();
  try {
    await postPurchase(db, { supplierId, lines: [{ productId: filterId, qty: 11, unitCostPiastres: 100 }], paidPiastres: 0 });
    const r = await adjustStockToCount(db, filterId, 9, 'جرد نهاية الشهر');
    assert.equal(r.delta, -2);
    assert.equal(await getTotalOnHand(db, filterId), 9);
    const moves = await db.stockMovements.where('type').equals('adjustment').toArray();
    assert.equal(moves.length, 1);
    await assert.rejects(adjustStockToCount(db, filterId, -1), /صفراً/);
  } finally { await dropDb(db); }
});

test('negative stock is allowed ONLY when the owner enabled it in settings', async () => {
  const { db, filterId } = await setup();
  try {
    await assert.rejects(postSale(db, { lines: [{ productId: filterId, qty: 1, unitPricePiastres: 2000 }], payments: [{ method: 'cash', amountPiastres: 2000 }] }), /غير كافٍ/);
    await setSetting(db, 'allowNegativeStock', true);
    await postSale(db, { lines: [{ productId: filterId, qty: 1, unitPricePiastres: 2000 }], payments: [{ method: 'cash', amountPiastres: 2000 }] });
    assert.equal(await getTotalOnHand(db, filterId), -1);
  } finally { await dropDb(db); }
});

test('product list shows on-hand per product and search works on name, code, part number, barcode', async () => {
  const { db, filterId, supplierId } = await setup();
  try {
    await updateProduct(db, filterId, { name: 'فلتر زيت', priceSalePiastres: 2000, partNumber: 'OF-123', barcode: '6221000001' });
    await postPurchase(db, { supplierId, lines: [{ productId: filterId, qty: 4, unitCostPiastres: 100 }], paidPiastres: 0 });
    assert.equal((await listProducts(db, 'of-123'))[0].onHand, 4);
    assert.equal((await listProducts(db, 'PRD-00001')).length, 1);
    assert.equal((await listProducts(db, '6221000001')).length, 1);
    assert.equal((await listProducts(db, 'لا يوجد')).length, 0);
  } finally { await dropDb(db); }
});

test('cash above the total: the sale keeps the net and stores the cash paid and the change', async () => {
  const { db, filterId, supplierId } = await setup();
  try {
    await postPurchase(db, { supplierId, lines: [{ productId: filterId, qty: 10, unitCostPiastres: 1200 }], paidPiastres: 12000 });
    const s = await postSale(db, {
      lines: [{ productId: filterId, qty: 2, unitPricePiastres: 2000 }],
      payments: [{ method: 'cash', amountPiastres: 4000 }],
      cashReceivedPiastres: 5000,
    });
    const sale = await db.sales.get(s.saleId);
    assert.equal(sale.totalPiastres, 4000);
    assert.equal(sale.paidPiastres, 4000, 'paid stays the net so returns and reports do not move');
    assert.equal(sale.duePiastres, 0);
    assert.equal(sale.cashReceivedPiastres, 5000, 'what the customer handed over');
    assert.equal(sale.changePiastres, 1000, 'the change given back');
    const ins = (await db.cashTransactions.toArray()).filter((c) => c.refId === s.saleId);
    assert.deepEqual(ins.map((c) => c.amountPiastres), [4000], 'the drawer still counts the net');
    const items = await db.saleItems.where('saleId').equals(s.saleId).toArray();
    const html = buildInvoiceHtml({ ...sale, items }, {}, 'a4');
    assert.match(html, /<span>المدفوع<\/span><span>50\.00/, 'the invoice shows the 5,000 handed over');
    assert.match(html, /<span>الباقي<\/span><span>10\.00/, 'and the 1,000 change beside it');
    assert.doesNotMatch(html, /المدفوع نقداً/, 'no extra cash line: two lines only');
  } finally { await dropDb(db); }
});

test('a sale without change prints no cash/change lines and stores zeros', async () => {
  const { db, filterId, supplierId } = await setup();
  try {
    await postPurchase(db, { supplierId, lines: [{ productId: filterId, qty: 10, unitCostPiastres: 1200 }], paidPiastres: 12000 });
    const s = await postSale(db, { lines: [{ productId: filterId, qty: 1, unitPricePiastres: 2000 }], payments: [{ method: 'cash', amountPiastres: 2000 }] });
    const sale = await db.sales.get(s.saleId);
    assert.equal(sale.cashReceivedPiastres, 2000);
    assert.equal(sale.changePiastres, 0);
    const items = await db.saleItems.where('saleId').equals(s.saleId).toArray();
    const html = buildInvoiceHtml({ ...sale, items }, {}, 'a4');
    assert.match(html, /<span>المدفوع<\/span><span>20\.00/, 'no change: the paid line stays the net');
    assert.doesNotMatch(html, /<span>الباقي<\/span>/);
  } finally { await dropDb(db); }
});

test('cash received below the recorded cash payment is refused', async () => {
  const { db, filterId, supplierId } = await setup();
  try {
    await postPurchase(db, { supplierId, lines: [{ productId: filterId, qty: 10, unitCostPiastres: 1200 }], paidPiastres: 12000 });
    await assert.rejects(postSale(db, {
      lines: [{ productId: filterId, qty: 1, unitPricePiastres: 2000 }],
      payments: [{ method: 'cash', amountPiastres: 2000 }],
      cashReceivedPiastres: 1500,
    }), /أقل من صافي النقد/);
  } finally { await dropDb(db); }
});
