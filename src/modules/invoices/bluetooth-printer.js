// AUTO PRO - Bluetooth thermal printing (ESC/POS raster image over Web Bluetooth).
// Needs Chrome on Android, a secure (https) page, and a printer that exposes a writable BLE characteristic.
// NOT tested on a physical printer yet: the byte format is covered by unit tests only.

const PRINTER_SERVICES = [
  '000018f0-0000-1000-8000-00805f9b34fb',
  '49535343-fe7d-4ae5-8fa9-9fafd205e455',
  'e7810a71-73ae-499d-8c15-faa9aef0c3f2',
];
const CHUNK = 180;
let device = null;
let characteristic = null;

export function bluetoothAvailable() {
  return typeof navigator !== 'undefined' && !!navigator.bluetooth && !!globalThis.isSecureContext;
}

// Builds: init, GS v 0 raster image, feed, partial cut. `isBlack(x, y)` decides each pixel.
export function buildEscPosRaster(width, height, isBlack) {
  if (width % 8 !== 0) throw new Error('عرض الصورة يجب أن يكون مضاعفاً للعدد 8.');
  const bytesPerRow = width / 8;
  const xL = bytesPerRow & 0xff;
  const xH = (bytesPerRow >> 8) & 0xff;
  const yL = height & 0xff;
  const yH = (height >> 8) & 0xff;
  const header = [0x1b, 0x40, 0x1d, 0x76, 0x30, 0x00, xL, xH, yL, yH];
  const data = new Uint8Array(bytesPerRow * height);
  let i = 0;
  for (let y = 0; y < height; y += 1) {
    for (let bx = 0; bx < bytesPerRow; bx += 1) {
      let b = 0;
      for (let bit = 0; bit < 8; bit += 1) {
        if (isBlack(bx * 8 + bit, y)) b |= 0x80 >> bit;
      }
      data[i] = b;
      i += 1;
    }
  }
  const tail = [0x0a, 0x0a, 0x0a, 0x1d, 0x56, 0x42, 0x00];
  const out = new Uint8Array(header.length + data.length + tail.length);
  out.set(header, 0);
  out.set(data, header.length);
  out.set(tail, header.length + data.length);
  return out;
}

// Turn a canvas into ESC/POS bytes. Dark pixels print; white pixels do not.
export function canvasToEscPos(canvas) {
  const ctx = canvas.getContext('2d');
  const img = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
  return buildEscPosRaster(canvas.width, canvas.height, (x, y) => {
    const o = (y * canvas.width + x) * 4;
    const lum = 0.299 * img[o] + 0.587 * img[o + 1] + 0.114 * img[o + 2];
    return lum < 140;
  });
}

export async function connectPrinter() {
  if (!bluetoothAvailable()) {
    throw new Error('المتصفح لا يدعم Bluetooth هنا. افتح التطبيق من Chrome على Android عبر رابط https.');
  }
  if (characteristic && device?.gatt?.connected) return characteristic;
  device = await navigator.bluetooth.requestDevice({ acceptAllDevices: true, optionalServices: PRINTER_SERVICES });
  const server = await device.gatt.connect();
  const services = await server.getPrimaryServices();
  for (const svc of services) {
    const chars = await svc.getCharacteristics();
    const writable = chars.find((c) => c.properties.write || c.properties.writeWithoutResponse);
    if (writable) { characteristic = writable; return characteristic; }
  }
  server.disconnect();
  throw new Error('الجهاز المختار لا يحتوي على قناة طباعة متوافقة.');
}

export async function sendBytes(char, bytes) {
  for (let i = 0; i < bytes.length; i += CHUNK) {
    const part = bytes.slice(i, i + CHUNK);
    if (char.properties.writeWithoutResponse) await char.writeValueWithoutResponse(part);
    else await char.writeValue(part);
  }
}

export async function printCanvasBluetooth(canvas) {
  const char = await connectPrinter();
  await sendBytes(char, canvasToEscPos(canvas));
}
