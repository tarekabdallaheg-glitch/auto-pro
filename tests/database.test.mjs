import { test } from 'node:test';
import assert from 'node:assert/strict';
import { freshDb, dropDb } from './helpers.mjs';
import { nextNumber, logAudit, TABLE_SCHEMA_V1, CURRENT_SCHEMA_VERSION } from '../src/core/database.js';

test('schema opens with every table declared for version 1', async () => {
  const db = await freshDb();
  try {
    assert.equal(db.verno, CURRENT_SCHEMA_VERSION);
    const names = db.tables.map((t) => t.name).sort();
    assert.deepEqual(names, Object.keys(TABLE_SCHEMA_V1).sort());
    for (const expected of ['users', 'settings', 'products', 'stock', 'stockMovements', 'sales', 'workOrders', 'cashTransactions', 'auditLogs', 'internalBackups']) {
      assert.ok(names.includes(expected), `missing table ${expected}`);
    }
  } finally {
    await dropDb(db);
  }
});

test('nextNumber produces gapless sequential numbers', async () => {
  const db = await freshDb();
  try {
    assert.equal(await nextNumber(db, 'INV', 'INV'), 'INV-000001');
    assert.equal(await nextNumber(db, 'INV', 'INV'), 'INV-000002');
    assert.equal(await nextNumber(db, 'WO', 'WO', 4), 'WO-0001');
  } finally {
    await dropDb(db);
  }
});

test('concurrent nextNumber calls never return the same number', async () => {
  const db = await freshDb();
  try {
    const results = await Promise.all(Array.from({ length: 25 }, () => nextNumber(db, 'INV', 'INV')));
    assert.equal(new Set(results).size, 25);
    const last = await nextNumber(db, 'INV', 'INV');
    assert.equal(last, 'INV-000026');
  } finally {
    await dropDb(db);
  }
});

test('a failed multi-table transaction rolls back every write (no half-posted document)', async () => {
  const db = await freshDb();
  try {
    await assert.rejects(
      db.transaction('rw', db.sales, db.stockMovements, db.cashTransactions, async () => {
        await db.sales.add({ id: 's1', serial: 'SALE-1', status: 'posted', createdAt: new Date().toISOString() });
        await db.stockMovements.add({ id: 'm1', productId: 'p1', quantity: -1, createdAt: new Date().toISOString() });
        throw new Error('simulated crash before cash was recorded');
      }),
      /simulated crash/,
    );
    assert.equal(await db.sales.count(), 0);
    assert.equal(await db.stockMovements.count(), 0);
  } finally {
    await dropDb(db);
  }
});

test('a unique index blocks duplicate document numbers', async () => {
  const db = await freshDb();
  try {
    await db.invoices.add({ id: 'i1', number: 'INV-000001', refType: 'sale', refId: 's1', createdAt: new Date().toISOString() });
    await assert.rejects(
      db.invoices.add({ id: 'i2', number: 'INV-000001', refType: 'sale', refId: 's2', createdAt: new Date().toISOString() }),
    );
  } finally {
    await dropDb(db);
  }
});

test('logAudit writes an entry inside the caller transaction and rolls back with it', async () => {
  const db = await freshDb();
  try {
    await logAudit(db, { action: 'test.single', entityType: 'x' });
    assert.equal(await db.auditLogs.count(), 1);
    await assert.rejects(db.transaction('rw', db.auditLogs, async () => {
      await logAudit(db, { action: 'test.rolled', entityType: 'x' });
      throw new Error('boom');
    }));
    assert.equal(await db.auditLogs.count(), 1, 'audit entry from failed transaction must not persist');
  } finally {
    await dropDb(db);
  }
});

test('data survives closing and reopening the same database (persistence across app restarts)', async () => {
  const { createAppDatabase } = await import('../src/core/database.js');
  const name = `Persist_${Date.now()}`;
  let db = createAppDatabase(name);
  await db.open();
  await db.settings.put({ key: 'businessName', value: 'محل الاختبار' });
  await db.users.add({ id: 'u1', username: 'owner', pin: {}, createdAt: new Date().toISOString() });
  db.close();

  db = createAppDatabase(name);
  await db.open();
  try {
    assert.equal((await db.settings.get('businessName')).value, 'محل الاختبار');
    assert.equal(await db.users.count(), 1);
  } finally {
    await dropDb(db);
  }
});
