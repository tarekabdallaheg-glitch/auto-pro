import { test } from 'node:test';
import assert from 'node:assert/strict';
import { freshDb, dropDb } from './helpers.mjs';
import { seedDefaultSettings, getSetting, setSetting, getAllSettings, DEFAULT_SETTINGS } from '../src/core/settings.js';

test('seeding defaults fills missing keys and never overwrites user values', async () => {
  const db = await freshDb();
  try {
    await setSetting(db, 'businessName', 'محلي الخاص');
    await seedDefaultSettings(db);
    assert.equal(await getSetting(db, 'businessName'), 'محلي الخاص');
    assert.equal(await getSetting(db, 'currency'), 'EGP');
    assert.equal(await getSetting(db, 'allowNegativeStock'), false, 'negative stock is off by default');
    assert.equal(await db.settings.count(), Object.keys(DEFAULT_SETTINGS).length);
  } finally {
    await dropDb(db);
  }
});

test('setSetting rejects unknown keys and invalid theme values', async () => {
  const db = await freshDb();
  try {
    await assert.rejects(setSetting(db, 'hackedKey', 1), /غير معروف/);
    await assert.rejects(setSetting(db, 'theme', 'neon'), /غير صالحة/);
    await setSetting(db, 'theme', 'light');
    assert.equal(await getSetting(db, 'theme'), 'light');
  } finally {
    await dropDb(db);
  }
});

test('getAllSettings merges stored values over defaults', async () => {
  const db = await freshDb();
  try {
    await setSetting(db, 'autoLockMinutes', 15);
    const all = await getAllSettings(db);
    assert.equal(all.autoLockMinutes, 15);
    assert.equal(all.theme, 'light');
  } finally {
    await dropDb(db);
  }
});

test('settings persist across database reopen', async () => {
  const { createAppDatabase } = await import('../src/core/database.js');
  const name = `SetPersist_${Date.now()}`;
  let db = createAppDatabase(name);
  await db.open();
  await setSetting(db, 'theme', 'light');
  db.close();
  db = createAppDatabase(name);
  await db.open();
  try {
    assert.equal(await getSetting(db, 'theme'), 'light');
  } finally {
    await dropDb(db);
  }
});
