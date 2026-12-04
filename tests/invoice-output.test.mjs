import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { buildPdf } from '../src/modules/invoices/pdf-writer.js';
import { buildEscPosRaster } from '../src/modules/invoices/bluetooth-printer.js';

const jpeg = new Uint8Array(readFileSync(new URL('./fixtures/sample.jpg', import.meta.url)));
const text = (u8) => new TextDecoder('latin1').decode(u8);

test('PDF starts with a PDF header and ends with %%EOF', () => {
  const pdf = buildPdf({ jpegBytes: jpeg, imgW: 620, imgH: 877 });
  const s = text(pdf);
  assert.ok(s.startsWith('%PDF-1.4'));
  assert.ok(s.trimEnd().endsWith('%%EOF'));
});

test('every xref offset points exactly at its "N 0 obj" line (the file is structurally valid)', () => {
  const pdf = buildPdf({ jpegBytes: jpeg, imgW: 620, imgH: 877 });
  const s = text(pdf);
  const startxref = Number(s.match(/startxref\n(\d+)\n/)[1]);
  assert.equal(s.slice(startxref, startxref + 4), 'xref', 'startxref points at the xref table');
  const entries = [...s.slice(startxref).matchAll(/(\d{10}) (\d{5}) (n|f) /g)];
  assert.equal(entries.length, 6);
  for (let n = 1; n <= 5; n += 1) {
    const off = Number(entries[n][1]);
    assert.ok(s.slice(off).startsWith(`${n} 0 obj`), `object ${n} at offset ${off}`);
  }
});

test('the image stream length matches the JPEG bytes exactly', () => {
  const pdf = buildPdf({ jpegBytes: jpeg, imgW: 620, imgH: 877 });
  const s = text(pdf);
  assert.match(s, new RegExp(`/Length ${jpeg.length} >>`));
  assert.match(s, /\/Filter \/DCTDecode/);
});

test('page keeps the image aspect ratio (A4 width 595pt)', () => {
  const pdf = buildPdf({ jpegBytes: jpeg, imgW: 620, imgH: 877 });
  const m = text(pdf).match(/MediaBox \[0 0 595 ([\d.]+)\]/);
  assert.ok(m);
  assert.ok(Math.abs(Number(m[1]) - 595 * 877 / 620) < 0.05);
});

test('ESC/POS raster: init, GS v 0 header with width in bytes and height, bits packed MSB first, then cut', () => {
  // 16 px wide (2 bytes per row), 2 rows. Row 0: first pixel black. Row 1: all black.
  const bytes = buildEscPosRaster(16, 2, (x, y) => (y === 1) || (x === 0 && y === 0));
  assert.deepEqual([...bytes.slice(0, 2)], [0x1b, 0x40], 'init');
  assert.deepEqual([...bytes.slice(2, 10)], [0x1d, 0x76, 0x30, 0x00, 2, 0, 2, 0], 'GS v 0, xL xH yL yH');
  assert.deepEqual([...bytes.slice(10, 14)], [0x80, 0x00, 0xff, 0xff], 'row 0 = 1000..., row 1 = all ones');
  assert.deepEqual([...bytes.slice(-4)], [0x1d, 0x56, 0x42, 0x00], 'partial cut at the end');
});

test('ESC/POS raster refuses widths that are not a multiple of 8', () => {
  assert.throws(() => buildEscPosRaster(10, 1, () => false), /مضاعفاً للعدد 8/);
});

test('58mm and 80mm receipt widths are whole bytes (384 px and 576 px)', () => {
  assert.equal(384 % 8, 0);
  assert.equal(576 % 8, 0);
  const big = buildEscPosRaster(576, 1, () => false);
  assert.equal(big[6] + big[7] * 256, 72, '576 px = 72 bytes per row');
});
