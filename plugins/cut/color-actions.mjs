// @ts-check
/**
 * Cut's structured color actions (`cut.color-get`, `cut.color-set`, `cut.color-measure`) and shared backend
 * frame measurement helper (`measureProjectClip`) used identically by Studio's HTTP route and agent MCP/CLI tools.
 *
 * Pure Node JS only (no React / DOM / TS browser imports). Shares the exact color math and chain ordering contract
 * with the Cut inspector (`openfilm/color`).
 */
import { gradeZh } from './i18n/color-actions.zh-CN.mjs';
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, realpathSync, statSync, unlinkSync } from 'node:fs';
import { extname, join } from 'node:path';
import {
  ADJUST_KEYS,
  ADJUST_RANGE,
  COLOR_RULES_VERSION,
  HUE_CURVES,
  HUE_CURVE_SPLINE,
  HSL_COLORS,
  IMPORTED_LUTS,
  MAX_PRESET_LUT_BYTES,
  OFFICIAL_LOOKS,
  RGB_CURVES,
  ZONES,
  ZONE_LIMIT,
  adjustOf,
  chainOf,
  compile,
  computeColorMetrics,
  curvesOf,
  elementsOf,
  filterOfUrl,
  filterSlug,
  hslOf,
  hueCurvesOf,
  lutParts,
  primaryWheelsOf,
  isImportedLut,
  lookIdOk,
  lookLayerOf,
  lutProjectPath,
  mixProtectedCubeText,
  ownIn,
  ownLayer,
  parseColorTransform,
  parseCube,
  partsOf,
  validateCurve,
  wheelsOf,
} from 'openfilm/color';
import { libraryCache, libraryIndex, refreshCommunity } from 'openfilm/kernel/server/library';
import { isBakedLut, legacyLutDigest, resolveLutOriginal } from './src/lib/lut-original.mjs';
import { readMotion, valueAt } from '@openfilm/film/clip-motion';
import { readProjectFilm } from '@openfilm/film/project-film';
import { computeStateRev, readTextAt, safePath } from '@openfilm/film/color-state-rev';
export { computeStateRev };
import { runColorFilterAction } from '@openfilm/film/color-ledger-actions';
import { deleteLookPreset, readLookPresets, saveLookPreset } from 'openfilm/kernel/server/look-presets';
import { readState, studioHome } from 'openfilm/kernel/server/projects';
import { callLedger, projectSerialState } from 'openfilm/kernel/color-ledger-invoke';
import { buildReconcilePayloadFromFilm, projectClipFilterEntries } from 'openfilm/kernel/color-ledger-params';
import { agentName, post, running } from 'openfilm/plugin-command';

const AUDIO_EXTS = new Set(['.mp3', '.wav', '.m4a', '.aac', '.ogg', '.flac', '.opus', '.wma']);
const STILL_EXTS = new Set(['.png', '.jpg', '.jpeg', '.webp', '.gif', '.bmp', '.avif', '.heic', '.heif', '.svg']);
const SHA256_HEX = /^[0-9a-f]{64}$/;
const LUT_ID_RE = /^[0-9a-f]{16,64}$/i;
const ALLOWED_GET_KEYS = new Set(['clipId', 'clipIds']);
const ALLOWED_MEASURE_KEYS = new Set(['clipId', 'sourceTime']);

const MEASURE_WIDTH = 320;
const MEASURE_HEIGHT = 180;
const MEASURE_BYTES = MEASURE_WIDTH * MEASURE_HEIGHT * 3;
const PROVENANCE_REL = '.openfilm/color-provenance.json';

/** @param {unknown} v @returns {v is Record<string, any>} */
function isPlainObject(v) {
  if (v === null || typeof v !== 'object' || Array.isArray(v)) return false;
  const proto = Object.getPrototypeOf(v);
  return proto === Object.prototype || proto === null;
}

/** @param {string} text */
const sha256Of = (text) => createHash('sha256').update(text, 'utf8').digest('hex');

/** @param {number} n */
const clampByte = (n) => (n <= 0 ? 0 : n >= 255 ? 255 : n);

/** @param {string | undefined} src */
const stripSrcQuery = (src) => String(src ?? '').split(/[?#]/)[0];

/** @param {any} clip */
function isAudioClip(clip) {
  if (!clip || typeof clip !== 'object') return true;
  if (clip.sound === true) return true;
  return AUDIO_EXTS.has(extname(stripSrcQuery(clip.src)).toLowerCase());
}

/** @param {any} clip */
function isStillClip(clip) {
  return STILL_EXTS.has(extname(stripSrcQuery(clip?.src)).toLowerCase());
}

/** @param {any} value @returns {any[]} */
function visualClipsOf(value) {
  return (value?.tracks ?? [])
    .flatMap((/** @type {any} */ t) => t?.clips ?? [])
    .filter((/** @type {any} */ c) => c && typeof c.id === 'string' && typeof c.src === 'string' && !isAudioClip(c));
}


/** @param {{ project?: string | null, cwd?: string } | undefined} ctx */
function filmRoot(ctx) {
  const r = ctx?.project || ctx?.cwd;
  return typeof r === 'string' && r.trim() ? r : null;
}

/** @param {string} path @param {string} text @param {string} sha256 */
function isLutOriginal(path, text, sha256) {
  // A real import named of.cube has a SHA prefix. Old baked capsules used a different digest.
  const digest = /-([a-f0-9]{16})\.cube$/i.exec(path)?.[1];
  return !isBakedLut(text) && lutParts(path).file === path && (!digest || sha256.startsWith(digest.toLowerCase()));
}

/** @param {string} path @param {ReturnType<typeof readTextAt>} read @param {{style?: string | null}} clip @param {Record<string, any>} entries */
async function verifiedLutOriginal(path, read, clip, entries) {
  const original = await resolveLutOriginal(path, read, clip, entries);
  if (!original) return null;
  const text = original.text ?? read(original.file);
  if (!text || !isLutOriginal(original.file, text, sha256Of(text))) return null;
  return { ...original, text };
}

/** @param {string} name */
const stripLutHashSuffix = (name) => name.replace(/-[0-9a-f]{16}(?=\.cube$)/i, '');

/** @param {import('openfilm/color').ColorOp[]} ops */
function opsAreFinite(ops) {
  for (const op of ops) {
    if (op.type === 'matrix') {
      if (!op.matrix.every(Number.isFinite) || !op.offset.every(Number.isFinite)) return false;
    } else if (op.type === 'lut1d' || op.type === 'lut3d') {
      if (!op.values.every(Number.isFinite)) return false;
    }
  }
  return true;
}

/**
 * Validates `.cube` text (size limit, syntax, finite values).
 * @param {string} text
 * @returns {{ ok: true } | { ok: false, error: string }}
 */
function validateCubeText(text) {
  const bytes = Buffer.byteLength(text, 'utf8');
  if (bytes > MAX_PRESET_LUT_BYTES) {
    return { ok: false, error: gradeZh.lutTooLarge(bytes, MAX_PRESET_LUT_BYTES) };
  }
  let ops;
  try {
    ops = parseCube(text);
  } catch (err) {
    return { ok: false, error: gradeZh.invalidCube(err instanceof Error ? err.message : String(err)) };
  }
  if (!opsAreFinite(ops)) {
    return { ok: false, error: gradeZh.nonFiniteCube };
  }
  return { ok: true };
}

/**
 * Reads the sidecar LUT text for a validated 64-hex `sha256` from Studio's personal look library.
 * @param {string} sha256
 * @returns {string | null}
 */
function readSidecarLut(sha256) {
  if (typeof sha256 !== 'string' || !SHA256_HEX.test(sha256)) return null;
  const sidecar = join(studioHome(), 'look-preset-luts', `${sha256}.cube`);
  try { return readFileSync(sidecar, 'utf8'); } catch { return null; }
}

/**
 * Lists available LUTs in the project (`looks/luts/*.cube`) and personal preset library sidecars.
 * @param {string} root
 */
function availableLuts(root) {
  /** @type {Array<{ id: string, sha256: string, name: string, source: 'project' | 'preset-library', path: string | null, basePath: string | null, strength: number, skin: number }>} */
  const list = [];
  const seenSha = new Set();
  const lutsDir = safePath(root, IMPORTED_LUTS);
  if (lutsDir && existsSync(lutsDir)) {
    /** @type {string[]} */
    let names = [];
    try { names = readdirSync(lutsDir).filter((n) => /\.cube$/i.test(n)).sort(); } catch { names = []; }
    for (const name of names) {
      const rel = `${IMPORTED_LUTS}/${name}`;
      const abs = safePath(root, rel);
      if (!abs) continue;
      let text;
      try {
        if (!statSync(abs).isFile()) continue;
        text = readFileSync(abs, 'utf8');
      } catch { continue; }
      const sha256 = sha256Of(text);
      seenSha.add(sha256);
      if (!isLutOriginal(rel, text, sha256)) continue;
      list.push({
        id: sha256.slice(0, 16),
        sha256,
        name,
        source: 'project',
        path: rel,
        basePath: rel,
        strength: 1,
        skin: 0,
      });
    }
  }
  for (const preset of readLookPresets()) {
    const sha = preset?.lut?.sha256;
    if (typeof sha !== 'string' || !SHA256_HEX.test(sha) || seenSha.has(sha)) continue;
    const text = readSidecarLut(sha);
    if (!text || isBakedLut(text) || sha256Of(text) !== sha) continue;
    seenSha.add(sha);
    list.push({
      id: sha.slice(0, 16),
      sha256: sha,
      name: typeof preset.lut.name === 'string' && preset.lut.name.trim() ? preset.lut.name.trim() : `${sha.slice(0, 16)}.cube`,
      source: 'preset-library',
      path: null,
      basePath: null,
      skin: preset.lut.skin ?? 0,
      strength: typeof preset.lut.strength === 'number' && Number.isFinite(preset.lut.strength) ? preset.lut.strength : 1,
    });
  }
  return list;
}

/**
 * Resolves an internal LUT id (16..64 hex prefix of SHA-256) to validated LUT text and canonical project path.
 * Never accepts arbitrary filesystem paths.
 * @param {string} root
 * @param {string} rawId
 * @returns {{ ok: true, sha256: string, name: string, text: string, basePath: string } | { ok: false, error: string }}
 */
function resolveLutById(root, rawId) {
  if (typeof rawId !== 'string' || !LUT_ID_RE.test(rawId)) return { ok: false, error: gradeZh.lutIdRequired };
  const prefix = rawId.toLowerCase();
  let mixed = false;
  /** @type {Map<string, { sha256: string, name: string, text: string, basePath: string }>} */
  const matches = new Map();

  // 1. Project looks/luts/*.cube
  const lutsDir = safePath(root, IMPORTED_LUTS);
  if (lutsDir && existsSync(lutsDir)) {
    /** @type {string[]} */
    let names = [];
    try { names = readdirSync(lutsDir).filter((n) => /\.cube$/i.test(n)).sort(); } catch { names = []; }
    for (const name of names) {
      const rel = `${IMPORTED_LUTS}/${name}`;
      const abs = safePath(root, rel);
      if (!abs) continue;
      let text;
      try {
        if (!statSync(abs).isFile()) continue;
        text = readFileSync(abs, 'utf8');
      } catch { continue; }
      const sha256 = sha256Of(text);
      if (!sha256.startsWith(prefix)) continue;
      if (!isLutOriginal(rel, text, sha256)) { mixed = true; continue; }
      const cleanName = stripLutHashSuffix(name);
      const basePath = lutProjectPath(cleanName, sha256);
      const previous = matches.get(sha256);
      if (previous && previous.basePath !== basePath) return { ok: false, error: gradeZh.duplicateSource };
      matches.set(sha256, { sha256, name: cleanName, text, basePath });
    }
  }

  if (mixed && !matches.size) return { ok: false, error: gradeZh.mixedLut };

  // 2. Personal look preset sidecars (if not found in project)
  if (matches.size === 0) {
    /** @type {Map<string, string>} */
    const presetNames = new Map();
    for (const p of readLookPresets()) {
      if (typeof p?.lut?.sha256 === 'string' && SHA256_HEX.test(p.lut.sha256) && typeof p.lut.name === 'string') {
        presetNames.set(p.lut.sha256, p.lut.name);
      }
    }
    const sidecarDir = join(studioHome(), 'look-preset-luts');
    if (existsSync(sidecarDir)) {
      /** @type {string[]} */
      let files = [];
      try { files = readdirSync(sidecarDir).filter((n) => /\.cube$/i.test(n)).sort(); } catch { files = []; }
      for (const file of files) {
        const stem = file.replace(/\.cube$/i, '').toLowerCase();
        if (!SHA256_HEX.test(stem) || !stem.startsWith(prefix)) continue;
        const text = readSidecarLut(stem);
        if (text == null) continue;
        const actualSha = sha256Of(text);
        if (actualSha !== stem) continue;
        if (isBakedLut(text)) return { ok: false, error: gradeZh.mixedLut };
        const name = stripLutHashSuffix(presetNames.get(stem) || `LUT-${stem.slice(0, 8)}.cube`);
        matches.set(stem, { sha256: stem, name, text, basePath: lutProjectPath(name, stem) });
      }
    }
  }

  if (matches.size === 0) {
    return { ok: false, error: gradeZh.unknownLut(rawId) };
  }
  if (matches.size > 1) {
    return { ok: false, error: gradeZh.ambiguousLut(rawId) };
  }
  const hit = [...matches.values()][0];
  const checked = validateCubeText(hit.text);
  if (!checked.ok) return { ok: false, error: checked.error };
  return { ok: true, ...hit };
}


/**
 * Reads recorded agent color provenance entries from `<root>/.openfilm/color-provenance.json`.
 * @param {string} root
 * @returns {Record<string, any>[]}
 */
function readProvenanceEntries(root) {
  const abs = safePath(root, PROVENANCE_REL);
  if (!abs || !existsSync(abs)) return [];
  try {
    const parsed = JSON.parse(readFileSync(abs, 'utf8'));
    const entries = Array.isArray(parsed) ? parsed : parsed?.entries;
    return Array.isArray(entries) ? entries.filter((e) => e && typeof e === 'object') : [];
  } catch {
    return [];
  }
}

/**
 * Selects target visual clips from a parsed film value.
 * @param {any} value
 * @param {{ clipId?: unknown, clipIds?: unknown }} sel
 * @param {{ requireExplicit?: boolean }} [opts]
 * @returns {{ ok: true, clips: any[], allVisual: any[] } | { ok: false, error: string }}
 */
function selectTargetClips(value, sel, { requireExplicit = false } = {}) {
  const allVisual = visualClipsOf(value);
  const allClips = (value?.tracks ?? []).flatMap((/** @type {any} */ t) => t?.clips ?? []);
  const byId = new Map(allClips.map((/** @type {any} */ c) => [c.id, c]));

  /** @type {string[]} */
  const ids = [];
  if (sel.clipIds !== undefined) {
    if (!Array.isArray(sel.clipIds) || sel.clipIds.length === 0 || !sel.clipIds.every((id) => typeof id === 'string' && id.trim().length > 0)) {
      return { ok: false, error: gradeZh.invalidClipIds };
    }
    for (const id of sel.clipIds) if (!ids.includes(id)) ids.push(id);
  }
  if (sel.clipId !== undefined) {
    if (typeof sel.clipId !== 'string' || !sel.clipId.trim()) {
      return { ok: false, error: gradeZh.invalidClipId };
    }
    if (!ids.includes(sel.clipId)) ids.push(sel.clipId);
  }

  if (ids.length === 0) {
    if (requireExplicit) return { ok: false, error: gradeZh.missingTargets };
    if (allVisual.length === 0) return { ok: false, error: gradeZh.noVisual };
    return { ok: true, clips: [allVisual[0]], allVisual };
  }

  /** @type {any[]} */
  const clips = [];
  for (const id of ids) {
    const clip = byId.get(id);
    if (!clip) return { ok: false, error: gradeZh.missingClip(id) };
    if (isAudioClip(clip)) return { ok: false, error: gradeZh.audioClip(id) };
    clips.push(clip);
  }
  return { ok: true, clips, allVisual };
}

/** @param {unknown} v */
const isFiniteNumber = (v) => typeof v === 'number' && Number.isFinite(v);

const HSL_FIELDS = new Set(['hue', 'saturation', 'lightness']);
const WHEEL_CHANNELS = new Set(['r', 'g', 'b', 'm']);

/**
 * Validates the structured `hsl` write (subset of the 8 color bands, each subset of hue/saturation/lightness in [-100, 100]).
 * @param {unknown} value
 * @returns {{ ok: true, value: Record<string, Record<string, number>> } | { ok: false, error: string }}
 */
function validateHslInput(value) {
  if (!isPlainObject(value)) return { ok: false, error: gradeZh.hslType };
  const colors = Object.keys(value);
  if (colors.length === 0) return { ok: false, error: gradeZh.hslEmpty };
  /** @type {Record<string, Record<string, number>>} */
  const out = {};
  for (const color of colors) {
    if (!/** @type {readonly string[]} */ (HSL_COLORS).includes(color)) {
      return { ok: false, error: gradeZh.hueName(color, HSL_COLORS.join(', ')) };
    }
    const band = value[color];
    if (!isPlainObject(band)) return { ok: false, error: gradeZh.hueType(color) };
    const fields = Object.keys(band);
    if (fields.length === 0) return { ok: false, error: gradeZh.hueEmpty(color) };
    /** @type {Record<string, number>} */
    const clean = {};
    for (const field of fields) {
      if (!HSL_FIELDS.has(field)) return { ok: false, error: gradeZh.hueField(color, field) };
      const v = band[field];
      if (!isFiniteNumber(v)) return { ok: false, error: gradeZh.hueNumber(color, field) };
      if (v < -100 || v > 100) {
        return { ok: false, error: gradeZh.hueRange(color, field, v) };
      }
      clean[field] = v;
    }
    out[color] = clean;
  }
  return { ok: true, value: out };
}

/**
 * Validates one curve's control points against the kernel's own spline contract (2+ [x,y] pairs, finite, x in [0,1],
 * ordered x, and OCIO's monotonic/periodic rules via validateCurve on both raw and 7-digit float32-rounded points).
 * @param {unknown} value
 * @param {string} kind
 * @param {'curves' | 'hueCurves'} family
 * @returns {{ ok: true, value: [number, number][] } | { ok: false, error: string }}
 */
function validateCurvePoints(value, kind, family) {
  if (!Array.isArray(value) || value.length < 2) {
    return { ok: false, error: gradeZh.curvePoints(family, kind) };
  }
  /** @type {[number, number][]} */
  const points = [];
  for (let i = 0; i < value.length; i++) {
    const p = value[i];
    if (!Array.isArray(p) || p.length !== 2 || !isFiniteNumber(p[0]) || !isFiniteNumber(p[1])) {
      return { ok: false, error: gradeZh.curvePoint(family, kind, i) };
    }
    if (p[0] < 0 || p[0] > 1) {
      return { ok: false, error: gradeZh.curveDomain(family, kind, i, p[0]) };
    }
    points.push([p[0], p[1]]);
  }
  const type = family === 'curves' ? 'rgb' : /** @type {Record<string, any>} */ (HUE_CURVE_SPLINE)[kind] ?? 'diagonal';
  const slopes = points.map(() => 0);
  try {
    validateCurve({ points, slopes }, type, kind);
    const rounded = points.map(([x, y]) => /** @type {[number, number]} */ ([Math.fround(Number(x.toPrecision(7))), Math.fround(Number(y.toPrecision(7)))]));
    validateCurve({ points: rounded, slopes }, type, kind);
  } catch (err) {
    return { ok: false, error: gradeZh.curveInvalid(family, kind, err instanceof Error ? err.message : String(err)) };
  }
  return { ok: true, value: points };
}

/**
 * Validates the structured `curves` / `hueCurves` writes (subset of kernel curve names, each curve validated).
 * @param {unknown} value
 * @param {'curves' | 'hueCurves'} family
 * @returns {{ ok: true, value: Record<string, [number, number][]> } | { ok: false, error: string }}
 */
function validateCurveFamilyInput(value, family) {
  const names = family === 'curves' ? RGB_CURVES : HUE_CURVES;
  if (!isPlainObject(value)) return { ok: false, error: gradeZh.curvesType(family, names.join('/')) };
  const keys = Object.keys(value);
  if (keys.length === 0) return { ok: false, error: gradeZh.curvesEmpty(family) };
  /** @type {Record<string, [number, number][]>} */
  const out = {};
  for (const key of keys) {
    if (!/** @type {readonly string[]} */ (names).includes(key)) {
      return { ok: false, error: gradeZh.curveName(family, key, names.join(', ')) };
    }
    const checked = validateCurvePoints(value[key], key, family);
    if (!checked.ok) return { ok: false, error: /** @type {any} */ (checked).error };
    out[key] = checked.value;
  }
  return { ok: true, value: out };
}

/**
 * Validates the structured `wheels` write (subset of zones/channels, each within ZONE_LIMIT; rejected rather than clamped).
 * @param {unknown} value
 * @returns {{ ok: true, value: Record<string, Record<string, number>> } | { ok: false, error: string }}
 */
function validateWheelsInput(value) {
  if (!isPlainObject(value)) return { ok: false, error: gradeZh.wheelsType };
  const zones = Object.keys(value);
  if (zones.length === 0) return { ok: false, error: gradeZh.wheelsEmpty };
  /** @type {Record<string, Record<string, number>>} */
  const out = {};
  for (const zone of zones) {
    if (!/** @type {readonly string[]} */ (ZONES).includes(zone)) {
      return { ok: false, error: gradeZh.wheelName(zone, ZONES.join(', ')) };
    }
    const wheel = value[zone];
    if (!isPlainObject(wheel)) return { ok: false, error: gradeZh.wheelType(zone) };
    const channels = Object.keys(wheel);
    if (channels.length === 0) return { ok: false, error: gradeZh.wheelEmpty(zone) };
    const [lo, hi] = /** @type {Record<string, readonly [number, number]>} */ (ZONE_LIMIT)[zone];
    /** @type {Record<string, number>} */
    const clean = {};
    for (const channel of channels) {
      if (!WHEEL_CHANNELS.has(channel)) {
        return { ok: false, error: gradeZh.wheelChannel(zone, channel) };
      }
      const v = wheel[channel];
      if (!isFiniteNumber(v)) return { ok: false, error: gradeZh.wheelNumber(zone, channel) };
      if (v < lo || v > hi) {
        return { ok: false, error: gradeZh.wheelRange(zone, channel, v, lo, hi) };
      }
      clean[channel] = v;
    }
    out[zone] = clean;
  }
  return { ok: true, value: out };
}

/** @typedef {{ id: string, cid: string | null, title: string, slug: string, grade: any }} LibraryFilter */

/**
 * The Basic page's filter menu: the library index's items that carry a grade (library/index.json and the Community catalog),
 * read from the library itself rather than a list kept here. @returns {LibraryFilter[]}
 */
function libraryFilters() {
  const index = /** @type {{ items?: any[] }} */ (libraryIndex());
  /** @type {LibraryFilter[]} */
  const out = [];
  for (const item of index?.items ?? []) {
    if (!item || typeof item.id !== 'string' || !item.grade) continue;
    const name = item.name;
    const title = name && typeof name === 'object' && typeof name.en === 'string' && name.en.trim()
      ? name.en.trim()
      : typeof name === 'string' && name.trim() ? name.trim() : item.id;
    out.push({ id: item.id, cid: typeof item.cid === 'string' ? item.cid : null, title, slug: filterSlug(item.id), grade: item.grade });
  }
  return out;
}

/**
 * Library filters for agent reads/writes. In Studio the catalog is already loaded; in a standalone CLI process the kept
 * Community catalog is read synchronously by refreshCommunity() when present (its background network refresh is not awaited).
 * @returns {LibraryFilter[]}
 */
function availableFiltersForAgent() {
  let filters = libraryFilters();
  if (filters.length > 0) return filters;
  const cache = libraryCache();
  const kept = existsSync(join(cache, 'community', 'v2', 'catalog.json')) || existsSync(join(cache, 'community', 'v1', 'catalog.json'));
  if (!kept) return filters;
  void refreshCommunity();
  filters = libraryFilters();
  return filters;
}

/**
 * The library filter a clip's chain wears, in the same shape as the Basic page's read (plus its library item id/title).
 * @param {string | null | undefined} style
 * @param {readonly LibraryFilter[]} filters
 */
function filterInfoOf(style, filters) {
  for (const url of partsOf(chainOf(style)).after) {
    const f = filterOfUrl(url);
    if (!f) continue;
    const item = filters.find((it) => it.slug === f.slug) ?? null;
    return { id: item?.id ?? null, title: item?.title ?? null, slug: f.slug, amount: f.amount, url };
  }
  return null;
}

/* ───────────── Shared ffmpeg frame extraction + measurement ───────────── */

/**
 * Runs ffmpeg to decode a single 320x180 RGB24 frame from `absSrc`.
 * @param {string} absSrc
 * @param {number | null} seekSec
 * @returns {Promise<{ ok: true, buffer: Buffer } | { ok: false, error: string }>}
 */
function decodeFrameRgb24(absSrc, seekSec) {
  const args = [
    '-hide_banner', '-loglevel', 'error',
    ...(seekSec !== null ? ['-ss', seekSec.toFixed(3)] : []),
    '-i', absSrc,
    '-frames:v', '1',
    '-vf', `scale=${MEASURE_WIDTH}:${MEASURE_HEIGHT}:flags=bicubic`,
    '-f', 'rawvideo',
    '-pix_fmt', 'rgb24',
    '-',
  ];
  return new Promise((done) => {
    execFile('ffmpeg', args, { encoding: 'buffer', maxBuffer: 32 << 20 }, (err, stdout, stderr) => {
      if (err) {
        const detail = Buffer.isBuffer(stderr) ? stderr.toString('utf8').trim() : String(stderr || err.message);
        done({ ok: false, error: detail || err.message });
        return;
      }
      const buf = Buffer.isBuffer(stdout) ? stdout : Buffer.from(stdout);
      if (buf.length < MEASURE_BYTES) {
        done({ ok: false, error: gradeZh.decodedSize(MEASURE_BYTES, buf.length) });
        return;
      }
      done({ ok: true, buffer: buf });
    });
  });
}

/* ───────────── Reference shot match layer (same contract as ColorMatchCard) ───────────── */

import { fixedLayers } from './src/lib/match-path.mjs';

/**
 * @param {string | null | undefined} style
 * @param {string} clipId
 * @param {(path: string) => string | null} readText
 */
function matchInfoOf(style, clipId, readText) {
  const layer = fixedLayers({ id: clipId, style }, readText)[0];
  if (!layer) return { applied: false, layer: null, cdl: null };
  const text = readText(layer);
  let cdl = null;
  if (text != null) {
    try {
      if (elementsOf(text).some((e) => e.name === 'match-cdl')) {
        const op = parseColorTransform(text, layer).find((o) => o.type === 'cdl');
        if (op?.type === 'cdl') {
          cdl = {
            slope: [...op.slope],
            offset: [...op.offset],
            power: [...op.power],
            saturation: op.saturation,
          };
        }
      }
    } catch { cdl = null; }
  }
  return { applied: true, layer, cdl };
}

/**
 * Shared measurement function used by both Studio's `/api/projects/:id/color-measure` route
 * and the `cut.color-measure` plugin action (human & agent read identical metrics).
 *
 * @param {string} root Project directory containing `film.html`.
 * @param {{ clipId?: string, sourceTime?: number }} [opts]
 * @returns {Promise<{ ok: true, data: Record<string, any> } | { ok: false, lines: string[] }>}
 */
export async function measureProjectClip(root, { clipId, sourceTime } = {}) {
  if (typeof root !== 'string' || !root.trim()) {
    return { ok: false, lines: [gradeZh.projectMissing] };
  }
  if (clipId !== undefined && (typeof clipId !== 'string' || !clipId.trim())) {
    return { ok: false, lines: [gradeZh.invalidClipId] };
  }
  if (sourceTime !== undefined && sourceTime !== null) {
    if (typeof sourceTime !== 'number' || !Number.isFinite(sourceTime) || sourceTime < 0) {
      return { ok: false, lines: [gradeZh.invalidTime] };
    }
  }

  const film = await readProjectFilm(root);
  if (!film.value) {
    return { ok: false, lines: [film.problems?.join('; ') || gradeZh.filmRead] };
  }
  const picked = selectTargetClips(film.value, { clipId });
  if (!picked.ok) return { ok: false, lines: [picked.error] };
  const clip = picked.clips[0];

  const srcRel = stripSrcQuery(clip.src);
  const absSrc = safePath(root, srcRel);
  if (!absSrc || !existsSync(absSrc) || !statSync(absSrc).isFile()) {
    return { ok: false, lines: [gradeZh.sourceMissing(clip.id, srcRel)] };
  }

  const still = isStillClip(clip);
  const srcStart = typeof clip.time?.[0] === 'number' && Number.isFinite(clip.time[0]) ? clip.time[0] : 0;
  const srcEnd = typeof clip.time?.[1] === 'number' && Number.isFinite(clip.time[1]) ? clip.time[1] : srcStart + 4;
  let srcTime = 0;
  if (!still) {
    if (sourceTime !== undefined && sourceTime !== null) {
      const maxTime = Math.max(srcStart, srcEnd - 0.04);
      srcTime = Math.min(maxTime, Math.max(srcStart, sourceTime));
    } else {
      srcTime = srcStart + Math.min(0.5, Math.max(0, (srcEnd - srcStart) / 2));
    }
  }

  const decoded = await decodeFrameRgb24(absSrc, still ? null : srcTime);
  if (!decoded.ok) {
    return { ok: false, lines: [gradeZh.decodeMissing(decoded.error)] };
  }

  const pixels = new Uint8Array(MEASURE_BYTES);
  pixels.set(decoded.buffer.subarray(0, MEASURE_BYTES));

  const readText = readTextAt(root);
  const chain = chainOf(clip.style);
  /** @type {string[]} */
  const lutSha256s = [];

  if (chain.length > 0) {
    /** @type {import('openfilm/color').ColorOp[]} */
    const ops = [];
    for (const p of chain) {
      const body = readText(p);
      if (body == null) {
        return { ok: false, lines: [gradeZh.transformMissing(p)] };
      }
      if (/\.cube$/i.test(p)) lutSha256s.push(sha256Of(body));
      try {
        ops.push(...parseColorTransform(body, p));
      } catch (err) {
        return { ok: false, lines: [gradeZh.transformParse(p, err instanceof Error ? err.message : String(err))] };
      }
    }
    const run = compile(ops);
    const out = [0, 0, 0];
    for (let i = 0; i < pixels.length; i += 3) {
      run(pixels[i] / 255, pixels[i + 1] / 255, pixels[i + 2] / 255, out);
      pixels[i] = clampByte(Math.round(out[0] * 255));
      pixels[i + 1] = clampByte(Math.round(out[1] * 255));
      pixels[i + 2] = clampByte(Math.round(out[2] * 255));
    }
  }

  const metrics = computeColorMetrics(pixels, MEASURE_WIDTH, MEASURE_HEIGHT, { channels: 3 });
  const data = {
    ...metrics,
    measurePoint: gradeZh.measurement,
    inputSpace: '8-bit RGB from ffmpeg decode',
    clipId: clip.id,
    sourceTime: +srcTime.toFixed(3),
    chain,
    lutSha256s,
    rulesVersion: COLOR_RULES_VERSION,
  };
  return { ok: true, data };
}

/* ───────────── Exported plugin actions ───────────── */

/**
 * `cut.color-get`: read structured color state, chain order, available LUT internal ids, provenance, and `stateRev`.
 * @param {Record<string, any>} input
 * @param {{ project?: string | null, cwd?: string }} context
 */
export async function colorGet(input = {}, context = {}) {
  const root = filmRoot(context);
  if (!root) return { ok: false, usage: true, lines: [gradeZh.projectRequired] };
  if (!isPlainObject(input)) return { ok: false, usage: true, lines: [gradeZh.inputType] };
  const badKeys = Object.keys(input).filter((k) => !ALLOWED_GET_KEYS.has(k));
  if (badKeys.length) return { ok: false, usage: true, lines: [gradeZh.invalidKeys(badKeys.join(', '))] };

  const film = await readProjectFilm(root);
  if (!film.value) return { ok: false, lines: [film.problems?.join('; ') || gradeZh.filmRead] };

  const picked = selectTargetClips(film.value, input);
  if (!picked.ok) return { ok: false, lines: [picked.error] };

  const readText = readTextAt(root);
  const filterLedger = await buildColorGetLedger(root, film.value, picked.clips);
  const stateRev = computeStateRev(film.rev, picked.clips, readText, filterLedger.entries);
  const luts = availableLuts(root);
  const libraryFilterList = availableFiltersForAgent();
  const availableFilters = libraryFilterList.map(({ id, cid, title, slug }) => ({ id, cid, title, slug }));
  const provenance = readProvenanceEntries(root).slice(0, 20);

  const clips = await Promise.all(picked.clips.map(async (clip) => {
    const worn = ownIn(chainOf(clip.style), clip.id);
    const ownPath = worn ?? ownLayer(clip.id);
    const ownText = worn ? readText(worn) : null;
    const curves = curvesOf(ownText);
    /* Keep color-get's three-point neutral RGB response. The editor uses just the endpoints. */
    for (const channel of RGB_CURVES) {
      const points = curves[channel];
      if (points.length === 2 && points[0][0] === 0 && points[0][1] === 0 && points[1][0] === 1 && points[1][1] === 1) points.splice(1, 0, [0.5, 0.5]);
    }
    const chain = chainOf(clip.style);
    const parts = partsOf(chain);
    const filter = filterInfoOf(clip.style, libraryFilterList);
    const lutPath = chain.findLast(isImportedLut) ?? null;
    const lutText = lutPath ? readText(lutPath) : null;
    const original = lutPath && await verifiedLutOriginal(lutPath, readText, clip, filterLedger.entries);
    const lut = original
      ? {
          path: lutPath,
          basePath: original.file,
          strength: original.strength / 100,
          skin: original.skin,
          sha256: lutText != null ? sha256Of(lutText) : null,
        }
      : null;
    return {
      clipId: clip.id,
      src: clip.src,
      kind: isStillClip(clip) ? 'still' : 'video',
      filters: filterLedger.byClip.get(clip.id) || [],
      ownLayer: ownPath,
      chain,
      parts,
      adjust: adjustOf(ownText),
      hsl: hslOf(ownText),
      curves,
      hueCurves: hueCurvesOf(ownText),
      wheels: wheelsOf(ownText),
      primaryWheels: primaryWheelsOf(ownText),
      match: matchInfoOf(clip.style, clip.id, readText),
      filter,
      lut,
      stateRev: computeStateRev(film.rev, [clip], readText, filterLedger.entries),
    };
  }));

  const first = clips[0];
  const outData = {
    clipId: first.clipId,
    clipIds: clips.map((c) => c.clipId),
    allClipIds: picked.allVisual.map((c) => c.id),
    filmRev: film.rev,
    stateRev,
    rulesVersion: COLOR_RULES_VERSION,
    clips,
    adjust: first.adjust,
    hsl: first.hsl,
    curves: first.curves,
    hueCurves: first.hueCurves,
    wheels: first.wheels,
    primaryWheels: first.primaryWheels,
    match: first.match,
    chain: first.chain,
    filter: first.filter,
    lut: first.lut,
    availableLuts: luts,
    availableFilters,
    provenance,
    ledger: {
      filters: first.filters,
      untrackedLayers: filterLedger.untrackedLayers,
      avoid: filterLedger.avoid,
      recentRemoved: filterLedger.recentRemoved,
      unreadEvents: filterLedger.unreadEvents,
      ackThroughSeq: filterLedger.ackThroughSeq,
      ...(filterLedger.baseline ? { baseline: filterLedger.baseline } : {}),
    },
  };

  return {
    ok: true,
    lines: [JSON.stringify(outData, null, 2)],
    data: outData,
  };
}

/** @param {Record<string, unknown>} data */
function presetResult(data) {
  return { ok: true, lines: [JSON.stringify(data)], data };
}

/** @param {Record<string, any>} input */
export function colorPresetList(input = {}) {
  if (!isPlainObject(input) || Object.keys(input).length) return { ok: false, lines: [gradeZh.listArgs] };
  const presets = [
    ...OFFICIAL_LOOKS.map(({ id, name, names, category }) => ({ id, name, names, category, official: true })),
    ...readLookPresets().map(({ id, name, names, category }) => ({ id, name, names, category, official: false })),
  ];
  return presetResult({ presets });
}

/** Capture one explicit clip, using the same layer and personal library as the inspector.
 * @param {Record<string, any>} input
 * @param {{ project?: string | null, cwd?: string }} context
 */
export async function colorPresetSave(input = {}, context = {}) {
  const root = filmRoot(context);
  if (!root) return { ok: false, lines: [gradeZh.projectRequired] };
  if (!isPlainObject(input) || Object.keys(input).some((k) => k !== 'clipId' && k !== 'name' && k !== 'clipTime')
      || typeof input.clipId !== 'string' || !input.clipId.trim()
      || typeof input.name !== 'string' || !input.name.trim() || Array.from(input.name).length > 40) {
    return { ok: false, usage: true, lines: [gradeZh.nameRequired] };
  }
  try {
    const film = await readProjectFilm(root);
    if (!film.value) return { ok: false, lines: [film.problems?.join('; ') || gradeZh.filmRead] };
    const picked = selectTargetClips(film.value, input, { requireExplicit: true });
    if (!picked.ok) return { ok: false, lines: [picked.error] };
    const clip = picked.clips[0];
    const chain = chainOf(clip.style);
    const read = readTextAt(root);
    const path = ownIn(chain, clip.id);
    const own = path ? read(path) : null;
    if (path && !own) return { ok: false, lines: [gradeZh.clipRead] };
    /** @type {Record<string, any>} */
    const preset = { name: input.name, ...lookLayerOf(own) };
    // A command has no editor playhead. A constant track needs no time hint.
    if (input.clipTime !== undefined && (!Number.isFinite(input.clipTime) || input.clipTime < 0)) {
      return { ok: false, usage: true, lines: [gradeZh.clipTime] };
    }
    const motion = readMotion(clip, film.value.keyframes);
    /** @param {'color-lut' | 'color-filter'} prop */
    const strengthAt = (prop) => {
      const keys = motion[prop];
      if (!keys?.length) return null;
      if (input.clipTime === undefined && keys.some(k => k.v !== keys[0].v)) {
        throw new Error(gradeZh.keyframedFilter);
      }
      return Number(valueAt(prop, keys, Math.round((input.clipTime ?? 0) * 1000) / 1000));
    };
    const worn = partsOf(chain).after.map(filterOfUrl).find((f) => f != null);
    if (worn) {
      const { items } = /** @type {{ items: Record<string, any>[] }} */ (libraryIndex());
      const item = items.find((i) => i.grade && filterSlug(i.id) === worn.slug);
      if (!item) return { ok: false, lines: [gradeZh.filterMissing(worn.slug)] };
      preset.filter = { id: item.id, title: item.name?.en ?? item.id, grade: item.grade };
      const keyed = strengthAt('color-filter');
      preset.filterAmount = keyed == null ? worn.amount : Math.round(keyed) / 100;
    }
    const lut = chain.findLast(isImportedLut);
    if (lut) {
      const original = await verifiedLutOriginal(lut, read, clip, readLocalLedgerSnapshot(root)?.entries);
      if (!original) return { ok: false, lines: [gradeZh.originalMissing] };
      const { file: base, strength, skin, text } = original;
      preset.lut = { name: stripLutHashSuffix(base.split('/').pop() || 'LUT.cube'), sha256: sha256Of(text), strength: (strengthAt('color-lut') ?? strength) / 100, skin, text };
    }
    // Match the inspector's inclusion flags, which also participate in duplicate detection.
    preset.includes = Object.fromEntries(
      ['adjust', 'curves', 'hueCurves', 'hsl', 'wheels', 'filter', 'lut'].map((k) => [k, Boolean(preset[k])]),
    );
    if (preset.primaryWheels) preset.includes.primaryWheels = true;
    const saved = await saveLookPreset({ preset });
    return presetResult({ preset: saved.preset, skippedDuplicate: Boolean(saved.skippedDuplicate) });
  } catch (err) {
    return { ok: false, lines: [err instanceof Error ? err.message : String(err)] };
  }
}

/** @param {Record<string, any>} input */
export function colorPresetDelete(input = {}) {
  if (!isPlainObject(input) || Object.keys(input).length !== 1 || !lookIdOk(input.presetId)) {
    return { ok: false, usage: true, lines: [gradeZh.presetRequired] };
  }
  const id = input.presetId;
  if (OFFICIAL_LOOKS.some((p) => p.id === id)) return { ok: false, lines: [gradeZh.officialDelete] };
  try {
    const { deleted } = deleteLookPreset(id);
    if (!deleted) return { ok: false, lines: [gradeZh.presetMissing(id)] };
    return presetResult({ deleted: true, presetId: id });
  } catch (err) {
    return { ok: false, lines: [err instanceof Error ? err.message : String(err)] };
  }
}

/**
 * `cut.color-set` — RETIRED for agents. It used to write the manual `looks/shot-<clipId>.ctf` ownLayer directly,
 * which bypassed the color ledger and left no timeline filter capsule (2026-12-25 incident). Every call is refused
 * before touching disk. AI-initiated color changes must go through `color-filter-apply`, which always creates a
 * ledger-backed `looks/fx-<id>.ctf` entry and a visible capsule. The person's inspector sliders in Studio still own
 * the manual layer.
 * @param {Record<string, any>} [_input]
 * @param {{ project?: string | null, cwd?: string }} [_context]
 */
export async function colorSet(_input = {}, _context = {}) {
  return {
    ok: false,
    lines: [
      gradeZh.retired,
      gradeZh.applyInstead,
      gradeZh.manageSteps,
      gradeZh.manualTools,
    ],
    data: { ok: false, code: 'color-set-retired', use: 'color-filter-apply' },
  };
}

/**
 * `cut.color-measure`: measures a clip's graded display-code metrics at a source timestamp.
 * Uses the exact same `measureProjectClip` helper as Studio's HTTP endpoint.
 * @param {Record<string, any>} input
 * @param {{ project?: string | null, cwd?: string }} context
 */
export async function colorMeasure(input = {}, context = {}) {
  const root = filmRoot(context);
  if (!root) return { ok: false, usage: true, lines: [gradeZh.projectRequired] };
  if (!isPlainObject(input)) return { ok: false, usage: true, lines: [gradeZh.inputType] };
  const badKeys = Object.keys(input).filter((k) => !ALLOWED_MEASURE_KEYS.has(k));
  if (badKeys.length) return { ok: false, usage: true, lines: [gradeZh.invalidKeys(badKeys.join(', '))] };
  if (input.clipId !== undefined && (typeof input.clipId !== 'string' || !input.clipId.trim())) {
    return { ok: false, usage: true, lines: [gradeZh.invalidClipId] };
  }
  if (input.sourceTime !== undefined && (typeof input.sourceTime !== 'number' || !Number.isFinite(input.sourceTime) || input.sourceTime < 0)) {
    return { ok: false, usage: true, lines: [gradeZh.invalidTime] };
  }

  const res = await measureProjectClip(root, { clipId: input.clipId, sourceTime: input.sourceTime });
  if (!res.ok) return res;
  const d = res.data;
  return {
    ok: true,
    lines: [JSON.stringify(d, null, 2)],
    data: d,
  };
}

/* ── Color filter ledger entries (`cut.color-filter-apply` + `color-get` ledger summary) ────────────────────────── */

const ALLOWED_FILTER_KEYS = new Set([
  'kind', 'baseRev', 'clipId', 'clipIds', 'allVisual', 'allClips', 'filterId', 'label', 'presetId', 'baseParams',
  'amount', 'enabled', 'direction', 'reason', 'replaceFilterIds', 'replacePureAi', 'styleBatch', 'groupScope',
  'lut', 'lutStrength', 'hsl', 'curves', 'hueCurves', 'wheels', ...ADJUST_KEYS,
]);

/** @param {string} root */
function readLocalLedgerSnapshot(root) {
  try {
    const p = join(root, '.openfilm/color-filters.json');
    if (!existsSync(p)) return null;
    const s = JSON.parse(readFileSync(p, 'utf8'));
    return s && typeof s === 'object' && s.entries ? projectSerialState(root, s) : null;
  } catch { return null; }
}

/** @param {string} root @param {string} rel */
function localLayerText(root, rel) {
  if (typeof rel !== 'string' || !/^looks\/(?:[^/\\]+\.ctf|luts\/[^/\\]+\.cube)$/.test(rel)) return null;
  const abs = safePath(root, rel);
  return abs && existsSync(abs) ? readFileSync(abs, 'utf8') : null;
}

/** @param {string} root @param {any} filmValue */
async function reconcileLocalColorLedger(root, filmValue) {
  // Drain offline pending events first (idempotent by eventId inside Rust sidecar, protected by cross-process lock)
  const dir = join(root, '.openfilm/pending-color-events');
  if (existsSync(dir)) {
    for (const name of readdirSync(dir).filter((n) => n.endsWith('.json')).sort()) {
      const p = join(dir, name);
      try {
        const ev = JSON.parse(readFileSync(p, 'utf8'));
        const r = await callLedger(root, { op: 'apply-event', event: ev });
        if (r.ok && existsSync(p)) unlinkSync(p);
      } catch { /* keep for next drain */ }
    }
  }
  const payload = buildReconcilePayloadFromFilm(filmValue, readLocalLedgerSnapshot(root), (/** @type {string} */ rel) => localLayerText(root, rel));
  return callLedger(root, { op: 'reconcile', ...payload });
}

/** @param {string} root */
async function studioProjectForRoot(root) {
  try {
    const folder = realpathSync(root);
    const st = await readState();
    const recent = Array.isArray(st?.recent) ? st.recent : [];
    let found = recent.find((p) => p && (p.path === folder || p.path === root));
    if (!found) {
      found = recent.find((p) => { try { return Boolean(p?.path) && realpathSync(p.path) === folder; } catch { return false; } });
    }
    if (!found?.id) return null;
    const studio = await running();
    return studio ? { studio, projectId: found.id } : null;
  } catch { return null; }
}

/** @param {Record<string, any>} e */
function compactPill(e) {
  return {
    filterId: e.filterId, layerPath: e.layerPath, label: e.label, origin: e.origin, presetId: e.presetId ?? null,
    amount: e.amount ?? 1, enabled: e.enabled !== false, locked: Boolean(e.locked), editedByPerson: Boolean(e.editedByPerson),
    groupScope: e.groupScope || 'clip', scopeClipIds: Array.isArray(e.scopeClipIds) ? e.scopeClipIds : [], reason: e.reason ?? null,
    baseParams: e.baseParams && typeof e.baseParams === 'object' && !Array.isArray(e.baseParams) ? e.baseParams : {},
  };
}

/** Bounded color ledger summary for `color-get`: reconciles first when there is ledger/fx activity; no file side effects otherwise. */
/** @param {string} root @param {any} filmValue @param {any[]} [targetClips] */
async function buildColorGetLedger(root, filmValue, targetClips = visualClipsOf(filmValue)) {
  const allVisual = visualClipsOf(filmValue);
  const targetChains = targetClips.map((c) => chainOf(c.style));
  const hasFxUrl = allVisual.some((c) => chainOf(c.style).some((u) => /(^|\/)fx-[^/]+\.ctf$/.test(u)));
  const hasLedgerFile = existsSync(join(root, '.openfilm/color-filters.json')) || existsSync(join(root, '.openfilm/color-events.jsonl'));
  const byClip = new Map();
  const knownLayers = new Set();

  if (!hasFxUrl && !hasLedgerFile) {
    return { byClip, entries: {}, untrackedLayers: computeUntrackedLayers(targetChains, new Set()), avoid: [], recentRemoved: [], unreadEvents: [], ackThroughSeq: 0, baseline: null };
  }

  let state = null;
  const stProj = await studioProjectForRoot(root);
  if (stProj) {
    try {
      const r = await post(stProj.studio, `/api/plugins/film/projects/${encodeURIComponent(stProj.projectId)}/color-filters`, { mode: 'reconcile-only' });
      if (r && r.ok === true && r.state) state = r.state;
    } catch { /* fall through to local reconcile (Rust sidecar locks cross-process) */ }
  }
  if (!state) {
    try {
      await reconcileLocalColorLedger(root, filmValue);
      const st = await callLedger(root, { op: 'get-state' });
      if (st.ok) state = st.state;
    } catch { /* snapshot fallback */ }
  }
  if (!state) state = readLocalLedgerSnapshot(root) || { entries: {} };
  const entries = state.entries || {};
  for (const e of Object.values(entries)) if (e?.layerPath) knownLayers.add(e.layerPath);
  for (const clip of allVisual) {
    byClip.set(clip.id, projectClipFilterEntries(clip.id, chainOf(clip.style), entries).map((/** @type {Record<string, any>} */ p) => compactPill({ ...p, baseParams: entries[p.filterId]?.baseParams })));
  }
  const avoid = (Array.isArray(state.avoid) ? state.avoid : []).slice(-8).map((/** @type {any} */ a) => ({ filterId: a.filterId, label: a.label, presetId: a.presetId ?? null, scopeClipId: a.scopeClipId ?? null }));
  const recentRemoved = (Array.isArray(state.avoid) ? state.avoid : []).slice(-5).map((/** @type {any} */ a) => ({ filterId: a.filterId, label: a.label, presetId: a.presetId ?? null, scopeClipId: a.scopeClipId ?? null, at: a.at }));

  let unreadEvents = /** @type {Array<Record<string, any>>} */ ([]), ackThroughSeq = Math.max(0, (state.nextSeq || 1) - 1), baseline = null;
  try {
    const u = await callLedger(root, { op: 'unread', agentId: agentName(), limit: 8 });
    if (u.ok) {
      ackThroughSeq = u.maxSeq ?? u.ackThroughSeq ?? ackThroughSeq;
      if (u.isNewAgent) baseline = u.line || null;
      else unreadEvents = (Array.isArray(u.events) ? u.events : []).slice(0, 8).map((e) => ({
        seq: e.seq, eventId: e.eventId, type: e.type, actor: e.actor, filterId: e.filterId, label: e.label, clipIds: e.clipIds,
        ...(e.at ? { at: e.at } : {}),
        ...(e.type === 'filter.params' ? {
          paramGroup: e.paramGroup, paramKey: e.paramKey, paramLabel: e.paramLabel,
          ...(e.from !== undefined ? { from: e.from } : {}), ...(e.to !== undefined ? { to: e.to } : {}),
          ...(e.fromPoints !== undefined ? { fromPoints: e.fromPoints } : {}), ...(e.toPoints !== undefined ? { toPoints: e.toPoints } : {}),
        } : {}),
      }));
    }
  } catch { /* sidecar best-effort */ }

  return { byClip, entries, untrackedLayers: computeUntrackedLayers(targetChains, knownLayers), avoid, recentRemoved, unreadEvents, ackThroughSeq, baseline };
}

/** @param {string[][]} chains @param {Set<string>} knownLayers */
function computeUntrackedLayers(chains, knownLayers) {
  const out = new Set();
  for (const ch of chains) {
    for (const u of ch) {
      if (!/\.ctf$/i.test(u)) continue;
      if (knownLayers.has(u)) continue;
      const base = u.split('/').pop() || '';
      if (/^(?:in-|out-|shot-|match-|filter-)/.test(base)) continue;
      if (/^looks\/fx-/.test(u)) continue; // an fx layer mid-reconcile: don't call unknown yet
      out.add(u);
    }
  }
  return [...out].slice(0, 20);
}

/** Validate explicit structured baseParams (adjust/curves/hsl/wheels/hueCurves), never clamping out-of-range numbers. */
/** @param {Record<string, any>} bp */
function validateFilterBaseParams(bp) {
  if (!isPlainObject(bp)) return { ok: false, error: gradeZh.baseType };
  const out = /** @type {Record<string, any>} */ ({});
  const allowed = new Set(['adjust', 'curves', 'hsl', 'wheels', 'hueCurves']);
  const bad = Object.keys(bp).filter((k) => !allowed.has(k));
  if (bad.length) return { ok: false, error: gradeZh.baseKeys + bad.join(', ') };
  if (bp.adjust !== undefined) {
    if (!isPlainObject(bp.adjust)) return { ok: false, error: gradeZh.adjustType };
    const adj = /** @type {Record<string, any>} */ ({});
    for (const [k, v] of Object.entries(bp.adjust)) {
      if (!ADJUST_KEYS.includes(/** @type {any} */ (k))) return { ok: false, error: gradeZh.unknownSlider(k) };
      if (typeof v !== 'number' || !Number.isFinite(v)) return { ok: false, error: gradeZh.sliderNumber(k) };
      const range = (/** @type {Record<string, { min: number, max: number }>} */ (ADJUST_RANGE))[k];
      if (v < range.min || v > range.max) return { ok: false, error: gradeZh.sliderRange(k, v, range.min, range.max) };
      adj[k] = v;
    }
    if (Object.keys(adj).length) out.adjust = adj;
  }
  if (bp.hsl !== undefined) {
    const c = validateHslInput(bp.hsl);
    if (!c.ok) return { ok: false, error: c.error };
    out.hsl = c.value;
  }
  if (bp.curves !== undefined) {
    const c = validateCurveFamilyInput(bp.curves, 'curves');
    if (!c.ok) return { ok: false, error: c.error };
    out.curves = c.value;
  }
  if (bp.hueCurves !== undefined) {
    const c = validateCurveFamilyInput(bp.hueCurves, 'hueCurves');
    if (!c.ok) return { ok: false, error: c.error };
    out.hueCurves = c.value;
  }
  if (bp.wheels !== undefined) {
    const c = validateWheelsInput(bp.wheels);
    if (!c.ok) return { ok: false, error: c.error };
    out.wheels = c.value;
  }
  return { ok: true, value: out };
}

/** @param {Array<Record<string, any> | null>} layers @returns {Record<string, any>} */
function mergeBaseParams(...layers) {
  const out = /** @type {Record<string, any>} */ ({});
  for (const l of layers) {
    if (!l || typeof l !== 'object') continue;
    for (const key of ['adjust', 'curves', 'hsl', 'wheels', 'primaryWheels', 'hueCurves']) {
      if (l[key] && typeof l[key] === 'object') out[key] = { ...(out[key] || {}), ...l[key] };
    }
  }
  return out;
}

/** @param {Record<string, any>} preset */
function presetLayerBaseParams(preset) {
  const inc = (/** @type {string} */ k) => preset.includes?.[k] !== false;
  const out = {};
  if (preset.adjust && inc('adjust')) {
    const keys = Array.isArray(preset.adjustKeys) && preset.adjustKeys.length ? preset.adjustKeys.filter((k) => k in preset.adjust) : Object.keys(preset.adjust);
    const adj = /** @type {Record<string, any>} */ ({});
    for (const k of keys) if (typeof preset.adjust[k] === 'number' && Number.isFinite(preset.adjust[k])) adj[k] = preset.adjust[k];
    if (Object.keys(adj).length) out.adjust = adj;
  }
  if (preset.curves && inc('curves')) out.curves = preset.curves;
  if (preset.hsl && inc('hsl')) out.hsl = preset.hsl;
  if (preset.hueCurves && inc('hueCurves')) out.hueCurves = preset.hueCurves;
  if (preset.wheels && inc('wheels')) out.wheels = preset.wheels;
  if (preset.primaryWheels && inc('primaryWheels')) out.primaryWheels = preset.primaryWheels;
  return out;
}

/** @param {string} root @param {Record<string, any> | null} preset @param {Record<string, any>} input */
function resolveFilterLuts(root, preset, input) {
  const extraFiles = /** @type {Array<{ path: string, text: string }>} */ ([]);
  const linkedAfterUrls = /** @type {string[]} */ ([]);
  const addLut = (/** @type {string} */ basePath, /** @type {string} */ baseText, /** @type {number} */ strength, skin = 0) => {
    // A saved preset can combine two percentages (e.g. 75% at half strength).
    const pct = Number((strength * 100).toFixed(6));
    const suffix = skin || !Number.isInteger(pct) ? `~${pct}-${skin}` : pct === 100 ? '' : `-k${pct}`;
    const targetPath = basePath.replace(/\.cube$/i, `${suffix}.cube`);
    const targetText = mixProtectedCubeText(baseText, pct, skin);
    if (!extraFiles.some(f => f.path === basePath)) extraFiles.push({ path: basePath, text: baseText });
    if (!linkedAfterUrls.includes(targetPath)) linkedAfterUrls.push(targetPath);
    if (!extraFiles.some((f) => f.path === targetPath)) extraFiles.push({ path: targetPath, text: targetText });
  };
  if (preset?.lut && preset.includes?.lut !== false) {
    const sha = preset.lut.sha256;
    if (typeof sha !== 'string' || !SHA256_HEX.test(sha)) return { ok: false, error: gradeZh.invalidLutHash };
    const lText = typeof preset.lut.text === 'string' ? preset.lut.text : readSidecarLut(sha);
    if (lText == null) return { ok: false, error: gradeZh.missingSidecar(sha.slice(0, 8)) };
    if (sha256Of(lText) !== sha) return { ok: false, error: gradeZh.wrongLutHash };
    if (isBakedLut(lText)) return { ok: false, error: gradeZh.presetMixed };
    const checked = validateCubeText(lText);
    if (!checked.ok) return { ok: false, error: checked.error };
    const cleanName = stripLutHashSuffix(String(preset.lut.name || `LUT-${sha.slice(0, 8)}.cube`));
    const s = input.lutStrength !== undefined ? input.lutStrength : (typeof preset.lut.strength === 'number' ? preset.lut.strength : 1);
    addLut(lutProjectPath(cleanName, sha), lText, s, preset.lut.skin ?? 0);
  }
  if (input.lutStrength !== undefined && input.lut === undefined && !linkedAfterUrls.length) {
    return { ok: false, error: gradeZh.originalRequired };
  }
  if (input.lut !== undefined) {
    const found = resolveLutById(root, input.lut);
    if (!found.ok) return { ok: false, error: found.error };
    addLut(found.basePath, found.text, input.lutStrength !== undefined ? input.lutStrength : 1);
  }
  return { ok: true, extraFiles, linkedAfterUrls };
}

/**
 * `cut.color-filter-apply`: applies/manages an independent AI color-filter entry (`looks/fx-<id>.ctf` + ledger record).
 * Runs through Studio's single-writer HTTP route when Studio is running; offline executes locally with CAS + Rust sidecar lock.
 */
export async function colorFilterApply(input = {}, context = {}) {
  const root = filmRoot(context);
  if (!root) return { ok: false, usage: true, lines: [gradeZh.projectRequired] };
  if (!isPlainObject(input)) return { ok: false, usage: true, lines: [gradeZh.inputType] };
  const badKeys = Object.keys(input).filter((k) => !ALLOWED_FILTER_KEYS.has(k));
  if (badKeys.length) return { ok: false, usage: true, lines: [gradeZh.unsupported + badKeys.join(', ')] };

  const kind = input.kind;
  if (!['add', 'remove', 'toggle', 'amount', 'restore', 'rename', 'replace-style', 'move'].includes(kind)) {
    return { ok: false, usage: true, lines: [gradeZh.kindRequired] };
  }
  if (typeof input.baseRev !== 'string' || !input.baseRev.trim()) {
    return { ok: false, lines: [gradeZh.revisionRequired] };
  }

  const film = await readProjectFilm(root);
  if (!film.value) return { ok: false, lines: [film.problems?.join('; ') || gradeZh.filmRead] };

  const snap = readLocalLedgerSnapshot(root) || { entries: {} };
  const allVisual = visualClipsOf(film.value);
  /** @type {string[]} */
  let checkIds = [];
  /** @type {string[]} */
  let targetIds = [];
  if (input.clipId !== undefined || input.clipIds !== undefined) {
    const picked = selectTargetClips(film.value, { clipId: input.clipId, clipIds: input.clipIds }, { requireExplicit: true });
    if (!picked.ok) return { ok: false, lines: [picked.error] };
    checkIds = picked.clips.map((c) => c.id);
    targetIds = [...checkIds];
  }
  if (kind === 'add' && input.allVisual === true) {
    checkIds = allVisual.map((c) => c.id);
    targetIds = [...checkIds];
  }
  if (kind === 'add' && !targetIds.length) {
    return { ok: false, lines: [gradeZh.addTargets] };
  }
  if (kind !== 'add' && (typeof input.filterId !== 'string' || !input.filterId.trim())) {
    return { ok: false, lines: [gradeZh.filterRequired(kind)] };
  }
  if (!checkIds.length || (kind !== 'add' && input.allClips === true)) {
    const entry = input.filterId ? snap.entries?.[input.filterId] : null;
    const scope = Array.isArray(entry?.scopeClipIds) ? entry.scopeClipIds.filter((/** @type {any} */ id) => allVisual.some((c) => c.id === id)) : [];
    checkIds = scope.length ? scope : allVisual.map((c) => c.id);
  }

  // A single clip's revision cannot protect a second independently edited layer.
  const checkClips = allVisual.filter((c) => checkIds.includes(c.id));
  const currentStateRev = computeStateRev(film.rev, checkClips, readTextAt(root), snap.entries);
  if (currentStateRev !== input.baseRev) {
    return {
      ok: false,
      lines: [gradeZh.conflict],
      data: { conflict: true, expectedBaseRev: input.baseRev, currentStateRev },
    };
  }

  /** @type {Record<string, any>} */
  const action = { kind };
  if (kind === 'add') {
    const amount = input.amount === undefined ? 1 : Number(input.amount);
    if (!Number.isFinite(amount) || amount <= 0 || amount > 1) return { ok: false, lines: [gradeZh.amountRange] };
    let preset = null;
    if (input.presetId !== undefined) {
      if (!lookIdOk(input.presetId)) return { ok: false, lines: [gradeZh.presetInvalid] };
      preset = OFFICIAL_LOOKS.find((p) => p.id === input.presetId) ?? readLookPresets().find((p) => p.id === input.presetId) ?? null;
      if (!preset) return { ok: false, lines: [gradeZh.presetNotFound(input.presetId)] };
    }
    if (input.lutStrength !== undefined) {
      if (typeof input.lutStrength !== 'number' || !Number.isFinite(input.lutStrength) || input.lutStrength < 0 || input.lutStrength > 1) {
        return { ok: false, lines: [gradeZh.strengthRange] };
      }
    }
    const luts = resolveFilterLuts(root, preset, input);
    if (!luts.ok) return { ok: false, lines: [luts.error] };

    const explicitAdj = /** @type {Record<string, any>} */ ({});
    for (const k of ADJUST_KEYS) {
      if (input[k] === undefined) continue;
      const v = input[k];
      const range = (/** @type {Record<string, { min: number, max: number }>} */ (ADJUST_RANGE))[k];
      if (typeof v !== 'number' || !Number.isFinite(v) || v < range.min || v > range.max) {
        return { ok: false, lines: [gradeZh.paramRange(k, range.min, range.max)] };
      }
      explicitAdj[k] = v;
    }
    let extraBp = /** @type {Record<string, any>} */ ({});
    if (input.baseParams !== undefined) {
      const v = validateFilterBaseParams(input.baseParams);
      if (!v.ok) return { ok: false, lines: [v.error] };
      extraBp = /** @type {Record<string, any>} */ (v.value);
    }
    let structuredBp = /** @type {Record<string, any>} */ ({});
    if (input.hsl !== undefined) { const c = validateHslInput(input.hsl); if (!c.ok) return { ok: false, lines: [c.error] }; structuredBp.hsl = c.value; }
    if (input.curves !== undefined) { const c = validateCurveFamilyInput(input.curves, 'curves'); if (!c.ok) return { ok: false, lines: [c.error] }; structuredBp.curves = c.value; }
    if (input.hueCurves !== undefined) { const c = validateCurveFamilyInput(input.hueCurves, 'hueCurves'); if (!c.ok) return { ok: false, lines: [c.error] }; structuredBp.hueCurves = c.value; }
    if (input.wheels !== undefined) { const c = validateWheelsInput(input.wheels); if (!c.ok) return { ok: false, lines: [c.error] }; structuredBp.wheels = c.value; }

    const baseParams = /** @type {Record<string, any>} */ (mergeBaseParams(preset ? presetLayerBaseParams(preset) : null, extraBp, structuredBp, Object.keys(explicitAdj).length ? { adjust: explicitAdj } : null));
    const stillIds = allVisual.filter((c) => targetIds.includes(c.id) && isStillClip(c)).map((c) => c.id);
    if (stillIds.length && baseParams.hueCurves && Object.keys(baseParams.hueCurves).length) {
      return { ok: false, lines: [gradeZh.stillHue(stillIds.join(', '))] };
    }
    const label = typeof input.label === 'string' && input.label.trim() ? input.label.trim().slice(0, 60) : (preset ? (typeof preset.name === 'string' && preset.name ? preset.name : String(preset.id)) : (input.presetId ? String(input.presetId) : gradeZh.aiLabel));
    Object.assign(action, {
      clipIds: targetIds, label, origin: 'agent', presetId: input.presetId ?? null, baseParams, amount,
      reason: typeof input.reason === 'string' ? input.reason.slice(0, 200) : null,
      linkedAfterUrls: luts.linkedAfterUrls, extraFiles: luts.extraFiles,
      replaceFilterIds: Array.isArray(input.replaceFilterIds) ? input.replaceFilterIds.filter((x) => typeof x === 'string') : undefined,
      replacePureAi: input.replacePureAi === true,
      groupScope: input.groupScope === 'film' ? 'film' : 'clip',
      styleBatch: typeof input.styleBatch === 'string' ? input.styleBatch.slice(0, 80) : undefined,
    });
  } else {
    action.filterId = input.filterId;
    if (kind === 'replace-style') action.presetId = input.presetId;
    if (kind === 'move') action.direction = input.direction;
    if (targetIds.length) { action.clipIds = targetIds; action.clipId = undefined; }
    if (input.allClips === true) action.allClips = true;
    if (kind === 'toggle') {
      if (typeof input.enabled !== 'boolean') return { ok: false, lines: [gradeZh.toggleRequired] };
      action.enabled = input.enabled;
    }
    if (kind === 'amount') {
      const amount = Number(input.amount);
      if (!Number.isFinite(amount) || amount <= 0 || amount > 1) return { ok: false, lines: [gradeZh.invalidAmount] };
      const read = readTextAt(root);
      const entry = snap.entries[input.filterId];
      for (const clip of checkClips) {
        const links = entry?.linkedAfterUrls ?? [];
        // A reconciled layer can survive the loss of both ledger files with no links or parameters.
        const orphan = !links.length && !Object.keys(entry?.baseParams ?? {}).length;
        const paths = orphan ? chainOf(clip.style).filter(legacyLutDigest) : links;
        for (const [i, path] of paths.entries()) {
          if (!isImportedLut(path)) continue;
          const original = await verifiedLutOriginal(path, read, clip, snap.entries);
          const source = entry?.lutSources?.[i] ?? path;
          if (!original || original.file !== lutParts(source).file || /~of-[a-f0-9]{16}~/i.test(source)) {
            return { ok: false, lines: [gradeZh.ambiguousOriginal] };
          }
        }
      }
      action.amount = amount;
    }
    if (kind === 'restore') {
      if (!targetIds.length) return { ok: false, lines: [gradeZh.restoreRequired] };
      action.clipIds = targetIds;
    }
    if (kind === 'rename') {
      if (typeof input.label !== 'string' || !input.label.trim()) return { ok: false, lines: [gradeZh.labelRequired] };
      action.label = input.label.trim().slice(0, 60);
    }
  }

  const agentId = agentName();
  const body = { actor: { type: 'agent', agentId }, agentId, action, baseRev: input.baseRev };
  let res = null;
  const stProj = await studioProjectForRoot(root);
  if (stProj) {
    try {
      res = await post(stProj.studio, `/api/plugins/film/projects/${encodeURIComponent(stProj.projectId)}/color-filters`, body);
    } catch { res = null; /* Studio went away mid-request: fall back to local CAS + Rust lock */ }
  }
  if (!res) res = await runColorFilterAction(root, body, 'cut.color-filter-apply');
  if (!res || res.ok !== true) {
    const errMsg = res?.error || gradeZh.applyFailed;
    return {
      ok: false,
      lines: [errMsg],
      data: { ok: false, error: errMsg, code: res?.code ?? null, conflict: Boolean(res?.statusCode === 409 || res?.code === 'conflict') },
    };
  }

  const afterFilm = await readProjectFilm(root);
  const afterClips = afterFilm.value ? (afterFilm.value.tracks || []).flatMap((t) => (t.clips || []).filter((c) => (res.affectedClipIds || []).includes(c.id) && !isAudioClip(c))) : [];
  const newStateRev = afterClips.length && afterFilm.rev ? computeStateRev(afterFilm.rev, afterClips, readTextAt(root), readLocalLedgerSnapshot(root)?.entries) : null;

  const outLines = [
    `${res.summaryLabel || '调色滤镜已更新'}（filterId=${res.filterId}${res.amount !== undefined && res.kind !== 'remove' ? `，强度 ${Math.round(res.amount * 100)}%` : ''}；片段 ${(res.affectedClipIds || []).join(', ')}）。`,
  ];
  if (res.kind === 'add') outLines.push(gradeZh.applied);
  if (res.superseded?.length) outLines.push(`已替换未手调的旧 AI 风格层：${res.superseded.map((/** @type {any} */ s) => `「${s.label}」`).join('、')}。`);
  if (res.preservedHandTuned?.length) outLines.push(`保留未动（已手调或人工来源）：${res.preservedHandTuned.map((/** @type {any} */ s) => `「${s.label}」`).join('、')}。`);
  if (res.kind === 'remove') outLines.push(gradeZh.detached((res.remainingClipIds || []).join(', ') || '无'));

  return {
    ok: true,
    lines: outLines,
    data: {
      ok: true, kind: res.kind, filterId: res.filterId, layerPath: res.layerPath, label: res.label, amount: res.amount,
      affectedClipIds: res.affectedClipIds, remainingClipIds: res.remainingClipIds || [],
      superseded: res.superseded || [], preservedHandTuned: res.preservedHandTuned || [],
      summaryLabel: res.summaryLabel, filmRev: res.filmRev, stateRev: newStateRev, ledgerOk: res.ledgerOk !== false,
    },
  };
}
