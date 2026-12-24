/** Shared by the timeline cover designer and the distribution cover editor.
 * Coordinates are always in source image pixels, independent of preview scale.
 * @typedef {{ w: number, h: number }} Size
 * @typedef {{ x: number, y: number, w: number, h: number }} CropRect
 */

/** The largest centered crop which keeps the requested aspect ratio.
 * @param {Size} img @param {Size} stage @returns {CropRect} */
export function largestCrop(img, stage) {
  const ar = stage.w / stage.h;
  const w = Math.min(img.w, img.h * ar), h = w / ar;
  return { x: (img.w - w) / 2, y: (img.h - h) / 2, w, h };
}

/** Keep at least one eighth of the full crop, with at least 24 source pixels per side where possible.
 * @param {Size} img @param {Size} stage */
export function leastCropWidth(img, stage) {
  return Math.max(largestCrop(img, stage).w / 8, 24 * Math.max(1, stage.w / stage.h));
}

/** Clamp the crop to the original image, preserving the center wherever possible.
 * @param {CropRect} r @param {Size} img @param {Size} stage @returns {CropRect} */
export function keptCrop(r, img, stage) {
  const ar = stage.w / stage.h;
  const most = largestCrop(img, stage).w;
  const w = Math.max(Math.min(leastCropWidth(img, stage), most), Math.min(most, r.w)), h = w / ar;
  const cx = r.x + r.w / 2, cy = r.y + r.h / 2;
  return { x: Math.max(0, Math.min(img.w - w, cx - w / 2)), y: Math.max(0, Math.min(img.h - h, cy - h / 2)), w, h };
}
