/**
 * Immutable baseParams -> scaled parameter set -> standalone CTF text for `looks/fx-<filterId>.ctf` layers.
 * Pure JS shared by Node Studio route, color-set and browser tests. Never reads previous CTF output back as input,
 * so changing amount 1 -> 0.5 -> 1 reproduces byte-identical CTF text (round-trip idempotence).
 */
import { gradeZh } from './i18n/color-ledger.zh-CN.mjs';
import { planSerialEdit, scaleLinkedLuts } from './color-ledger-steps.mjs';
import {
  ADJUST_KEYS, ADJUST_RANGE, PLAIN_CURVE, RGB_CURVES, chainOf, curvesOf, hueCurvesOf, hslOf, newCtf, ownIn, pageStages, partsOf, validateCurve, wheelsOf, primaryWheelsOf, withPrimaryWheels,
  withAdjust, withChain, withCurves, withHueCurves, withHsl, withLayer, withWheels,
} from './color/index.mjs';

const ADJUST_PARAM_ZH = Object.freeze({
  temperature: gradeZh.temperature, tint: gradeZh.tint, exposure: gradeZh.exposure, contrast: gradeZh.contrast, 'soft-contrast': gradeZh.softContrast, highlights: gradeZh.highlights, shadows: gradeZh.shadows,
  whites: gradeZh.whites, blacks: gradeZh.blacks, brilliance: gradeZh.brilliance, saturation: gradeZh.saturation, vibrance: gradeZh.vibrance, fade: gradeZh.fade,
});
const CURVE_PARAM_ZH = Object.freeze({ master: gradeZh.master, red: gradeZh.red, green: gradeZh.green, blue: gradeZh.blue });
const fmtParamNum = (v) => (Number.isInteger(v) ? String(v) : String(Number(Number(v).toFixed(4))));

const round6 = (/** @type {number} */ v) => Math.round(v * 1e6) / 1e6;

function isObj(v) { return Boolean(v) && typeof v === 'object' && !Array.isArray(v); }

/** Neutral y of a piecewise-linear curve at x. */
function neutralYAt(points, x) {
  if (!Array.isArray(points) || !points.length) return x;
  if (x <= points[0][0]) return points[0][1];
  for (let i = 1; i < points.length; i++) {
    const p0 = points[i - 1], p1 = points[i];
    if (x <= p1[0]) {
      const span = p1[0] - p0[0];
      if (span <= 0) return p1[1];
      return p0[1] + ((x - p0[0]) / span) * (p1[1] - p0[1]);
    }
  }
  return points[points.length - 1][1];
}

/** @param {Record<string, any>} baseParams @param {number} amount */
export function scaleColorBaseParams(baseParams = {}, amount = 1) {
  const k = Number(amount);
  if (!Number.isFinite(k) || k < 0 || k > 1) throw new Error(`amount must be between 0 and 1 (got ${amount})`);
  if (!isObj(baseParams)) throw new Error('baseParams must be an object');
  const out = /** @type {Record<string, any>} */ ({});

  if (isObj(baseParams.adjust)) {
    const adj = {};
    for (const [key, val] of Object.entries(baseParams.adjust)) {
      if (typeof val !== 'number' || !Number.isFinite(val)) throw new Error(`baseParams.adjust.${key} must be a finite number`);
      adj[key] = round6(val * k);
    }
    if (Object.keys(adj).length) out.adjust = adj;
  }

  if (isObj(baseParams.curves)) {
    const curves = {};
    for (const [key, pts] of Object.entries(baseParams.curves)) {
      if (!Array.isArray(pts)) throw new Error(`baseParams.curves.${key} must be an array of points`);
      curves[key] = pts.map((pt) => {
        const x = Number(pt[0]), y = Number(pt[1]);
        if (!Number.isFinite(x) || !Number.isFinite(y)) throw new Error(`invalid curve point in ${key}`);
        return [round6(x), round6(x + (y - x) * k)];
      });
    }
    if (Object.keys(curves).length) out.curves = curves;
  }

  if (isObj(baseParams.hsl)) {
    const hsl = {};
    for (const [band, props] of Object.entries(baseParams.hsl)) {
      if (!isObj(props)) continue;
      const row = {};
      for (const p of ['hue', 'saturation', 'lightness']) {
        if (props[p] !== undefined) {
          const n = Number(props[p]);
          if (!Number.isFinite(n)) throw new Error(`invalid hsl ${band}.${p}`);
          row[p] = round6(n * k);
        }
      }
      hsl[band] = row;
    }
    if (Object.keys(hsl).length) out.hsl = hsl;
  }

  for (const field of ['wheels', 'primaryWheels']) {
    if (!isObj(baseParams[field])) continue;
    const neutral = field === 'primaryWheels' ? primaryWheelsOf(null) : wheelsOf(null);
    const wheels = {};
    for (const [zone, vals] of Object.entries(baseParams[field])) {
      if (!isObj(vals) || !neutral[zone]) continue;
      const row = {};
      for (const ch of ['r', 'g', 'b', 'm']) {
        if (vals[ch] !== undefined) {
          const n = Number(vals[ch]);
          if (!Number.isFinite(n)) throw new Error(`invalid wheel ${zone}.${ch}`);
          const z = neutral[zone][ch];
          row[ch] = round6(z + (n - z) * k);
        }
      }
      wheels[zone] = row;
    }
    if (Object.keys(wheels).length) out[field] = wheels;
  }

  if (isObj(baseParams.hueCurves)) {
    const neutral = hueCurvesOf(null);
    const hueCurves = {};
    for (const [key, pts] of Object.entries(baseParams.hueCurves)) {
      if (!Array.isArray(pts) || !neutral[key]) continue;
      hueCurves[key] = pts.map((pt) => {
        const x = Number(pt[0]), y = Number(pt[1]);
        const ny = neutralYAt(neutral[key], x);
        return [round6(x), round6(ny + (y - ny) * k)];
      });
    }
    if (Object.keys(hueCurves).length) out.hueCurves = hueCurves;
  }

  return out;
}

function xmlEscape(s) {
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

/**
 * Reasons an effect cannot be drawn on an image still — matching the still's real renderer (`pageLut`, page-grade.mjs),
 * NOT `pageStages`' SVG-only view (which also lists HSL bands `name="hsl"` as skipped even though stills draw HSL via `pageLut`).
 * Left out on stills: `lut3d` 3D tables, non-HSL hue curves (`gradingHueCurve` without `name="hsl"`), and any other non-per-channel op.
 */
export function stillUnsupportedReasons(name, text) {
  if (typeof text !== 'string') return [gradeZh.unreadableFilter];
  if (!/\.ct[f]$/i.test(name)) {
    const stages = pageStages([{ name, text }]);
    return stages?.skipped || [];
  }
  const reasons = [];
  let depth = 0;
  for (const m of text.matchAll(/<(\/?)([A-Za-z][\w:-]*)([^>]*)>/g)) {
    const full = m[0];
    const selfClose = /\/\s*>$/.test(full);
    if (m[1] !== '/') {
      if (depth === 1) {
        const tag = m[2].toLowerCase();
        if (tag === 'lut3d') reasons.push(gradeZh.crossChannelLut);
        else if (tag === 'gradinghuecurve' && !/\bname\s*=\s*["']hsl["']/.test(m[3])) reasons.push('非 HSL 色相曲线（图片不绘制）');
      }
      if (!selfClose) depth += 1;
    } else if (!selfClose) {
      depth = Math.max(0, depth - 1);
    }
  }
  const stages = pageStages([{ name, text }]);
  for (const sk of stages?.skipped || []) {
    if (/gradingHueCurve$/.test(sk)) continue;
    reasons.push(sk);
  }
  return [...new Set(reasons)];
}

export function fxDescriptionTag({ filterId, label = '', origin = 'unknown' }) {
  return `<Description>OpenFilm filter entry ${xmlEscape(filterId)} | origin=${xmlEscape(origin)} | label=${xmlEscape(label)}</Description>`;
}

function relabelFx(oldCtf, meta) {
  const tag = fxDescriptionTag(meta);
  return /<Description>[\s\S]*?<\/Description>/.test(oldCtf)
    ? oldCtf.replace(/<Description>[\s\S]*?<\/Description>/, tag)
    : oldCtf.replace(/<ProcessList([^>]*)>/, (full, attrs) => '<ProcessList' + attrs + '>\n    ' + tag);
}

export function parseFxDescription(text) {
  if (typeof text !== 'string') return null;
  const m = /<Description>([\s\S]*?)<\/Description>/.exec(text);
  if (!m) return null;
  const s = m[1].replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
  const id = /OpenFilm filter entry\s+([^\s|]+)/.exec(s)?.[1] ?? null;
  const origin = /origin=([^\s|]+)/.exec(s)?.[1] ?? 'unknown';
  const lm = /label=([\s\S]*)$/.exec(s);
  return { filterId: id, origin, label: lm ? lm[1].trim() : '' };
}

/** Build a fresh CTF text from immutable baseParams at `amount`, always from an empty layer. */
export function buildFxCtfText(baseParams, amount, filterId, meta = {}) {
  const scaled = scaleColorBaseParams(baseParams || {}, amount);
  const id = filterId || 'fx';
  let text = newCtf(`fx-${id}`);
  if (scaled.adjust) text = withAdjust(text, scaled.adjust, `fx-${id}`);
  if (scaled.curves) text = withCurves(text, scaled.curves, `fx-${id}`);
  if (scaled.hsl) text = withHsl(text, scaled.hsl, `fx-${id}`);
  if (scaled.hueCurves) text = withHueCurves(text, scaled.hueCurves, `fx-${id}`);
  if (scaled.primaryWheels) text = withPrimaryWheels(text, scaled.primaryWheels, `fx-${id}`);
  if (scaled.wheels) text = withWheels(text, scaled.wheels, `fx-${id}`);
  const tag = fxDescriptionTag({ filterId: id, label: meta.label || '', origin: meta.origin || 'unknown' });
  text = text.replace(/<ProcessList([^>]*)>/, (full, attrs) => `<ProcessList${attrs}>\n    ${tag}`);
  return text;
}

/** Whether baseParams actually carry non-neutral adjustments (guards against fake no-op pills). */
export function hasMeaningfulBaseParams(baseParams, amount = 1) {
  if (!isObj(baseParams)) return false;
  return buildFxCtfText(baseParams, amount || 1, 'probe') !== buildFxCtfText({}, 1, 'probe');
}

/** Linked filter CTFs are baked. Only base adjustments and cube LUTs respond to strength. */
export function hasFixedCtfStrength(entry) {
  const { linkedAfterUrls, baseParams } = entry;
  return Boolean(linkedAfterUrls?.length) && linkedAfterUrls.every(url => /^looks\/filter-[^/]+\.ctf$/.test(url))
    && !hasMeaningfulBaseParams(baseParams);
}

/** Fast non-crypto 64-ish hex digest for change detection (pure JS, browser-safe). */
export function contentDigest(text) {
  let h1 = 0x811c9dc5, h2 = 0x01000193;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 16777619) >>> 0;
    h2 = Math.imul(h2 ^ (c + (i & 255)), 2246822519) >>> 0;
  }
  return h1.toString(16).padStart(8, '0') + h2.toString(16).padStart(8, '0');
}

export const FX_LAYER_PATH_RE = /^looks\/fx-[^/\\\0]+\.ctf$/i;

/** Pure reconcile input builder shared by film service and color-get (no node:fs; pass readText(rel)->text|null). */
export function buildReconcilePayloadFromFilm(filmValue, snap, readText) {
  const chainByClip = {};
  const layerPaths = new Set();
  for (const { clip } of visualColorClipPairs(filmValue)) {
    const ch = chainOf(clip.style);
    chainByClip[clip.id] = ch;
    for (const u of ch) if (FX_LAYER_PATH_RE.test(u)) layerPaths.add(u);
  }
  for (const e of Object.values(snap?.entries || {})) {
    if (e && typeof e.layerPath === 'string' && FX_LAYER_PATH_RE.test(e.layerPath)) layerPaths.add(e.layerPath);
  }
  const entriesByLayer = new Map(Object.values(snap?.entries || {}).filter(e => e && typeof e.layerPath === 'string').map(e => [e.layerPath, e]));
  const layers = {};
  for (const lp of layerPaths) {
    const txt = readText(lp);
    if (txt == null) continue;
    const info = { digest: contentDigest(txt) };
    const prior = entriesByLayer.get(lp);
    if (typeof prior?.paramsDigest === 'string') info.expectedDigest = prior.paramsDigest;
    const desc = parseFxDescription(txt);
    if (desc) { if (desc.label) info.label = desc.label; if (desc.origin) info.origin = desc.origin; }
    layers[lp] = info;
  }
  return { chainByClip, layers };
}

const STILL_EXTS = new Set(['.png', '.jpg', '.jpeg', '.webp', '.gif', '.bmp', '.avif', '.heic', '.heif', '.svg']);
const AUDIO_EXTS = new Set(['.mp3', '.wav', '.m4a', '.aac', '.ogg', '.flac', '.opus', '.wma']);
const stripQ = (s) => String(s ?? '').split(/[?#]/)[0];
export const isStillColorClip = (clip) => STILL_EXTS.has((stripQ(clip?.src).match(/\.[^.\/\\]+$/)?.[0] || '').toLowerCase());
export const isAudioColorClip = (clip) => !clip || typeof clip !== 'object' || clip.sound === true || AUDIO_EXTS.has((stripQ(clip.src).match(/\.[^.\/\\]+$/)?.[0] || '').toLowerCase());
export const visualColorClipPairs = (value) => (value?.tracks ?? []).flatMap((t) => (t?.clips ?? []).map((clip) => ({ clip, track: t }))).filter(({ clip }) => clip && typeof clip.id === 'string' && typeof clip.src === 'string' && !isAudioColorClip(clip));

export function insertLayerUrl(style, url, clipId) {
  return insertBundleIntoStyle(style, [url], [], clipId);
}

export function removeLayerUrls(style, urls) {
  return withChain(style, chainOf(style).filter((u) => !urls.includes(u)));
}

/** A split or copied clip can still wear the original shot's manual layer. Keep screen URLs after output. */
export function insertBundleIntoStyle(style, layerUrls, afterUrls, clipId) {
  const moved = new Set([...layerUrls, ...afterUrls]);
  const filtered = chainOf(style).filter((u) => !moved.has(u));
  let base = filtered;
  if (layerUrls.length) base = withLayer(filtered, layerUrls[0]);
  const p = partsOf(base);
  const target = new Set(layerUrls);
  const others = p.layers.filter((u) => !target.has(u));
  const manual = ownIn(others, clipId);
  const at = manual == null ? others.length : others.indexOf(manual);
  const orderedLayers = [...others.slice(0, at), ...layerUrls, ...others.slice(at)];
  const after = [...p.after.filter((u) => !afterUrls.includes(u)), ...afterUrls];
  return withChain(style, [...(p.input ? [p.input] : []), ...orderedLayers, ...(p.output ? [p.output] : []), ...after]);
}

export function makeColorEventId(given, randHex) {
  return typeof given === 'string' && given.trim() ? given.trim().slice(0, 128) : ('cf-' + (randHex || ''));
}
// Allow extra linked screen files on add via action.extraFiles (already validated by caller service).

/**
 * Pure planner for color filter entry actions against an in-memory film value + ledger snapshot. No fs / node imports.
 * Returns { ok, styles, files, ledgerEvent, inverseEvent, ... } for UI prepare/execute.
 */
export function planColorFilterActionFromFilm(filmValue, snap, body, opts = {}) {
  if (filmValue && ['remove', 'toggle', 'toggle-row', 'move', 'lock', 'lock-manual', 'amount', 'adjust-param', 'rename', 'replace-style', 'undo-step'].includes(body?.action?.kind)) {
    return planSerialEdit(filmValue, snap?.entries || {}, body, opts, {
      planBase, visualColorClipPairs, makeColorEventId, buildFxCtfText, relabelFx, contentDigest, isStillColorClip, stillUnsupportedReasons, hasFixedCtfStrength,
    });
  }
  return planBase(filmValue, snap, body, opts);
}

function planBase(filmValue, snap, body, opts) {
  if (!filmValue || !body || typeof body !== 'object' || !body.action || typeof body.action !== 'object') {
    return { ok: false, statusCode: 400, error: 'film and action object required' };
  }
  const action = body.action;
  const kind = action.kind;
  if (!['add', 'amount', 'restore', 'rename', 'adjust-param'].includes(kind)) return { ok: false, statusCode: 400, error: 'unsupported action kind: ' + String(kind) };

  const entries = (snap && snap.entries) || {};
  const pairs = visualColorClipPairs(filmValue);
  const byId = new Map(pairs.map(({ clip, track }) => [clip.id, { clip, track }]));
  const randHex = typeof opts.randomHex === 'function' ? opts.randomHex() : Math.random().toString(16).slice(2, 12);
  const baseEventId = makeColorEventId(body.eventId, 'cf-' + randHex);
  const actor = body.actor && (body.actor.type === 'user' || body.actor.type === 'agent') ? body.actor.type : 'user';
  const agentId = typeof body.agentId === 'string' && body.agentId ? body.agentId : (typeof body.actor?.agentId === 'string' ? body.actor.agentId : undefined);

  const curStyles = new Map(pairs.map(({ clip }) => [clip.id, clip.style ?? null]));
  const setStyle = (id, st) => { curStyles.set(id, st); };
  const changedStyles = () => [...curStyles.entries()]
    .map(([id, style]) => ({ id, style }))
    .filter(({ id, style }) => style !== (byId.get(id)?.clip.style ?? null));

  const files = [];
  let filterId = '', layerPath = '', ledgerEvent = null, inverseEvent = null;
  let remainingClipIds = [], affectedClipIds = [], summaryLabel = '';
  /** Materialize standard input/output CTF files (e.g. looks/in-rec709.ctf, looks/out-rec709.ctf) that withLayer puts on
   *  the chain but were never written to this project. Injected as opts.standard so the planner stays pure (no fs). */
  const pushNeededStandard = () => {
    const std = opts.standard && typeof opts.standard === 'object' ? opts.standard : null;
    if (!std) return;
    const readDisk = typeof opts.readText === 'function' ? opts.readText : () => null;
    for (const st of curStyles.values()) {
      for (const u of chainOf(st)) {
        if (typeof std[u] === 'string' && files.every((f) => f.path !== u) && readDisk(u) == null) {
          files.push({ path: u, text: std[u] });
        }
      }
    }
  };

  if (kind === 'add') {
    let targetIds = [];
    if (action.allVisual === true) targetIds = pairs.filter(({ track }) => !track.locked).map(({ clip }) => clip.id);
    else if (Array.isArray(action.clipIds)) targetIds = [...new Set(action.clipIds.filter((x) => typeof x === 'string' && x.trim()))];
    if (!targetIds.length) return { ok: false, statusCode: 400, error: gradeZh.targetRequired };
    for (const id of targetIds) {
      const f = byId.get(id);
      if (!f) return { ok: false, statusCode: 400, error: gradeZh.clipMissing + id };
      if (f.track.locked) return { ok: false, statusCode: 409, error: gradeZh.clip + id + gradeZh.trackLocked };
    }
    const amount = action.amount === undefined ? 1 : Number(action.amount);
    if (!(amount > 0 && amount <= 1)) return { ok: false, statusCode: 400, error: gradeZh.amountRange };
    const baseParams = action.baseParams && typeof action.baseParams === 'object' && !Array.isArray(action.baseParams) ? action.baseParams : {};
    const sources = Array.isArray(action.linkedAfterUrls)
      ? action.linkedAfterUrls.filter((u) => typeof u === 'string' && /^looks\/(?:filter-[^/]+\.ctf|luts\/[^/]+\.cube)$/.test(u))
      : [];
    const extraFiles = [...(Array.isArray(opts.extraFiles) ? opts.extraFiles : []), ...(Array.isArray(action.extraFiles) ? action.extraFiles : [])];
    const lutSources = sources.some(u => u.endsWith('.cube')) ? sources : undefined;
    let linkedAfterUrls;
    try {
      linkedAfterUrls = scaleLinkedLuts(sources, amount, path => extraFiles.find(f => f?.path === path)?.text ?? opts.readText?.(path), files, contentDigest);
    } catch (error) { return { ok: false, statusCode: 400, error: error.message }; }
    if (!hasMeaningfulBaseParams(baseParams, amount) && !linkedAfterUrls.length) {
      return { ok: false, statusCode: 400, error: gradeZh.emptyFilter };
    }
    filterId = typeof action.filterId === 'string' && /^[a-z0-9-]{4,40}$/i.test(action.filterId) ? action.filterId : (opts.randomFilterId || randHex.slice(0, 10));
    layerPath = 'looks/fx-' + filterId + '.ctf';
    if (Object.hasOwn(entries, filterId) || opts.readText?.(layerPath) != null) return { ok: false, statusCode: 409, error: gradeZh.duplicateFilter };
    const label = typeof action.label === 'string' && action.label.trim() ? action.label.trim().slice(0, 60) : (typeof action.presetId === 'string' ? action.presetId : gradeZh.aiLabel);
    const origin = action.origin === 'user' ? 'user' : 'agent';

    let ctfText;
    try { ctfText = buildFxCtfText(baseParams, amount, filterId, { label, origin }); }
    catch (err) { return { ok: false, statusCode: 400, error: err instanceof Error ? err.message : String(err) }; }

    for (const id of targetIds) {
      if (isStillColorClip(byId.get(id).clip)) {
        const reasons = stillUnsupportedReasons(layerPath, ctfText);
        if (reasons.length) {
          return { ok: false, statusCode: 400, code: 'still-unsupported', error: gradeZh.still + id + gradeZh.stillUnsupported + reasons.join('、') + gradeZh.noEntry };
        }
      }
    }

    if (actor === 'agent' && action.forceIncludeHandTuned === true) return { ok: false, statusCode: 409, error: gradeZh.keepManual };
    const forceHand = actor === 'user' && action.forceIncludeHandTuned === true;
    const locked = e => targetIds.some(id => e.lockedClipIds?.includes(id));
    const canReplace = e => forceHand || (!e.editedByPerson && e.origin === 'agent');
    const replaceSet = new Set(Array.isArray(action.replaceFilterIds) ? action.replaceFilterIds.filter((x) => typeof x === 'string') : []);
    if (action.replacePureAi === true) {
      for (const e of Object.values(entries)) {
        if (!e || e.filterId === filterId) continue;
        if (e.origin !== 'agent' || e.editedByPerson) continue;
        const onTargets = targetIds.some((id) => (e.scopeClipIds || []).includes(id) || chainOf(byId.get(id).clip.style).includes(e.layerPath));
        if (!onTargets) continue;
        if (typeof action.styleBatch === 'string' && action.styleBatchOnly === true && e.styleBatch !== action.styleBatch) continue;
        replaceSet.add(e.filterId);
      }
    }
    const replaceFilterIds = [...replaceSet].filter((id) => {
      const e = entries[id];
      return e && canReplace(e);
    });
    if (action.replaceFilterIds?.some?.(id => entries[id] && locked(entries[id]))) return { ok: false, statusCode: 409, error: gradeZh.keepLocked };
    if (action.extraFiles?.some?.(file => file && (FX_LAYER_PATH_RE.test(file.path) || Object.values(entries).some(e => (e.linkedAfterUrls?.includes(file.path) || e.lutSources?.includes(file.path)) && opts.readText?.(file.path) !== file.text)))) {
      return { ok: false, statusCode: 409, error: gradeZh.overwriteRefused };
    }
    const preservedHandTuned = [...new Set(targetIds.flatMap((id) => {
      const st0 = byId.get(id).clip.style;
      return Object.values(entries)
        .filter((e) => e && ((e.scopeClipIds || []).includes(id) || chainOf(st0).includes(e.layerPath)))
        .filter((e) => !replaceFilterIds.includes(e.filterId) && (e.editedByPerson || e.origin === 'user'))
        .map((e) => e.filterId);
    }))].map((id) => ({ filterId: id, label: entries[id]?.label || id, editedByPerson: Boolean(entries[id]?.editedByPerson) }));
    const superseded = [];
    for (const id of targetIds) {
      const st = curStyles.get(id);
      const chain = chainOf(st);
      const removed = replaceFilterIds.map(key => entries[key]).filter(e =>
        !e.lockedClipIds?.includes(id) && (chain.includes(e.layerPath) || e.disabledClipIds?.includes(id)));
      const discard = new Set();
      for (const old of removed) {
        discard.add(old.layerPath);
        for (const url of old.linkedAfterUrls || []) {
          const retained = Object.values(entries).some(e => !removed.includes(e) && chain.includes(e.layerPath) && e.linkedAfterUrls?.includes(url));
          if (!retained) discard.add(url);
        }
        let change = superseded.find(s => s.filterId === old.filterId);
        if (!change) {
          change = { filterId: old.filterId, layerPath: old.layerPath, label: old.label, clipIds: [] };
          superseded.push(change);
        }
        change.clipIds.push(id);
      }
      setStyle(id, insertBundleIntoStyle(discard.size ? removeLayerUrls(st, [...discard]) : st, [layerPath], linkedAfterUrls, id));
    }

    files.push({ path: layerPath, text: ctfText });
    for (const ef of extraFiles) {
      if (ef && typeof ef.path === 'string' && /^looks\/(?:[^/\\\0]+\.ctf|luts\/[^/\\\0]+\.cube)$/.test(ef.path) && ef.path !== layerPath && typeof ef.text === 'string' && files.every((f) => f.path !== ef.path)) {
        files.push({ path: ef.path, text: ef.text });
      }
    }
    affectedClipIds = targetIds;
    summaryLabel = gradeZh.addFilter + label + '」';
    ledgerEvent = {
      eventId: baseEventId, type: 'filter.added', actor: origin === 'user' ? 'user' : 'agent', agentId,
      filterId, layerPath, label, origin, presetId: action.presetId ?? null,
      baseParams, amount, reason: typeof action.reason === 'string' ? action.reason.slice(0, 200) : null,
      groupScope: action.groupScope === 'film' ? 'film' : 'clip', linkedAfterUrls, lutSources,
      styleBatch: typeof action.styleBatch === 'string' ? action.styleBatch : null,
      paramsDigest: contentDigest(ctfText), clipIds: targetIds,
    };
    inverseEvent = {
      eventId: baseEventId + ':undo', type: 'filter.removed', actor: 'user', agentId,
      filterId, label, originOfFilter: origin, amount, clipIds: targetIds,
    };
    pushNeededStandard();
    return {
      ok: true, kind, styles: changedStyles(), files, ledgerEvent, inverseEvent, superseded, preservedHandTuned,
      filterId, layerPath, label, origin, amount, affectedClipIds, remainingClipIds: [], summaryLabel,
    };
  }

  filterId = typeof action.filterId === 'string' ? action.filterId : '';
  const entry = entries[filterId];
  if (!entry) return { ok: false, statusCode: 404, error: gradeZh.filterMissing + filterId };
  layerPath = entry.layerPath;
  const linked = Array.isArray(entry.linkedAfterUrls) ? entry.linkedAfterUrls : [];

  if (kind === 'restore') {
    const ids = action.clipIds?.length ? action.clipIds : action.clipId ? [action.clipId] : entry.scopeClipIds || [];
    affectedClipIds = [...new Set(ids)].filter(id => byId.has(id));
    if (!affectedClipIds.length) return { ok: false, statusCode: 400, error: gradeZh.noTarget };
    for (const id of affectedClipIds) {
      if (byId.get(id).track.locked || entry.lockedClipIds?.includes(id)) return { ok: false, statusCode: 409, error: gradeZh.locked };
      setStyle(id, insertBundleIntoStyle(curStyles.get(id), [layerPath], linked, id));
    }
    remainingClipIds = pairs.filter(({ clip }) => !affectedClipIds.includes(clip.id) && chainOf(clip.style).includes(layerPath)).map(({ clip }) => clip.id);
    summaryLabel = gradeZh.restoreFilter + (entry.label || filterId) + '」';
    ledgerEvent = { eventId: baseEventId, type: 'filter.restored', actor, agentId, filterId, label: entry.label || filterId, clipIds: affectedClipIds };
    inverseEvent = {
      eventId: baseEventId + ':undo', type: 'filter.removed', actor: 'user', agentId, filterId, label: entry.label || filterId,
      originOfFilter: entry.origin, presetId: entry.presetId ?? null, amount: entry.amount, clipIds: affectedClipIds,
    };
    pushNeededStandard();
    return { ok: true, kind, styles: changedStyles(), files, ledgerEvent, inverseEvent, filterId, layerPath, label: entry.label, origin: entry.origin, amount: entry.amount, affectedClipIds, remainingClipIds, summaryLabel };
  }

  if (kind === 'rename') {
    const newLabel = typeof action.label === 'string' ? action.label.trim().slice(0, 60) : '';
    if (!newLabel) return { ok: false, statusCode: 400, error: gradeZh.labelRequired };
    const prevLabel = entry.label || filterId;
    if (newLabel === prevLabel) return { ok: false, statusCode: 400, error: gradeZh.unchanged };
    let newDigest = entry.paramsDigest || null;
    const oldCtf = typeof opts.readText === 'function' ? opts.readText(layerPath) : null;
    if (typeof oldCtf === 'string') {
      const nextCtf = relabelFx(oldCtf, { filterId, label: newLabel, origin: entry.origin });
      if (nextCtf !== oldCtf) {
        files.push({ path: layerPath, text: nextCtf });
        newDigest = contentDigest(nextCtf);
      }
    }
    summaryLabel = gradeZh.renameFilter + prevLabel + gradeZh.toName + newLabel + '」';
    ledgerEvent = {
      eventId: baseEventId, type: 'filter.renamed', actor, agentId, filterId, label: newLabel, oldLabel: prevLabel,
      paramsDigest: newDigest, clipIds: entry.scopeClipIds || [],
    };
    inverseEvent = { eventId: baseEventId + ':undo', type: 'filter.renamed', actor, filterId, label: prevLabel };
    return { ok: true, kind, styles: [], files, ledgerEvent, inverseEvent, filterId, layerPath, label: newLabel, origin: entry.origin, amount: entry.amount, affectedClipIds: entry.scopeClipIds || [], remainingClipIds: [], summaryLabel };
  }

  if (kind === 'amount') {
    const amount = Number(action.amount);
    if (!(amount > 0 && amount <= 1)) return { ok: false, statusCode: 400, error: gradeZh.amountRange };
    let ctfText;
    try { ctfText = buildFxCtfText(entry.baseParams || {}, amount, filterId, { label: entry.label || '', origin: entry.origin || 'unknown' }); }
    catch (err) { return { ok: false, statusCode: 400, error: err instanceof Error ? err.message : String(err) }; }
    for (const id of (entry.scopeClipIds || [])) {
      const found = byId.get(id);
      if (found && isStillColorClip(found.clip)) {
        const reasons = stillUnsupportedReasons(layerPath, ctfText);
        if (reasons.length) return { ok: false, statusCode: 400, code: 'still-unsupported', error: gradeZh.still + id + gradeZh.stillAdjusted + reasons.join('、') + '）' };
      }
    }
    files.push({ path: layerPath, text: ctfText });
    const prevAmount = entry.amount ?? 1;
    affectedClipIds = (entry.scopeClipIds || []).slice();
    summaryLabel = gradeZh.amountFor + entry.label + gradeZh.newAmount + Math.round(amount * 100) + '%';
    ledgerEvent = {
      eventId: baseEventId, type: 'filter.amount', actor, agentId, filterId, label: entry.label,
      amount, previousAmount: prevAmount, paramsDigest: contentDigest(ctfText), clipIds: affectedClipIds,
    };
    inverseEvent = {
      eventId: baseEventId + ':undo', type: 'filter.amount', actor: 'user', agentId, filterId, label: entry.label,
      amount: prevAmount, clipIds: affectedClipIds,
    };
    return { ok: true, kind, styles: changedStyles(), files, ledgerEvent, inverseEvent, filterId, layerPath, label: entry.label, origin: entry.origin, amount, previousAmount: prevAmount, affectedClipIds, remainingClipIds: [], summaryLabel };
  }

  if (kind === 'adjust-param') {
    const paramGroup = action.paramGroup === 'curves' ? 'curves' : (action.paramGroup === 'adjust' || action.paramGroup === undefined ? 'adjust' : '');
    if (!paramGroup) return { ok: false, statusCode: 400, error: gradeZh.parameterKey };
    const paramKey = typeof action.paramKey === 'string' ? action.paramKey : '';
    const bp = isObj(entry.baseParams) ? entry.baseParams : {};
    let prevValue = null, nextValue = null, nextBaseParams = null, paramLabel = '';

    if (paramGroup === 'adjust') {
      if (!ADJUST_KEYS.includes(paramKey)) return { ok: false, statusCode: 400, error: gradeZh.unknownSlider + paramKey };
      const val = action.value;
      if (typeof val !== 'number' || !Number.isFinite(val)) return { ok: false, statusCode: 400, error: 'adjust.' + paramKey + gradeZh.finite };
      const range = ADJUST_RANGE[paramKey];
      if (val < range.min || val > range.max) {
        return { ok: false, statusCode: 400, error: gradeZh.adjustRange(paramKey, val, range.min, range.max) };
      }
      const curAdj = isObj(bp.adjust) ? bp.adjust : {};
      prevValue = typeof curAdj[paramKey] === 'number' && Number.isFinite(curAdj[paramKey]) ? curAdj[paramKey] : 0;
      nextValue = val;
      nextBaseParams = { ...bp, adjust: { ...curAdj, [paramKey]: val } };
      paramLabel = ADJUST_PARAM_ZH[paramKey] || paramKey;
    } else {
      if (!RGB_CURVES.includes(paramKey)) return { ok: false, statusCode: 400, error: gradeZh.unknownChannel + paramKey };
      const val = action.value;
      if (!Array.isArray(val) || val.length < 2) return { ok: false, statusCode: 400, error: gradeZh.twoPoints(paramKey) };
      const pts = [];
      for (let i = 0; i < val.length; i++) {
        const p = val[i];
        if (!Array.isArray(p) || p.length !== 2 || typeof p[0] !== 'number' || !Number.isFinite(p[0]) || typeof p[1] !== 'number' || !Number.isFinite(p[1])) {
          return { ok: false, statusCode: 400, error: gradeZh.finitePoint(paramKey, i) };
        }
        if (p[0] < 0 || p[0] > 1 || (i > 0 && p[0] < val[i - 1][0])) {
          return { ok: false, statusCode: 400, error: gradeZh.ascendingPoint(paramKey, i) };
        }
        pts.push([p[0], p[1]]);
      }
      try {
        const slopes = pts.map(() => 0);
        validateCurve({ points: pts, slopes }, 'rgb', paramKey);
        const rounded = pts.map(([x, y]) => [Math.fround(Number(x.toPrecision(7))), Math.fround(Number(y.toPrecision(7)))]);
        validateCurve({ points: rounded, slopes }, 'rgb', paramKey);
      } catch (err) {
        return { ok: false, statusCode: 400, error: gradeZh.invalidCurve(paramKey, err instanceof Error ? err.message : String(err)) };
      }
      const curCurves = isObj(bp.curves) ? bp.curves : {};
      const curPts = Array.isArray(curCurves[paramKey]) ? curCurves[paramKey] : PLAIN_CURVE[paramKey];
      prevValue = curPts.map((p) => [Number(p[0]), Number(p[1])]);
      nextValue = pts;
      nextBaseParams = { ...bp, curves: { ...curCurves, [paramKey]: pts.map((p) => [p[0], p[1]]) } };
      paramLabel = CURVE_PARAM_ZH[paramKey] || paramKey;
    }

    const scopeIds = Array.isArray(entry.scopeClipIds) && entry.scopeClipIds.length
      ? entry.scopeClipIds.slice()
      : pairs.filter(({ clip }) => chainOf(clip.style).includes(layerPath)).map(({ clip }) => clip.id);
    if (!scopeIds.length) return { ok: false, statusCode: 400, error: gradeZh.noParamTarget };
    const amount = typeof entry.amount === 'number' && Number.isFinite(entry.amount) ? entry.amount : 1;
    const sourceClipId = typeof action.sourceClipId === 'string' && action.sourceClipId.trim() ? action.sourceClipId.trim().slice(0, 128) : undefined;
    const atIso = typeof opts.nowIso === 'string' && opts.nowIso ? opts.nowIso : undefined;

    const unchanged = JSON.stringify(prevValue) === JSON.stringify(nextValue);
    const baseSummary = paramGroup === 'adjust'
      ? gradeZh.parameterChange(entry.label || filterId, paramLabel, fmtParamNum(prevValue), fmtParamNum(nextValue))
      : gradeZh.curveChange(entry.label || filterId, paramLabel, prevValue.length, nextValue.length);
    if (unchanged) {
      return {
        ok: true, kind, noop: true, styles: [], files: [], ledgerEvent: null, inverseEvent: null,
        filterId, layerPath, label: entry.label || filterId, origin: entry.origin, amount,
        affectedClipIds: scopeIds, remainingClipIds: [], summaryLabel: baseSummary,
        paramGroup, paramKey, paramLabel, paramFrom: prevValue, paramTo: nextValue,
      };
    }

    let ctfText;
    try { ctfText = buildFxCtfText(nextBaseParams, amount, filterId, { label: entry.label || '', origin: entry.origin || 'unknown' }); }
    catch (err) { return { ok: false, statusCode: 400, error: err instanceof Error ? err.message : String(err) }; }
    for (const id of scopeIds) {
      const found = byId.get(id);
      if (found && isStillColorClip(found.clip)) {
        const reasons = stillUnsupportedReasons(layerPath, ctfText);
        if (reasons.length) return { ok: false, statusCode: 400, code: 'still-unsupported', error: gradeZh.still + id + gradeZh.stillAdjusted + reasons.join('、') + '）' };
      }
    }
    files.push({ path: layerPath, text: ctfText });
    affectedClipIds = scopeIds;
    summaryLabel = baseSummary;
    const valueFields = paramGroup === 'adjust' ? { from: prevValue, to: nextValue } : { fromPoints: prevValue.length, toPoints: nextValue.length };
    ledgerEvent = {
      eventId: baseEventId, type: 'filter.params', actor, agentId, filterId, label: entry.label || filterId,
      originOfFilter: entry.origin, paramGroup, paramKey, paramLabel, ...valueFields, amount,
      baseParams: nextBaseParams, paramsDigest: contentDigest(ctfText), clipIds: scopeIds,
      ...(sourceClipId ? { sourceClipId } : {}), ...(atIso ? { at: atIso } : {}),
    };
    inverseEvent = {
      eventId: baseEventId + ':undo', type: 'filter.params', actor: 'user', agentId, filterId, label: entry.label || filterId,
      baseParams: entry.baseParams || {}, clipIds: scopeIds, amount,
      ...(entry.paramsDigest ? { paramsDigest: entry.paramsDigest } : {}), ...(atIso ? { at: atIso } : {}),
    };
    return {
      ok: true, kind, styles: changedStyles(), files, ledgerEvent, inverseEvent, filterId, layerPath,
      label: entry.label || filterId, origin: entry.origin, amount, affectedClipIds, remainingClipIds: [], summaryLabel,
      paramGroup, paramKey, paramLabel, paramFrom: prevValue, paramTo: nextValue,
    };
  }

  return { ok: false, statusCode: 400, error: 'unreachable' };
}

/** Pure per-clip filter pill projection for UI and color-get (chain URL = enabled truth, ledger = disabled pills). */
export function projectClipFilterEntries(clipId, chainUrls, entriesMap) {
  const chain = Array.isArray(chainUrls) ? chainUrls : [];
  const entries = entriesMap || {};
  const byLayer = new Map(Object.values(entries).map((e) => [e.layerPath, e]));
  const seen = new Set();
  const out = [];
  for (const u of chain) {
    if (!byLayer.has(u)) continue;
    const e = byLayer.get(u);
    if (!e || seen.has(e.filterId)) continue;
    seen.add(e.filterId);
    out.push({
      filterId: e.filterId, layerPath: e.layerPath, label: e.label || e.filterId,
      origin: e.origin || 'unknown', presetId: e.presetId ?? null, amount: e.amount ?? 1,
      reason: e.reason ?? null, editedByPerson: Boolean(e.editedByPerson),
      enabled: true, groupScope: e.groupScope || 'clip',
      scopeClipIds: Array.isArray(e.scopeClipIds) ? e.scopeClipIds : [],
      params: null,
    });
  }
  // Disabled entries attached to this clip (URL intentionally absent from chain, kept in disabledClipIds)
  for (const e of Object.values(entries)) {
    if (!e || seen.has(e.filterId)) continue;
    const scope = Array.isArray(e.scopeClipIds) ? e.scopeClipIds : [];
    const dis = Array.isArray(e.disabledClipIds) ? e.disabledClipIds : [];
    if (scope.includes(clipId) && dis.includes(clipId) && !chain.includes(e.layerPath)) {
      seen.add(e.filterId);
      out.push({
        filterId: e.filterId, layerPath: e.layerPath, label: e.label || e.filterId,
        origin: e.origin || 'unknown', presetId: e.presetId ?? null, amount: e.amount ?? 1,
        reason: e.reason ?? null, editedByPerson: Boolean(e.editedByPerson),
        enabled: false, groupScope: e.groupScope || 'clip',
        scopeClipIds: scope, params: null,
      });
    }
  }
  for (const node of out) node.locked = Boolean(entries[node.filterId].lockedClipIds?.includes(clipId));
  return orderColorSteps(out, entries, clipId);
}

export function orderColorSteps(nodes, entries, clipId) {
  const result = nodes.filter(n => n.enabled);
  const pos = n => entries[n.filterId]?.positions?.[clipId] ?? Infinity;
  for (const n of nodes.filter(n => !n.enabled).sort((a, b) => pos(a) - pos(b))) result.splice(pos(n), 0, n);
  return result;
}
