// AUTO PRO - one place for every way an invoice leaves the app: PDF file, share (WhatsApp etc.), Bluetooth.
import { getSaleDetail } from '../pos/sales-service.js';
import { getAllSettings } from '../../core/settings.js';
import { renderInvoiceCanvas } from './invoice-canvas.js';
import { buildPdf } from './pdf-writer.js';
import { bluetoothAvailable, printCanvasBluetooth } from './bluetooth-printer.js';
import { friendlyErrorMessage } from '../../core/utilities.js';

export async function loadInvoiceForOutput(db, saleId) {
  const detail = await getSaleDetail(db, saleId);
  if (!detail) throw new Error('الفاتورة غير موجودة.');
  const customer = detail.customerId ? await db.customers.get(detail.customerId) : null;
  detail.customerName = customer?.name || null;
  return { detail, settings: await getAllSettings(db) };
}

export async function makePdf(detail, settings) {
  const canvas = await renderInvoiceCanvas(detail, settings, 'a4');
  const jpeg = await new Promise((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('تعذّر تجهيز الصورة'))), 'image/jpeg', 0.92));
  const bytes = buildPdf({ jpegBytes: new Uint8Array(await jpeg.arrayBuffer()), imgW: canvas.width, imgH: canvas.height, pageW: 595 });
  return { blob: new Blob([bytes], { type: 'application/pdf' }), fileName: `${detail.serial}.pdf` };
}

export function downloadBlob(blob, fileName) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

// Save the PDF to the device.
export async function savePdf(detail, settings) {
  const { blob, fileName } = await makePdf(detail, settings);
  downloadBlob(blob, fileName);
  return fileName;
}

// Share the PDF through the phone's share sheet (WhatsApp appears there on Android).
// Falls back to a download when the browser cannot share files.
export async function sharePdf(detail, settings) {
  const { blob, fileName } = await makePdf(detail, settings);
  const file = new File([blob], fileName, { type: 'application/pdf' });
  if (navigator.canShare && navigator.canShare({ files: [file] })) {
    try {
      await navigator.share({ files: [file], title: `فاتورة ${detail.serial}` });
      return 'shared';
    } catch (err) {
      if (err?.name === 'AbortError') return 'cancelled';
      throw err;
    }
  }
  downloadBlob(blob, fileName);
  return 'downloaded';
}

// Print on a Bluetooth thermal printer. kind: '58' or '80'.
export async function printBluetooth(detail, settings, kind) {
  if (!bluetoothAvailable()) {
    throw new Error('Bluetooth غير متاح في هذا المتصفح. استخدم Chrome على Android من رابط https.');
  }
  const canvas = await renderInvoiceCanvas(detail, settings, kind);
  await printCanvasBluetooth(canvas);
}

export { friendlyErrorMessage };
