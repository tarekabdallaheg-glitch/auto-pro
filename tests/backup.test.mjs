import { test } from 'node:test';
import assert from 'node:assert/strict';
import { freshDb, dropDb } from './helpers.mjs';
import {
  buildSnapshot, validateSnapshot, restoreSnapshot, createInternalBackup, listInternalBackups,
  restoreInternalBackup, pruneInternalBackups, exportExternalZip, readBackupFile, sha256Hex,
  autoBackupIfDue, externalExportReminderDue, BACKUP_FORMAT_VERSION,
} from '../src/core/backup.js';
import { setSetting, getSetting } from '../src/core/settings.js';

const now = () => new Date().toISOString();

async function seed(db, tag = 'A') {
  await db.products.add({ id: `p-${tag}`, code: `CODE-${tag}`, name: `قطعة ${tag}`, minStock: 2, status: 'active' });
  await db.customers.add({ id: `c-${tag}`, name: `عميل ${tag}`, balancePiastres: 5000, createdAt: now() });
  await db.auditLogs.add({ id: `a-${tag}`, action: 'seed', entityType: 'x', createdAt: now() });
  await db.settings.put({ key: 'businessName', value: `محل ${tag}` });
}

async function dataOf(db) {
  return {
    products: await db.products.toArray(),
    customers: await db.customers.toArray(),
    settings: (await db.settings.toArray()).filter((s) => s.key === 'businessName'),
  };
}

test('snapshot records counts, schema version, and a SHA-256 checksum', async () => {
  const db = await freshDb();
  try {
    await seed(db);
    const snap = await buildSnapshot(db);
    assert.equal(snap.meta.app, 'AUTO PRO');
    assert.equal(snap.meta.formatVersion, BACKUP_FORMAT_VERSION);
    assert.equal(snap.meta.schemaVersion, db.verno);
    assert.equal(snap.meta.counts.products, 1);
    assert.equal(snap.meta.counts.customers, 1);
    assert.equal(snap.meta.checksum, await sha256Hex(JSON.stringify(snap.data)));
    assert.equal(snap.data.internalBackups, undefined, 'internal backups are never nested in a snapshot');
  } finally {
    await dropDb(db);
  }
});

test('a valid snapshot passes validation', async () => {
  const db = await freshDb();
  try {
    await seed(db);
    const snap = JSON.parse(JSON.stringify(await buildSnapshot(db)));
    const v = await validateSnapshot(snap, db);
    assert.equal(v.ok, true, v.errors.join(' | '));
  } finally {
    await dropDb(db);
  }
});

test('tampering with ANY data value is detected by the checksum', async () => {
  const db = await freshDb();
  try {
    await seed(db);
    const snap = JSON.parse(JSON.stringify(await buildSnapshot(db)));
    snap.data.customers[0].balancePiastres = 999999999; // someone edits the owed amount
    const v = await validateSnapshot(snap, db);
    assert.equal(v.ok, false);
    assert.ok(v.errors.some((e) => e.includes('سلامة')), v.errors.join(' | '));
  } finally {
    await dropDb(db);
  }
});

test('a file from a newer schema version is refused before anything is written', async () => {
  const db = await freshDb();
  try {
    await seed(db);
    const snap = JSON.parse(JSON.stringify(await buildSnapshot(db)));
    snap.meta.schemaVersion = db.verno + 1;
    const v = await validateSnapshot(snap, db);
    assert.equal(v.ok, false);
    assert.ok(v.errors.some((e) => e.includes('أحدث')));
  } finally {
    await dropDb(db);
  }
});

test('a file from another application or a newer format is refused', async () => {
  const db = await freshDb();
  try {
    const snap = JSON.parse(JSON.stringify(await buildSnapshot(db)));
    snap.meta.app = 'SOMETHING ELSE';
    assert.equal((await validateSnapshot(snap, db)).ok, false);
    const snap2 = JSON.parse(JSON.stringify(await buildSnapshot(db)));
    snap2.meta.formatVersion = BACKUP_FORMAT_VERSION + 1;
    assert.equal((await validateSnapshot(snap2, db)).ok, false);
  } finally {
    await dropDb(db);
  }
});

test('unknown tables, duplicate ids, and malformed rows are refused', async () => {
  const db = await freshDb();
  try {
    await seed(db);
    const base = JSON.parse(JSON.stringify(await buildSnapshot(db)));

    const unknown = structuredClone(base);
    unknown.data.evilTable = [{ id: 'x' }];
    assert.equal((await validateSnapshot(unknown, db)).ok, false);

    const dup = structuredClone(base);
    dup.data.products.push({ ...dup.data.products[0] });
    dup.meta.counts.products = 2;
    dup.meta.checksum = await sha256Hex(JSON.stringify(dup.data));
    const dupRes = await validateSnapshot(dup, db);
    assert.equal(dupRes.ok, false);
    assert.ok(dupRes.errors.some((e) => e.includes('مكرر')));

    const noId = structuredClone(base);
    noId.data.customers.push({ name: 'بلا معرف' });
    noId.meta.counts.customers = 2;
    noId.meta.checksum = await sha256Hex(JSON.stringify(noId.data));
    assert.equal((await validateSnapshot(noId, db)).ok, false);
  } finally {
    await dropDb(db);
  }
});

test('garbage input is rejected without throwing', async () => {
  const db = await freshDb();
  try {
    for (const bad of [null, 'text', 42, {}, { meta: {} }, { meta: { app: 'AUTO PRO' }, data: [] }]) {
      const v = await validateSnapshot(bad, db);
      assert.equal(v.ok, false);
    }
  } finally {
    await dropDb(db);
  }
});

test('restoreSnapshot replaces data exactly with the backup content', async () => {
  const source = await freshDb();
  const target = await freshDb();
  try {
    await seed(source, 'SRC');
    const snap = JSON.parse(JSON.stringify(await buildSnapshot(source)));
    await seed(target, 'OLD');
    await target.customers.add({ id: 'extra', name: 'سيُحذف', balancePiastres: 0, createdAt: now() });

    await restoreSnapshot(target, snap);
    const restored = await dataOf(target);
    assert.deepEqual(restored.products.map((p) => p.id), ['p-SRC']);
    assert.deepEqual(restored.customers.map((c) => c.id), ['c-SRC']);
    assert.equal(restored.settings[0].value, 'محل SRC');
  } finally {
    await dropDb(source);
    await dropDb(target);
  }
});

test('restore that fails validation writes nothing (previous data preserved)', async () => {
  const db = await freshDb();
  try {
    await seed(db, 'KEEP');
    const snap = JSON.parse(JSON.stringify(await buildSnapshot(db)));
    snap.data.customers[0].balancePiastres = 1; // tampered
    await assert.rejects(restoreSnapshot(db, snap), /سلامة/);
    assert.equal((await dataOf(db)).customers[0].id, 'c-KEEP');
  } finally {
    await dropDb(db);
  }
});

test('internal backups keep only the newest 5 (rotation)', async () => {
  const db = await freshDb();
  try {
    await seed(db);
    for (let i = 0; i < 8; i += 1) {
      await createInternalBackup(db, 'manual');
      await new Promise((r) => setTimeout(r, 3));
    }
    await pruneInternalBackups(db);
    const list = await listInternalBackups(db);
    assert.equal(list.length, 5);
    assert.ok(list[0].createdAt >= list[4].createdAt, 'list is newest first');
  } finally {
    await dropDb(db);
  }
});

test('restoring an internal backup takes a pre-restore safety copy first', async () => {
  const db = await freshDb();
  try {
    await seed(db, 'ONE');
    const first = await createInternalBackup(db, 'manual');
    await db.customers.add({ id: 'later', name: 'أضيف لاحقاً', balancePiastres: 0, createdAt: now() });
    await restoreInternalBackup(db, first.id);

    assert.equal(await db.customers.get('later'), undefined, 'later change is gone after restore');
    const reasons = (await listInternalBackups(db)).map((b) => b.reason);
    assert.ok(reasons.includes('pre-restore'), 'a pre-restore safety copy exists');

    const safety = await db.internalBackups.where('reason').equals('pre-restore').first();
    const safetyData = JSON.parse(safety.payload).data;
    assert.ok(safetyData.customers.some((c) => c.id === 'later'), 'safety copy contains the change that was overwritten');
  } finally {
    await dropDb(db);
  }
});

test('ZIP export produces backup.json that round-trips through import and validation', async () => {
  const db = await freshDb();
  try {
    await seed(db, 'ZIP');
    const { blob, fileName } = await exportExternalZip(db);
    assert.match(fileName, /^AUTO-PRO-backup-.*\.zip$/);
    assert.ok(blob.size > 0);
    const file = new File([await blob.arrayBuffer()], fileName, { type: 'application/zip' });
    const parsed = await readBackupFile(file);
    const v = await validateSnapshot(parsed, db);
    assert.equal(v.ok, true, v.errors.join(' | '));
    assert.equal(v.summary.counts.products, 1);
    assert.ok(await getSetting(db, 'lastExternalExportAt'), 'export timestamp recorded');
  } finally {
    await dropDb(db);
  }
});

test('readBackupFile rejects unsupported file types and ZIPs without backup.json', async () => {
  await assert.rejects(readBackupFile(new File(['x'], 'photo.png')), /غير مدعوم/);
  const JSZip = globalThis.JSZip;
  const zip = new JSZip();
  zip.file('other.txt', 'nope');
  const blob = await zip.generateAsync({ type: 'uint8array' });
  await assert.rejects(readBackupFile(new File([blob], 'bad.zip')), /backup\.json/);
});

test('auto-backup runs when due and not again before the interval passes', async () => {
  const db = await freshDb();
  try {
    await seed(db);
    const t0 = Date.now();
    const first = await autoBackupIfDue(db, t0);
    assert.equal(first.done, true);
    const again = await autoBackupIfDue(db, t0 + 60_000);
    assert.equal(again.done, false);
    assert.equal(again.reason, 'not-due');
    const later = await autoBackupIfDue(db, t0 + 25 * 3600_000);
    assert.equal(later.done, true);
  } finally {
    await dropDb(db);
  }
});

test('auto-backup respects the disabled switch', async () => {
  const db = await freshDb();
  try {
    await setSetting(db, 'autoBackupEnabled', false);
    assert.deepEqual(await autoBackupIfDue(db), { done: false, reason: 'disabled' });
    assert.equal(await db.internalBackups.count(), 0);
  } finally {
    await dropDb(db);
  }
});

test('external export reminder is due when never exported and after the configured days', async () => {
  const db = await freshDb();
  try {
    assert.equal(await externalExportReminderDue(db), true);
    await setSetting(db, 'lastExternalExportAt', new Date().toISOString());
    assert.equal(await externalExportReminderDue(db), false);
    assert.equal(await externalExportReminderDue(db, Date.now() + 8 * 86_400_000), true);
  } finally {
    await dropDb(db);
  }
});
