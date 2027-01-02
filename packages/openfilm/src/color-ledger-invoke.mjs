/**
 * Thin Node wrapper around the `openfilm-color-ledger` Rust sidecar (stdin JSON -> stdout JSON).
 * Protocol ops: apply-event, get-state, unread, ack, reconcile, compact.
 * Rust owns cross-process locking, seq assignment, eventId dedup, JSONL append and atomic snapshot writes.
 */
import { gradeZh } from './i18n/color-ledger.zh-CN.mjs';
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, rmdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { unpacked } from './node-program.mjs';

function runSidecarAsync(bin, input, timeoutMs) {
  return new Promise((resolve) => {
    let child;
    try { child = spawn(bin, [], { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true }); }
    catch (e) { resolve({ ok: false, error: e instanceof Error ? e.message : String(e) }); return; }
    let out = '', err = '', done = false;
    const finish = (val) => { if (done) return; done = true; clearTimeout(timer); resolve(val); };
    const timer = setTimeout(() => { try { child.kill('SIGKILL'); } catch { /* gone */ } finish({ ok: false, error: 'color ledger sidecar timed out' }); }, timeoutMs);
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (d) => { out += d; if (out.length > 16 * 1024 * 1024) { try { child.kill('SIGKILL'); } catch { /* gone */ } } });
    child.stderr.setEncoding('utf8');
    child.stderr.on('data', (d) => { err += d; });
    child.on('error', (e) => finish({ ok: false, error: e instanceof Error ? e.message : String(e) }));
    child.on('close', (code) => {
      try { finish(JSON.parse(out.trim())); }
      catch { finish({ ok: false, error: err || `sidecar exited ${code}` }); }
    });
    child.stdin.on('error', () => { /* child closed early */ });
    child.stdin.end(input);
  });
}

// The sidecar persists extra event fields verbatim. Read the latest slot and
// lock data per clip from the durable log, even after recentEvents compaction.
export function projectSerialState(root, state) {
  const path = join(root, '.openfilm/color-events.jsonl');
  if (!state?.entries || !existsSync(path)) return state;
  const clips = new Map();
  const history = new Map();
  const layers = new Map(Object.values(state.entries).map(e => [e.layerPath, e]));
  for (const line of readFileSync(path, 'utf8').split('\n')) {
    if (!line.includes('"serial"') && !line.includes('"lutSources"')) continue;
    let ev;
    try { ev = JSON.parse(line); } catch { continue; }
    if (ev.seq > state.lastSeq) continue;
    if (ev.lutSources && state.entries[ev.filterId]) state.entries[ev.filterId].lutSources = ev.lutSources;
    if (!ev.serial?.after) continue;
    history.set(ev.eventId, ev);
    for (const clip of ev.serial.after) clips.set(clip.id, clip);
    for (const change of ev.serial.changes) {
      const entry = state.entries[change.to.filterId];
      if (entry) {
        entry.familyId = change.familyId;
        if (change.to.lutSources) entry.lutSources = change.to.lutSources;
      }
    }
  }
  for (const { id, urls, locked, styleFamily, links } of clips.values()) {
    let index = 0;
    for (const url of urls) {
      const entry = layers.get(url);
      if (!entry?.scopeClipIds.includes(id)) continue;
      if (styleFamily === (entry.familyId || entry.filterId)) (entry.styleClipIds ??= []).push(id);
      if (locked.includes(entry.filterId)) (entry.lockedClipIds ??= []).push(id);
      (entry.positions ??= Object.create(null))[id] = index++;
      const actual = links?.[entry.filterId];
      if (actual) (entry.lutLinks ??= Object.create(null))[id] = actual;
      (entry.slots ??= Object.create(null))[id] = Object.fromEntries([url, ...(actual ?? entry.linkedAfterUrls)].map(u => [u, urls.indexOf(u)]));
    }
  }
  Object.defineProperty(state, 'history', { value: id => history.get(id), configurable: true });
  return state;
}

/** Apply a single film edit's auxiliary events before the user-facing event. */
/** @returns {Promise<Record<string, any>>} */
async function stageEvents(root, plan) {
  if (!plan.ledgerEvent) return { ok: true, event: null };
  const events = [
    ...(plan.superseded || []).map(s => ({ type: 'filter.superseded', actor: plan.ledgerEvent.actor, filterId: s.filterId, label: s.label, clipIds: s.clipIds, supersededBy: plan.filterId })),
    ...(plan.events || []), plan.ledgerEvent, ...(plan.afterEvents || []),
  ];
  let result = { ok: true, event: plan.ledgerEvent };
  for (const [i, e] of events.entries()) {
    const event = e === plan.ledgerEvent ? e : { ...e, actor: e.actor || 'system', eventId: `${plan.ledgerEvent.eventId}:${i}` };
    const applied = await callLedger(root, { op: 'apply-event', event });
    if (!applied.ok) return applied;
    if (event === plan.ledgerEvent) result = applied;
  }
  return result;
}

// Let the existing Rust binary fold every event in isolation. Its log replays
// beyond the snapshot, so both files must be committed or restored together.
/**
 * @param {string} root
 * @param {Record<string, any> | ((stage: string) => Promise<Record<string, any>>)} prepare
 * @param {(plan: Record<string, any>) => Promise<string | void>} [commit]
 * @returns {Promise<Record<string, any>>}
 */
export async function applyLedgerPlan(root, prepare, commit = async () => {}) {
  const dir = join(root, '.openfilm');
  const lock = join(dir, 'color-ledger.lock'); // same mkdir exclusion as the Rust writer
  const conflict = { ok: false, statusCode: 409, code: 'conflict', error: gradeZh.staleLedger };
  let stage;
  let keepBackup = false;
  try {
    mkdirSync(dir, { recursive: true });
    stage = mkdtempSync(join(dir, 'color-plan-'));
    const work = join(stage, '.openfilm');
    mkdirSync(work);
    const files = ['color-events.jsonl', 'color-filters.json'].map(name => {
      const path = join(dir, name), pending = join(work, name), backup = join(stage, name);
      const read = () => existsSync(path) ? readFileSync(path, 'utf8') : null;
      const before = read();
      if (before !== null) {
        writeFileSync(pending, before);
        writeFileSync(backup, before);
      }
      return { path, pending, backup, read, before };
    });
    const plan = typeof prepare === 'function' ? await prepare(stage) : prepare;
    if (plan.ok === false) return plan;
    if (!plan.ledgerEvent) return { ok: true, event: null, plan };
    const result = await stageEvents(stage, plan);
    if (!result.ok) return result;
    try { mkdirSync(lock); }
    catch (err) { if (err.code === 'EEXIST') return conflict; throw err; }
    const published = [];
    try {
      // Check the full bytes, including cursor-only changes without a new seq.
      if (files.some(f => f.read() !== f.before) || (plan.isCurrent && !plan.isCurrent())) return conflict;
      for (const file of files) {
        renameSync(file.pending, file.path);
        published.push(file);
      }
      const filmRev = await commit(plan); // film revision check and write last
      return { ...result, plan, filmRev };
    } catch (err) {
      const failures = [];
      for (const file of published.reverse()) {
        try {
          if (file.before === null) rmSync(file.path);
          else renameSync(file.backup, file.path);
        } catch (failure) { failures.push(String(failure)); }
      }
      if (failures.length) {
        keepBackup = true;
        throw new Error(gradeZh.rollbackFailed(err, stage, failures.join('、')));
      }
      throw err;
    } finally {
      rmdirSync(lock);
    }
  } catch (err) {
    return { ok: false, statusCode: err.statusCode || 500, code: err.kind ?? err.code, error: err.message };
  } finally {
    if (stage && !keepBackup) {
      try { rmSync(stage, { recursive: true, force: true }); } catch { /* cleanup cannot undo a committed edit */ }
    }
  }
}

export const LEDGER_PROTOCOL_OPS = Object.freeze(['apply-event', 'get-state', 'unread', 'ack', 'reconcile', 'compact']);

/** @param {Record<string, string | undefined>} [env] */
export function resolveLedgerBinary(env = process.env) {
  if (env.OPENFILM_COLOR_LEDGER_BIN) return env.OPENFILM_COLOR_LEDGER_BIN;
  const exe = process.platform === 'win32' ? 'openfilm-color-ledger.exe' : 'openfilm-color-ledger';
  return unpacked(fileURLToPath(new URL(`../bin/color-ledger/${process.platform}-${process.arch}/${exe}`, import.meta.url)));
}

/** @param {string} root @param {Record<string, any>} payload @param {{ timeoutMs?: number }} [opts] */
/** @param {string} root @param {Record<string, any>} payload @param {{ timeoutMs?: number }} [opts] @returns {Promise<Record<string, any>>} */
export async function callLedger(root, payload, { timeoutMs = 8000 } = {}) {
  const bin = resolveLedgerBinary();
  if (!existsSync(bin)) return { ok: false, error: `color ledger binary not found at ${bin}` };
  const result = await runSidecarAsync(bin, JSON.stringify({ ...payload, root }), timeoutMs);
  if (result.ok && payload.op === 'get-state') projectSerialState(root, result.state);
  return result;
}

/** Synchronous variant for person-edits' synchronous noteFor/noteSaid contract. */
/** @param {string} root @param {Record<string, any>} payload @param {{ timeoutMs?: number }} [opts] @returns {Record<string, any>} */
export function callLedgerSync(root, payload, { timeoutMs = 5000 } = {}) {
  const bin = resolveLedgerBinary();
  if (!existsSync(bin)) return { ok: false, error: `color ledger binary not found at ${bin}` };
  try {
    const stdout = execFileSync(bin, [], {
      input: JSON.stringify({ ...payload, root }),
      encoding: 'utf8',
      maxBuffer: 16 * 1024 * 1024,
      timeout: timeoutMs,
      windowsHide: true,
    });
    return JSON.parse(String(stdout).trim());
  } catch (err) {
    const e = /** @type {any} */ (err);
    if (e?.stdout) {
      try {
        const parsed = JSON.parse(String(e.stdout).trim());
        if (parsed && typeof parsed === 'object') return parsed;
      } catch { /* fall through */ }
    }
    return { ok: false, error: e instanceof Error ? e.message : String(err) };
  }
}
