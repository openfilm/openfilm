// @ts-check
/**
 * Pictures of a page put together (the app's own Browser does the same with what it has: ../../src/browser-keep.mjs
 * cutOut).
 */

/** The most pixels a picture of a page has, and the most it may be long: a long page is made smaller to that. */
const MOST_PIXELS = 30e6, LONGEST = 65_000;

const addressOf = async (/** @type {Blob} */ blob) => { let text = ''; for (const one of new Uint8Array(await blob.arrayBuffer())) text += String.fromCharCode(one); return `data:${blob.type};base64,${btoa(text)}`; };

/**
 * Of shots of a page, each `at` how far down it was, the part in the box, one below the other, as one picture (`long`:
 * how long it is altogether). What is in one screen stays as sharp as it is seen.
 * @param {{ at: number, shot: Blob }[]} shots @param {{ x: number, y: number, w: number, h: number, wide: number, long: number }} box
 * @returns {Promise<{ whole: Blob, small: string } | null>}
 */
export async function joinShots(shots, { x, y, w, h, wide, long }) {
  const [one] = shots;
  if (!one || !(w >= 1 && h >= 1 && wide >= 1)) return null;
  const first = await createImageBitmap(one.shot);
  /* how many of its pixels one of the page's is */
  const sharp = first.width / wide;
  const scale = shots.length === 1 ? sharp : Math.min(sharp, Math.sqrt(MOST_PIXELS / (w * long)), LONGEST / long);
  const width = Math.max(1, Math.floor(Math.min(w, wide - x) * scale)), height = Math.max(1, Math.floor((shots.length === 1 ? h : long) * scale));
  const whole = new OffscreenCanvas(width, height), draw = /** @type {OffscreenCanvasRenderingContext2D} */ (whole.getContext('2d', { alpha: false }));
  draw.fillStyle = '#fff';
  draw.fillRect(0, 0, width, height);
  draw.imageSmoothingQuality = 'high';
  let done = 0;
  for (const { at, shot } of shots) {
    const upto = Math.min(height, Math.round((at + h) * scale));
    if (upto <= done) continue;
    const seen = shot === one.shot ? first : await createImageBitmap(shot);
    const per = sharp / scale;
    draw.drawImage(seen, x * sharp, (done / scale - at + y) * sharp, width * per, (upto - done) * per, 0, done, width, upto - done);
    if (seen !== first) seen.close();
    done = upto;
  }
  const little = new OffscreenCanvas(Math.min(160, width), Math.max(1, Math.round(Math.min(160, width) * Math.min(height, h * scale) / width)));
  const thumb = /** @type {OffscreenCanvasRenderingContext2D} */ (little.getContext('2d', { alpha: false }));
  thumb.imageSmoothingQuality = 'high';
  thumb.drawImage(whole, 0, 0, width, Math.min(height, h * scale), 0, 0, little.width, little.height);
  first.close();
  return {
    whole: await whole.convertToBlob(shots.length === 1 ? { type: 'image/png' } : { type: 'image/jpeg', quality: 0.9 }),
    small: await addressOf(await little.convertToBlob({ type: 'image/jpeg', quality: 0.82 })),
  };
}
