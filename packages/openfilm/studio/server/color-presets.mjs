// @ts-check
/**
 * A person's own color presets, saved on this computer (`color-presets/` in Studio's home) and offered in every
 * project: a clip's color as its files say it. `presets.json` has each one's name, its layer (a color file's text, what
 * the sliders, curves and wheels made), the files that come after it (a filter, a LUT) by path, its finish
 * (`--of-sharpen`…) and a small table of the whole look, for its picture to be drawn from. Those files are kept beside
 * it, one for each different text, since a LUT is megabytes and several presets may wear the same one. A look of several
 * layers has each of them in `over`, the first first (null: nothing in it), and in `layer` one that does what they do;
 * its finish is then each layer's own, and where it works, by its number among them (`--of-sharpen-2`, `--of-place-2`).
 */
import { createHash, randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { isImportedLut, lutParts } from '../../src/color/index.mjs';
import { HttpError } from './http.mjs';
import { studioHome } from './projects.mjs';
import { readStoreSync, setAsideSync } from '../../src/store-file.mjs';

/**
 * @typedef {{ path: string, file: string, originalFile?: string }} PresetFile `path` its place in a project; `file` its name in the store
 * @typedef {{
 *   id: string,
 *   name: string,
 *   layer: string | null,
 *   over?: (string | null)[],
 *   after: PresetFile[],
 *   finish: Record<string, string>,
 *   table: string,
 *   createdAt: string,
 * }} ColorPreset
 */

export const MAX_COLOR_PRESETS = 100;
/** What one preset may bring: its layer, each of its files, and all of it as it is sent. */
const MAX_LAYER = 1 << 20;
const MAX_FILE = 24 << 20;
export const MAX_COLOR_PRESET_BODY = 64 << 20;
const PRESET_ID = /^[A-Za-z0-9_-]{1,64}$/;
/** Where a color file goes in a project, and what one is called in the store. */
const LOOK_PATH = /^looks\/(?:[^/\\\0]{1,120}\/){0,3}[^/\\\0]{1,160}\.(ctf|clf|cube)$/i;
const STORED = /^[0-9a-f]{32}\.(?:ctf|clf|cube)$/;
/** What a style says of a look's layers, each by its number (the film plugin's film-doc.mjs, layer-place.mjs): how much of a finish, and where it works. */
const FINISH = /^--of-(?:sharpen|clarity|grain|vignette)(?:-[2-9])?$/, AMOUNT = /^-?\d(?:\.\d{1,4})?$/;
const PLACE = /^--of-place(?:-[2-9])?$/, WHERE = /^[a-z]+(?: (?:[a-z]+ -?\d+(?:\.\d+)?|path "[MLCZ\d\s,.eE+-]{1,12000}"|invert))*$/;
const MAX_LAYERS = 9;
const isDerivedLut = (/** @type {string} */ path) => isImportedLut(path) && lutParts(path).file !== path;
/** 17 points a side, three bytes each, as base64 */
const TABLE_LENGTH = Math.ceil((17 ** 3 * 3) / 3) * 4;

const cleanName = (/** @type {unknown} */ raw) => String(raw ?? '').trim().replace(/\s+/g, ' ').slice(0, 40);
const isLayer = (/** @type {unknown} */ raw) => typeof raw === 'string' && raw.length > 0 && raw.length <= MAX_LAYER && raw.includes('<ProcessList');
const isLookPath = (/** @type {unknown} */ raw) => typeof raw === 'string' && LOOK_PATH.test(raw) && !raw.split('/').some((part) => part === '..' || part === '.');

/** @param {unknown} raw @returns {Record<string, string>} */
function finishOf(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  return Object.fromEntries(Object.entries(raw).filter(([key, value]) => typeof value === 'string' && (FINISH.test(key) ? AMOUNT.test(value) : PLACE.test(key) && WHERE.test(value))).slice(0, 5 * MAX_LAYERS));
}
/** The layers of a look of several; undefined: it is not one. @param {unknown} raw @returns {(string | null)[] | undefined} */
const layersOf = (raw) => (Array.isArray(raw) && raw.length > 0 && raw.length <= MAX_LAYERS && raw.every((l) => l === null || isLayer(l)) && raw.some((l) => l !== null) ? raw : undefined);
const tableOf = (/** @type {unknown} */ raw) => (typeof raw === 'string' && raw.length === TABLE_LENGTH && /^[A-Za-z0-9+/]+={0,2}$/.test(raw) ? raw : '');

const folder = () => join(studioHome(), 'color-presets');
const listFile = () => join(folder(), 'presets.json');

/** The presets of a saved list, each as it should be; what is not is left out. @param {unknown} raw @returns {ColorPreset[]} */
export function colorPresetsOf(raw) {
  if (!Array.isArray(raw)) return [];
  /** @type {ColorPreset[]} */
  const out = [];
  const seen = new Set();
  for (const item of raw) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
    const one = /** @type {Record<string, any>} */ (item);
    const name = cleanName(one.name);
    if (typeof one.id !== 'string' || !PRESET_ID.test(one.id) || seen.has(one.id) || !name) continue;
    const layer = isLayer(one.layer) ? /** @type {string} */ (one.layer) : null;
    const after = (Array.isArray(one.after) ? one.after : []).filter((/** @type {any} */ f) => isLookPath(f?.path) && typeof f.file === 'string' && STORED.test(f.file)).slice(0, 4).map((/** @type {any} */ f) => ({
      path: f.path, file: f.file,
      ...(isDerivedLut(f.path) && typeof f.originalFile === 'string' && /^[0-9a-f]{32}\.cube$/.test(f.originalFile) ? { originalFile: f.originalFile } : {}),
    }));
    const finish = finishOf(one.finish);
    const over = layersOf(one.over);
    if (!layer && !over && !after.length && !Object.keys(finish).length) continue;
    seen.add(one.id);
    out.push({ id: one.id, name, layer, ...(over ? { over } : {}), after, finish, table: tableOf(one.table), createdAt: typeof one.createdAt === 'string' ? one.createdAt : '' });
    if (out.length >= MAX_COLOR_PRESETS) break;
  }
  return out;
}

/** @returns {ColorPreset[]} */
export function readColorPresets(forWrite = false) {
  const text = readStoreSync(listFile());
  if (text === null) return [];
  let raw;
  try { raw = JSON.parse(text); } catch { /* the list can still be shown as empty */ }
  const list = raw?.presets;
  const presets = colorPresetsOf(list);
  /* what could not be read of it is kept beside it before the list is written anew, and the files it may name stay */
  if (forWrite && (!Array.isArray(list) || list.length !== presets.length)) setAsideSync(listFile());
  return presets;
}

/** The list written, and the files no preset names any more taken away. @param {ColorPreset[]} presets */
function writeColorPresets(presets) {
  const next = presets.slice(0, MAX_COLOR_PRESETS);
  mkdirSync(folder(), { recursive: true });
  const at = `${listFile()}.${process.pid}.tmp`;
  writeFileSync(at, `${JSON.stringify({ presets: next }, null, 2)}\n`);
  renameSync(at, listFile());
  const files = readdirSync(folder());
  if (files.some((file) => file.startsWith(`${basename(listFile())}.damaged-`))) return next;
  const named = new Set(next.flatMap((p) => p.after.flatMap((f) => f.originalFile ? [f.file, f.originalFile] : [f.file])));
  for (const file of files) if (STORED.test(file) && !named.has(file)) rmSync(join(folder(), file), { force: true });
  return next;
}

/** A file's text kept in the store, once: its name there. @param {string} path @param {string} text */
function store(path, text) {
  const file = `${createHash('sha256').update(text).digest('hex').slice(0, 32)}.${/** @type {string} */ (path.split('.').pop()).toLowerCase()}`;
  mkdirSync(folder(), { recursive: true });
  const at = join(folder(), file);
  if (!existsSync(at)) {
    writeFileSync(`${at}.${process.pid}.tmp`, text);
    renameSync(`${at}.${process.pid}.tmp`, at);
  }
  return file;
}

/**
 * A clip's color saved as a preset, before the others: `{ name, layer, over?, after: [{ path, text }], finish, table }`.
 * @param {unknown} body @returns {{ preset: ColorPreset, presets: ColorPreset[] }}
 */
export function saveColorPreset(body) {
  const input = /** @type {Record<string, any>} */ (body && typeof body === 'object' ? body : {});
  if (input.layer != null && !isLayer(input.layer)) throw new HttpError(400, 'layer: a color file’s text');
  const over = layersOf(input.over);
  if (input.over != null && !over) throw new HttpError(400, `over: up to ${MAX_LAYERS} layers, each a color file’s text, or null for one with nothing in it`);
  const files = Array.isArray(input.after) ? input.after : [];
  if (files.length > 4 || files.some((f) => !isLookPath(f?.path) || typeof f.text !== 'string' || !f.text || f.text.length > MAX_FILE)) throw new HttpError(400, 'after: up to 4 color files, each with its path under looks/ and its text');
  if (files.some((f) => f.originalText !== undefined && (!isDerivedLut(f.path) || typeof f.originalText !== 'string' || !f.originalText || f.originalText.length > MAX_FILE))) {
    throw new HttpError(400, 'originalText requires a derived LUT and its original cube text');
  }
  const finish = finishOf(input.finish);
  if (input.layer == null && !over && !files.length && !Object.keys(finish).length) throw new HttpError(400, 'Nothing to save: this clip has no color of its own.');
  const before = readColorPresets(true);
  if (before.length >= MAX_COLOR_PRESETS) throw new HttpError(409, `There are ${MAX_COLOR_PRESETS} color presets already. Delete one first.`);
  /** @type {ColorPreset} */
  const preset = {
    id: `cp-${Date.now().toString(36)}-${randomBytes(3).toString('hex')}`,
    name: cleanName(input.name) || 'Preset',
    layer: input.layer ?? null,
    ...(over ? { over } : {}),
    after: files.map((f) => ({
      path: f.path, file: store(f.path, f.text),
      ...(f.originalText ? { originalFile: store(lutParts(f.path).file, f.originalText) } : {}),
    })),
    finish,
    table: tableOf(input.table),
    createdAt: new Date().toISOString(),
  };
  return { preset, presets: writeColorPresets([preset, ...before]) };
}

/** @param {string} id @param {unknown} name @returns {{ preset: ColorPreset, presets: ColorPreset[] }} */
export function renameColorPreset(id, name) {
  const next = cleanName(name);
  if (!next) throw new HttpError(400, 'Name the preset.');
  const list = readColorPresets(true);
  const was = list.find((p) => p.id === id);
  if (!was) throw new HttpError(404, 'No such color preset.');
  const preset = { ...was, name: next };
  return { preset, presets: writeColorPresets(list.map((p) => (p === was ? preset : p))) };
}

/** @param {string} id @returns {{ presets: ColorPreset[] }} */
export function deleteColorPreset(id) {
  if (!PRESET_ID.test(id)) throw new HttpError(400, 'Invalid preset id.');
  return { presets: writeColorPresets(readColorPresets(true).filter((p) => p.id !== id)) };
}

/** A kept file's text (a filter's, a LUT's). @param {string} file */
export function colorPresetFile(file) {
  if (!STORED.test(file)) throw new HttpError(400, 'Invalid file name.');
  try { return readFileSync(join(folder(), file), 'utf8'); } catch { throw new HttpError(404, 'No such file.'); }
}
