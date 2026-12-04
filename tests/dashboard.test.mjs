import { test } from 'node:test';
import assert from 'node:assert/strict';
import { freshDb, dropDb } from './helpers.mjs';
import { computeDashboardMetrics } from '../src/modules/dashboard/dashboard-metrics.js';
import { setSetting } from '../src/core/settings.js';

test('empty database: every dashboard metric is exactly zero (no sample numbers)', async () => {
  const db = await freshDb();
  try {
    const m = await computeDashboardMetrics(db);
    for (const [key, value] of Object.entries(m)) assert.equal(value, 0, `${key} should be 0`);
  } finally {
    await dropDb(db);
  }
});

test('metrics reflect real records: today vs yesterday, cash in/out, stock, receivables', async () => {
  const db = await freshDb();
  try {
    const now = new Date();
    const today = now.toISOString();
    const yesterday = new Date(now.getTime() - 2 * 86_400_000).toISOString();
    await setSetting(db, 'openingCashPiastres', 100000); // 1000 EGP opening

    await db.sales.bulkAdd([
      { id: 's1', serial: 'S1', status: 'posted', totalPiastres: 50000, grossProfitPiastres: 12000, createdAt: today },
      { id: 's2', serial: 'S2', status: 'posted', totalPiastres: 20000, grossProfitPiastres: 5000, createdAt: today },
      { id: 's3', serial: 'S3', status: 'posted', totalPiastres: 99999, grossProfitPiastres: 1, createdAt: yesterday },
      { id: 's4', serial: 'S4', status: 'draft', totalPiastres: 77777, grossProfitPiastres: 1, createdAt: today },
    ]);
    await db.expenses.add({ id: 'e1', category: 'كهرباء', amountPiastres: 3000, expenseDate: today });
    await db.cashTransactions.bulkAdd([
      { id: 'c1', type: 'sale', direction: 'in', amountPiastres: 50000, createdAt: today },
      { id: 'c2', type: 'expense', direction: 'out', amountPiastres: 3000, createdAt: today },
    ]);
    await db.products.bulkAdd([
      { id: 'p1', code: 'A', name: 'فلتر', minStock: 5, status: 'active' },
      { id: 'p2', code: 'B', name: 'زيت', minStock: 2, status: 'active' },
    ]);
    await db.stock.bulkAdd([
      { id: 'st1', productId: 'p1', warehouseId: 'w1', quantity: 3 },
      { id: 'st2', productId: 'p2', warehouseId: 'w1', quantity: 10 },
    ]);
    await db.customers.bulkAdd([
      { id: 'cu1', name: 'أ', balancePiastres: 15000, createdAt: today },
      { id: 'cu2', name: 'ب', balancePiastres: -4000, createdAt: today },
    ]);
    await db.workOrders.bulkAdd([
      { id: 'w1', number: 'WO-1', status: 'in_progress', receivedAt: today },
      { id: 'w2', number: 'WO-2', status: 'delivered', receivedAt: today },
    ]);

    const m = await computeDashboardMetrics(db);
    assert.equal(m.salesTotal, 70000, 'only today\'s posted sales');
    assert.equal(m.salesCount, 2);
    assert.equal(m.expensesTotal, 3000);
    assert.equal(m.netProfit, 17000 - 3000, 'gross profit of today minus today\'s expenses');
    assert.equal(m.cashBalance, 100000 + 50000 - 3000);
    assert.equal(m.openWorkOrders, 1);
    assert.equal(m.lowStockItems, 1, 'only the filter is at/below its minimum');
    assert.equal(m.receivables, 15000, 'negative (credit) balances are not counted as receivables');
  } finally {
    await dropDb(db);
  }
});
