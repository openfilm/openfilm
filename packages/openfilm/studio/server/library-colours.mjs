// @ts-check
/**
 * The colours one's pictures and clips are made of, so that a page can be narrowed to the blue ones, and one of them says
 * what it is made of. Told from the small picture the wall shows of each, so that a thing is of the colour one sees there
 * and no picture is made that is not shown; behind the page, a few at a time, the newest first, and kept with what else
 * is known of the file (library-facts.mjs), so each is told once.
 *
 *   GET /api/saved/colours  →  { files: { [path]: { made: ['#rrggbb', of 100, its name][], is: name[] (what it is of) } }, left: how many are not told yet }
 */
import { frame, poster } from './derived.mjs';
import { keepFact, keptFacts } from './library-facts.mjs';
import { sharesOfPicture } from './picture-cuts.mjs';
import { libraryRel, libraryRoot } from './saved.mjs';

/** @typedef {import('./library-facts.mjs').Listed} Listed */
/** @typedef {'red' | 'orange' | 'yellow' | 'green' | 'teal' | 'blue' | 'purple' | 'pink' | 'brown' | 'black' | 'grey' | 'white'} Tone */

/** A colour as the eye has it: how light (0–1), how strong, and which way round the circle (OKLCH). @param {string} hex */
function eye(hex) {
  const [r, g, b] = [1, 3, 5].map((at) => { const v = Number.parseInt(hex.slice(at, at + 2), 16) / 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; });
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  const x = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s;
  const y = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;
  return { light: 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, strong: Math.hypot(x, y), way: (Math.atan2(y, x) * 180 / Math.PI + 360) % 360 };
}
/** What people call it: tried on pictures one after another until each had the name one would give it. @param {string} hex @returns {Tone} */
export function toneOf(hex) {
  const { light, strong, way } = eye(hex);
  if (light < 0.27 && strong < 0.06) return 'black';
  /* the sky is blue long before a wall is; what is dark has to be strong to be a colour at all */
  const least = way > 225 && way < 285 ? 0.026 : light < 0.45 ? 0.04 : 0.032;
  if (strong < least || (light > 0.88 && strong < 0.05)) return light > 0.86 ? 'white' : light < 0.34 ? 'black' : 'grey';
  if (way >= 38 && way < 98 && ((light < 0.64 && strong < 0.125) || (light < 0.86 && strong < 0.068))) return 'brown';
  if (way < 14 || way >= 338) return light < 0.5 ? 'red' : 'pink';
  if (way < 40) return light > 0.74 ? 'pink' : 'red';
  if (way < 72) return 'orange';
  /* a dark or a dull yellow is a green: leaves, moss, tea */
  if (way < (light > 0.8 ? 114 : 103)) return 'yellow';
  if (way < 165) return 'green';
  if (way < 215) return 'teal';
  if (way < 285) return 'blue';
  return way < 325 ? 'purple' : 'pink';
}

/** So much of it (of 100) makes a picture one of that colour; what is in nearly every picture has to be nearly all of it. */
const MOST = /** @type {Partial<Record<Tone, number>>} */ ({ brown: 40, black: 45, grey: 45, white: 45 });
const ENOUGH = 18;
/** What a picture is of: at most a few colours, that there is most of first. @param {readonly (readonly [string, number, Tone])[]} made @returns {Tone[]} */
export function tonesOf(made) {
  /** @type {Map<Tone, number>} */
  const all = new Map();
  for (const [, share, tone] of made) all.set(tone, (all.get(tone) ?? 0) + share);
  return [...all].filter(([tone, share]) => share >= (MOST[tone] ?? ENOUGH)).sort((a, b) => b[1] - a[1]).map(([tone]) => tone);
}

/**
 * The small picture the wall has of it (studio/ui components/library-page FileCell `smallPicture`): made here, it is
 * there when the wall comes to it. @param {string} root @param {Listed} file @param {number} [length] of a clip (ms)
 */
function pictureOf(root, file, length = 0) {
  const rel = libraryRel(file.path);
  if (file.kind === 'video') return frame(root, rel, length > 2200 ? 1000 : 0, 800);
  return /\.(png|webp|avif|gif)$/i.test(rel) || file.size < 300_000 ? poster(root, rel) : frame(root, rel, 0, 800);
}
/** @param {Listed} file @param {number} [length] */
async function tell(file, length) {
  const q = await sharesOfPicture(await pictureOf(await libraryRoot(), file, length));
  keepFact(file, { q });
  return q;
}

/* ── told behind the page ── */
const AT_ONCE = 2;
/** @type {{ file: Listed, length?: number | undefined }[]} */
let waiting = [];
/** Not to be told: what could not be drawn; and those at work. */
const refused = new Set();
const queued = new Set();
let working = 0;
const markOf = (/** @type {Listed} */ file) => `${file.path}\n${file.size}\n${file.mtime}`;
async function work() {
  if (working >= AT_ONCE) return;
  working += 1;
  try {
    for (let next = waiting.shift(); next; next = waiting.shift()) {
      const mark = markOf(next.file);
      try { await tell(next.file, next.length); } catch { refused.add(mark); }
      queued.delete(mark);
    }
  } finally { working -= 1; }
}
const drawn = (/** @type {Listed} */ file) => !file.saved && (file.kind === 'video' || file.kind === 'image') && !/\.svgz?$/i.test(file.path);

/** @typedef {{ made: [string, number, Tone][], is: Tone[] }} Coloured */
/** @param {readonly (readonly [string, number])[]} q @returns {Coloured} */
const colouredAs = (q) => { const made = q.map(([hex, share]) => /** @type {[string, number, Tone]} */ ([hex, share, toneOf(hex)])); return { made, is: tonesOf(made) }; };
/** Those of one of them, told at once (library-words.mjs `aboutFile`). @param {Listed} file @returns {Promise<Coloured | null>} null: it shows nothing, or cannot be drawn */
export async function coloursOfFile(file) {
  if (!drawn(file)) return null;
  const known = (await keptFacts([file])).get(file.path);
  const q = known?.q ?? await tell(file, known?.d).catch(() => null);
  return q && colouredAs(q);
}
/** @param {readonly Listed[]} files @returns {Promise<{ files: Record<string, Coloured>, left: number }>} */
export async function libraryColours(files) {
  const all = files.filter(drawn);
  const known = await keptFacts(all);
  /** @type {Record<string, Coloured>} */
  const told = {};
  /** @type {typeof waiting} */
  const missing = [];
  for (const file of all) {
    const one = known.get(file.path);
    if (one?.q) told[file.path] = colouredAs(one.q);
    else if (one && !refused.has(markOf(file))) missing.push({ file, length: one.d });
  }
  const fresh = missing.filter(({ file }) => !queued.has(markOf(file)));
  if (fresh.length) {
    for (const { file } of fresh) queued.add(markOf(file));
    waiting = [...waiting, ...fresh].sort((a, b) => b.file.mtime - a.file.mtime);
    for (let i = 0; i < AT_ONCE; i += 1) void work();
  }
  return { files: told, left: missing.length };
}
