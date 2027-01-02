// @ts-check
/**
 * How two films differ, by clip id: the one way the film's code tells it (plugins/film), so a merge, an undo and a
 * version's summary agree on what changed. A film is read as its units (unitsOf): a clip there or not, each of its
 * fields, each key of its box and attributes, each overrides entry and each of its properties and style keys, the
 * track a clip shares and each of its track's flags, a caption track, the tracks' order, the stage, each of the film's
 * @keyframes (a clip's motion, Studio's: `<clip id>--<property>`, plugins/film/lib/clip-motion.mjs). Two values are
 * alike when they read the same (numbers within float noise, a field left out and its default). Pure, for node and the
 * page alike: values in, values out.
 *
 *   plugins/film/server/person-merge.mjs   three-way merges of an agent's write over the person's edits, unit by unit
 *   studio/server/history.mjs        what a version changed, told as scenes and sounds (filmDiff)
 *   studio/server/history-turns.mjs  an agent's turn undone: what it changed taken out, what changed since kept
 *   studio/ui/src/editor/undo.ts     the editor's undo, clip by clip (clipsById)
 */

/**
 * A film as read (film-doc.mjs readFilm), as much of it as this reads: its stage, and its tracks of clips by id.
 * @typedef {Record<string, any> & { id: string }} Clip
 * @typedef {{ clips: Clip[], captions?: Record<string, any> & { src: string }, locked?: boolean, hidden?: boolean, muted?: boolean, attrs?: Record<string, string> }} Track
 * @typedef {{ stage?: unknown, colorLayers?: unknown[], tracks: Track[], keyframes?: Record<string, string> }} FilmValue
 */

/** A value as one string, its objects' keys sorted, so two equal values read the same; `NONE` for none. */
export const NONE = '-';
export function canon(/** @type {unknown} */ v) {
  if (v === undefined) return NONE;
  return JSON.stringify(v, (_k, x) => (x && typeof x === 'object' && !Array.isArray(x)
    ? Object.fromEntries(Object.keys(x).sort().map((k) => [k, x[k]])) : x));
}

export const isRecord = (/** @type {unknown} */ v) => Boolean(v) && typeof v === 'object' && !Array.isArray(v);
/**
 * Two values alike: numbers within float noise of each other, objects and lists alike in every part.
 * @param {unknown} a @param {unknown} b @returns {boolean}
 */
export function alike(a, b) {
  if (typeof a === 'number' && typeof b === 'number') return Math.abs(a - b) <= 1e-9 * Math.max(1, Math.abs(a), Math.abs(b));
  if (Array.isArray(a) && Array.isArray(b)) return a.length === b.length && a.every((x, i) => alike(x, b[i]));
  if (isRecord(a) && isRecord(b)) {
    const keys = new Set([...Object.keys(/** @type {object} */ (a)), ...Object.keys(/** @type {object} */ (b))]);
    return [...keys].every((k) => alike(/** @type {any} */ (a)[k], /** @type {any} */ (b)[k]));
  }
  return a === b;
}

/** An overrides entry's name: what it points at. The entry without `at` is the clip's own (its fades). */
export const entryName = (/** @type {Record<string, unknown>} */ e) => (e && 'at' in e ? JSON.stringify([e.at, e.n ?? null, e.copy ?? null]) : '');
export const FLAGS = /** @type {const} */ (['locked', 'hidden', 'muted']);
/** A caption track as one unit: its `<track>` (SPEC §1 Captions) and the track's flags; undefined for a track of clips. */
export const captionsUnit = (/** @type {Track} */ t) => (t.captions ? { ...t.captions, ...Object.fromEntries(FLAGS.filter((f) => t[f]).map((f) => [f, true])) } : undefined);
/** A clip's fields that have a value when left out (film.html writes none for it): left out and that value are alike. */
export const DEFAULTS = /** @type {Record<string, unknown>} */ ({ at: 0, volume: 1, speed: 1 });
export const orDefault = (/** @type {string} */ key, /** @type {unknown} */ v) => (v === undefined ? DEFAULTS[key] : v);

/* ── units: what is merged one by one ─────────────────────────────────────── */

/**
 * The film's units, by name: `clip␀id` (there), `field␀id␀name`, `box␀id␀key`, `attrs␀id␀key`, `entry␀id␀name` (there),
 * `prop␀id␀name␀prop`, `style␀id␀name␀key`, `track␀id` (the clips it shares a track with), `flag␀id␀flag` (its
 * track's), `captions␀src` (a caption track, by its file: its `<track>` and flags), `order` (the tracks, each as its
 * clips), `stage`, `keyframes␀name` (an @keyframes of the film's, its body). What two versions differ by; what a note
 * names.
 * @param {FilmValue} film @returns {Map<string, unknown>}
 */
export function unitsOf(film) {
  /** @type {Map<string, unknown>} */
  const out = new Map();
  out.set('stage', film.stage);
  if (film.colorLayers?.length) out.set('colorLayers', film.colorLayers);
  out.set('order', film.tracks.map((t) => t.clips.map((c) => c.id).sort()));
  for (const [name, body] of Object.entries(film.keyframes ?? {})) out.set(`keyframes\0${name}`, body);
  for (const track of film.tracks) {
    if (track.captions) out.set(`captions\0${track.captions.src}`, captionsUnit(track));
    const ids = track.clips.map((c) => c.id);
    for (const clip of track.clips) {
      const id = clip.id;
      out.set(`clip\0${id}`, true);
      out.set(`track\0${id}`, ids.filter((x) => x !== id).sort());
      for (const f of FLAGS) if (track[f]) out.set(`flag\0${id}\0${f}`, true);
      clipUnits(clip, out);
    }
  }
  return out;
}

/** A clip's own units (its fields, its box's and attributes' keys, its overrides), into `out`. */
export function clipUnits(/** @type {Clip} */ clip, /** @type {Map<string, unknown>} */ out) {
  const id = clip.id;
  for (const [key, v] of Object.entries(clip)) {
    if (key === 'id') continue;
    if ((key === 'box' || key === 'attrs') && isRecord(v)) for (const [k, x] of Object.entries(/** @type {object} */ (v))) out.set(`${key}\0${id}\0${k}`, x);
    else if (key === 'overrides' && Array.isArray(v)) {
      for (const e of v) {
        const name = entryName(e);
        out.set(`entry\0${id}\0${name}`, true);
        for (const [p, x] of Object.entries(e ?? {})) {
          if (p === 'style' && isRecord(x)) for (const [k, s] of Object.entries(/** @type {object} */ (x))) out.set(`style\0${id}\0${name}\0${k}`, s);
          else out.set(`prop\0${id}\0${name}\0${p}`, x);
        }
      }
    } else if (!alike(v, DEFAULTS[key])) out.set(`field\0${id}\0${key}`, v);
  }
  return out;
}

/**
 * The units two films' units differ in, a clip one lacks as that clip alone, leaving out where clips are (a clip's
 * track, the tracks' order: they follow from the clips).
 * @param {Map<string, unknown>} a @param {Map<string, unknown>} b
 */
export function differing(a, b) {
  const clipOf = (/** @type {string} */ k) => k.split('\0')[1];
  const lone = new Set(/** @type {string[]} */ ([]));
  for (const k of a.keys()) if (k.startsWith('clip\0') && !b.has(k)) lone.add(clipOf(k));
  for (const k of b.keys()) if (k.startsWith('clip\0') && !a.has(k)) lone.add(clipOf(k));
  const out = [...lone].map((id) => `clip\0${id}`);
  const entries = loneEntries(a, b);
  for (const k of new Set([...a.keys(), ...b.keys()])) {
    if (/^(clip|track)\0|^order$/.test(k) || lone.has(clipOf(k)) || entries.has(entryOf(k))) continue;
    if (!alike(a.get(k), b.get(k))) out.push(k);
  }
  return [...out, ...entries];
}

/** The overrides entry a unit is of (`entry␀id␀name`), or ''. */
export const entryOf = (/** @type {string} */ k) => (/^(prop|style)\0/.test(k) ? `entry\0${k.split('\0').slice(1, 3).join('\0')}` : '');
/** The overrides entries only one of two films' units has, of clips both have: each counts once, not its properties. */
export function loneEntries(/** @type {Map<string, unknown>} */ a, /** @type {Map<string, unknown>} */ b) {
  const out = new Set(/** @type {string[]} */ ([]));
  const both = (/** @type {string} */ k) => a.has(`clip\0${k.split('\0')[1]}`) && b.has(`clip\0${k.split('\0')[1]}`);
  for (const k of a.keys()) if (k.startsWith('entry\0') && !b.has(k) && both(k)) out.add(k);
  for (const k of b.keys()) if (k.startsWith('entry\0') && !a.has(k) && both(k)) out.add(k);
  return out;
}

/**
 * The clip an @keyframes of the film's is of, of `ids`: the one its name starts with, then `--` (a clip's motion,
 * `<clip id>--<property>`, or an element's in its page, `<clip id>--<element>--<property>`: plugins/film/lib/clip-motion.mjs);
 * the longest such id. '' for none (keyframes of the film's own, that clips move by in their style).
 * @param {string} name @param {Iterable<string>} ids
 */
export function keyframesOwner(name, ids) {
  let out = '';
  for (const id of ids) if (id.length > out.length && name.startsWith(`${id}--`)) out = id;
  return out;
}

/**
 * The clips of `film` by id: each with its track (its index).
 * @template {FilmValue} F @param {F} film @returns {Map<string, { clip: F['tracks'][number]['clips'][number], t: number }>}
 */
export function clipsById(film) {
  /** @type {Map<string, { clip: F['tracks'][number]['clips'][number], t: number }>} */
  const out = new Map();
  film.tracks.forEach((track, t) => track.clips.forEach((clip) => out.set(clip.id, { clip, t })));
  return out;
}

/**
 * What changed from film `before` to film `after`, by clip: the ids of those added, removed and edited (any unit of the
 * clip's own differs: a field, its box, its overrides, its track's flags, its keyframes), and changes to the stage or timed grades. Where clips are
 * (a clip's track, the tracks' order) is left out: a clip moved to another track counts as edited only by its `at`.
 * @param {FilmValue | null} before @param {FilmValue | null} after
 * @returns {{ added: string[], removed: string[], edited: string[], stage: boolean, colorLayers?: boolean }}
 */
export function filmDiff(before, after) {
  const empty = /** @type {FilmValue} */ ({ stage: { w: 0, h: 0 }, tracks: [] });
  const a = unitsOf(before ?? empty), b = unitsOf(after ?? empty);
  const clipOf = (/** @type {string} */ k) => k.split('\0')[1];
  const added = [], removed = [];
  const edited = new Set(/** @type {string[]} */ ([]));
  for (const k of b.keys()) if (k.startsWith('clip\0') && !a.has(k)) added.push(clipOf(k));
  for (const k of a.keys()) if (k.startsWith('clip\0') && !b.has(k)) removed.push(clipOf(k));
  let stage = false, colorLayers = false;
  /* (the clips both have: one added or removed is that, not edited) */
  const ids = [...a.keys()].filter((k) => k.startsWith('clip\0') && b.has(k)).map(clipOf);
  for (const k of differing(a, b)) {
    if (k === 'colorLayers') { colorLayers = true; continue; }
    if (k === 'stage') { stage = Boolean(before && after); continue; }
    if (/^(clip|captions)\0/.test(k)) continue;
    /* a clip's keyframes: that clip edited (others, a film's own, are no clip's) */
    if (k.startsWith('keyframes\0')) { const id = keyframesOwner(clipOf(k), ids); if (id) edited.add(id); continue; }
    edited.add(clipOf(k));
  }
  return { added, removed, edited: [...edited], stage, ...(colorLayers && { colorLayers }) };
}
