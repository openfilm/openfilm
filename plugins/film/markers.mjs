// @ts-check
/**
 * A project's markers (`.openfilm/markers.json`): named, colored places on the film or on a clip, set in Studio's
 * timeline (M). Studio's own, beside film.html, not in it (SPEC §1: an editor's own state lives in `.openfilm/`): a marker
 * changes nothing in the film. A marker is `{ id, t, clip?, name?, color }`: `t` in film seconds, or with `clip` (a
 * clip's id) in seconds of that clip's file (see the edit's lib/markers.ts). The film library's routes read and write
 * them (server.mjs: `projects/<p>/markers`).
 */
import { mkdir } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { HttpError, TOOL_DIR, readStore, writeAtomic } from 'openfilm/plugin-server';

export const MARKERS_FILE = `${TOOL_DIR}/markers.json`;
const COLORS = ['blue', 'green', 'yellow', 'orange', 'red', 'purple'];
const MAX = 1000;
const NAME_MAX = 80;

/** @typedef {{ id: string, t: number, clip?: string, name?: string, color: string }} Marker */

/** @param {unknown} v @returns {v is Record<string, unknown>} */
const isRecord = (v) => typeof v === 'object' && v !== null && !Array.isArray(v);

/** The markers as kept: what is not one is left out. @param {unknown} raw @returns {Marker[]} */
export function parseMarkers(raw) {
  if (!Array.isArray(raw)) return [];
  /** @type {Marker[]} */
  const out = [];
  const ids = new Set();
  for (const m of raw) {
    if (!isRecord(m) || typeof m.id !== 'string' || !m.id || m.id.length > 64 || ids.has(m.id)) continue;
    if (typeof m.t !== 'number' || !Number.isFinite(m.t) || m.t < 0) continue;
    ids.add(m.id);
    const name = typeof m.name === 'string' ? m.name.trim().slice(0, NAME_MAX) : '';
    out.push({
      id: m.id,
      t: Math.round(m.t * 1000) / 1000,
      ...(typeof m.clip === 'string' && m.clip ? { clip: m.clip.slice(0, 200) } : {}),
      ...(name ? { name } : {}),
      color: COLORS.includes(String(m.color)) ? String(m.color) : 'blue',
    });
    if (out.length >= MAX) break;
  }
  return out;
}

/** The project's markers: none when it has no file of them, or a damaged one; one that cannot be read now throws. @param {string} root @returns {Promise<Marker[]>} */
export async function readMarkers(root) {
  const text = await readStore(join(root, MARKERS_FILE));
  try {
    return parseMarkers(JSON.parse(text ?? 'null'));
  } catch { return []; }
}

const same = (/** @type {Marker} */ a, /** @type {Marker} */ b) =>
  a.t === b.t && (a.clip ?? '') === (b.clip ?? '') && (a.name ?? '') === (b.name ?? '') && a.color === b.color;

/**
 * What a page changed, made to the markers kept now: `base` (the list the page had) became `list`, marker by marker
 * (added, changed, taken away), and only that is done to `kept`, so a page whose list is out of date (another page or
 * a plugin wrote since it read) drops or undoes nobody else's markers. One added under an id taken meanwhile by
 * another marker takes an id of its own.
 * @param {Marker[]} base @param {Marker[]} list @param {Marker[]} kept @returns {Marker[]}
 */
export function mergeMarkers(base, list, kept) {
  const before = new Map(base.map((m) => [m.id, m]));
  const now = new Set(list.map((m) => m.id));
  const out = kept.filter((m) => !before.has(m.id) || now.has(m.id));
  for (const m of list) {
    const was = before.get(m.id);
    if (was && same(was, m)) continue;
    const at = out.findIndex((x) => x.id === m.id);
    if (at < 0) out.push(m);
    else if (was) out[at] = m;
    else if (!same(out[at], m)) {
      let n = out.length + 1;
      while (out.some((x) => x.id === `m${n}`) || now.has(`m${n}`)) n++;
      out.push({ ...m, id: `m${n}` });
    }
  }
  return out.slice(0, MAX);
}

/** One write at a time per project, each reading what the one before it wrote. @type {Map<string, Promise<unknown>>} */
const writing = new Map();

/**
 * The markers written: `list` whole, or with `base` (the list the page changed into `list`) only what it changed
 * (mergeMarkers). Answers them as kept.
 * @param {string} root @param {unknown} list @param {{ base?: unknown }} [opts] @returns {Promise<Marker[]>}
 */
export async function writeMarkers(root, list, { base } = {}) {
  if (!Array.isArray(list) || (base !== undefined && base !== null && !Array.isArray(base))) {
    throw new HttpError(400, 'markers: a list of { id, t, clip?, name?, color }, and the list it was made from as base');
  }
  const write = async () => {
    const kept = Array.isArray(base) ? mergeMarkers(parseMarkers(base), parseMarkers(list), await readMarkers(root)) : parseMarkers(list);
    await mkdir(dirname(join(root, MARKERS_FILE)), { recursive: true });
    await writeAtomic(join(root, MARKERS_FILE), `${JSON.stringify(kept, null, 2)}\n`);
    return kept;
  };
  const done = (writing.get(root) ?? Promise.resolve()).then(write, write);
  writing.set(root, done);
  done.finally(() => { if (writing.get(root) === done) writing.delete(root); }).catch(() => {});
  return done;
}
