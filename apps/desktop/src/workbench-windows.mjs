// @ts-check
/**
 * Editors in windows of their own: a workbench of a project's tab (Cut, the canvas) taken out of the main window into
 * a window that shows it alone, beside the main window or on another screen, to cut with the chat on one side and the
 * editor on the other (River, 2026-12-07: many people work on split screens, so a plugin's tab, Cut's say,
 * opens in a window of its own). Only what they are and where; main.mjs makes their windows. Reads no Electron
 * module, so `node --test` can use it.
 *
 * Rules: a workbench of a project is in one place at a time, the main window's tabs or a window of its own (one window
 * per workbench of a project); the window shows that workbench alone, the chat staying in the main window, where what
 * is pointed at in it goes; closed, its workbench is back among the project's tabs. Where each was is kept, to open
 * there again, and those open as the app quits open again as it opens.
 */

/** @typedef {{ x: number, y: number, width: number, height: number }} Box */
/**
 * `projectId`: the project of the main window's tab (a timeline of it shown is still that project's); `page`: the
 * project the window's page shows (that timeline's, or the project's own); `open`: shown now, or left open as the app quit.
 * @typedef {{ projectId: string, page: string, workbench: string, bounds: Box | null, open: boolean }} BenchWindow
 */

/** The most windows kept (where each was), the open ones first. */
const KEPT = 40;
/** How far down and right a new window opens of another opened where it would be. */
const CASCADE = 28;
/** A window's least size: an editor's top bar and a little of its panes. */
export const BENCH_MIN = { width: 640, height: 420 };
const ID = /^[\w-]{1,200}$/;
/**
 * A workbench's name, as the plugin that brings it gives it: any plugin's, a person's own and the Community's too
 * (`local/screening`, a uid): any characters but control ones. The app never tells one workbench from another.
 */
export const WORKBENCH_NAME = /^[^\u0000-\u001f\u007f]{1,200}$/;
const finite = (/** @type {unknown} */ n) => typeof n === 'number' && Number.isFinite(n);

/** @param {unknown} b @returns {Box | null} */
function boxOf(b) {
  const box = /** @type {Partial<Box> | null} */ (b && typeof b === 'object' ? b : null);
  if (!box || ![box.x, box.y, box.width, box.height].every(finite)) return null;
  return { x: Math.round(/** @type {number} */ (box.x)), y: Math.round(/** @type {number} */ (box.y)),
    width: Math.max(BENCH_MIN.width, Math.round(/** @type {number} */ (box.width))), height: Math.max(BENCH_MIN.height, Math.round(/** @type {number} */ (box.height))) };
}

/**
 * The windows as kept (window.json's `windows`), made sensible: one per workbench of a project, each with ids that
 * name a project and a workbench.
 * @param {unknown} raw @returns {BenchWindow[]}
 */
export function readBenchWindows(raw) {
  if (!Array.isArray(raw)) return [];
  /** @type {BenchWindow[]} */
  const out = [];
  const seen = new Set();
  for (const w of raw.slice(0, KEPT)) {
    if (!w || typeof w !== 'object') continue;
    const { projectId, page, workbench } = /** @type {Record<string, unknown>} */ (w);
    if (typeof projectId !== 'string' || !ID.test(projectId) || typeof workbench !== 'string' || !WORKBENCH_NAME.test(workbench)) continue;
    const key = `${projectId}\u0000${workbench}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ projectId, workbench, page: typeof page === 'string' && ID.test(page) ? page : projectId,
      bounds: boxOf(/** @type {Record<string, unknown>} */ (w).bounds), open: /** @type {Record<string, unknown>} */ (w).open === true });
  }
  return out;
}

/** @param {{ saved?: unknown }} [opts] */
export function createBenchWindows({ saved = null } = {}) {
  let all = readBenchWindows(saved);
  const find = (/** @type {string} */ projectId, /** @type {string} */ workbench) => all.find((w) => w.projectId === projectId && w.workbench === workbench) ?? null;
  /** last touched first: the one kept longest without being opened goes when there are too many */
  const touch = (/** @type {BenchWindow} */ w) => { all = [w, ...all.filter((x) => x !== w)].slice(0, KEPT); };
  return {
    /** The windows open now, as the pages are told of them. */
    list: () => all.filter((w) => w.open).map(({ projectId, page, workbench }) => ({ projectId, page, workbench })),
    /** Those left open as the app last quit, to open again (main.mjs drops those of projects no longer in a tab). */
    toRestore: () => all.filter((w) => w.open).map((w) => ({ ...w })),
    get: find,
    /**
     * A workbench into a window of its own (the one it was in before, where it was: its bounds). → it
     * @param {{ projectId: string, page?: string, workbench: string }} opts
     */
    open({ projectId, page = projectId, workbench }) {
      const w = find(projectId, workbench) ?? { projectId, page, workbench, bounds: null, open: false };
      w.page = page;
      w.open = true;
      touch(w);
      return { ...w };
    },
    /** Its window closed: the workbench is the main window's again (where it was is kept). → whether it was open */
    close(/** @type {string} */ projectId, /** @type {string} */ workbench) {
      const w = find(projectId, workbench);
      if (!w?.open) return false;
      w.open = false;
      return true;
    },
    /** Those of these projects closed (their tabs closed, or the projects gone). → those closed */
    closeProjects(/** @type {Iterable<string>} */ projectIds) {
      const gone = new Set(projectIds);
      const closed = all.filter((w) => w.open && gone.has(w.projectId));
      for (const w of closed) w.open = false;
      return closed.map(({ projectId, workbench }) => ({ projectId, workbench }));
    },
    /** Where its window is now (moved, resized), or the timeline its page shows now. */
    moved(/** @type {string} */ projectId, /** @type {string} */ workbench, /** @type {unknown} */ bounds) {
      const w = find(projectId, workbench);
      const box = boxOf(bounds);
      if (w && box) w.bounds = box;
    },
    /** As kept for next time (window.json's `windows`). */
    saved: () => all.map((w) => ({ ...w })),
  };
}

/**
 * Where a workbench's new window goes, in the screen's px. Dropped there (`at`: the pointer as its tab was dragged out
 * of the main window): its top bar under the pointer, as a browser's tab dragged out. Else where it was last time,
 * on a screen still there; else beside the main window, a little down and right of it, the main window's size at most,
 * and down and right of another editor's window there (`taken`: theirs, open now), as a system cascades new windows,
 * so none opens right over another. Always on the screen it is mostly on, whole.
 * @param {{ at?: { x: number, y: number } | null, kept?: Box | null, main: Box,
 *   displays: Array<{ workArea: Box }>, taken?: Box[] }} opts
 * @returns {Box}
 */
export function placeBenchWindow({ at = null, kept = null, main, displays, taken = [] }) {
  const size = kept ? { width: kept.width, height: kept.height }
    : { width: Math.max(BENCH_MIN.width, Math.round(main.width * 0.8)), height: Math.max(BENCH_MIN.height, Math.round(main.height * 0.85)) };
  /* the pointer 120 px in from its left, on the middle of its top bar */
  const wanted = at && finite(at.x) && finite(at.y) ? { x: Math.round(at.x) - 120, y: Math.round(at.y) - 18, ...size }
    : kept ? { ...kept }
    : { x: main.x + 48, y: main.y + 48, ...size };
  if (!at && !kept) for (let i = 0; i < 12 && taken.some((b) => Math.abs(b.x - wanted.x) < CASCADE / 2 && Math.abs(b.y - wanted.y) < CASCADE / 2); i++) { wanted.x += CASCADE; wanted.y += CASCADE; }
  const point = at ?? { x: wanted.x + wanted.width / 2, y: wanted.y + 18 };
  const inside = (/** @type {Box} */ a) => point.x >= a.x && point.x < a.x + a.width && point.y >= a.y && point.y < a.y + a.height;
  const overlap = (/** @type {Box} */ a) => Math.max(0, Math.min(a.x + a.width, wanted.x + wanted.width) - Math.max(a.x, wanted.x))
    * Math.max(0, Math.min(a.y + a.height, wanted.y + wanted.height) - Math.max(a.y, wanted.y));
  const areas = displays.map((d) => d.workArea);
  const area = areas.find(inside) ?? [...areas].sort((a, b) => overlap(b) - overlap(a))[0] ?? null;
  if (!area) return wanted;
  const width = Math.min(wanted.width, area.width);
  const height = Math.min(wanted.height, area.height);
  return {
    x: Math.max(area.x, Math.min(wanted.x, area.x + area.width - width)),
    y: Math.max(area.y, Math.min(wanted.y, area.y + area.height - height)),
    width, height,
  };
}
