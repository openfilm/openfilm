import { iconSize } from './browser-policy.mjs';

const width = 1440;
const height = 1080;
const stride = width * 4;
// Electron's native bitmap uses BGRA on our supported desktop targets. Opaque sRGB #0e2324.
const border = Buffer.from([0x24, 0x23, 0x0e, 0xff]);

function jpeg(bytes) {
  return Buffer.isBuffer(bytes) && bytes.length >= 12 && bytes.readUIntBE(0, 3) === 0xffd8ff &&
    bytes.readUInt16BE(bytes.length - 2) === 0xffd9;
}

/** Produce only the temporary landscape upload. Keep the Studio JPEG intact for other destinations. */
export function douyinCover(bytes, nativeImage) {
  return fitLandscape(bytes, nativeImage, false);
}

/** The default RedNote landscape crop cuts off both edges of a wider frame.
 * Only pad images wider than 4:3. Leave square and portrait choices alone. */
export function xiaohongshuCover(bytes, nativeImage) {
  return fitLandscape(bytes, nativeImage, true);
}

function fitLandscape(bytes, nativeImage, wideOnly) {
  // Mirror coverOf's encoded and decoded bounds before asking Electron to allocate pixels.
  const side = jpeg(bytes) && bytes.length <= 330_000 && iconSize(bytes);
  if (!side || side > 1600) throw new Error('Invalid source cover');
  const source = nativeImage.createFromBuffer(bytes);
  if (source.isEmpty()) throw new Error('Cannot decode cover');
  const { width: w, height: h } = source.getSize();
  if (![w, h].every(n => Number.isSafeInteger(n) && n > 0) || Math.max(w, h) !== side) {
    throw new Error('Invalid cover dimensions');
  }
  if (wideOnly && w * 3 <= h * 4) return bytes;
  if (w * 3 === h * 4 && w >= width) return bytes;

  const scale = Math.min(width / w, height / h);
  const fitW = Math.round(w * scale);
  const fitH = Math.round(h * scale);
  const resized = source.resize({ width: fitW, height: fitH, quality: 'best' });
  const size = resized.getSize();
  if (resized.isEmpty() || size.width !== fitW || size.height !== fitH) throw new Error('Cannot resize cover');
  let image = resized;
  if (fitW !== width || fitH !== height) {
    const pixels = resized.toBitmap();
    const row = fitW * 4;
    if (!Buffer.isBuffer(pixels) || pixels.length !== row * fitH) throw new Error('Invalid cover bitmap');
    const canvas = Buffer.alloc(stride * height, border);
    const start = Math.floor((height - fitH) / 2) * stride + Math.floor((width - fitW) / 2) * 4;
    for (let y = 0; y < fitH; y++) pixels.copy(canvas, start + y * stride, y * row, (y + 1) * row);
    image = nativeImage.createFromBitmap(canvas, { width, height });
    if (image.isEmpty()) throw new Error('Cannot prepare cover');
  }
  const encoded = image.toJPEG(92);
  if (!jpeg(encoded) || iconSize(encoded) !== width) throw new Error('Cannot encode cover');
  return encoded;
}
