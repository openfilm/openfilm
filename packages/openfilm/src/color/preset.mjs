// @ts-check
/**
 * Structured look presets (`openfilm/look-preset`), strict validation, LUT strength mixing, and chain baking.
 *
 * Pure: no filesystem, no DOM, no third-party dependencies. Runs in Node and in browsers alike.
 */
import {
  ADJUST_KEYS, ADJUST_RANGE, HSL_COLORS, HUE_CURVES, RGB_CURVES, ZONES, ZONE_LIMIT,
  adjustOf, curvesOf, hslOf, hueCurvesOf, primaryWheelsOf, PRIMARY_ZONES, wheelsOf,
} from './adjust.mjs';
import { HUE_CURVE_SPLINE, isIdentityCurve, validateCurve } from './bspline.mjs';
import { IMPORTED_LUTS } from './chain.mjs';
import { extraLookIssues, extraLookLayerOf } from './extra.mjs';
import { parseColorTransform, parseCube } from './ctf.mjs';
import { bake, compile, cubeText } from './ops.mjs';

/** Non-neutral components of a clip's own layer for the save dialog, export and agent capture.
 * @param {string | null} text
 * @param {readonly string[]} [keys] Explicitly selected sliders may include neutral values.
 */
export function lookLayerOf(text, keys) {
  const values = adjustOf(text);
  const adjustKeys = keys ?? ADJUST_KEYS.filter((k) => values[k] !== 0);
  const adjust = Object.fromEntries(adjustKeys.map((k) => [k, values[/** @type {import('./adjust.mjs').AdjustKey} */ (k)]]));
  const rgb = curvesOf(text), hue = hueCurvesOf(text), gains = wheelsOf(text), bands = hslOf(text);
  const curves = Object.fromEntries(RGB_CURVES.filter((k) => !isIdentityCurve({ points: rgb[k], slopes: rgb[k].map(() => 0) }, 'rgb')).map((k) => [k, rgb[k]]));
  const hueCurves = Object.fromEntries(HUE_CURVES.filter((k) => !isIdentityCurve({ points: hue[k], slopes: hue[k].map(() => 0) }, HUE_CURVE_SPLINE[k])).map((k) => [k, hue[k]]));
  const wheels = Object.fromEntries(ZONES.filter((z) => Object.values(gains[z]).some((v) => v !== 1)).map((z) => [z, gains[z]]));
  const primary = primaryWheelsOf(text);
  const primaryWheels = Object.fromEntries(PRIMARY_ZONES.filter((z) => Object.values(primary[z]).some((v) => v !== 1)).map((z) => [z, primary[z]]));
  const hsl = bands && Object.fromEntries(HSL_COLORS.filter((c) => Object.values(bands[c]).some((v) => v !== 0)).map((c) => [c, bands[c]]));
  const extra = extraLookLayerOf(text);
  return {
    adjustKeys,
    ...(adjustKeys.length ? { adjust } : {}),
    ...(Object.keys(curves).length ? { curves } : {}),
    ...(Object.keys(hueCurves).length ? { hueCurves } : {}),
    ...(Object.keys(wheels).length ? { wheels } : {}),
    ...(Object.keys(primaryWheels).length ? { primaryWheels } : {}),
    ...(hsl && Object.keys(hsl).length ? { hsl } : {}),
    ...(extra ? { extra } : {}),
  };
}

export const LOOK_FORMAT = 'openfilm/look-preset';
export const LOOK_SCHEMA_VERSION = 1;
export const COLOR_RULES_VERSION = 'openfilm-color-rules/1';
export const MAX_LOOK_JSON_BYTES = 2 * 1024 * 1024;
export const MAX_PRESET_LUT_BYTES = 8 * 1024 * 1024;
export const LOOK_LICENSES = /** @type {readonly ['CC0-1.0', 'CC-BY-4.0', 'MIT']} */ (Object.freeze(['CC0-1.0', 'CC-BY-4.0', 'MIT']));

const ALLOWED_TOP_KEYS = new Set([
  'format', 'schemaVersion', 'version', 'kind', 'id', 'name', 'names', 'category', 'tags', 'favorite',
  'license', 'defaultAmount', 'inputSpace', 'includes', 'adjustKeys', 'adjust', 'curves', 'hueCurves',
  'hsl', 'wheels', 'primaryWheels', 'extra', 'filter', 'filterAmount', 'lut', 'by', 'createdAt', 'updatedAt',
]);
const ALLOWED_KINDS = new Set(['look', 'filter-grade', 'lut3d']);
const ALLOWED_INCLUDES = new Set(['adjust', 'curves', 'hueCurves', 'hsl', 'wheels', 'primaryWheels', 'extra', 'filter', 'lut']);
const ALLOWED_FILTER_GRADE_KEYS = new Set(['mix', 'sat', 'all', 'r', 'g', 'b']);
const ALLOWED_FILTER_KEYS = new Set(['id', 'title', 'grade']);
const ALLOWED_LUT_KEYS = new Set(['name', 'sha256', 'size', 'strength', 'skin', 'text']);
const ALLOWED_HSL_PROPS = new Set(['hue', 'saturation', 'lightness']);
const ALLOWED_WHEEL_PROPS = new Set(['r', 'g', 'b', 'm']);
const ADJUST_KEY_SET = new Set(ADJUST_KEYS);
const RGB_CURVE_SET = new Set(RGB_CURVES);
const HUE_CURVE_SET = new Set(HUE_CURVES);
const HSL_COLOR_SET = new Set(HSL_COLORS);
const ZONE_SET = new Set(ZONES);
const PRIMARY_ZONE_SET = new Set(PRIMARY_ZONES);
const LICENSE_SET = new Set(LOOK_LICENSES);
const LOCALE_KEY = /^[a-z]{2}(-[A-Za-z]{2})?$/;
const SHA256_HEX = /^[0-9a-f]{64}$/;

/**
 * Valid Y bounds per hue curve: `hueHue` stays near the 0..1 hue circle with wrap headroom (`[-0.5, 1.5]`),
 * while multiplier/gain curves (`hueSat`, `hueLum`, `lumSat`, `satSat`) allow `[0, 2.5]`.
 * @type {Record<string, { minY: number, maxY: number }>}
 */
const HUE_CURVE_BOUNDS = {
  hueHue: { minY: -0.5, maxY: 1.5 },
  hueSat: { minY: 0, maxY: 2.5 },
  hueLum: { minY: 0, maxY: 2.5 },
  lumSat: { minY: 0, maxY: 2.5 },
  satSat: { minY: 0, maxY: 2.5 },
};

/** @param {unknown} v @returns {v is Record<string, any>} */
function isPlainObject(v) {
  if (v === null || typeof v !== 'object' || Array.isArray(v)) return false;
  const proto = Object.getPrototypeOf(v);
  return proto === Object.prototype || proto === null;
}

/** @param {unknown} v */
function isFiniteNumber(v) {
  return typeof v === 'number' && Number.isFinite(v);
}

/**
 * Strips non-whitespace control characters, collapses whitespace, trims, and caps at 40 code points.
 * @param {unknown} raw
 * @returns {string}
 */
export function cleanLookName(raw) {
  if (raw == null) return '';
  const cleaned = String(raw)
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F]+/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned) return '';
  return Array.from(cleaned).slice(0, 40).join('').trim();
}

/**
 * Whether `id` is a safe ASCII look preset identifier (1..64 chars of `[A-Za-z0-9_-]`).
 * @param {unknown} id
 * @returns {boolean}
 */
export function lookIdOk(id) {
  return typeof id === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(id);
}

/**
 * Validates a structured library filter grade (`mix`, `sat`, `all`, `r`, `g`, `b`).
 * @param {unknown} grade
 * @returns {string[]}
 */
export function filterGradeIssues(grade) {
  if (!isPlainObject(grade)) return ['filter.grade must be a plain object'];
  /** @type {string[]} */
  const issues = [];
  let present = 0;
  for (const k of Object.keys(grade)) {
    if (!ALLOWED_FILTER_GRADE_KEYS.has(k)) {
      issues.push(`unknown filter.grade key '${k}'`);
      continue;
    }
    const v = grade[k];
    if (v === undefined) continue;
    present++;
    if (k === 'mix') {
      if (!Array.isArray(v) || v.length !== 12) {
        issues.push('filter.grade.mix must be an array of 12 finite numbers in [-4, 4]');
      } else {
        for (let i = 0; i < v.length; i++) {
          if (!isFiniteNumber(v[i]) || v[i] < -4 || v[i] > 4) {
            issues.push(`filter.grade.mix[${i}] must be a finite number in [-4, 4]`);
            break;
          }
        }
      }
    } else if (k === 'sat') {
      if (!isFiniteNumber(v) || v < 0 || v > 4) {
        issues.push('filter.grade.sat must be a finite number in [0, 4]');
      }
    } else {
      if (!Array.isArray(v) || v.length !== 17) {
        issues.push(`filter.grade.${k} must be an array of 17 finite numbers in [0, 1]`);
      } else {
        for (let i = 0; i < v.length; i++) {
          if (!isFiniteNumber(v[i]) || v[i] < 0 || v[i] > 1) {
            issues.push(`filter.grade.${k}[${i}] must be a finite number in [0, 1]`);
            break;
          }
        }
      }
    }
  }
  if (present === 0) issues.push('filter.grade must include at least one valid parameter');
  return issues;
}

/**
 * Validates an adjust slider map without clamping out-of-range values.
 * @param {unknown} obj
 * @param {{ allowEmpty?: boolean }} [opts]
 * @returns {string[]}
 */
export function adjustIssues(obj, { allowEmpty = false } = {}) {
  if (!isPlainObject(obj)) return ['adjust must be a plain object'];
  /** @type {string[]} */
  const issues = [];
  const keys = Object.keys(obj);
  if (!allowEmpty && keys.length === 0) issues.push('adjust must not be empty');
  for (const k of keys) {
    if (!ADJUST_KEY_SET.has(/** @type {any} */ (k))) {
      issues.push(`unknown adjust key '${k}'`);
      continue;
    }
    const v = obj[k];
    if (!isFiniteNumber(v)) {
      issues.push(`adjust.${k} must be a finite number`);
      continue;
    }
    const range = ADJUST_RANGE[/** @type {import('./adjust.mjs').AdjustKey} */ (k)];
    if (v < range.min || v > range.max) {
      issues.push(`adjust.${k} (${v}) is outside [${range.min}, ${range.max}]`);
    }
  }
  return issues;
}

/**
 * Validates curve control points: 2..32 `[x, y]` pairs, finite, `x` strictly increasing in `[0, 1]`, `y` in `[minY, maxY]`.
 * @param {unknown} pts
 * @param {{ minY?: number, maxY?: number }} [opts]
 * @returns {string[]}
 */
export function pointsIssues(pts, { minY = -0.5, maxY = 1.5 } = {}) {
  if (!Array.isArray(pts)) return ['curve points must be an array'];
  /** @type {string[]} */
  const issues = [];
  if (pts.length < 2 || pts.length > 32) {
    issues.push(`curve must have between 2 and 32 points (got ${pts.length})`);
    return issues;
  }
  let prevX = -Infinity;
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i];
    if (!Array.isArray(p) || p.length !== 2) {
      issues.push(`point[${i}] must be a [x, y] pair`);
      continue;
    }
    const [x, y] = p;
    if (!isFiniteNumber(x) || !isFiniteNumber(y)) {
      issues.push(`point[${i}] coordinates must be finite numbers`);
      continue;
    }
    if (x < 0 || x > 1) issues.push(`point[${i}].x (${x}) must be in [0, 1]`);
    if (i > 0 && x <= prevX) issues.push(`point[${i}].x (${x}) must be strictly greater than previous x (${prevX})`);
    if (y < minY || y > maxY) issues.push(`point[${i}].y (${y}) must be in [${minY}, ${maxY}]`);
    prevX = x;
  }
  return issues;
}

/**
 * Verifies every parsed `.cube` op contains only finite numbers.
 * @param {import('./ctf.mjs').ColorOp[]} ops
 * @returns {boolean}
 */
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
 * Validates and normalizes a look preset object without mutating the input.
 * Rejects unknown fields and out-of-range numbers rather than silently ignoring or clamping them.
 * @param {unknown} raw
 * @returns {{ ok: true, preset: Record<string, any> } | { ok: false, error: string }}
 */
export function validateLookPreset(raw) {
  /** @type {(error: string) => { ok: false, error: string }} */
  const fail = (error) => ({ ok: false, error });

  if (!isPlainObject(raw)) return fail('look preset must be a plain object');
  for (const k of Object.keys(raw)) {
    if (!ALLOWED_TOP_KEYS.has(k)) return fail(`unknown top-level field '${k}'`);
  }

  // format
  if (raw.format !== undefined && raw.format !== LOOK_FORMAT) {
    return fail(`invalid format '${String(raw.format)}': expected '${LOOK_FORMAT}'`);
  }

  // schemaVersion (or legacy alias `version`)
  if (raw.schemaVersion !== undefined && raw.version !== undefined && raw.schemaVersion !== raw.version) {
    return fail('schemaVersion and version disagree');
  }
  const rawVersion = raw.schemaVersion !== undefined ? raw.schemaVersion : raw.version;
  if (rawVersion !== undefined) {
    if (typeof rawVersion !== 'number' || !Number.isInteger(rawVersion)) {
      return fail('schemaVersion must be an integer');
    }
    if (rawVersion > LOOK_SCHEMA_VERSION) {
      return fail(`unsupported schemaVersion ${rawVersion}: preset is from a newer version (max supported ${LOOK_SCHEMA_VERSION})`);
    }
    if (rawVersion !== LOOK_SCHEMA_VERSION) {
      return fail(`unsupported schemaVersion ${rawVersion}: expected ${LOOK_SCHEMA_VERSION}`);
    }
  }

  // kind
  const kind = raw.kind === undefined ? 'look' : raw.kind;
  if (typeof kind !== 'string' || !ALLOWED_KINDS.has(kind)) {
    return fail(`invalid kind '${String(kind)}': expected 'look', 'filter-grade', or 'lut3d'`);
  }

  // id (optional)
  if (raw.id !== undefined && !lookIdOk(raw.id)) {
    return fail(`invalid id '${String(raw.id)}': must match /^[A-Za-z0-9_-]{1,64}$/`);
  }

  // name (required)
  if (typeof raw.name !== 'string') return fail('name must be a non-empty string');
  const name = cleanLookName(raw.name);
  if (!name) return fail('name must not be empty');

  // names (optional locale map)
  /** @type {Record<string, string> | undefined} */
  let names;
  if (raw.names !== undefined) {
    if (!isPlainObject(raw.names)) return fail('names must be a plain object');
    const entries = Object.entries(raw.names);
    if (entries.length > 8) return fail('names may have at most 8 language entries');
    names = {};
    for (const [lang, val] of entries) {
      if (!LOCALE_KEY.test(lang)) return fail(`invalid locale key '${lang}' in names`);
      if (typeof val !== 'string') return fail(`names.${lang} must be a string`);
      const cleaned = cleanLookName(val);
      if (!cleaned) return fail(`names.${lang} must not be empty`);
      names[lang] = cleaned;
    }
  }

  // category
  let category = 'custom';
  if (raw.category !== undefined) {
    if (typeof raw.category !== 'string') return fail('category must be a string');
    const cleaned = cleanLookName(raw.category);
    if (!cleaned || Array.from(cleaned).length > 24) {
      return fail('category must be a non-empty string of at most 24 characters');
    }
    category = cleaned;
  }

  // tags
  /** @type {string[]} */
  const tags = [];
  if (raw.tags !== undefined) {
    if (!Array.isArray(raw.tags)) return fail('tags must be an array');
    if (raw.tags.length > 12) return fail('tags may have at most 12 entries');
    const seen = new Set();
    for (let i = 0; i < raw.tags.length; i++) {
      const t = raw.tags[i];
      if (typeof t !== 'string') return fail(`tags[${i}] must be a string`);
      const cleaned = cleanLookName(t);
      if (!cleaned || Array.from(cleaned).length > 24) {
        return fail(`tags[${i}] must be a non-empty string of at most 24 characters`);
      }
      if (!seen.has(cleaned)) {
        seen.add(cleaned);
        tags.push(cleaned);
      }
    }
  }

  // favorite
  let favorite = false;
  if (raw.favorite !== undefined) {
    if (typeof raw.favorite !== 'boolean') return fail('favorite must be a boolean');
    favorite = raw.favorite;
  }

  // license
  let license = 'CC0-1.0';
  if (raw.license !== undefined) {
    if (typeof raw.license !== 'string' || !LICENSE_SET.has(/** @type {any} */ (raw.license))) {
      return fail(`invalid license '${String(raw.license)}': expected one of ${LOOK_LICENSES.join(', ')}`);
    }
    license = raw.license;
  }

  // defaultAmount
  let defaultAmount = 1;
  if (raw.defaultAmount !== undefined) {
    if (!isFiniteNumber(raw.defaultAmount) || raw.defaultAmount < 0 || raw.defaultAmount > 1) {
      return fail('defaultAmount must be a finite number in [0, 1]');
    }
    defaultAmount = raw.defaultAmount;
  }

  // inputSpace
  let inputSpace = 'rec709-sdr';
  if (raw.inputSpace !== undefined) {
    if (typeof raw.inputSpace !== 'string') return fail('inputSpace must be a string');
    const cleaned = cleanLookName(raw.inputSpace);
    if (!cleaned || Array.from(cleaned).length > 40) {
      return fail('inputSpace must be a non-empty string of at most 40 characters');
    }
    inputSpace = cleaned;
  }

  // optional metadata strings
  /** @type {Record<string, string>} */
  const meta = {};
  for (const field of ['by', 'createdAt', 'updatedAt']) {
    if (raw[field] !== undefined) {
      if (typeof raw[field] !== 'string' || Array.from(raw[field]).length > 80) {
        return fail(`${field} must be a string of at most 80 characters`);
      }
      meta[field] = raw[field];
    }
  }

  // includes
  /** @type {Record<string, boolean>} */
  const includes = {};
  if (raw.includes !== undefined) {
    if (!isPlainObject(raw.includes)) return fail('includes must be a plain object');
    for (const [k, v] of Object.entries(raw.includes)) {
      if (!ALLOWED_INCLUDES.has(k)) return fail(`unknown includes key '${k}'`);
      if (typeof v !== 'boolean') return fail(`includes.${k} must be a boolean`);
      includes[k] = v;
    }
  }

  // adjustKeys
  /** @type {string[]} */
  const adjustKeys = [];
  if (raw.adjustKeys !== undefined) {
    if (!Array.isArray(raw.adjustKeys)) return fail('adjustKeys must be an array');
    if (raw.adjustKeys.length > ADJUST_KEYS.length) return fail(`adjustKeys may have at most ${ADJUST_KEYS.length} entries`);
    const seen = new Set();
    for (let i = 0; i < raw.adjustKeys.length; i++) {
      const k = raw.adjustKeys[i];
      if (typeof k !== 'string' || !ADJUST_KEY_SET.has(/** @type {any} */ (k))) {
        return fail(`invalid adjustKeys[${i}] '${String(k)}'`);
      }
      if (seen.has(k)) return fail(`duplicate adjustKeys entry '${k}'`);
      seen.add(k);
      adjustKeys.push(k);
    }
  }

  // adjust
  /** @type {Record<string, number> | undefined} */
  let adjust;
  if (raw.adjust !== undefined) {
    const errs = adjustIssues(raw.adjust, { allowEmpty: false });
    if (errs.length) return fail(errs[0]);
    adjust = { ...raw.adjust };
  }

  // curves
  /** @type {Record<string, [number, number][]> | undefined} */
  let curves;
  if (raw.curves !== undefined) {
    if (!isPlainObject(raw.curves)) return fail('curves must be a plain object');
    const entries = Object.entries(raw.curves);
    if (entries.length === 0) return fail('curves must not be empty');
    curves = {};
    for (const [k, pts] of entries) {
      if (!RGB_CURVE_SET.has(/** @type {any} */ (k))) return fail(`unknown curves key '${k}'`);
      const errs = pointsIssues(pts, { minY: -0.5, maxY: 1.5 });
      if (errs.length) return fail(`curves.${k}: ${errs[0]}`);
      const copy = pts.map((/** @type {[number, number]} */ [x, y]) => /** @type {[number, number]} */ ([x, y]));
      try {
        validateCurve({ points: copy, slopes: copy.map(() => 0) }, 'rgb', k);
      } catch (e) {
        return fail(`curves.${k}: ${e instanceof Error ? e.message : String(e)}`);
      }
      curves[k] = copy;
    }
  }

  // hueCurves
  /** @type {Record<string, [number, number][]> | undefined} */
  let hueCurves;
  if (raw.hueCurves !== undefined) {
    if (!isPlainObject(raw.hueCurves)) return fail('hueCurves must be a plain object');
    const entries = Object.entries(raw.hueCurves);
    if (entries.length === 0) return fail('hueCurves must not be empty');
    hueCurves = {};
    for (const [k, pts] of entries) {
      if (!HUE_CURVE_SET.has(/** @type {any} */ (k))) return fail(`unknown hueCurves key '${k}'`);
      const errs = pointsIssues(pts, HUE_CURVE_BOUNDS[k]);
      if (errs.length) return fail(`hueCurves.${k}: ${errs[0]}`);
      const copy = pts.map((/** @type {[number, number]} */ [x, y]) => /** @type {[number, number]} */ ([x, y]));
      try {
        validateCurve({ points: copy, slopes: copy.map(() => 0) }, HUE_CURVE_SPLINE[k], k);
      } catch (e) {
        return fail(`hueCurves.${k}: ${e instanceof Error ? e.message : String(e)}`);
      }
      hueCurves[k] = copy;
    }
  }

  // extra manual operations (optional, backwards compatible)
  let extra;
  if (raw.extra !== undefined) {
    const errs = extraLookIssues(raw.extra);
    if (errs.length) return fail(`extra: ${errs[0]}`);
    extra = raw.extra;
  }

  // hsl
  /** @type {Record<string, Record<string, number>> | undefined} */
  let hsl;
  if (raw.hsl !== undefined) {
    if (!isPlainObject(raw.hsl)) return fail('hsl must be a plain object');
    const entries = Object.entries(raw.hsl);
    if (entries.length === 0) return fail('hsl must not be empty');
    hsl = {};
    for (const [color, band] of entries) {
      if (!HSL_COLOR_SET.has(/** @type {any} */ (color))) return fail(`unknown hsl color '${color}'`);
      if (!isPlainObject(band)) return fail(`hsl.${color} must be a plain object`);
      const bandEntries = Object.entries(band);
      if (bandEntries.length === 0) return fail(`hsl.${color} must not be empty`);
      /** @type {Record<string, number>} */
      const copy = {};
      for (const [prop, val] of bandEntries) {
        if (!ALLOWED_HSL_PROPS.has(prop)) return fail(`unknown hsl.${color} key '${prop}'`);
        if (!isFiniteNumber(val) || val < -100 || val > 100) {
          return fail(`hsl.${color}.${prop} must be a finite number in [-100, 100]`);
        }
        copy[prop] = val;
      }
      hsl[color] = copy;
    }
  }

  // Log presets historically filled missing channels with unity. A primary patch leaves them untouched.
  /** @type {Record<string, Record<string, Record<string, number>>>} */
  const wheelSets = {};
  for (const key of ['wheels', 'primaryWheels']) {
    const group = raw[key];
    if (group === undefined) continue;
    if (!isPlainObject(group)) return fail(`${key} must be a plain object`);
    const entries = Object.entries(group);
    if (entries.length === 0) return fail(`${key} must not be empty`);
    const primary = key === 'primaryWheels';
    /** @type {ReadonlySet<string>} */
    const zones = primary ? PRIMARY_ZONE_SET : ZONE_SET;
    wheelSets[key] = {};
    for (const [zone, w] of entries) {
      if (!zones.has(zone)) return fail(`unknown ${key} zone '${zone}'`);
      if (!isPlainObject(w)) return fail(`${key}.${zone} must be a plain object`);
      const wEntries = Object.entries(w);
      if (wEntries.length === 0) return fail(`${key}.${zone} must not be empty`);
      const [lo, hi] = primary ? [0.01, 1.99] : ZONE_LIMIT[/** @type {import('./adjust.mjs').Zone} */ (zone)];
      /** @type {Record<string, number>} */
      const copy = primary ? {} : { r: 1, g: 1, b: 1, m: 1 };
      for (const [prop, val] of wEntries) {
        if (!ALLOWED_WHEEL_PROPS.has(prop)) return fail(`unknown ${key}.${zone} key '${prop}'`);
        if (!isFiniteNumber(val) || val < lo || val > hi) {
          return fail(`${key}.${zone}.${prop} (${val}) must be a finite number in [${lo}, ${hi}]`);
        }
        copy[prop] = val;
      }
      wheelSets[key][zone] = copy;
    }
  }
  const { wheels, primaryWheels } = wheelSets;

  // filter
  /** @type {{ id: string, title: string, grade: Record<string, any> } | undefined} */
  let filter;
  if (raw.filter !== undefined) {
    if (!isPlainObject(raw.filter)) return fail('filter must be a plain object');
    for (const k of Object.keys(raw.filter)) {
      if (!ALLOWED_FILTER_KEYS.has(k)) return fail(`unknown filter key '${k}'`);
    }
    if (typeof raw.filter.id !== 'string' || !raw.filter.id.trim() || Array.from(raw.filter.id).length > 120) {
      return fail('filter.id must be a non-empty string of at most 120 characters');
    }
    const fId = raw.filter.id.trim();
    let fTitle = fId;
    if (raw.filter.title !== undefined) {
      if (typeof raw.filter.title !== 'string' || Array.from(raw.filter.title).length > 120) {
        return fail('filter.title must be a string of at most 120 characters');
      }
      fTitle = raw.filter.title.trim() || fId;
    }
    const gradeErrs = filterGradeIssues(raw.filter.grade);
    if (gradeErrs.length) return fail(gradeErrs[0]);
    /** @type {Record<string, any>} */
    const gradeCopy = {};
    for (const [k, v] of Object.entries(raw.filter.grade)) {
      if (v !== undefined) gradeCopy[k] = Array.isArray(v) ? [...v] : v;
    }
    filter = { id: fId, title: fTitle, grade: gradeCopy };
  }

  // filterAmount
  /** @type {number | undefined} */
  let filterAmount;
  if (raw.filterAmount !== undefined) {
    if (!isFiniteNumber(raw.filterAmount) || raw.filterAmount < 0 || raw.filterAmount > 1) {
      return fail('filterAmount must be a finite number in [0, 1]');
    }
    filterAmount = raw.filterAmount;
  }

  // lut
  /** @type {{ name: string, sha256: string, strength: number, skin?: number, size?: number, text?: string } | undefined} */
  let lut;
  if (raw.lut !== undefined) {
    if (!isPlainObject(raw.lut)) return fail('lut must be a plain object');
    for (const k of Object.keys(raw.lut)) {
      if (!ALLOWED_LUT_KEYS.has(k)) return fail(`unknown lut key '${k}'`);
    }
    if (typeof raw.lut.name !== 'string' || !raw.lut.name.trim() || Array.from(raw.lut.name).length > 120) {
      return fail('lut.name must be a non-empty string of at most 120 characters');
    }
    if (typeof raw.lut.sha256 !== 'string' || !SHA256_HEX.test(raw.lut.sha256)) {
      return fail('lut.sha256 must be a 64-character lowercase hex SHA-256 digest');
    }
    /** @type {number | undefined} */
    let size;
    if (raw.lut.size !== undefined) {
      if (typeof raw.lut.size !== 'number' || !Number.isInteger(raw.lut.size) || raw.lut.size < 2 || raw.lut.size > 65) {
        return fail('lut.size must be an integer in [2, 65]');
      }
      size = raw.lut.size;
    }
    let strength = 1;
    if (raw.lut.strength !== undefined) {
      if (!isFiniteNumber(raw.lut.strength) || raw.lut.strength < 0 || raw.lut.strength > 1) {
        return fail('lut.strength must be a finite number in [0, 1]');
      }
      strength = raw.lut.strength;
    }
    /** @type {string | undefined} */
    let text;
    if (raw.lut.text !== undefined) {
      if (typeof raw.lut.text !== 'string') return fail('lut.text must be a string');
      const byteLen = new TextEncoder().encode(raw.lut.text).byteLength;
      if (byteLen > MAX_PRESET_LUT_BYTES) {
        return fail(`lut.text exceeds MAX_PRESET_LUT_BYTES (${byteLen} > ${MAX_PRESET_LUT_BYTES})`);
      }
      let ops;
      try {
        ops = parseCube(raw.lut.text);
      } catch (err) {
        return fail(`lut.text is not valid .cube: ${err instanceof Error ? err.message : String(err)}`);
      }
      if (!opsAreFinite(ops)) return fail('lut.text contains non-finite numbers (NaN or Infinity)');
      text = raw.lut.text;
    }
    lut = { name: raw.lut.name.trim(), sha256: raw.lut.sha256, strength };
    if (raw.lut.skin !== undefined) {
      if (!isFiniteNumber(raw.lut.skin) || raw.lut.skin < 0 || raw.lut.skin > 100) return fail('lut.skin must be a finite number in [0, 100]');
      lut.skin = raw.lut.skin;
    }
    if (size !== undefined) lut.size = size;
    if (text !== undefined) lut.text = text;
  }

  // kind & content requirements
  if (kind === 'filter-grade' && !filter) return fail("kind 'filter-grade' requires a valid filter");
  if (kind === 'lut3d' && !lut) return fail("kind 'lut3d' requires a valid lut");
  if (kind === 'look' && !adjust && !curves && !hueCurves && !hsl && !wheels && !primaryWheels && !extra && !filter && !lut) {
    return fail("kind 'look' requires at least one grade component (adjust, curves, hueCurves, hsl, wheels, primaryWheels, filter, or lut)");
  }

  /** @type {Record<string, any>} */
  const preset = {
    format: LOOK_FORMAT,
    schemaVersion: LOOK_SCHEMA_VERSION,
    kind,
  };
  if (raw.id !== undefined) preset.id = raw.id;
  preset.name = name;
  if (names) preset.names = names;
  preset.category = category;
  preset.tags = tags;
  preset.favorite = favorite;
  preset.license = license;
  preset.defaultAmount = defaultAmount;
  preset.inputSpace = inputSpace;
  preset.includes = includes;
  preset.adjustKeys = adjustKeys;
  if (adjust) preset.adjust = adjust;
  if (curves) preset.curves = curves;
  if (hueCurves) preset.hueCurves = hueCurves;
  if (hsl) preset.hsl = hsl;
  if (extra) preset.extra = extra;
  if (wheels) preset.wheels = wheels;
  if (primaryWheels) preset.primaryWheels = primaryWheels;
  if (filter) preset.filter = filter;
  if (filterAmount !== undefined) preset.filterAmount = filterAmount;
  if (lut) preset.lut = lut;
  if (meta.by !== undefined) preset.by = meta.by;
  if (meta.createdAt !== undefined) preset.createdAt = meta.createdAt;
  if (meta.updatedAt !== undefined) preset.updatedAt = meta.updatedAt;

  return { ok: true, preset };
}

/**
 * Returns a deep clone of `preset` suitable for sharing/export (local-only `favorite` and `updatedAt` stripped;
 * embedded `lut.text` preserved for self-contained sharing).
 * @param {Record<string, any>} preset
 * @returns {Record<string, any>}
 */
export function lookPresetForExport(preset) {
  const copy = structuredClone(preset);
  copy.favorite = undefined;
  delete copy.favorite;
  copy.updatedAt = undefined;
  delete copy.updatedAt;
  return copy;
}

/**
 * Validates, normalizes, and serializes a look preset to formatted JSON with a trailing newline.
 * @param {unknown} preset
 * @returns {string}
 */
export function lookPresetFileText(preset) {
  const checked = validateLookPreset(preset);
  if (!checked.ok) throw new Error(`Invalid look preset: ${checked.error}`);
  return `${JSON.stringify(lookPresetForExport(checked.preset), null, 2)}\n`;
}

/**
 * Computes the lowercase 64-character hex SHA-256 digest of UTF-8 `text`.
 * @param {string} text
 * @returns {Promise<string>}
 */
export async function sha256Hex(text) {
  if (!globalThis.crypto?.subtle) {
    throw new Error('sha256Hex: Web Crypto subtle.digest is not available in this environment');
  }
  const digest = await globalThis.crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}

/**
 * Verifies that `text` matches the expected 64-character hex SHA-256 digest.
 * @param {string} text
 * @param {string} sha256
 * @returns {Promise<boolean>}
 */
export async function verifyLutHash(text, sha256) {
  if (typeof text !== 'string' || typeof sha256 !== 'string' || !/^[0-9a-f]{64}$/i.test(sha256)) return false;
  return (await sha256Hex(text)) === sha256.toLowerCase();
}

/**
 * Generates an identity 3D `.cube` LUT in exact `bake` / `cubeText` order (red fastest).
 * @param {number} [size]
 * @param {string} [title]
 * @returns {string}
 */
export function identityCubeText(size = 33, title = 'OpenFilm identity') {
  return cubeText(bake([], { size }), title);
}

/* A capsule can prefix the mix with its content digest. Earlier Cut projects used -k50 for 50% without protection. */
const WORN_AT = /(?:(?:~of-[a-f0-9]{16})?~(\d{1,3}(?:\.\d+)?)-(\d{1,3})|-k(\d{1,3}))(?=\.cube$)/i;
/** The imported file and its strength and skin protection, both percentages. @param {string} path */
export function lutParts(path) {
  const m = WORN_AT.exec(path);
  return m ? { file: path.replace(WORN_AT, ''), strength: Math.min(100, Number(m[1] ?? m[3])), skin: Math.min(100, Number(m[2] ?? 0)) } : { file: path, strength: 100, skin: 0 };
}

/** @param {number} x @param {number} from @param {number} to */
const ramp = (x, from, to) => { const k = Math.min(1, Math.max(0, (x - from) / (to - from))); return k * k * (3 - 2 * k); };
/** How much a color is skin's (0–1): its hue between red and yellow, neither gray nor vivid, not in the dark.
 * @param {number} r @param {number} g @param {number} b */
export function skinOf(r, g, b) {
  const max = Math.max(r, g, b), min = Math.min(r, g, b), d = max - min;
  if (!(d > 0) || max !== r) return 0;
  const hue = 60 * ((g - b) / d), sat = d / max;
  return ramp(hue, -8, 8) * (1 - ramp(hue, 38, 54)) * ramp(sat, 0.05, 0.16) * (1 - ramp(sat, 0.68, 0.9)) * ramp(max, 0.08, 0.24);
}

/**
 * An imported LUT worked out on the points of a file made from it: what it makes of each, and how much each is skin's.
 * On its own points, where one mixed with the plain picture is exact; on more of them for skin, whose bounds are not on
 * them. The last one is kept: a drag of its strength only mixes them again.
 * @typedef {{ text: string, size: number, to: Float32Array, skin: Float32Array }} LutPoints */
/** @type {LutPoints | null} */
let lastPoints = null;
/** @param {string} text @param {boolean} forSkin @returns {LutPoints} */
function lutPoints(text, forSkin) {
  const own = Number(/^\s*LUT_3D_SIZE\s+(\d+)/im.exec(text)?.[1] ?? 33);
  const size = Math.min(33, forSkin ? 33 : own);
  if (lastPoints?.text === text && lastPoints.size === size) return lastPoints;
  const run = compile(parseCube(text));
  const to = new Float32Array(size ** 3 * 3), skin = new Float32Array(size ** 3);
  const out = [0, 0, 0];
  let n = 0;
  for (let b = 0; b < size; b++) for (let g = 0; g < size; g++) for (let r = 0; r < size; r++, n++) {
    const at = [r / (size - 1), g / (size - 1), b / (size - 1)];
    run(at[0], at[1], at[2], out);
    to.set(out, n * 3);
    skin[n] = skinOf(at[0], at[1], at[2]);
  }
  return (lastPoints = { text, size, to, skin });
}

/** Mix the imported LUT once, protecting skin. Both settings are percentages.
 * @param {string} text @param {number} strength @param {number} skin
 */
export function mixProtectedCubeText(text, strength, skin) {
  if (!Number.isFinite(strength) || strength < 0 || strength > 100) throw new Error('LUT strength must be in [0, 100]');
  if (!Number.isFinite(skin) || skin < 0 || skin > 100) throw new Error('LUT skin protection must be in [0, 100]');
  if (strength === 100 && skin === 0) return text;
  const { size, to, skin: skinned } = lutPoints(text, skin > 0);
  const values = new Float32Array(to.length);
  let n = 0;
  for (let b = 0; b < size; b++) for (let g = 0; g < size; g++) for (let r = 0; r < size; r++, n++) {
    const amount = (strength / 100) * (1 - (skin / 100) * skinned[n]);
    const at = [r / (size - 1), g / (size - 1), b / (size - 1)];
    for (let c = 0; c < 3; c++) values[n * 3 + c] = at[c] + (to[n * 3 + c] - at[c]) * amount;
  }
  return cubeText({ size, lut: values, shaper: null }, 'OpenFilm LUT mix', 5);
}

/**
 * Mixes a `.cube` LUT with identity by `amount` in `[0, 1]`, producing a 3D `.cube` file text.
 * Throws if `amount` is not a finite number in `[0, 1]` or if `lutText` is invalid/non-finite.
 * @param {string} lutText
 * @param {number} amount
 * @param {string} [title]
 * @returns {string}
 */
export function mixCubeText(lutText, amount, title = 'OpenFilm LUT mix') {
  if (!isFiniteNumber(amount) || amount < 0 || amount > 1) {
    throw new Error(`mixCubeText: amount must be a finite number in [0, 1], got ${amount}`);
  }
  const ops = parseCube(lutText);
  if (!opsAreFinite(ops)) throw new Error('mixCubeText: LUT contains non-finite numbers');
  const lut3d = ops.find((op) => op.type === 'lut3d');
  const size = lut3d ? Math.min(65, Math.max(2, Math.round(lut3d.size))) : 33;
  if (amount === 0) return identityCubeText(size, title);
  const run = compile(ops);
  const axis = new Float64Array(size);
  for (let i = 0; i < size; i++) axis[i] = i / (size - 1);
  const lut = new Float32Array(size ** 3 * 3);
  const tmp = [0, 0, 0];
  let idx = 0;
  for (let b = 0; b < size; b++) {
    const zb = axis[b];
    for (let g = 0; g < size; g++) {
      const yg = axis[g];
      for (let r = 0; r < size; r++) {
        const xr = axis[r];
        run(xr, yg, zb, tmp);
        if (amount === 1) {
          lut[idx++] = tmp[0];
          lut[idx++] = tmp[1];
          lut[idx++] = tmp[2];
        } else {
          lut[idx++] = xr + (tmp[0] - xr) * amount;
          lut[idx++] = yg + (tmp[1] - yg) * amount;
          lut[idx++] = zb + (tmp[2] - zb) * amount;
        }
      }
    }
  }
  return cubeText({ size, lut }, title);
}

/**
 * Bakes an ordered color chain (`--of-lut` paths) into a single display-domain 3D `.cube` file text.
 * @param {readonly string[]} chainPaths
 * @param {(path: string) => string | null | undefined} text
 * @param {{ size?: number, title?: string }} [opts]
 * @returns {string}
 */
export function bakeChainCubeText(chainPaths, text, { size = 33, title = 'OpenFilm look' } = {}) {
  if (!Number.isInteger(size) || size < 2 || size > 129) {
    throw new Error(`bakeChainCubeText: size ${size} is not an integer in [2, 129]`);
  }
  /** @type {import('./ctf.mjs').ColorOp[]} */
  const ops = [];
  for (const p of chainPaths) {
    const body = text(p);
    if (body == null) throw new Error(`bakeChainCubeText: missing color file '${p}'`);
    ops.push(...parseColorTransform(body, p));
  }
  return cubeText(bake(ops, { size }), title);
}

/**
 * Sanitizes a `.cube` display/file name into a safe base name matching Cut's `readLut` rule.
 * @param {string} name
 * @returns {string}
 */
export function safeLutBaseName(name) {
  const stem = String(name ?? '').replace(/\.cube$/i, '');
  return Array.from(
    stem.replace(/[^\p{L}\p{M}\p{N} ._-]+/gu, '-').trim().replace(/^\.+|[. ]+$/g, ''),
  ).slice(0, 52).join('') || 'LUT';
}

/**
 * Derives a stable project-relative LUT path under `looks/luts/` matching Cut's `readLut` naming rule.
 * @param {string} name
 * @param {string} sha256
 * @returns {string}
 */
export function lutBasePathFromName(name, sha256) {
  if (typeof sha256 !== 'string' || !/^[0-9a-f]{16,}$/i.test(sha256)) {
    throw new Error('lutBasePathFromName: sha256 must be a hex string of at least 16 characters');
  }
  return `${IMPORTED_LUTS}/${safeLutBaseName(name)}-${sha256.slice(0, 16).toLowerCase()}.cube`;
}

/**
 * Derives the canonical project-relative LUT path `looks/luts/<safeBase>-<sha256.slice(0,16)>.cube`.
 * Strictly requires a 64-character lowercase hex SHA-256 digest.
 * @param {string} name
 * @param {string} sha256
 * @returns {string}
 */
export function lutProjectPath(name, sha256) {
  if (typeof sha256 !== 'string' || !SHA256_HEX.test(sha256)) {
    throw new Error('lutProjectPath: sha256 must be a 64-character lowercase hex SHA-256 digest');
  }
  return `${IMPORTED_LUTS}/${safeLutBaseName(name)}-${sha256.slice(0, 16)}.cube`;
}
