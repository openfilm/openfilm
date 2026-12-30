// @ts-check
/**
 * Film plugin's single-writer color filter service and HTTP handlers (`/api/plugins/film/projects/:project/color-filters`).
 * Serializes chain (film.html) + fx `.ctf` writes per project, then delegates JSONL/cursor/snapshot persistence to the
 * Rust sidecar (`openfilm-color-ledger`). Chain URLs in `style` are the only truth for whether a filter is enabled.
 */
import { gradeZh } from './i18n/color-ledger.zh-CN.mjs';
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, unlinkSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { OUTPUT, SDR_INPUT, pageStages } from 'openfilm/color';
import { writeAtomic } from 'openfilm/plugin-server';
import { applyLedgerPlan, callLedger, projectSerialState } from 'openfilm/kernel/color-ledger-invoke';
import {
  buildReconcilePayloadFromFilm, isStillColorClip, planColorFilterActionFromFilm,
} from 'openfilm/kernel/color-ledger-params';
import { readPrefs } from 'openfilm/kernel/server/prefs';
import { appendProjectProvenance } from 'openfilm/kernel/server/color-provenance';
import { editProjectFilm, readProjectFilm, revOf } from './film.mjs';
import { computeStateRev, readTextAt } from './color-state-rev.mjs';

/** @type {Map<string, Promise<unknown>>} */
const queues = new Map();

/** @template T @param {string} root @param {() => Promise<T>} fn @returns {Promise<T>} */
export function enqueueColorLedger(root, fn) {
  const prev = queues.get(root) ?? Promise.resolve();
  const run = prev.then(fn, fn);
  const settled = run.then(() => {}, () => {});
  queues.set(root, settled);
  void settled.then(() => { if (queues.get(root) === settled) queues.delete(root); });
  return run;
}

/** @param {string} root @returns {Record<string, any> | null} */
export function readLedgerSnapshotSync(root) {
  try {
    const p = join(root, '.openfilm/color-filters.json');
    if (!existsSync(p)) return null;
    const s = JSON.parse(readFileSync(p, 'utf8'));
    return s && typeof s === 'object' && s.entries ? projectSerialState(root, s) : null;
  } catch { return null; }
}

/** Bounded tail of .openfilm/color-events.jsonl (for summaries, never fed whole into model context). */
/** @param {string} root @param {number} [maxLines] @returns {Record<string, any>[]} */
export function readRecentEventLines(root, maxLines = 300) {
  try {
    const p = join(root, '.openfilm/color-events.jsonl');
    if (!existsSync(p)) return [];
    const lines = readFileSync(p, 'utf8').split('\n').filter(Boolean);
    return lines.slice(-Math.max(1, Math.min(2000, maxLines))).map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
  } catch { return []; }
}

/** Project-relative looks path whitelist for filter `.ctf` and imported `.cube` files (no traversal / arbitrary paths). */
/** @param {string} root @param {string} rel */
function safeAbs(root, rel) {
  if (typeof rel !== 'string' || !/^looks\/(?:[^/\\\0]+\.ctf|luts\/[^/\\\0]+\.cube)$/.test(rel)) return null;
  return join(root, rel);
}

/** @param {string} root @param {string} rel */
function readTextSafe(root, rel) {
  const abs = safeAbs(root, rel);
  if (!abs || !existsSync(abs)) return null;
  try { return readFileSync(abs, 'utf8'); } catch { return null; }
}

/** @param {string} root @returns {Promise<Record<string, any>>} */
export async function reconcileLedgerWithFilm(root) {
  const film = await readProjectFilm(root);
  if (!film.value) return { ok: false, error: (film.problems ?? []).join('; ') || 'film.html unreadable' };
  const payload = buildReconcilePayloadFromFilm(film.value, readLedgerSnapshotSync(root), (/** @type {string} */ rel) => readTextSafe(root, rel));
  const r = await callLedger(root, { op: 'reconcile', ...payload });
  return r.ok ? r : { ok: false, error: r.error || 'reconcile failed' };
}

/** @param {string} root @param {string} base @param {Record<string, any>} plan */
async function writeColorEdit(root, base, plan) {
  /** @type {Array<{ abs: string, oldText: string | null, text: string }>} */
  const backups = [];
  try {
    for (const f of plan.files || []) {
      const abs = safeAbs(root, f.path);
      if (!abs || typeof f.text !== 'string') throw new Error(gradeZh.badPath + f.path);
      const oldText = existsSync(abs) ? readFileSync(abs, 'utf8') : null;
      mkdirSync(dirname(abs), { recursive: true });
      await writeAtomic(abs, f.text, 'utf8');
      backups.push({ abs, oldText, text: f.text });
    }
    if (plan.styles?.length) {
      const edits = plan.styles.map((/** @type {any} */ s) => ({ clip: s.id, prop: 'style', value: s.style }));
      const edited = await editProjectFilm(root, base, [{ op: 'props', edits }], { by: 'studio' });
      return edited.rev;
    }
  } catch (err) {
    const failures = [];
    for (const b of backups.reverse()) {
      try {
        if (readFileSync(b.abs, 'utf8') !== b.text) throw new Error(gradeZh.fileChanged + b.abs);
        if (b.oldText === null) unlinkSync(b.abs);
        else await writeAtomic(b.abs, b.oldText, 'utf8');
      } catch (failure) { failures.push(String(failure)); }
    }
    if (failures.length) throw new Error(gradeZh.rollbackError(err, failures.join('、')));
    throw err;
  }
  return base;
}

/** @param {string} root @param {Record<string, any>} entry */
async function recordProvenance(root, entry) {
  try { await appendProjectProvenance(root, entry); } catch { /* side-channel only: health card, never fail filter op */ }
}

const standardTransformFile = (/** @type {string} */ name) => fileURLToPath(import.meta.resolve(`openfilm/color/transforms/${name}`));
/** @type {Readonly<Record<string, string>> | null} */
let cachedStandard = null;

/** Standard SDR input/output transforms, by their looks/ chain path (same files color-set's standardTransforms uses). */
function standardTransforms() {
  if (!cachedStandard) {
    cachedStandard = Object.freeze({
      [SDR_INPUT]: readFileSync(standardTransformFile('in-rec709.ctf'), 'utf8'),
      [OUTPUT]: readFileSync(standardTransformFile('out-rec709.ctf'), 'utf8'),
    });
  }
  return cachedStandard;
}

/** @param {(rel: string) => string | null} readText */
function makeOpts(readText) {
  return {
    randomHex: randomBytes(5).toString('hex'),
    randomFilterId: randomBytes(5).toString('hex'),
    readText,
    standard: standardTransforms(),
    nowIso: new Date().toISOString(),
  };
}

/** @param {string} root @param {string} stage @param {Awaited<ReturnType<typeof readProjectFilm>>} film @param {Record<string, any>} body */
async function prepareColorEdit(root, stage, film, body) {
  const readText = (/** @type {string} */ rel) => readTextSafe(root, rel);
  // Even a no-change reconcile updates timestamps. Never run it on the live
  // ledger before the whole edit is known to be valid.
  const payload = buildReconcilePayloadFromFilm(film.value, readLedgerSnapshotSync(stage), readText);
  const reconciled = await callLedger(stage, { op: 'reconcile', ...payload });
  if (!reconciled.ok) return { ...reconciled, statusCode: 500 };
  const snap = readLedgerSnapshotSync(stage) ?? { entries: {} };
  const nextPlan = /** @type {Record<string, any>} */ (planColorFilterActionFromFilm(film.value, snap, body, { ...makeOpts(readText), history: snap.history }));
  if (!nextPlan.ok) return nextPlan;
  // Recheck after queueing, against the actual targets resolved by the planner.
  if (body.baseRev !== undefined) {
    const clips = (film.value?.tracks ?? []).flatMap(t => t.clips).filter(c => nextPlan.affectedClipIds?.includes(c.id));
    // The ledger bytes are compared under the writer lock. Re-read the film
    // and grades under that same lock after the sidecar has staged its events.
    nextPlan.isCurrent = () => revOf(readFileSync(join(root, 'film.html'))) === film.rev &&
      computeStateRev(film.rev, clips, readTextAt(root), snap.entries) === body.baseRev;
    if (!nextPlan.isCurrent()) {
      return { ok: false, statusCode: 409, code: 'conflict', error: gradeZh.staleState };
    }
  }

  // Still clips: linked LUT `.cube` files must render on images too (no fake capsule that does not change picture)
  if (nextPlan.kind === 'add') {
    const stillTargets = (nextPlan.affectedClipIds || []).filter((/** @type {string} */ cid) => {
      for (const tr of film.value?.tracks || []) {
        const c = (tr.clips || []).find((x) => x.id === cid);
        if (c) return isStillColorClip(c);
      }
      return false;
    });
    if (stillTargets.length) {
      for (const lp of nextPlan.ledgerEvent?.linkedAfterUrls || []) {
        if (!/\.cube$/i.test(lp)) continue;
        const text = (nextPlan.files || []).find((/** @type {any} */ f) => f.path === lp)?.text ?? readTextSafe(root, lp);
        const stages = text != null ? pageStages([{ name: lp, text }]) : null;
        if (!stages || (stages.skipped && stages.skipped.length)) {
          return { ok: false, statusCode: 400, code: 'still-unsupported', error: gradeZh.still + stillTargets.join(', ') + gradeZh.unsupportedLut + (stages?.skipped || [gradeZh.unreadable]).join('、') + gradeZh.noEntry };
        }
      }
    }
  }
  return nextPlan;
}

/** @param {string} root @param {Record<string, any>} body @param {string} tool @returns {Promise<Record<string, any>>} */
async function runExecuteUnlocked(root, body, tool) {
  let evRes;
  for (let attempt = 0; attempt < 3; attempt++) {
    await drainPendingEvents(root);
    const film = await readProjectFilm(root);
    if (!film.value) return { ok: false, statusCode: 400, error: gradeZh.badFilm };
    evRes = await applyLedgerPlan(root,
      (/** @type {string} */ stage) => prepareColorEdit(root, stage, film, body),
      (/** @type {Record<string, any>} */ plan) => writeColorEdit(root, film.rev, plan));
    if (evRes.ok) break;
    if (evRes.code !== 'conflict') return { statusCode: 500, ...evRes };
  }
  if (!evRes?.ok) return { ok: false, statusCode: 409, code: 'conflict', error: evRes?.error || gradeZh.writeConflict };
  const { plan, filmRev = (await readProjectFilm(root)).rev } = evRes;
  const st = await callLedger(root, { op: 'get-state' });

  if (!plan.noop) await recordProvenance(root, {
    source: (body.actor?.type || plan.ledgerEvent.actor) === 'agent' ? 'agent' : 'panel',
    tool, summaryLabel: plan.summaryLabel || plan.kind,
    clipIds: plan.affectedClipIds || [], filterId: plan.filterId,
    changes: { kind: plan.kind, amount: plan.amount, label: plan.label, origin: plan.origin },
  });

  return {
    ok: true, mode: 'execute', kind: plan.kind, filterId: plan.filterId, layerPath: plan.layerPath,
    label: plan.label, origin: plan.origin, amount: plan.amount, affectedClipIds: plan.affectedClipIds,
    remainingClipIds: plan.remainingClipIds || [],
    superseded: (plan.superseded || []).map((/** @type {any} */ s) => ({ filterId: s.filterId, label: s.label, clipIds: s.clipIds })),
    preservedHandTuned: plan.preservedHandTuned || [],
    summaryLabel: plan.summaryLabel || plan.kind,
    noop: Boolean(plan.noop),
    ...(plan.kind === 'adjust-param' ? { paramGroup: plan.paramGroup, paramKey: plan.paramKey, paramLabel: plan.paramLabel, paramFrom: plan.paramFrom, paramTo: plan.paramTo } : {}),
    inverseAction: plan.inverseAction, inverseActions: plan.inverseActions, stylesChanged: Boolean(plan.styles?.length),
    ledgerEvent: evRes.event || plan.ledgerEvent || null,
    inverseEvent: plan.inverseEvent ? { ...plan.inverseEvent, eventId: plan.ledgerEvent.eventId + ':undo' } : null,
    filmRev, ledgerOk: Boolean(evRes.ok), state: st.ok ? st.state : undefined,
  };
}

/** @param {string} root @param {Record<string, any>} body @returns {Promise<Record<string, any>>} */
export async function runColorFilterAction(root, body = {}, tool = 'color-filter-entry') {
  const mode = body.mode || 'execute';
  if (mode === 'prepare') {
    return enqueueColorLedger(root, async () => {
      await drainPendingEvents(root);
      await reconcileLedgerWithFilm(root);
      const film = await readProjectFilm(root);
      if (!film.value) return { ok: false, statusCode: 400, error: gradeZh.badFilm };
      const snap = readLedgerSnapshotSync(root) ?? { entries: {} };
      const plan = /** @type {Record<string, any>} */ (planColorFilterActionFromFilm(film.value, snap, body, { ...makeOpts((/** @type {string} */ rel) => readTextSafe(root, rel)), history: snap.history }));
      return plan.ok ? { ...plan, mode: 'prepare' } : plan;
    });
  }
  if (mode === 'reconcile-only') {
    return enqueueColorLedger(root, async () => {
      await drainPendingEvents(root);
      const r = await reconcileLedgerWithFilm(root);
      const st = await callLedger(root, { op: 'get-state' });
      return { ok: true, mode: 'reconcile-only', reconciled: Boolean(r.ok), state: st.ok ? st.state : (readLedgerSnapshotSync(root) || { entries: {} }) };
    });
  }
  if (mode === 'record-only') {
    return enqueueColorLedger(root, async () => {
      const ev = body.ledgerEvent;
      if (!ev || typeof ev !== 'object' || typeof ev.eventId !== 'string' || !ev.eventId || ev.eventId.length > 128) {
        return { ok: false, statusCode: 400, error: gradeZh.recordId };
      }
      const entry = readLedgerSnapshotSync(root)?.entries?.[ev.filterId];
      if (ev.serial || entry?.lockedClipIds?.length) return { ok: false, statusCode: 409, error: gradeZh.serialValidation };
      const r = await callLedger(root, { op: 'apply-event', event: ev });
      if (!r.ok) return { ok: false, statusCode: 500, error: r.error || gradeZh.writeFailed };
      return { ok: true, mode: 'record-only', event: r.event, duplicate: Boolean(r.duplicate) };
    });
  }
  return enqueueColorLedger(root, () => runExecuteUnlocked(root, body, tool));
}

/** @param {string} root @returns {Promise<Record<string, any>>} */
export async function colorLedgerGet(root) {
  return enqueueColorLedger(root, async () => {
    await drainPendingEvents(root);
    const r = await reconcileLedgerWithFilm(root);
    const st = await callLedger(root, { op: 'get-state' });
    return { ok: true, state: st.ok ? st.state : (readLedgerSnapshotSync(root) || { entries: {} }), reconciled: Boolean(r.ok) };
  });
}

/** @param {string} root @param {Record<string, any>} body @param {(ev: Record<string, any>) => void} [emit] @returns {Promise<Record<string, any>>} */
export async function colorLedgerPost(root, body, emit) {
  const res = await runColorFilterAction(root, body || {});
  if (res.ok && (body?.mode || 'execute') !== 'record-only') {
    try { emit?.({ type: 'color-filters' }); } catch { /* best-effort push */ }
  }
  if (res.ok && body?.mode === 'record-only' && body.broadcast !== false) {
    try { emit?.({ type: 'color-filters' }); } catch { /* best-effort push */ }
  }
  // Q3 setting (default false): only a real user's removal of an AI-origin filter can request an immediate AI reply.
  if (res.ok && res.kind === 'remove' && res.ledgerEvent?.actor === 'user' && (res.origin || res.ledgerEvent?.originOfFilter) === 'agent') {
    try {
      if (readPrefs().colorFilterDeleteNotify === true) {
        const info = {
          filterId: res.filterId, label: res.label, clipIds: res.affectedClipIds || [],
          line: gradeZh.removedByUser(res.label, (res.affectedClipIds || []).join(', ')),
          at: new Date().toISOString(),
        };
        try { emit?.({ type: 'color-filter-reply', ...info }); } catch { /* push to open pages */ }
      }
    } catch { /* never fail a completed removal on notify plumbing */ }
  }
  return res;
}

/** @param {string} root */
export async function drainPendingEvents(root) {
  const dir = join(root, '.openfilm/pending-color-events');
  if (!existsSync(dir)) return 0;
  let n = 0;
  try {
    for (const f of readdirSync(dir).filter((x) => x.endsWith('.json')).sort()) {
      const p = join(dir, f);
      try {
        const ev = JSON.parse(readFileSync(p, 'utf8'));
        const r = await callLedger(root, { op: 'apply-event', event: ev });
        if (r.ok && existsSync(p)) unlinkSync(p);
        if (r.ok) n++;
      } catch { /* keep for next drain */ }
    }
  } catch { /* ignore */ }
  return n;
}

/** Debounced reconcile after person film edits so external removals reach the event log and open pages. */
const timers = new Map();
/** @param {string} root */
export function scheduleColorLedgerReconcile(root) {
  const prev = timers.get(root);
  if (prev) clearTimeout(prev);
  timers.set(root, setTimeout(() => {
    timers.delete(root);
    void enqueueColorLedger(root, async () => {
      await drainPendingEvents(root);
      await reconcileLedgerWithFilm(root);
      try { emitToRoot?.(root, { type: 'color-filters' }); } catch { /* optional */ }
    }).catch(() => {});
  }, 400));
  timers.get(root)?.unref?.();
}

/** @type {((root: string, ev: Record<string, any>) => void) | null} */
let emitToRoot = null;
/** @param {(root: string, ev: Record<string, any>) => void} fn */
export function setColorLedgerEmitter(fn) { emitToRoot = fn; }
