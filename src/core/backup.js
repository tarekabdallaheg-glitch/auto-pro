// AUTO PRO - backup and restore.
//
// Two kinds of backup:
//  1. Internal: JSON snapshots stored inside IndexedDB (table `internalBackups`).
//     Only the newest N are kept (default 5). These protect against bad edits, but NOT against
//     deleting the app's data or losing the phone, so they are never the only copy.
//  2. External: a ZIP file (containing backup.json) exported to the phone's storage.
//
// Integrity: each snapshot records the SHA-256 of its data section. On import the checksum is
// recomputed; any change to the file (accidental or not) makes validation fail.
// Restore never runs on an unvalidated file, and always creates an internal "pre-restore"
// backup first, so the previous data can be recovered.

import { uuid, nowIso } from './utilities.js';
import { logAudit, tableNames } from './database.js';
import { getSetting, setSetting } from './settings.js';

export const BACKUP_APP_ID = 'AUTO PRO';
export const BACKUP_FORMAT = 'AUTO_PRO_BACKUP';
export const BACKUP_FORMAT_VERSION = 1;
export const INTERNAL_KEEP_DEFAULT = 5;
export const EXTERNAL_REMINDER_MESSAGE = 'لم تقم بتصدير نسخة خارجية منذ فترة. صدّر نسخة واحفظها خارج الجهاز.';

// Tables that are NOT part of a backup. Internal backups hold other backups, and the
// internal backup list must survive a restore so a restore can always be undone.
const EXCLUDED_TABLES = new Set(['internalBackups']);

export async function sha256Hex(text) {
  const bytes = new TextEncoder().encode(text);
  const digest = await globalThis.crypto.subtle.digest('SHA-256', bytes);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

// Read every data table and produce { meta, data }.
export async function buildSnapshot(db) {
  const data = {};
  const counts = {};
  for (const name of tableNames(db)) {
    if (EXCLUDED_TABLES.has(name)) continue;
    const rows = await db.table(name).toArray();
    data[name] = rows;
    counts[name] = rows.length;
  }
  const dataText = JSON.stringify(data);
  const checksum = await sha256Hex(dataText);
  return {
    meta: {
      app: BACKUP_APP_ID,
      format: BACKUP_FORMAT,
      formatVersion: BACKUP_FORMAT_VERSION,
      schemaVersion: db.verno,
      createdAt: nowIso(),
      checksumAlgorithm: 'SHA-256',
      checksum,
      counts,
    },
    data,
  };
}

// Validate a parsed snapshot object. Returns { ok, errors, summary }.
// Nothing is written to the database here.
export async function validateSnapshot(snapshot, db) {
  const errors = [];
  if (!snapshot || typeof snapshot !== 'object') {
    return { ok: false, errors: ['الملف ليس نسخة احتياطية صالحة.'] };
  }
  const { meta, data } = snapshot;
  if (!meta || !data || typeof data !== 'object') {
    return { ok: false, errors: ['بنية الملف غير مكتملة (لا يوجد meta أو data).'] };
  }
  if (meta.app !== BACKUP_APP_ID || meta.format !== BACKUP_FORMAT) {
    errors.push('هذا الملف ليس نسخة احتياطية من AUTO PRO.');
  }
  if (!Number.isInteger(meta.formatVersion) || meta.formatVersion > BACKUP_FORMAT_VERSION) {
    errors.push('صيغة النسخة أحدث من هذا الإصدار من التطبيق. حدّث التطبيق أولاً.');
  }
  if (!Number.isInteger(meta.schemaVersion) || meta.schemaVersion < 1) {
    errors.push('رقم إصدار قاعدة البيانات في النسخة غير صالح.');
  } else if (meta.schemaVersion > db.verno) {
    errors.push(`النسخة من إصدار أحدث لقاعدة البيانات (v${meta.schemaVersion}). حدّث التطبيق قبل الاستعادة.`);
  }

  const known = new Set(tableNames(db).filter((n) => !EXCLUDED_TABLES.has(n)));
  for (const [tableName, rows] of Object.entries(data)) {
    if (!known.has(tableName)) {
      errors.push(`جدول غير معروف في النسخة: ${tableName}`);
      continue;
    }
    if (!Array.isArray(rows)) {
      errors.push(`بيانات الجدول ${tableName} ليست قائمة.`);
      continue;
    }
    const seen = new Set();
    for (const row of rows) {
      if (!row || typeof row !== 'object' || Array.isArray(row)) {
        errors.push(`سجل غير صالح داخل ${tableName}.`);
        break;
      }
      const id = tableName === 'settings' ? row.key : row.id;
      if (id === undefined || id === null || id === '') {
        errors.push(`سجل بدون معرّف داخل ${tableName}.`);
        break;
      }
      if (seen.has(id)) {
        errors.push(`معرّف مكرر داخل ${tableName}: ${id}`);
        break;
      }
      seen.add(id);
    }
    if (meta.counts && meta.counts[tableName] !== undefined && meta.counts[tableName] !== rows.length) {
      errors.push(`عدد السجلات في ${tableName} لا يطابق المعلن في النسخة.`);
    }
  }

  if (!meta.checksum) {
    errors.push('النسخة لا تحتوي على بصمة تحقق (checksum).');
  } else {
    const actual = await sha256Hex(JSON.stringify(data));
    if (actual !== meta.checksum) {
      errors.push('فشل التحقق من سلامة الملف: الملف تغيّر أو تلف بعد إنشائه.');
    }
  }

  const summary = {
    createdAt: meta.createdAt,
    schemaVersion: meta.schemaVersion,
    counts: meta.counts || {},
  };
  return { ok: errors.length === 0, errors, summary };
}

// Replace all data tables with the snapshot, in ONE transaction.
// If anything fails, IndexedDB rolls back and the previous data remains untouched.
export async function restoreSnapshot(db, snapshot) {
  const validation = await validateSnapshot(snapshot, db);
  if (!validation.ok) {
    throw new Error(validation.errors.join(' | '));
  }
  const tables = tableNames(db).filter((n) => !EXCLUDED_TABLES.has(n));
  await db.transaction('rw', tables.map((n) => db.table(n)), async () => {
    for (const name of tables) {
      await db.table(name).clear();
      const rows = snapshot.data[name] || [];
      if (rows.length) await db.table(name).bulkAdd(rows);
    }
    await logAudit(db, {
      action: 'backup.restore',
      entityType: 'backup',
      details: { sourceCreatedAt: snapshot.meta.createdAt, counts: snapshot.meta.counts },
    });
  });
  return validation.summary;
}

// Store an internal snapshot, then keep only the newest N internal snapshots.
export async function createInternalBackup(db, reason = 'manual') {
  const snapshot = await buildSnapshot(db);
  const payload = JSON.stringify(snapshot);
  const createdAt = snapshot.meta.createdAt;
  const id = uuid();
  await db.transaction('rw', db.internalBackups, db.settings, db.backupHistory, async () => {
    await db.internalBackups.add({ id, createdAt, reason, sizeBytes: payload.length, payload });
    await db.backupHistory.add({ id: uuid(), createdAt, kind: `internal:${reason}`, sizeBytes: payload.length });
    await setSetting(db, 'lastInternalBackupAt', createdAt);
  });
  await pruneInternalBackups(db);
  return { id, createdAt, sizeBytes: payload.length };
}

export async function pruneInternalBackups(db) {
  const keep = Number(await getSetting(db, 'internalBackupsKept')) || INTERNAL_KEEP_DEFAULT;
  const all = await db.internalBackups.orderBy('createdAt').reverse().toArray();
  const stale = all.slice(Math.max(keep, 1)).map((b) => b.id);
  if (stale.length) await db.internalBackups.bulkDelete(stale);
  return stale.length;
}

export async function listInternalBackups(db) {
  const rows = await db.internalBackups.orderBy('createdAt').reverse().toArray();
  return rows.map(({ id, createdAt, reason, sizeBytes }) => ({ id, createdAt, reason, sizeBytes }));
}

// Restore from an internal backup. A safety backup of the current data is taken first.
export async function restoreInternalBackup(db, id) {
  const row = await db.internalBackups.get(id);
  if (!row) throw new Error('النسخة الداخلية غير موجودة.');
  const snapshot = JSON.parse(row.payload);
  await createInternalBackup(db, 'pre-restore');
  return restoreSnapshot(db, snapshot);
}

// Create an internal backup when enabled and the interval has passed.
export async function autoBackupIfDue(db, now = Date.now()) {
  const enabled = await getSetting(db, 'autoBackupEnabled');
  if (!enabled) return { done: false, reason: 'disabled' };
  const hours = Number(await getSetting(db, 'backupIntervalHours')) || 24;
  const last = await getSetting(db, 'lastInternalBackupAt');
  if (last && now - new Date(last).getTime() < hours * 3600_000) {
    return { done: false, reason: 'not-due' };
  }
  const result = await createInternalBackup(db, 'auto');
  return { done: true, ...result };
}

// Is the external export reminder due?
export async function externalExportReminderDue(db, now = Date.now()) {
  const days = Number(await getSetting(db, 'externalReminderDays')) || 7;
  const last = await getSetting(db, 'lastExternalExportAt');
  if (!last) return true;
  return now - new Date(last).getTime() >= days * 86_400_000;
}

// Build a ZIP (containing backup.json) using JSZip, and record the export.
export async function exportExternalZip(db) {
  const JSZip = globalThis.JSZip;
  if (!JSZip) throw new Error('مكتبة ZIP غير محمّلة.');
  const snapshot = await buildSnapshot(db);
  const json = JSON.stringify(snapshot);
  const zip = new JSZip();
  zip.file('backup.json', json);
  const blob = await zip.generateAsync({ type: 'blob', compression: 'DEFLATE' });
  const createdAt = snapshot.meta.createdAt;
  await db.transaction('rw', db.settings, db.backupHistory, async () => {
    await setSetting(db, 'lastExternalExportAt', createdAt);
    await db.backupHistory.add({ id: uuid(), createdAt, kind: 'external', sizeBytes: blob.size });
  });
  return { blob, fileName: buildBackupFileName(createdAt), sizeBytes: blob.size };
}

export function buildBackupFileName(isoDate) {
  const stamp = isoDate.replace(/[:.]/g, '-').slice(0, 19);
  return `AUTO-PRO-backup-${stamp}.zip`;
}

// Read a selected file (.zip or .json) into a parsed snapshot object.
export async function readBackupFile(file) {
  const name = (file?.name || '').toLowerCase();
  if (name.endsWith('.zip')) {
    const JSZip = globalThis.JSZip;
    if (!JSZip) throw new Error('مكتبة ZIP غير محمّلة.');
    const zip = await JSZip.loadAsync(file);
    const entry = zip.file('backup.json');
    if (!entry) throw new Error('ملف ZIP لا يحتوي على backup.json.');
    return JSON.parse(await entry.async('string'));
  }
  if (name.endsWith('.json')) {
    return JSON.parse(await file.text());
  }
  throw new Error('نوع الملف غير مدعوم. اختر ملف .zip أو .json.');
}

