// Returns must go back through the payment methods the customer actually used, not always cash.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { freshDb, dropDb } from './helpers.mjs';
import { createProduct } from '../src/modules/inventory/products-service.js';
import { ensureDefaultWarehouse, getTotalOnHand } from '../src/modules/inventory/stock-service.js';
import { postSale, returnSaleItems, splitRefundByMethod } from '../src/modules/pos/sales-service.js';
import { postPurchase } from '../src/modules/purchases/purchases-service.js';
import { createCustomer, createSupplier } from '../src/modules/customers/parties-service.js';

async function setup() {
  const db = await freshDb();
  await ensureDefaultWarehouse(db);
  const productId = await createProduct(db, { name: 'فلتر زيت', priceSalePiastres: 5000, minStock: 1 });
  const supplierId = await createSupplier(db, { name: 'مورد' });
  await postPurchase(db, { supplierId, lines: [{ productId, qty: 10, unitCostPiastres: 2000 }], paidPiastres: 0 });
  return { db, productId };
}

const refundsOf = async (db) => (await db.cashTransactions.toArray())
  .filter((c) => c.type === 'refund')
  .reduce((acc, c) => { acc[c.method] = (acc[c.method] || 0) + c.amountPiastres; return acc; }, {});

test('splitRefundByMethod: a full refund returns each method its own money', () => {
  assert.deepEqual(splitRefundByMethod({ card: 6000, cash: 4000 }, 10000), { card: 6000, cash: 4000 });
  assert.deepEqual(splitRefundByMethod({ cash: 5000 }, 5000), { cash: 5000 });
});

test('splitRefundByMethod: a partial refund is split in proportion, and the parts add up exactly', () => {
  assert.deepEqual(splitRefundByMethod({ card: 6000, cash: 4000 }, 5000), { card: 3000, cash: 2000 });
  const uneven = splitRefundByMethod({ cash: 1, card: 2 }, 1);
  assert.equal(Object.values(uneven).reduce((a, v) => a + v, 0), 1, 'no piastre may be lost or invented');
  assert.deepEqual(splitRefundByMethod({ cash: 100 }, 0), {});
  assert.deepEqual(splitRefundByMethod({}, 500), {}, 'nothing collected means nothing to split');
});

test('a full return on a split payment refunds card and cash, not cash only', async () => {
  const { db, productId } = await setup();
  try {
    const sale = await postSale(db, {
      lines: [{ productId, qty: 2, unitPricePiastres: 5000, discountPiastres: 0 }],
      payments: [{ method: 'card', amountPiastres: 6000 }, { method: 'cash', amountPiastres: 4000 }],
    });
    await returnSaleItems(db, sale.saleId, [], { cancel: true, reason: 'عيب في الصنف' });
    assert.deepEqual(await refundsOf(db), { card: 6000, cash: 4000 });
    const ret = (await db.salesReturns.toArray())[0];
    assert.deepEqual(ret.refunds, [
      { method: 'card', amountPiastres: 6000 },
      { method: 'cash', amountPiastres: 4000 },
    ]);
    assert.equal(await getTotalOnHand(db, productId), 10, 'stock came back');
  } finally { await dropDb(db); }
});

test('two partial returns never refund more per method than was collected', async () => {
  const { db, productId } = await setup();
  try {
    const sale = await postSale(db, {
      lines: [{ productId, qty: 2, unitPricePiastres: 5000, discountPiastres: 0 }],
      payments: [{ method: 'card', amountPiastres: 6000 }, { method: 'cash', amountPiastres: 4000 }],
    });
    const items = await db.saleItems.where('saleId').equals(sale.saleId).toArray();
    const first = await returnSaleItems(db, sale.saleId, [{ saleItemId: items[0].id, qty: 1 }]);
    assert.equal(first.cashOut, 5000);
    assert.deepEqual(await refundsOf(db), { card: 3000, cash: 2000 });
    const second = await returnSaleItems(db, sale.saleId, [{ saleItemId: items[0].id, qty: 1 }]);
    assert.equal(second.cashOut, 5000);
    assert.deepEqual(await refundsOf(db), { card: 6000, cash: 4000 }, 'each method is back to its collected total');
  } finally { await dropDb(db); }
});

test('the unpaid part of a credit sale is written off before any money goes back', async () => {
  const { db, productId } = await setup();
  try {
    const customerId = await createCustomer(db, { name: 'عميل آجل' });
    const sale = await postSale(db, {
      lines: [{ productId, qty: 2, unitPricePiastres: 5000, discountPiastres: 0 }],
      customerId,
      payments: [{ method: 'cash', amountPiastres: 4000 }],
    });
    assert.equal(sale.duePiastres, 6000);
    const res = await returnSaleItems(db, sale.saleId, [], { cancel: true, reason: 'إلغاء' });
    assert.equal(res.reduceDue, 6000, 'the debt is cleared first');
    assert.equal(res.cashOut, 4000, 'only the money actually taken is refunded');
    assert.deepEqual(await refundsOf(db), { cash: 4000 });
    assert.equal((await db.customers.get(customerId)).balancePiastres, 0);
  } finally { await dropDb(db); }
});
