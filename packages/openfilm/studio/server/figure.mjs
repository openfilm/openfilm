// @ts-check
/**
 * What a picture is of, standing on its own: where the ground behind it is one even colour (a drawing on white, a
 * product on paper, a view drawn for a role) that ground is taken away from its edges inwards, and what is left is cut
 * to its own size; a picture that is clear behind already is only cut to its size. Any other picture has no such
 * figure: it is shown as it is. Besides, the few colours a picture is made of. ffmpeg reads and writes the pictures;
 * nothing is sent anywhere.
 */
import { execFile } from 'node:child_process';

/** The longest side a figure is kept at: as sharp as a page shows it on a screen of two dots a point. */
const SIDE = 1280;
/** How far a dot may be from the ground's colour and still be ground, and from where on it is none of it. */
const NEAR = 9;
const FAR = 38;

/** @typedef {{ data: Buffer, w: number, h: number }} Dots  four bytes a dot, how clear it is the last */
/** @typedef {{ png: Buffer, w: number, h: number, half: boolean }} Figure  `half`: it goes on under the picture's foot */

/** @param {string} path @param {number} side @returns {Promise<Dots>} */
function dotsOf(path, side) {
  return new Promise((resolve, reject) => {
    const args = ['-v', 'error', '-nostdin', '-i', path, '-frames:v', '1', '-vf', `scale='if(gte(iw,ih),min(${side},iw),-2)':'if(gte(iw,ih),-2,min(${side},ih))':flags=area,format=rgba`, '-f', 'image2pipe', '-c:v', 'pam', '-'];
    execFile('ffmpeg', args, { encoding: 'buffer', maxBuffer: 64 << 20, timeout: 20_000, windowsHide: true }, (error, out) => {
      if (error) return reject(error);
      const end = out.indexOf('ENDHDR\n');
      const head = out.subarray(0, Math.max(0, end)).toString('latin1');
      const w = Number(/WIDTH (\d+)/.exec(head)?.[1]);
      const h = Number(/HEIGHT (\d+)/.exec(head)?.[1]);
      const data = Buffer.from(out.subarray(end + 7));
      if (end < 0 || !w || !h || data.length < w * h * 4) return reject(new Error('no picture'));
      resolve({ data, w, h });
    });
  });
}

/** @param {Buffer} data @param {number} w @param {number} h @returns {Promise<Buffer>} */
function pngOf(data, w, h) {
  return new Promise((resolve, reject) => {
    const child = execFile('ffmpeg', ['-v', 'error', '-f', 'rawvideo', '-pix_fmt', 'rgba', '-s', `${w}x${h}`, '-i', 'pipe:0', '-frames:v', '1', '-f', 'image2pipe', '-c:v', 'png', '-'],
      { encoding: 'buffer', maxBuffer: 64 << 20, timeout: 20_000, windowsHide: true }, (error, out) => (error || !out.length ? reject(error ?? new Error('no picture')) : resolve(out)));
    child.stdin?.on('error', () => {});
    child.stdin?.end(data);
  });
}

/** The middle one of many numbers. @param {number[]} list */
const middle = (list) => [...list].sort((a, b) => a - b)[list.length >> 1] ?? 0;

/**
 * The ground's colour at any dot of the picture, from those at its four corners; null: it is not one even ground.
 * Along its left, right and upper edge nearly every dot has to be of it; at the foot a figure may be cut off.
 * @param {Dots} dots @returns {((x: number, y: number) => [number, number, number]) | null}
 */
function groundOf({ data, w, h }) {
  const deep = Math.max(2, Math.round(Math.min(w, h) * 0.012));
  const corner = (/** @type {number} */ x0, /** @type {number} */ y0) => {
    const size = Math.max(4, Math.round(Math.min(w, h) * 0.04));
    /** @type {[number[], number[], number[]]} */
    const seen = [[], [], []];
    for (let y = y0; y < y0 + size && y < h; y += 1) for (let x = x0; x < x0 + size && x < w; x += 1) for (let c = 0; c < 3; c += 1) seen[/** @type {0 | 1 | 2} */ (c)].push(data[(y * w + x) * 4 + c]);
    return seen.map(middle);
  };
  const size = Math.max(4, Math.round(Math.min(w, h) * 0.04));
  const [tl, tr, bl, br] = [corner(0, 0), corner(w - size, 0), corner(0, h - size), corner(w - size, h - size)];
  /* a figure may stand over a lower corner: that one is then as the upper one over it */
  const like = (/** @type {number[]} */ a, /** @type {number[]} */ b) => Math.max(Math.abs(a[0] - b[0]), Math.abs(a[1] - b[1]), Math.abs(a[2] - b[2]));
  if (like(tl, tr) > 44) return null;
  const [low, right] = [like(bl, tl) > 44 ? tl : bl, like(br, tr) > 44 ? tr : br];
  const at = (/** @type {number} */ x, /** @type {number} */ y) => {
    const [u, v] = [x / (w - 1), y / (h - 1)];
    return /** @type {[number, number, number]} */ ([0, 1, 2].map((c) => (tl[c] * (1 - u) + tr[c] * u) * (1 - v) + (low[c] * (1 - u) + right[c] * u) * v));
  };
  let ground = 0;
  let all = 0;
  const look = (/** @type {number} */ x, /** @type {number} */ y) => {
    const o = (y * w + x) * 4;
    const g = at(x, y);
    all += 1;
    if (Math.max(Math.abs(data[o] - g[0]), Math.abs(data[o + 1] - g[1]), Math.abs(data[o + 2] - g[2])) <= 26) ground += 1;
  };
  for (let y = 0; y < h; y += 3) for (let d = 0; d < deep; d += 1) { look(d, y); look(w - 1 - d, y); }
  for (let x = 0; x < w; x += 3) for (let d = 0; d < deep; d += 1) look(x, d);
  return ground / all >= 0.93 ? at : null;
}

/** The ground taken away from the edges inwards; a dot between is as clear as it is near it. @param {Dots} dots */
function lift({ data, w, h }) {
  const ground = groundOf({ data, w, h });
  if (!ground) return false;
  const seen = new Uint8Array(w * h);
  /** @type {number[]} */
  let edge = [];
  const reach = (/** @type {number} */ i) => {
    if (seen[i]) return;
    seen[i] = 1;
    const o = i * 4;
    const g = ground(i % w, (i / w) | 0);
    const far = Math.max(Math.abs(data[o] - g[0]), Math.abs(data[o + 1] - g[1]), Math.abs(data[o + 2] - g[2]));
    if (far >= FAR) return;
    const alpha = far <= NEAR ? 0 : (far - NEAR) / (FAR - NEAR);
    /* what the ground shows through of is taken out of its colour, so no light rim is left on a dark page */
    if (alpha > 0) for (let c = 0; c < 3; c += 1) data[o + c] = Math.max(0, Math.min(255, Math.round((data[o + c] - g[c] * (1 - alpha)) / alpha)));
    data[o + 3] = Math.round(alpha * 255);
    edge.push(i);
  };
  for (let x = 0; x < w; x += 1) { reach(x); reach((h - 1) * w + x); }
  for (let y = 0; y < h; y += 1) { reach(y * w); reach(y * w + w - 1); }
  while (edge.length) {
    const from = edge;
    edge = [];
    for (const i of from) {
      const x = i % w;
      if (x) reach(i - 1);
      if (x < w - 1) reach(i + 1);
      if (i >= w) reach(i - w);
      if (i < w * (h - 1)) reach(i + w);
    }
  }
  return true;
}

/** Where what is there begins and ends, and how much of the picture it is. @param {Dots} dots */
function boundsOf({ data, w, h }) {
  let [x0, y0, x1, y1, n] = [w, h, -1, -1, 0];
  for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) {
    if (data[(y * w + x) * 4 + 3] < 40) continue;
    n += 1;
    if (x < x0) x0 = x;
    if (x > x1) x1 = x;
    if (y < y0) y0 = y;
    if (y > y1) y1 = y;
  }
  return { x0, y0, x1, y1, share: n / (w * h) };
}

/**
 * A picture looked at: its width by its height, and what it is of on its own; `figure` null: it stands on no even ground,
 * or there is nothing on it.
 * @param {string} path @returns {Promise<{ ratio: number, figure: Figure | null }>}
 */
export async function lookAt(path) {
  const dots = await dotsOf(path, SIDE);
  const { data, w, h } = dots;
  const ratio = Math.round((w / h) * 1000) / 1000;
  let clear = 0;
  for (let i = 3; i < data.length; i += 4) if (data[i] < 20) clear += 1;
  if (clear < w * h * 0.04 && !lift(dots)) return { ratio, figure: null };
  const { x0, y0, x1, y1, share } = boundsOf(dots);
  if (x1 < 0 || share < 0.02 || share > 0.94) return { ratio, figure: null };
  /* it meets the foot of the picture broadly: there was more of it below */
  let foot = 0;
  if (y1 >= h - 3) for (let x = 0; x < w; x += 1) if (data[((h - 2) * w + x) * 4 + 3] > 128) foot += 1;
  const [left, top] = [Math.max(0, x0 - 2), Math.max(0, y0 - 2)];
  const [wide, high] = [Math.min(w, x1 + 3) - left, Math.min(h, y1 + 3) - top];
  const cut = Buffer.alloc(wide * high * 4);
  for (let y = 0; y < high; y += 1) data.copy(cut, y * wide * 4, ((y + top) * w + left) * 4, ((y + top) * w + left + wide) * 4);
  return { ratio, figure: { png: await pngOf(cut, wide, high), w: wide, h: high, half: foot > wide * 0.3 } };
}

/** The few colours these pictures are made of, the one there is most of first, as `#rrggbb`. @param {readonly string[]} paths @param {number} [most] */
export async function coloursOf(paths, most = 5) {
  /** @type {Map<number, { n: number, r: number, g: number, b: number }>} */
  const boxes = new Map();
  for (const path of paths) {
    const { data } = await dotsOf(path, 72).catch(() => ({ data: Buffer.alloc(0) }));
    for (let o = 0; o + 3 < data.length; o += 4) {
      if (data[o + 3] < 160) continue;
      const key = ((data[o] >> 4) << 8) | ((data[o + 1] >> 4) << 4) | (data[o + 2] >> 4);
      const box = boxes.get(key) ?? { n: 0, r: 0, g: 0, b: 0 };
      box.n += 1; box.r += data[o]; box.g += data[o + 1]; box.b += data[o + 2];
      boxes.set(key, box);
    }
  }
  /* a strong colour is what one remembers of a thing, though there is less of it */
  const all = [...boxes.values()].map(({ n, r, g, b }) => { const c = [r / n, g / n, b / n]; return { c, worth: n * (1 + (Math.max(...c) - Math.min(...c)) / 110) }; }).sort((a, b) => b.worth - a.worth);
  /** @type {{ c: number[], worth: number }[]} */
  const kept = [];
  for (const one of all) {
    const near = kept.find((had) => Math.hypot(had.c[0] - one.c[0], had.c[1] - one.c[1], had.c[2] - one.c[2]) < 58);
    if (near) near.worth += one.worth; else kept.push({ ...one });
  }
  const whole = kept.reduce((sum, { worth }) => sum + worth, 0);
  return kept.sort((a, b) => b.worth - a.worth).filter(({ worth }) => worth > whole * 0.015).slice(0, most)
    .map(({ c }) => `#${c.map((v) => Math.round(v).toString(16).padStart(2, '0')).join('')}`);
}
