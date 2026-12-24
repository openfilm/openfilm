/**
 * The faces of a picture, those far away too. The finder sees a picture 128 dots across, so it misses a face less than
 * about an eighth of the longer side high: somebody standing, or seen to the waist in a wide picture. Where the whole
 * shows none, squares of it are looked at one by one. Much looks like a face in a square of its own (a lens, a lamp,
 * an egg), so one found there is one only if two looks at the place, from nearer each time, find the same face again.
 */

/** @typedef {{ x: number, y: number, z: number }[]} Face its points, in parts of the picture's width and height */
/** @typedef {{ x: number, y: number, side: number }} Square of a picture, in px of it (it may reach beyond its edges) */

/** The least height of a face the whole picture shows, and of one it shows well: parts of its longer side. */
const SHOWN = 0.125, SHOWN_WELL = 0.15;
/** A closer look's side: this many times the face; and the one's that must see it too. */
const CLOSER = 3.4, NEARER = 2;
/** How far apart the points of one face may be in two looks at one picture, on average, in parts of its width. */
const SAME = 0.08;
/** The same from one picture of a film to the next, and how long ago the last may be, s. */
const MOVED = 0.6, RECENT = 0.5;
/** A look needs no more px than this across: the finder has 128, a face in it 256. */
const LOOK_SIDE = 768;

/**
 * The squares a picture is looked at in, row by row. They overlap by the least height the whole picture shows: a face
 * too small for that is whole in one of them.
 * @param {number} w @param {number} h @returns {Square[]}
 */
export function squaresOf(w, h) {
  const short = Math.min(w, h), long = Math.max(w, h);
  const side = Math.min(short, Math.max(0.75 * short, 0.42 * long)), step = Math.max(side / 4, side - SHOWN * long);
  const along = (/** @type {number} */ n) => {
    const last = Math.ceil((n - side) / step - 1e-6);
    return Array.from({ length: last + 1 }, (_, i) => (last ? (i * (n - side)) / last : 0));
  };
  return along(h).flatMap((y) => along(w).map((x) => ({ x, y, side })));
}

/** The box around a face, its middle and size in px of a picture `w` × `h`. @param {Face} face @param {number} w @param {number} h */
export function boundsOf(face, w, h) {
  let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity;
  for (const p of face) {
    left = Math.min(left, p.x);
    right = Math.max(right, p.x);
    top = Math.min(top, p.y);
    bottom = Math.max(bottom, p.y);
  }
  return { x: ((left + right) / 2) * w, y: ((top + bottom) / 2) * h, w: (right - left) * w, h: (bottom - top) * h };
}

/** @type {OffscreenCanvas | undefined} */
let canvas;
/** The faces in one square of a picture. @param {any} task @param {ImageBitmap} frame @param {Square} square @returns {Face[]} */
function lookIn(task, frame, { x, y, side }) {
  const n = Math.max(1, Math.round(Math.min(side, LOOK_SIDE))), k = n / side;
  canvas ??= new OffscreenCanvas(n, n);
  /* emptied by it */
  canvas.width = canvas.height = n;
  /** @type {OffscreenCanvasRenderingContext2D} */ (canvas.getContext('2d')).drawImage(frame, -x * k, -y * k, frame.width * k, frame.height * k);
  return task.detect(canvas).faceLandmarks.map((/** @type {Face} */ face) => face.map((p) => (
    { x: (x + p.x * side) / frame.width, y: (y + p.y * side) / frame.height, z: (p.z * side) / frame.width })));
}
/** A face looked at again from close by: as it is seen there, null where it is not seen, or another is. @param {any} task @param {ImageBitmap} frame @param {Face} face @param {number} most @param {number} [times] @returns {Face | null} */
function closer(task, frame, face, most, times = CLOSER) {
  const { width: w, height: h } = frame, at = boundsOf(face, w, h), side = times * Math.max(at.w, at.h);
  let best = null;
  for (const one of lookIn(task, frame, { x: at.x - side / 2, y: at.y - side / 2, side })) {
    const apart = one.reduce((sum, p, i) => sum + Math.hypot((p.x - face[i].x) * w, (p.y - face[i].y) * h), 0) / one.length / at.w;
    if (apart < (best?.apart ?? most)) best = { one, apart };
  }
  return best?.one ?? null;
}
/** Looked for in the squares, the largest first. @param {any} task @param {ImageBitmap} frame @returns {Face[]} */
function farFaces(task, frame) {
  const { width: w, height: h } = frame;
  const seen = squaresOf(w, h).flatMap((square) => lookIn(task, frame, square).map((face) => {
    const at = boundsOf(face, w, h);
    return { face, off: Math.max(Math.abs(at.x - square.x - square.side / 2), Math.abs(at.y - square.y - square.side / 2)) };
  }));
  /** @type {{ face: Face, at: ReturnType<typeof boundsOf> }[]} */
  const found = [];
  /* the one nearest the middle of its square first: another square shows less of it */
  for (const { face } of seen.sort((a, b) => a.off - b.off)) {
    const at = boundsOf(face, w, h);
    if (found.some((one) => Math.hypot(one.at.x - at.x, one.at.y - at.y) < 0.5 * Math.max(one.at.w, at.w))) continue;
    const again = closer(task, frame, face, SAME);
    if (again && closer(task, frame, again, SAME, NEARER)) found.push({ face: again, at: boundsOf(again, w, h) });
  }
  return found.sort((a, b) => b.at.h - a.at.h).slice(0, 4).map((one) => one.face);
}

/** The faces far away last found, of which film and when; `looked`: when all of the picture was looked at. */
let last = /** @type {{ src: string, time: number, looked: number, faces: Face[] } | null} */ (null);
/**
 * The faces of a picture. `playing`: it is one of many, in a film playing on: faces far away are then followed from
 * where they were, and all of it is looked at again only now and then; any other picture's are its own alone.
 * @param {any} task the face landmarker @param {ImageBitmap} frame @param {{ src: string, time: number, playing?: boolean }} of @returns {Face[]}
 */
export function findFaces(task, frame, { src, time, playing = false }) {
  const { width: w, height: h } = frame, long = Math.max(w, h);
  /** @type {Face[]} */
  const whole = task.detect(frame).faceLandmarks;
  if (whole.length) {
    last = null;
    return whole.map((face) => (boundsOf(face, w, h).h < SHOWN_WELL * long ? closer(task, frame, face, MOVED) ?? face : face));
  }
  const since = last?.src === src ? time - last.time : -1;
  if (playing && last && since >= 0 && since < RECENT && time - last.looked < RECENT) {
    const faces = last.faces.map((face) => closer(task, frame, face, MOVED)).filter((face) => face !== null);
    if (faces.length === last.faces.length) {
      last = { ...last, time, faces };
      return faces;
    }
  }
  const faces = farFaces(task, frame);
  last = { src, time, looked: time, faces };
  return faces;
}
