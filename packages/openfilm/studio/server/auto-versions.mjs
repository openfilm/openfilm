// @ts-check
/**
 * Versions saved on their own while a project is worked on, when the person turned Auto versions on (prefs.mjs
 * `autoVersions`). Only for projects open in Studio (the ones someone watches), and only when something changed since
 * the last version (history.mjs saveVersion gives null otherwise). The moments:
 *
 *   an app's agent starts a turn     what was there before it ('agent'), to come back to if the turn goes wrong
 *   that turn ends                   what it did ('auto')
 *   the folder rests for IDLE_MS     after the person's edits, or an agent's that the app does not run ('auto'); at
 *                                    most MAX_MS after the first change of a stretch of work that never rests
 *   the project is closed, or       what changed since the last version, if a rest was still awaited ('auto')
 *   Studio is
 *
 * One that cannot be saved (a full disk, a folder that may not be written) is tried again, less and less often, and
 * said once (`failed`), so the person knows that nothing is kept meanwhile; said again when one is saved (error null).
 *
 *   const auto = createAutoVersions({ on: () => readPrefs().autoVersions, working: agentIn, roots: watchers.roots, save, failed });
 *   auto.changed(root)   // on each change of the folder
 *   auto.start() … auto.stop()   // turned off: what is awaited is let go
 *   await auto.close()   // Studio closes: what is awaited is saved
 */

export const IDLE_MS = 2 * 60_000;
export const MAX_MS = 10 * 60_000;
/** How often whether an app's agent is working is looked at. */
export const POLL_MS = 3_000;
/** The first wait after one that could not be saved; twice as long each time after, to RETRY_MAX_MS. */
export const RETRY_MS = 60_000;
export const RETRY_MAX_MS = 30 * 60_000;
/** How long Studio waits, closing, for what it saves: a version cut short is not made, and harms nothing. */
export const CLOSE_MS = 4_000;

/**
 * @param {{ on: () => boolean, working: (root: string) => boolean, roots: () => string[],
 *   save: (root: string, kind: 'auto' | 'agent') => Promise<unknown>, failed?: (root: string, error: Error | null) => void,
 *   idleMs?: number, maxMs?: number, pollMs?: number, retryMs?: number }} o
 */
export function createAutoVersions({ on, working, roots, save, failed, idleMs = IDLE_MS, maxMs = MAX_MS, pollMs = POLL_MS, retryMs = RETRY_MS }) {
  /** @typedef {{ timer: NodeJS.Timeout | null, since: number | null, agent: boolean, fails: number, error?: Error }} Project */
  /** @type {Map<string, Project>} per project */
  const projects = new Map();
  /** @type {Set<Promise<void>>} the versions being saved */
  const saving = new Set();
  /** @type {NodeJS.Timeout | null} */
  let polling = null;

  const of = (/** @type {string} */ root) => {
    let p = projects.get(root);
    if (!p) { p = { timer: null, since: null, agent: working(root), fails: 0 }; projects.set(root, p); }
    return p;
  };
  const waitFor = (/** @type {string} */ root, /** @type {Project} */ p, /** @type {number} */ ms) => {
    if (p.timer) clearTimeout(p.timer);
    p.timer = setTimeout(() => saveNow(root, 'auto'), ms);
    p.timer.unref?.();
  };
  const saveNow = (/** @type {string} */ root, /** @type {'auto' | 'agent'} */ kind) => {
    const p = projects.get(root);
    if (p) { if (p.timer) clearTimeout(p.timer); p.timer = null; p.since = null; }
    if (!on()) return;
    const run = (async () => {
      try {
        await save(root, kind);
        if (p?.fails) failed?.(root, null);
        if (p) { p.fails = 0; delete p.error; }
      } catch (e) {
        if (!p) return;
        p.fails += 1;
        p.error = e instanceof Error ? e : new Error(String(e));
        if (p.fails === 1) failed?.(root, p.error);
        /* again later, unless the folder changes meanwhile, or the project was closed */
        if (projects.get(root) === p && !p.timer) waitFor(root, p, Math.min(retryMs * 2 ** (p.fails - 1), RETRY_MAX_MS));
      }
    })();
    saving.add(run);
    void run.finally(() => saving.delete(run));
  };

  const poll = () => {
    const open = new Set(roots());
    for (const [root, p] of projects) {
      if (open.has(root)) continue;
      if (p.timer && on()) saveNow(root, 'auto');
      else if (p.timer) clearTimeout(p.timer);
      projects.delete(root);
    }
    if (!on()) return;
    for (const root of open) {
      const p = of(root);
      const now = working(root);
      if (now === p.agent) continue;
      p.agent = now;
      saveNow(root, now ? 'agent' : 'auto');
    }
  };
  const stop = () => {
    if (polling) clearInterval(polling);
    polling = null;
    for (const p of projects.values()) if (p.timer) clearTimeout(p.timer);
    projects.clear();
  };

  return {
    /** The folder at `root` changed: a version once it rests, unless an app's agent is mid-turn (saved when it ends). */
    changed(/** @type {string} */ root) {
      if (!on()) return;
      const p = of(root);
      if (p.agent) return;
      p.since ??= Date.now();
      const rest = Math.max(0, Math.min(idleMs, p.since + maxMs - Date.now()));
      waitFor(root, p, p.fails ? Math.max(rest, Math.min(retryMs * 2 ** (p.fails - 1), RETRY_MAX_MS)) : rest);
    },
    poll,
    /** Why the last version of a project could not be saved on its own; null: it could, or none was due. @param {string} root */
    failing: (root) => projects.get(root)?.error ?? null,
    start() {
      polling ??= setInterval(poll, pollMs);
      polling.unref?.();
    },
    stop,
    /** Save what is still awaited, and wait for it, `ms` at most. */
    async close(ms = CLOSE_MS) {
      for (const [root, p] of [...projects]) if (p.timer && !p.fails) saveNow(root, 'auto');
      stop();
      if (!saving.size) return;
      /** @type {NodeJS.Timeout | undefined} */
      let timer;
      await Promise.race([Promise.all(saving), new Promise((done) => { timer = setTimeout(done, ms); })]);
      clearTimeout(timer);
    },
  };
}
