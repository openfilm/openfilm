// @ts-check
/**
 * Personal color look presets stored in Studio's home (`look-presets.json`), shared across every project.
 * Large `.cube` LUT bodies are stored as content-addressed sidecar files under `look-preset-luts/<sha256>.cube`
 * rather than inline in `look-presets.json`.
 */
import { randomBytes } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  MAX_LOOK_JSON_BYTES,
  MAX_PRESET_LUT_BYTES,
  cleanLookName,
  lookIdOk,
  validateLookPreset,
  verifyLutHash,
} from '../../src/color/preset.mjs';
import { parseCube } from '../../src/color/ctf.mjs';
import { OFFICIAL_LOOKS } from '../../src/color/official-looks.mjs';
import { HttpError, json, readJson } from './http.mjs';
import { studioHome } from './projects.mjs';

export const MAX_LOOK_PRESETS = 200;
const SHA256_HEX = /^[0-9a-f]{64}$/;
const MAX_REQUEST_BYTES = MAX_PRESET_LUT_BYTES + MAX_LOOK_JSON_BYTES;

const presetsFile = () => join(studioHome(), 'look-presets.json');
const lutDir = () => join(studioHome(), 'look-preset-luts');

/** @param {unknown} v @returns {v is Record<string, any>} */
function isPlainObject(v) {
  if (v === null || typeof v !== 'object' || Array.isArray(v)) return false;
  const proto = Object.getPrototypeOf(v);
  return proto === Object.prototype || proto === null;
}

/** @param {string} sha256 */
function lutSidecarPath(sha256) {
  if (typeof sha256 !== 'string' || !SHA256_HEX.test(sha256)) {
    throw new HttpError(400, 'Invalid LUT sha256');
  }
  return join(lutDir(), `${sha256}.cube`);
}

/**
 * Recursively sorts object keys (omitting `undefined` properties) for deterministic structural comparison.
 * @param {unknown} value
 * @returns {unknown}
 */
function sortKeysDeep(value) {
  if (Array.isArray(value)) return value.map(sortKeysDeep);
  if (value !== null && typeof value === 'object') {
    /** @type {Record<string, unknown>} */
    const out = {};
    for (const key of Object.keys(value).sort()) {
      const v = /** @type {Record<string, unknown>} */ (value)[key];
      if (v !== undefined) out[key] = sortKeysDeep(v);
    }
    return out;
  }
  return value;
}

/**
 * Computes a deterministic content key for a normalized look preset, ignoring top-level
 * `id`, `createdAt`, `updatedAt`, and `favorite`.
 * @param {Record<string, any>} preset
 * @returns {string}
 */
function lookPresetContentKey(preset) {
  const { id: _id, createdAt: _createdAt, updatedAt: _updatedAt, favorite: _favorite, ...rest } = stripLutText(preset);
  return JSON.stringify(sortKeysDeep(rest));
}

/**
 * Strips `lut.text` from a preset clone before persisting into `look-presets.json`.
 * @param {Record<string, any>} preset
 * @returns {Record<string, any>}
 */
function stripLutText(preset) {
  if (!preset || typeof preset !== 'object') return preset;
  if (!preset.lut || typeof preset.lut !== 'object' || !('text' in preset.lut)) return preset;
  const { text: _drop, ...lut } = preset.lut;
  return { ...preset, lut };
}

/**
 * Atomically writes `text` to `targetPath` via a sibling `.tmp` file and `renameSync`.
 * @param {string} targetPath
 * @param {string} text
 * @param {{ backup?: boolean }} [opts]
 */
function atomicWriteText(targetPath, text, { backup = false } = {}) {
  if (backup && existsSync(targetPath)) {
    copyFileSync(targetPath, `${targetPath}.bak`);
  }
  const tmp = `${targetPath}.${process.pid}.${randomBytes(4).toString('hex')}.tmp`;
  writeFileSync(tmp, text, 'utf8');
  renameSync(tmp, targetPath);
}

const officialIds = new Set(OFFICIAL_LOOKS.map((p) => p.id));

/** Earlier imports could reuse an official id, making their personal copy unreachable by id.
 * Resolve those ids consistently for reads and edits, without rewriting the file on a read.
 * @param {Record<string, any>[]} list
 */
function personalPresets(list) {
  const rows = list.filter((item) => item && typeof item === 'object' && !Array.isArray(item));
  const ids = new Set(rows.map((p) => p.id));
  return rows.map((row) => {
    const preset = stripLutText(row);
    if (!officialIds.has(preset.id)) return preset;
    const base = `u-${preset.id}`;
    let id = base;
    for (let i = 1; ids.has(id); i++) id = `${base}-${i}`;
    ids.add(id);
    return { ...preset, id };
  });
}

/**
 * Reads `look-presets.json` leniently for listing: returns `[]` if missing or corrupted so the server never crashes.
 * @returns {Record<string, any>[]}
 */
export function readLookPresets() {
  try {
    const raw = JSON.parse(readFileSync(presetsFile(), 'utf8'));
    const list = Array.isArray(raw) ? raw : raw?.presets;
    if (!Array.isArray(list)) return [];
    return personalPresets(list);
  } catch {
    return [];
  }
}

/**
 * Reads `look-presets.json` strictly before mutating it: ENOENT returns `[]`, while corrupt JSON throws HttpError(500)
 * so an existing file is never silently wiped.
 * @returns {Record<string, any>[]}
 */
function readLookPresetsStrict() {
  const at = presetsFile();
  let rawText;
  try {
    rawText = readFileSync(at, 'utf8');
  } catch (err) {
    if (err && typeof err === 'object' && 'code' in err && err.code === 'ENOENT') return [];
    throw new HttpError(500, 'Failed to read look-presets.json');
  }
  let parsed;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    throw new HttpError(500, 'look-presets.json is corrupted; refusing to overwrite');
  }
  const list = Array.isArray(parsed) ? parsed : parsed?.presets;
  if (!Array.isArray(list)) {
    throw new HttpError(500, 'look-presets.json has invalid structure; refusing to overwrite');
  }
  return personalPresets(list);
}

/**
 * Persists the preset list atomically, creating `look-presets.json.bak` first when overwriting an existing file.
 * @param {Record<string, any>[]} presets
 * @returns {Record<string, any>[]}
 */
function writeLookPresets(presets) {
  const cleaned = presets.map((p) => stripLutText(p));
  const at = presetsFile();
  mkdirSync(studioHome(), { recursive: true });
  atomicWriteText(at, `${JSON.stringify({ presets: cleaned }, null, 2)}\n`, { backup: true });
  return cleaned;
}

/**
 * Generates a unique user look preset id not present in `existingIds`.
 * @param {Set<string>} existingIds
 * @returns {string}
 */
function generateLookId(existingIds) {
  for (let i = 0; i < 32; i++) {
    const id = `u-${randomBytes(5).toString('hex')}`;
    if (!existingIds.has(id)) return id;
  }
  return `u-${Date.now().toString(36)}-${randomBytes(4).toString('hex')}`;
}

/**
 * Validates and persists a preset's LUT sidecar (if `preset.lut` is set) and returns the preset with `lut.text` stripped.
 * @param {Record<string, any>} preset
 * @param {unknown} lutTextArg
 * @returns {Promise<Record<string, any>>}
 */
async function ensureLutSidecar(preset, lutTextArg) {
  if (!preset.lut) return preset;
  const inlineText = preset.lut.text;
  if (lutTextArg !== undefined && lutTextArg !== null) {
    if (typeof lutTextArg !== 'string') throw new HttpError(400, 'lutText must be a string');
    if (inlineText !== undefined && inlineText !== lutTextArg) {
      throw new HttpError(400, 'lutText does not match preset.lut.text');
    }
  }
  const text = typeof lutTextArg === 'string' ? lutTextArg : inlineText;
  const sha256 = preset.lut.sha256;
  const sidecar = lutSidecarPath(sha256);

  if (text !== undefined) {
    const bytes = Buffer.byteLength(text, 'utf8');
    if (bytes > MAX_PRESET_LUT_BYTES) {
      throw new HttpError(400, `LUT text exceeds MAX_PRESET_LUT_BYTES (${bytes} > ${MAX_PRESET_LUT_BYTES})`);
    }
    try {
      parseCube(text);
    } catch (err) {
      throw new HttpError(400, `LUT text is not valid .cube: ${err instanceof Error ? err.message : String(err)}`);
    }
    if (!(await verifyLutHash(text, sha256))) {
      throw new HttpError(400, 'LUT text does not match declared sha256');
    }
    const needWrite = !existsSync(sidecar) || !readFileSync(sidecar).equals(Buffer.from(text, 'utf8'));
    if (needWrite) {
      mkdirSync(lutDir(), { recursive: true });
      atomicWriteText(sidecar, text);
    }
  } else if (!existsSync(sidecar)) {
    throw new HttpError(400, 'LUT text is required for a LUT preset');
  }

  return stripLutText(preset);
}

/**
 * Saves a new look preset (or overwrites an existing id when `body.overwrite === true`).
 * Non-overwrite saves never overwrite an existing preset id: identical content is skipped with `skippedDuplicate: true`,
 * while differing content with colliding or missing ids receives a fresh `u-...` id.
 * When `body.keepId === true` and `preset.id` is valid and unused, keeps the original id (for undo-delete restore).
 * @param {unknown} body
 * @returns {Promise<{ preset: Record<string, any>, presets: Record<string, any>[], skippedDuplicate?: boolean }>}
 */
export async function saveLookPreset(body) {
  if (!isPlainObject(body)) throw new HttpError(400, 'Request body must be a JSON object');
  if (!isPlainObject(body.preset)) throw new HttpError(400, 'preset must be a plain object');

  const overwrite = body.overwrite === true;
  const keepId = body.keepId === true;

  /** @type {Record<string, any>} */
  const rawInput = { ...body.preset };
  if (!overwrite && !keepId && rawInput.id !== undefined && !lookIdOk(rawInput.id)) {
    delete rawInput.id;
  }

  const checked = validateLookPreset(rawInput);
  if (!checked.ok) throw new HttpError(400, checked.error);

  const list = readLookPresetsStrict();
  const now = new Date().toISOString();

  if (overwrite) {
    const targetId = checked.preset.id ?? (typeof body.id === 'string' ? body.id : undefined);
    if (!lookIdOk(targetId)) throw new HttpError(400, 'Valid preset id is required for overwrite');
    const index = list.findIndex((p) => p.id === targetId);
    if (index === -1) throw new HttpError(404, 'No such look preset');

    const stored = await ensureLutSidecar(checked.preset, body.lutText);
    const existing = list[index];
    const nextPreset = {
      ...stored,
      id: existing.id,
      name: cleanLookName(stored.name),
      favorite: body.preset.favorite !== undefined ? stored.favorite : Boolean(existing.favorite),
      createdAt: typeof existing.createdAt === 'string' && existing.createdAt ? existing.createdAt : now,
      updatedAt: now,
    };
    const nextList = [...list];
    nextList[index] = nextPreset;
    const presets = writeLookPresets(nextList);
    return { preset: nextPreset, presets };
  }

  if (!keepId) {
    const candidate = {
      ...stripLutText(checked.preset),
      name: cleanLookName(checked.preset.name),
    };
    const candidateKey = lookPresetContentKey(candidate);
    const duplicate = list.find((p) => lookPresetContentKey(p) === candidateKey);
    if (duplicate) {
      await ensureLutSidecar(checked.preset, body.lutText);
      return { preset: duplicate, presets: list, skippedDuplicate: true };
    }
  }

  if (list.length >= MAX_LOOK_PRESETS) {
    throw new HttpError(400, `Preset limit reached (${MAX_LOOK_PRESETS})`);
  }

  const stored = await ensureLutSidecar(checked.preset, body.lutText);
  const existingIds = new Set([...officialIds, ...list.map((p) => String(p.id))]);
  const requestedId = stored.id;
  const id = lookIdOk(requestedId) && !existingIds.has(requestedId)
    ? requestedId
    : generateLookId(existingIds);

  const nextPreset = {
    ...stored,
    id,
    name: cleanLookName(stored.name),
    favorite: body.preset.favorite !== undefined ? stored.favorite : false,
    createdAt: keepId && typeof stored.createdAt === 'string' && stored.createdAt ? stored.createdAt : now,
    updatedAt: now,
  };
  const presets = writeLookPresets([nextPreset, ...list]);
  return { preset: nextPreset, presets };
}

/**
 * Explicitly overwrites an existing look preset by `id`.
 * @param {string} id
 * @param {unknown} body
 * @returns {Promise<{ preset: Record<string, any>, presets: Record<string, any>[] }>}
 */
export async function overwriteLookPreset(id, body) {
  if (!lookIdOk(id)) throw new HttpError(400, 'Invalid preset id');
  if (!isPlainObject(body)) throw new HttpError(400, 'Request body must be a JSON object');
  const preset = isPlainObject(body.preset) ? { ...body.preset, id } : body.preset;
  return saveLookPreset({ ...body, id, preset, overwrite: true });
}

/**
 * Partially updates a look preset (`name`, `favorite`, `tags`, `category`, `names`) or replaces its parameters via
 * `body.preset` (keeping `id` and `createdAt`).
 * @param {string} id
 * @param {unknown} body
 * @returns {Promise<{ preset: Record<string, any>, presets: Record<string, any>[] }>}
 */
export async function patchLookPreset(id, body) {
  if (!lookIdOk(id)) throw new HttpError(400, 'Invalid preset id');
  if (!isPlainObject(body)) throw new HttpError(400, 'Request body must be a JSON object');

  const list = readLookPresetsStrict();
  const index = list.findIndex((p) => p.id === id);
  if (index === -1) throw new HttpError(404, 'No such look preset');

  const current = list[index];
  const now = new Date().toISOString();

  /** @type {Record<string, any>} */
  let nextPreset;

  if (body.preset !== undefined) {
    if (!isPlainObject(body.preset)) throw new HttpError(400, 'preset must be a plain object');
    const checked = validateLookPreset({ ...body.preset, id: current.id });
    if (!checked.ok) throw new HttpError(400, checked.error);
    const stored = await ensureLutSidecar(checked.preset, body.lutText);
    let favorite = body.preset.favorite !== undefined ? stored.favorite : Boolean(current.favorite);
    if (body.favorite !== undefined) {
      if (typeof body.favorite !== 'boolean') throw new HttpError(400, 'favorite must be a boolean');
      favorite = body.favorite;
    }
    nextPreset = {
      ...stored,
      id: current.id,
      favorite,
      createdAt: typeof current.createdAt === 'string' && current.createdAt ? current.createdAt : now,
      updatedAt: now,
    };
  } else {
    const candidate = { ...current };
    let touched = false;
    if ('name' in body) {
      if (typeof body.name !== 'string') throw new HttpError(400, 'name must be a non-empty string');
      const cleaned = cleanLookName(body.name);
      if (!cleaned) throw new HttpError(400, 'name must not be empty');
      candidate.name = cleaned;
      // An imported locale label would otherwise hide the user's new name.
      delete candidate.names;
      touched = true;
    }
    if ('favorite' in body) {
      if (typeof body.favorite !== 'boolean') throw new HttpError(400, 'favorite must be a boolean');
      candidate.favorite = body.favorite;
      touched = true;
    }
    if ('tags' in body) {
      candidate.tags = body.tags;
      touched = true;
    }
    if ('category' in body) {
      candidate.category = body.category;
      touched = true;
    }
    if ('names' in body) {
      candidate.names = body.names;
      touched = true;
    }
    if (!touched) throw new HttpError(400, 'No updatable fields provided');

    const checked = validateLookPreset(candidate);
    if (!checked.ok) throw new HttpError(400, checked.error);
    nextPreset = {
      ...stripLutText(checked.preset),
      id: current.id,
      createdAt: typeof current.createdAt === 'string' && current.createdAt ? current.createdAt : now,
      updatedAt: now,
    };
  }

  const nextList = [...list];
  nextList[index] = nextPreset;
  const presets = writeLookPresets(nextList);
  return { preset: nextPreset, presets };
}

/**
 * Deletes a look preset by `id` and returns the remaining list plus the deleted snapshot (for undo-delete restore).
 * Intentionally keeps project `looks/luts/*` files and sidecar `look-preset-luts/<sha256>.cube` cache files intact
 * (sidecars are deduplicated by content hash and may still be referenced by other presets or undo restore).
 * @param {string} id
 * @returns {{ presets: Record<string, any>[], deleted?: Record<string, any> }}
 */
export function deleteLookPreset(id) {
  if (!lookIdOk(id)) throw new HttpError(400, 'Invalid preset id');
  const list = readLookPresetsStrict();
  const index = list.findIndex((p) => p.id === id);
  if (index < 0) return { presets: list };
  const presets = writeLookPresets(list.filter((p) => p.id !== id));
  return { presets, deleted: list[index] };
}

/**
 * Reads a LUT sidecar `.cube` text by its strict 64-character lowercase hex SHA-256 digest.
 * @param {string} sha256
 * @returns {Promise<{ text: string }>}
 */
export async function readLookPresetLut(sha256) {
  const path = lutSidecarPath(sha256);
  try {
    return { text: readFileSync(path, 'utf8') };
  } catch (err) {
    if (err && typeof err === 'object' && 'code' in err && err.code === 'ENOENT') {
      throw new HttpError(404, 'LUT sidecar not found');
    }
    throw new HttpError(500, 'Failed to read LUT sidecar');
  }
}

/**
 * HTTP route dispatcher for `/api/look-presets/*`. Returns `true` when handled, `false` to fall through to 404.
 * @param {string[]} subParts
 * @param {import('node:http').IncomingMessage} req
 * @param {import('node:http').ServerResponse} res
 * @returns {Promise<boolean>}
 */
export async function lookPresetsRoute(subParts, req, res) {
  if (subParts.length === 0 && req.method === 'GET') {
    json(res, 200, { presets: readLookPresets() });
    return true;
  }
  if (subParts.length === 0 && req.method === 'POST') {
    const out = await saveLookPreset(await readJson(req, MAX_REQUEST_BYTES));
    json(res, 200, out);
    return true;
  }
  if (subParts.length === 1 && req.method === 'PATCH') {
    const out = await patchLookPreset(subParts[0], await readJson(req, MAX_REQUEST_BYTES));
    json(res, 200, out);
    return true;
  }
  if (subParts.length === 1 && req.method === 'DELETE') {
    json(res, 200, deleteLookPreset(subParts[0]));
    return true;
  }
  if (subParts.length === 2 && subParts[0] === 'lut' && req.method === 'GET') {
    json(res, 200, await readLookPresetLut(subParts[1]));
    return true;
  }
  return false;
}
