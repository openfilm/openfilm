/**
 * Optional finer face regions: what of a face is bare, and what lies over it. The landmarks (vision-face.mjs) say where
 * its skin, lips, eyes and brows are; Google's selfie multiclass segmenter says which of those pixels are the face's own
 * and not a strand of hair, a hat, glasses or a hand. Every region keeps to what is bare.
 */
/** Two of its six classes, in its own order: background, hair, body skin, face skin, clothes, others (accessories). */
const CLASS = { face: 3, others: 5 };
/** The segmenter's own size: a crop of it comes back pixel for pixel. */
const SIDE = 256;

/** `others` making up this much of a face's crop, in the band of its eyes, are glasses: a thin wire frame is .0125, a face
    without any .003 to .004 (the segmenter is never quite sure). */
const GLASSES = .007;
/** A pixel is wholly the face's own from this confidence on, for the same reason. */
const SURE = .9;

export function parseFaces(task, frame, faces, analysis) {
  if (!faces.length) return;
  const { w, h } = analysis.skin;
  const bare = new Float32Array(w * h), lift = new Float32Array(w * h);
  analysis.glasses = new Float32Array(4);
  const crop = new OffscreenCanvas(SIDE, SIDE), x = crop.getContext('2d', { willReadFrequently: true });
  for (const [index, face] of faces.slice(0, 4).entries()) {
    const xs = face.map((p) => p.x * frame.width), ys = face.map((p) => p.y * frame.height);
    const cx = (Math.min(...xs) + Math.max(...xs)) / 2, cy = (Math.min(...ys) + Math.max(...ys)) / 2;
    const size = Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys)) * 1.45;
    const left = cx - size / 2, top = cy - size / 2;
    x.fillStyle = '#000'; x.fillRect(0, 0, SIDE, SIDE);
    x.drawImage(frame, left, top, size, size, 0, 0, SIDE, SIDE);
    let own, over, mw, mh;
    task.segment(crop, ({ confidenceMasks }) => {
      ({ width: mw, height: mh } = confidenceMasks[CLASS.face]);
      own = confidenceMasks[CLASS.face].getAsFloat32Array().slice();
      over = confidenceMasks[CLASS.others].getAsFloat32Array().slice();
    });
    // Along the tilted chin-to-forehead axis in frame pixels, including non-square frames: 0 at the top landmark, -1 at the chin.
    const tx = face[10].x * frame.width, ty = face[10].y * frame.height;
    const dx = tx - face[152].x * frame.width, dy = ty - face[152].y * frame.height;
    const length2 = Math.max(1, dx * dx + dy * dy);
    const above = (px, py) => ((px - tx) * dx + (py - ty) * dy) / length2;
    for (let y = Math.max(0, Math.floor(top / frame.height * h)); y < Math.min(h, Math.ceil((top + size) / frame.height * h)); y++) {
      for (let xx = Math.max(0, Math.floor(left / frame.width * w)); xx < Math.min(w, Math.ceil((left + size) / frame.width * w)); xx++) {
        const px = (xx + .5) / w * frame.width, py = (y + .5) / h * frame.height, i = y * w + xx;
        const sx = Math.min(mw - 1, Math.max(0, (px - left) / size * mw - .5)), sy = Math.min(mh - 1, Math.max(0, (py - top) / size * mh - .5));
        const x0 = Math.floor(sx), y0 = Math.floor(sy), x1 = Math.min(mw - 1, x0 + 1), y1 = Math.min(mh - 1, y0 + 1), fx = sx - x0, fy = sy - y0;
        const seen = (own[y0 * mw + x0] * (1 - fx) + own[y0 * mw + x1] * fx) * (1 - fy) + (own[y1 * mw + x0] * (1 - fx) + own[y1 * mw + x1] * fx) * fy;
        bare[i] = Math.max(bare[i], Math.min(1, seen / SURE));
        // Skin confirmed in the upper fade of the landmarks' mask keeps more of it, without widening the contour.
        if (seen > .5) lift[i] = Math.max(lift[i], Math.min(1, above(px, py) / .05));
      }
    }
    // Shaping goes easy around spectacles, so that enlarging an eye does not bend their frame.
    let glass = 0;
    for (let y = 0; y < mh; y++) for (let xx = 0; xx < mw; xx++) {
      const at = above(left + (xx + .5) / mw * size, top + (y + .5) / mh * size);
      if (at < -.15 && at > -.6 && Math.abs(xx / mw - .5) < .3) glass += over[y * mw + xx];
    }
    analysis.glasses[index] = glass / (mw * mh) > GLASSES ? 1 : 0;
  }
  const skin = analysis.skin.data;
  for (let i = 0; i < w * h; i++) {
    const alpha = skin[i];
    skin[i] = Math.round((alpha + alpha * (1 - alpha / 255) * lift[i]) * bare[i]);
    if (bare[i] === 1) continue;
    for (const painted of [analysis.features, analysis.makeup]) if (painted) for (let ch = 0; ch < 4; ch++) painted.data[i * 4 + ch] *= bare[i];
  }
}
