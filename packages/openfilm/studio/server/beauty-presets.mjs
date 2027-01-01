// @ts-check
/**
 * Custom face retouching presets saved on this computer (`beauty-presets.json` in Studio's home), shared across every
 * project in both the desktop app and local Studio. Each preset stores `--of-beauty-*` CSS variables and an optional
 * cropped portrait thumbnail data URL.
 */
import { randomBytes } from 'node:crypto';
import { mkdirSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { HttpError } from './http.mjs';
import { studioHome } from './projects.mjs';
import { readStoreSync, setAsideSync } from '../../src/store-file.mjs';

/**
 * @typedef {{
 *   id: string,
 *   name: string,
 *   vars: Record<string, string>,
 *   thumbnail: string | null,
 *   createdAt: string,
 * }} BeautyPreset
 */

export const MAX_BEAUTY_PRESETS = 60;
const PRESET_ID = /^[A-Za-z0-9_-]{1,64}$/;
const BEAUTY_VAR = /^--of-beauty-[a-z0-9-]{1,40}$/;
const BEAUTY_VALUE = /^(?:-?\d+(?:\.\d+)?|#[0-9a-f]{3}|#[0-9a-f]{6})$/i;
const THUMB_DATA_URL = /^data:image\/(?:webp|jpeg|png);base64,[A-Za-z0-9+/=]+$/;
const MAX_THUMB_LENGTH = 200_000;

const cleanName = (/** @type {unknown} */ raw) =>
  String(raw ?? '').trim().replace(/\s+/g, ' ').slice(0, 40);

/**
 * Sanitize `--of-beauty-*` variables to valid numeric or hex color strings.
 * @param {unknown} raw @returns {Record<string, string>}
 */
export function beautyVarsOf(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  /** @type {Record<string, string>} */
  const out = {};
  for (const [key, value] of Object.entries(raw).slice(0, 80)) {
    if (!BEAUTY_VAR.test(key) || typeof value !== 'string') continue;
    const trimmed = value.trim();
    if (BEAUTY_VALUE.test(trimmed)) out[key] = trimmed;
  }
  return out;
}

/**
 * Validate a portrait thumbnail data URL, or return null if absent/invalid.
 * @param {unknown} raw @returns {string | null}
 */
export function thumbnailOf(raw) {
  if (typeof raw !== 'string' || raw.length === 0 || raw.length > MAX_THUMB_LENGTH) return null;
  return THUMB_DATA_URL.test(raw) ? raw : null;
}

/**
 * Validate a persisted list of beauty presets.
 * @param {unknown} raw @returns {BeautyPreset[]}
 */
export function beautyPresetsOf(raw) {
  if (!Array.isArray(raw)) return [];
  /** @type {BeautyPreset[]} */
  const out = [];
  const seen = new Set();
  for (const item of raw) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
    const entry = /** @type {Record<string, unknown>} */ (item);
    if (typeof entry.id !== 'string' || !PRESET_ID.test(entry.id) || seen.has(entry.id)) continue;
    const name = cleanName(entry.name);
    const vars = beautyVarsOf(entry.vars);
    if (!name || !Object.keys(vars).length) continue;
    seen.add(entry.id);
    out.push({
      id: entry.id,
      name,
      vars,
      thumbnail: thumbnailOf(entry.thumbnail),
      createdAt: typeof entry.createdAt === 'string' && entry.createdAt ? entry.createdAt : '',
    });
    if (out.length >= MAX_BEAUTY_PRESETS) break;
  }
  return out;
}

const file = () => join(studioHome(), 'beauty-presets.json');

/** @returns {BeautyPreset[]} */
export function readBeautyPresets(forWrite = false) {
  const text = readStoreSync(file());
  if (text === null) return [];
  let raw;
  try { raw = JSON.parse(text); } catch { /* the list can still be shown as empty */ }
  const list = Array.isArray(raw) ? raw : raw?.presets;
  const presets = beautyPresetsOf(list);
  /* what could not be read of it is kept beside it before the list is written anew */
  if (forWrite && (!Array.isArray(list) || list.length !== presets.length)) setAsideSync(file());
  return presets;
}

/** @param {BeautyPreset[]} presets */
function writeBeautyPresets(presets) {
  const at = file();
  const next = presets.slice(0, MAX_BEAUTY_PRESETS);
  mkdirSync(studioHome(), { recursive: true });
  writeFileSync(`${at}.${process.pid}.tmp`, `${JSON.stringify({ presets: next }, null, 2)}\n`);
  renameSync(`${at}.${process.pid}.tmp`, at);
  return next;
}

/**
 * Save a new custom beauty preset at the front of the list.
 * @param {unknown} body @returns {{ preset: BeautyPreset, presets: BeautyPreset[] }}
 */
export function saveBeautyPreset(body) {
  const input = /** @type {Record<string, unknown>} */ (body && typeof body === 'object' ? body : {});
  const vars = beautyVarsOf(input.vars);
  if (!Object.keys(vars).length) throw new HttpError(400, 'Include at least one beauty setting.');
  const name = cleanName(input.name) || 'Preset';
  /** @type {BeautyPreset} */
  const preset = {
    id: `bp-${Date.now().toString(36)}-${randomBytes(3).toString('hex')}`,
    name,
    vars,
    thumbnail: thumbnailOf(input.thumbnail),
    createdAt: new Date().toISOString(),
  };
  const presets = writeBeautyPresets([preset, ...readBeautyPresets(true)]);
  return { preset, presets };
}

/**
 * Rename an existing custom beauty preset.
 * @param {string} id @param {unknown} name @returns {{ preset: BeautyPreset, presets: BeautyPreset[] }}
 */
export function renameBeautyPreset(id, name) {
  if (!PRESET_ID.test(id)) throw new HttpError(400, 'Invalid preset id.');
  const nextName = cleanName(name);
  if (!nextName) throw new HttpError(400, 'Name the preset.');
  const list = readBeautyPresets(true);
  const index = list.findIndex((item) => item.id === id);
  if (index === -1) throw new HttpError(404, 'No such beauty preset.');
  const preset = { ...list[index], name: nextName };
  const updated = [...list];
  updated[index] = preset;
  return { preset, presets: writeBeautyPresets(updated) };
}

/**
 * Delete an existing custom beauty preset.
 * @param {string} id @returns {{ presets: BeautyPreset[] }}
 */
export function deleteBeautyPreset(id) {
  if (!PRESET_ID.test(id)) throw new HttpError(400, 'Invalid preset id.');
  const list = readBeautyPresets(true);
  const next = list.filter((item) => item.id !== id);
  return { presets: writeBeautyPresets(next) };
}
