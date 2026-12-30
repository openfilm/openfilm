// @ts-check
/**
 * Extra manual grading operations, kept outside the original adjust operations so older
 * projects and older curve editors continue to read and write their own fields.
 *
 * Everything here is a standard CTF operation understood by the existing renderer:
 * Matrix for channel mixing and monochrome, GradingPrimary.pivot for contrast pivot,
 * and GradingHueCurve for saturation→luma and luma→luma. No renderer-specific path
 * and no AI behavior is introduced.
 */
import {
  ADJUST_OP, CURVES_OP, FADE_OP, HUE_OP, HSL_OP, PRIMARY_OP, TONE_OP, VIBRANCE_OP, ZONE_SATURATION_OP,
} from './adjust.mjs';
import {
  cdlXml, elementsOf, hueCurveXml, newCtf, primaryXml, setOp,
} from './edit.mjs';
import { parseCtf } from './ctf.mjs';
import { cdlAtStrength } from './color-match.mjs';
import { HUE_CURVE_SPLINE, isIdentityCurve, validateCurve } from './bspline.mjs';

export const EXTRA_MIXER_OP = 'extra-channel-mixer';
export const EXTRA_HUE_OP = 'extra-hue-curves';
export const EXTRA_MONO_OP = 'extra-monochrome';
export const EXTRA_MONO_TINT_OP = 'extra-monochrome-tint';
export const CONTRAST_PIVOT_DEFAULT = -0.2;
export const EXTRA_HUE_KINDS = /** @type {readonly ('satLum' | 'lumLum')[]} */ (['satLum', 'lumLum']);
export const MONO_WEIGHTS_DEFAULT = /** @type {readonly [number, number, number]} */ ([0.2126, 0.7152, 0.0722]);
export const MONO_TINT_DEFAULT = /** @type {readonly [number, number, number]} */ ([1, 1, 1]);
export const MIXER_DEFAULT = Object.freeze({
  matrix: Object.freeze([1, 0, 0, 0, 1, 0, 0, 0, 1]),
  offset: Object.freeze([0, 0, 0]),
});
export const EXTRA_CURVE_PLAIN = Object.freeze({
  satLum: Object.freeze([[0, 1], [0.5, 1], [1, 1]]),
  lumLum: Object.freeze([[0, 0], [0.5, 0.5], [1, 1]]),
});

const ORDER = [ADJUST_OP, PRIMARY_OP, TONE_OP, EXTRA_MIXER_OP, CURVES_OP, HUE_OP, EXTRA_HUE_OP, HSL_OP, ZONE_SATURATION_OP, EXTRA_MONO_OP, EXTRA_MONO_TINT_OP, VIBRANCE_OP, FADE_OP];
const num = (/** @type {any} */ v) => {
  if (!Number.isFinite(v)) throw new Error(`color value is not finite: ${v}`);
  const s = Number(v.toPrecision(7)).toString();
  return s === '-0' ? '0' : s;
};
const esc = (/** @type {any} */ s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const copyPoints = (/** @type {any} */ points) => points.map((/** @type {any} */ p) => [p[0], p[1]]);
const same = (/** @type {any} */ a, /** @type {any} */ b) => JSON.stringify(a) === JSON.stringify(b);
const clamp = (/** @type {any} */ v, /** @type {any} */ lo, /** @type {any} */ hi) => Math.min(hi, Math.max(lo, v));
const finiteTriple = (/** @type {any} */ v) => Array.isArray(v) && v.length === 3 && v.every(Number.isFinite);

function opNamed(/** @type {any} */ text, /** @type {any} */ name) {
  if (!text) return null;
  const el = elementsOf(text).find((e) => e.name === name);
  if (!el) return null;
  try { return parseCtf(`<ProcessList version="2.5" id="extra">${text.slice(el.from, el.to)}</ProcessList>`)[0] ?? null; }
  catch { return null; }
}

function put(/** @type {any} */ text, /** @type {any} */ name, /** @type {any} */ xml) {
  if (!xml) return setOp(text, name, null);
  const later = new Set(ORDER.slice(ORDER.indexOf(name) + 1));
  const before = elementsOf(text).find((e) => e.name && later.has(e.name))?.name;
  return setOp(text, name, xml, before ? { before } : {});
}

function matrixXml(/** @type {any} */ name, /** @type {any} */ matrix, offset = [0, 0, 0]) {
  const values = [0, 1, 2].flatMap((r) => [matrix[r * 3], matrix[r * 3 + 1], matrix[r * 3 + 2], offset[r]]);
  return `    <Matrix name="${esc(name)}" inBitDepth="32f" outBitDepth="32f">
        <Array dim="3 4">${values.map(num).join(' ')}</Array>
    </Matrix>`;
}

function checkMatrix(/** @type {any} */ matrix, /** @type {any} */ offset) {
  if (!Array.isArray(matrix) || matrix.length !== 9 || !matrix.every(Number.isFinite)) throw new Error('channel mixer matrix must contain 9 finite numbers');
  if (!finiteTriple(offset)) throw new Error('channel mixer offset must contain 3 finite numbers');
  if (matrix.some((v) => v < -4 || v > 4) || offset.some((/** @type {any} */ v) => v < -2 || v > 2)) throw new Error('channel mixer is outside its safe range');
}

/** Read the cross-channel mixer; absent or foreign data means the identity. */
export function channelMixerOf(/** @type {any} */ text) {
  const op = opNamed(text, EXTRA_MIXER_OP);
  if (op?.type !== 'matrix') return { matrix: [...MIXER_DEFAULT.matrix], offset: [...MIXER_DEFAULT.offset] };
  return { matrix: [...op.matrix], offset: [...op.offset] };
}

/** Write only the named Matrix, preserving every other operation and comment. */
export function withChannelMixer(/** @type {any} */ text, /** @type {any} */ value, id = 'shot') {
  checkMatrix(value.matrix, value.offset);
  const out = text ?? newCtf(id);
  const plain = same(value.matrix, MIXER_DEFAULT.matrix) && value.offset.every((/** @type {any} */ v) => v === 0);
  return put(out, EXTRA_MIXER_OP, plain ? null : matrixXml(EXTRA_MIXER_OP, value.matrix, value.offset));
}

/** The log-style contrast pivot already stored in the original adjust operation. */
export function contrastPivotOf(/** @type {any} */ text) {
  const op = opNamed(text, ADJUST_OP);
  return op?.type === 'gradingPrimary' && op.style === 'log' ? op.pivot : CONTRAST_PIVOT_DEFAULT;
}

/**
 * Change only Pivot's contrast attribute. In particular, black/white pivot attributes,
 * clamps, RGB values, and operations written by other programs are not reconstructed.
 */
export function withContrastPivot(/** @type {any} */ text, /** @type {any} */ pivot, id = 'shot') {
  if (!Number.isFinite(pivot) || pivot < -1 || pivot > 1) throw new Error('contrast pivot must be in [-1, 1]');
  const out = text ?? newCtf(id);
  const el = elementsOf(out).find((e) => e.name === ADJUST_OP);
  if (!el) {
    if (pivot === CONTRAST_PIVOT_DEFAULT) return out;
    return put(out, ADJUST_OP, primaryXml(ADJUST_OP, { pivot }));
  }
  const oldXml = out.slice(el.from, el.to);
  let nextXml;
  if (/<Pivot\b[^>]*\/>/i.test(oldXml)) {
    nextXml = oldXml.replace(/<Pivot\b([^>]*)\/>/i, (/** @type {any} */ _, /** @type {any} */ attrs) => {
      const kept = attrs.replace(/\s*contrast\s*=\s*"[^"]*"/i, '');
      const other = /\b(?:black|white)\s*=/.test(kept);
      if (pivot === CONTRAST_PIVOT_DEFAULT && !other) return '';
      return `<Pivot${kept} contrast="${num(pivot)}" />`;
    });
  } else if (pivot !== CONTRAST_PIVOT_DEFAULT) {
    nextXml = oldXml.replace(/\s*<\/GradingPrimary>/i, `\n        <Pivot contrast="${num(pivot)}" />\n    </GradingPrimary>`);
  } else nextXml = oldXml;
  return out.slice(0, el.from) + nextXml + out.slice(el.to);
}

/** Read the two extra curves without making the original five hue curves lossy. */
export function extraHueCurvesOf(/** @type {any} */ text) {
  const op = opNamed(text, EXTRA_HUE_OP);
  const out = { satLum: copyPoints(EXTRA_CURVE_PLAIN.satLum), lumLum: copyPoints(EXTRA_CURVE_PLAIN.lumLum) };
  if (op?.type === 'gradingHueCurve') {
    for (const kind of EXTRA_HUE_KINDS) if (op[kind]?.points) out[kind] = copyPoints(op[kind].points);
  }
  return out;
}

function validPoints(/** @type {any} */ kind, /** @type {any} */ points) {
  if (!Array.isArray(points) || points.length < 2 || points.length > 32 || points.some((p) => !Array.isArray(p) || p.length !== 2 || !p.every(Number.isFinite))) {
    throw new Error(`${kind} must be 2–32 finite [x,y] points`);
  }
  for (const [x, y] of points) {
    if (x < 0 || x > 1 || y < -0.5 || y > 2.5) throw new Error(`${kind} point is outside its safe range`);
  }
  validateCurve({ points, slopes: points.map(() => 0) }, HUE_CURVE_SPLINE[kind], kind);
}

/** Write one extra curve, retaining the other and all original hue curves. */
export function withExtraHueCurve(/** @type {any} */ text, /** @type {any} */ kind, /** @type {any} */ points, id = 'shot') {
  if (!EXTRA_HUE_KINDS.includes(kind)) throw new Error(`unknown extra hue curve: ${kind}`);
  validPoints(kind, points);
  const out = text ?? newCtf(id);
  const previous = opNamed(out, EXTRA_HUE_OP);
  const curves = /** @type {Record<string, any>} */ ({});
  if (previous?.type === 'gradingHueCurve') {
    for (const one of EXTRA_HUE_KINDS) if (previous[one]?.points) curves[one] = { points: copyPoints(previous[one].points), slopes: [...(previous[one].slopes ?? [])] };
  }
  if (isIdentityCurve({ points, slopes: points.map(() => 0) }, HUE_CURVE_SPLINE[kind])) delete curves[kind];
  else curves[kind] = { points: copyPoints(points), slopes: points.map(() => 0) };
  return put(out, EXTRA_HUE_OP, Object.keys(curves).length ? hueCurveXml(EXTRA_HUE_OP, curves) : null);
}

/** Read the custom monochrome conversion. The presence of its Matrix is the on switch. */
export function monochromeOf(/** @type {any} */ text) {
  const matrix = opNamed(text, EXTRA_MONO_OP), tint = opNamed(text, EXTRA_MONO_TINT_OP);
  if (matrix?.type !== 'matrix') return { enabled: false, weights: [...MONO_WEIGHTS_DEFAULT], tint: [...MONO_TINT_DEFAULT] };
  return {
    enabled: true,
    weights: [matrix.matrix[0], matrix.matrix[1], matrix.matrix[2]],
    tint: tint?.type === 'cdl' ? [...tint.slope] : [...MONO_TINT_DEFAULT],
  };
}

/** Write a normalized RGB→gray Matrix and an optional CDL tint. Null removes both. */
export function withMonochrome(/** @type {any} */ text, /** @type {any} */ value, id = 'shot') {
  const out = text ?? newCtf(id);
  if (!value || value.enabled === false) {
    return put(put(out, EXTRA_MONO_TINT_OP, null), EXTRA_MONO_OP, null);
  }
  if (!finiteTriple(value.weights) || !finiteTriple(value.tint)) throw new Error('monochrome weights and tint must be RGB triples');
  const sum = value.weights.reduce((/** @type {any} */ a, /** @type {any} */ b) => a + b, 0);
  if (Math.abs(sum) < 1e-6) throw new Error('monochrome weights cannot sum to zero');
  if (value.tint.some((/** @type {any} */ v) => v < 0 || v > 2)) throw new Error('monochrome tint must be in [0, 2]');
  const weights = value.weights.map((/** @type {any} */ v) => v / sum);
  const matrix = [0, 1, 2].flatMap(() => weights);
  let next = put(out, EXTRA_MONO_OP, matrixXml(EXTRA_MONO_OP, matrix));
  next = put(next, EXTRA_MONO_TINT_OP, value.tint.every((/** @type {any} */ v) => v === 1) ? null : cdlXml(EXTRA_MONO_TINT_OP, { slope: value.tint }));
  return next;
}

/** Remove only this batch's operations, for applying a complete extra preset component. */
export function withoutExtraOperations(/** @type {any} */ text) {
  let out = text ?? newCtf('shot');
  for (const name of [EXTRA_MONO_TINT_OP, EXTRA_MONO_OP, EXTRA_HUE_OP, EXTRA_MIXER_OP]) out = setOp(out, name, null);
  return out;
}

/** The serializable extra portion of a look preset. */
export function extraLookLayerOf(/** @type {any} */ text) {
  const out = {};
  const mixer = channelMixerOf(text);
  if (!same(mixer.matrix, MIXER_DEFAULT.matrix) || mixer.offset.some((v) => v !== 0)) out.channelMixer = mixer;
  const pivot = contrastPivotOf(text);
  if (pivot !== CONTRAST_PIVOT_DEFAULT) out.contrastPivot = pivot;
  const curves = extraHueCurvesOf(text), hueCurves = /** @type {Record<string, any>} */ ({});
  for (const kind of EXTRA_HUE_KINDS) {
    if (!isIdentityCurve({ points: curves[kind], slopes: curves[kind].map(() => 0) }, HUE_CURVE_SPLINE[kind])) hueCurves[kind] = curves[kind];
  }
  if (Object.keys(hueCurves).length) out.hueCurves = hueCurves;
  const mono = monochromeOf(text);
  if (mono.enabled) out.monochrome = { weights: mono.weights, tint: mono.tint };
  return Object.keys(out).length ? out : null;
}

const isObject = (/** @type {any} */ v) => v !== null && typeof v === 'object' && !Array.isArray(v);

/** Strict validation for the optional preset extension; old presets simply omit it. */
export function extraLookIssues(/** @type {any} */ value) {
  if (!isObject(value)) return ['extra must be an object'];
  const issues = [];
  for (const key of Object.keys(value)) if (!['channelMixer', 'contrastPivot', 'hueCurves', 'monochrome'].includes(key)) issues.push(`unknown extra key '${key}'`);
  if (value.channelMixer !== undefined) {
    try { checkMatrix(value.channelMixer.matrix, value.channelMixer.offset); } catch (e) { issues.push(e instanceof Error ? e.message : String(e)); }
  }
  if (value.contrastPivot !== undefined && (!Number.isFinite(value.contrastPivot) || value.contrastPivot < -1 || value.contrastPivot > 1)) issues.push('extra.contrastPivot must be in [-1,1]');
  if (value.hueCurves !== undefined) {
    if (!isObject(value.hueCurves)) issues.push('extra.hueCurves must be an object');
    else for (const [kind, points] of Object.entries(value.hueCurves)) {
      if (!EXTRA_HUE_KINDS.includes(/** @type {any} */ (kind))) issues.push(`unknown extra hue curve '${kind}'`);
      else try { validPoints(/** @type {any} */ (kind), points); } catch (e) { issues.push(e instanceof Error ? e.message : String(e)); }
    }
  }
  if (value.monochrome !== undefined) {
    const mono = value.monochrome;
    if (!isObject(mono) || !finiteTriple(mono.weights) || !finiteTriple(mono.tint)) issues.push('extra.monochrome must contain RGB weights and tint');
    else {
      if (Math.abs(mono.weights.reduce((/** @type {any} */ a, /** @type {any} */ b) => a + b, 0)) < 1e-6) issues.push('extra.monochrome weights cannot sum to zero');
      if (mono.tint.some((/** @type {any} */ v) => v < 0 || v > 2)) issues.push('extra.monochrome tint must be in [0,2]');
    }
  }
  return issues;
}

/** Apply the complete extra component. Other components of the layer are left alone. */
export function applyExtraLook(/** @type {any} */ text, /** @type {any} */ extra, id = 'shot', { allowHue = true } = {}) {
  const issues = extraLookIssues(extra);
  if (issues.length) throw new Error(issues.join('; '));
  const targetHue = extraHueCurvesOf(text);
  let out = withoutExtraOperations(text ?? newCtf(id));
  out = withContrastPivot(out, extra.contrastPivot ?? CONTRAST_PIVOT_DEFAULT, id);
  if (extra.channelMixer) out = withChannelMixer(out, extra.channelMixer, id);
  const sourceHue = extra.hueCurves ?? {};
  const skippedHue = !allowHue && EXTRA_HUE_KINDS.some((kind) => Object.hasOwn(sourceHue, kind));
  for (const kind of EXTRA_HUE_KINDS) {
    const useSource = allowHue && Object.hasOwn(sourceHue, kind);
    const points = useSource ? sourceHue[kind] : targetHue[kind];
    if (!isIdentityCurve({ points, slopes: points.map(() => 0) }, HUE_CURVE_SPLINE[kind])) out = withExtraHueCurve(out, kind, points, id);
  }
  if (extra.monochrome) out = withMonochrome(out, { enabled: true, ...extra.monochrome }, id);
  return { text: out, skippedHue };
}

/** Select only the requested parts of a fitted ASC CDL. */
export function selectMatchCdl(/** @type {any} */ base, /** @type {any} */ parts) {
  const cdl = cdlAtStrength(base, 1);
  const light = parts.light !== false, balance = parts.balance !== false, saturation = parts.saturation !== false;
  const avg = (/** @type {any} */ v) => 0.2126 * v[0] + 0.7152 * v[1] + 0.0722 * v[2];
  const as = cdl.slope, ao = cdl.offset, ap = cdl.power;
  const ls = avg(as), lo = avg(ao);
  const slope = [1, 1, 1], offset = [0, 0, 0];
  for (let c = 0; c < 3; c++) {
    if (light) { slope[c] = ls; offset[c] = lo; }
    if (balance) {
      slope[c] *= as[c] / ls;
      offset[c] += ao[c] - lo;
    }
  }
  return { slope, offset, power: light ? [...ap] : [1, 1, 1], saturation: saturation ? cdl.saturation : 1 };
}

/** Serialize one ASC CDL, not a whole look. Unsupported look operations are not implied. */
export function ascCdlText(/** @type {any} */ cdl, name = 'OpenFilm') {
  const checked = cdlAtStrength(cdl, 1);
  return `<?xml version="1.0" encoding="UTF-8"?>
<ColorDecisionList xmlns="urn:ASC:CDL:v1.2">
  <ColorDecision id="${esc(name)}">
    <ColorCorrection id="${esc(name)}">
      <SOPNode>
        <Slope>${checked.slope.map(num).join(' ')}</Slope>
        <Offset>${checked.offset.map(num).join(' ')}</Offset>
        <Power>${checked.power.map(num).join(' ')}</Power>
      </SOPNode>
      <SatNode>
        <Saturation>${num(checked.saturation)}</Saturation>
      </SatNode>
    </ColorCorrection>
  </ColorDecision>
</ColorDecisionList>
`;
}

/** Parse the first ColorDecision in an ASC CDL; no DTD, entities, or network access. */
export function parseAscCdl(/** @type {any} */ text) {
  if (typeof text !== 'string' || !/<ColorDecisionList\b/i.test(text) || /<!DOCTYPE|<!ENTITY/i.test(text)) throw new Error('not an ASC CDL file');
  const decision = /<ColorDecision\b[^>]*>[\s\S]*?<\/ColorDecision>/i.exec(text)?.[0];
  if (!decision) throw new Error('CDL has no ColorDecision');
  const correction = /<ColorCorrection\b[^>]*>[\s\S]*?<\/ColorCorrection>/i.exec(decision)?.[0] ?? decision;
  const triple = (/** @type {any} */ tag) => {
    const raw = new RegExp(`<${tag}\\b[^>]*>([^<]*)<\\/${tag}>`, 'i').exec(correction)?.[1]?.trim().split(/\s+/).map(Number);
    if (!raw || raw.length !== 3 || !raw.every(Number.isFinite)) throw new Error(`CDL ${tag} must contain three finite numbers`);
    return /** @type {[number, number, number]} */ ([raw[0], raw[1], raw[2]]);
  };
  const satRaw = /<Saturation\b[^>]*>([^<]*)<\/Saturation>/i.exec(correction)?.[1]?.trim();
  const saturation = Number(satRaw);
  if (!satRaw || !Number.isFinite(saturation)) throw new Error('CDL Saturation must be one finite number');
  return { slope: triple('Slope'), offset: triple('Offset'), power: triple('Power'), saturation };
}

/** Read the CDL actually worn by Auto or Match, including its strength. */
export function exportableCdl(/** @type {any} */ text) {
  const found = opNamed(text, 'match') ?? opNamed(text, 'balance');
  if (found?.type !== 'cdl') return null;
  // measuredOf is deliberately not imported here: its metadata is read by the UI,
  // while this helper handles a plain ASC_CDL operation as a complete 100% CDL.
  return { slope: [...found.slope], offset: [...found.offset], power: [...found.power], saturation: found.saturation };
}

/** A small guard used by tests and callers that need a finite, complete CDL. */
export function completeCdl(/** @type {any} */ cdl) {
  return cdlAtStrength(cdl, 1);
}

export const __extraTest = { opNamed, matrixXml, clamp };
