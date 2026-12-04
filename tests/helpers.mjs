// Test harness: real Dexie + fake-indexeddb (IndexedDB implementation for Node),
// real Web Crypto, real JSZip. Nothing is mocked except the browser-only IndexedDB host.
import 'fake-indexeddb/auto';
import Dexie from 'dexie';
import JSZip from 'jszip';
import { createAppDatabase } from '../src/core/database.js';

globalThis.Dexie = Dexie;
globalThis.JSZip = JSZip;

let counter = 0;
export async function freshDb() {
  counter += 1;
  const db = createAppDatabase(`TestDB_${process.pid}_${counter}_${Date.now()}`);
  await db.open();
  return db;
}

export async function dropDb(db) {
  db.close();
  await Dexie.delete(db.name);
}
