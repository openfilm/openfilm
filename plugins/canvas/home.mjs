// @ts-check
/**
 * Where a project's canvases are kept, whichever part of it is shown (River, 2026-12-10: "the canvas should be the
 * project's, not bound to a timeline").
 *
 * A project can hold parts (openfilm's project-folder.mjs projectParts: its timelines under timelines/, a compound
 * clip's film under parts/, a cover under covers/), each a project folder of its own that Studio shows in the project's
 * page in place of its first timeline, with a page of its own. The canvas is the project's: its boards
 * (`.openfilm/canvas.json`, `.openfilm/canvases/*.json`) and what they made (`.openfilm/canvas-made.json`) are kept in
 * the project's folder, the outermost (`root`), whichever part asks, so every timeline shows the same canvases. They
 * were each part's own before, and a person who had made a second timeline found its canvas near empty and thought
 * their nodes gone (a person's report, 2026-12-09); what a part kept is brought into the project's once (adopt.mjs).
 *
 * A part's page names the project's files from where it is (`assets/a.png` is `../../assets/a.png` from
 * timelines/Vertical/, as Studio lists them there), and its own from itself: a board goes to it so named, and what it
 * sends is kept as the project names it (`intoProject`, `intoPart`, `named`).
 */
import { stat } from 'node:fs/promises';
import { join, posix, relative, resolve, sep } from 'node:path';
import { clipKind } from 'openfilm/kernel/media-kind';
import { outerProject } from 'openfilm/plugin-server';

/**
 * @typedef {{ root: string, part: string, folder: string, project?: string }} Home   where a project's boards are kept
 *   (`root`, the outer project's folder; `project`, its id when known), and the folder asking (`folder`) as a path from
 *   there (`part`, '' for the project itself)
 */

/** Where the boards of the project a folder is (a part of) are kept, and that folder from there. @param {string} folder @returns {Home} */
export function homeOf(folder) {
  const at = resolve(folder);
  const root = outerProject(at);
  return { root, part: relative(root, at).split(sep).join('/'), folder: at };
}

/** a path a check of the board's would refuse as it is: none, from the top, with a backslash @param {unknown} path */
const odd = (path) => typeof path !== 'string' || path === '' || path.startsWith('/') || path.includes('\\');

/**
 * A path as the part `part` names it (`../../assets/a.png`, `still.png`), as the project names it (`assets/a.png`,
 * `timelines/Vertical/still.png`); null when it leaves the project. One the board would refuse anyway is left as it is.
 * @param {string} part @param {string} path
 */
export function intoProject(part, path) {
  if (!part || odd(path)) return path;
  const at = posix.normalize(`${part}/${path}`);
  return at === '..' || at.startsWith('../') ? null : at;
}

/**
 * A path as the project names it, as the part `part` does: its own from itself, the rest from the project's folder
 * (as Studio's listing of a part names them, server.mjs filesFrom).
 * @param {string} part @param {string} path
 */
export function intoPart(part, path) {
  if (!part || odd(path)) return path;
  if (path.startsWith(`${part}/`)) return path.slice(part.length + 1);
  return posix.normalize(`${part.split('/').map(() => '..').join('/')}/${path}`);
}

/** @param {unknown} v @returns {v is Record<string, unknown>} */
const isRecord = (v) => typeof v === 'object' && v !== null && !Array.isArray(v);
const MAKE_KINDS = ['image', 'video', 'sfx', 'music', 'tts'];

/**
 * A board with its files named anew by `to` (as boards.mjs parseCanvas reads its nodes): a file's node's, what a
 * making node made and the one it shows, its mask and its markup. A note's earlier words, a group, a cut name no file.
 * A path `to` has no name for (one that leaves the project) is left as it was, for the board's own check to refuse.
 * @template T @param {T} canvas @param {(path: string) => string | null} to @returns {T}
 */
export function named(canvas, to) {
  if (!isRecord(canvas) || !Array.isArray(canvas.nodes)) return canvas;
  const name = (/** @type {unknown} */ p) => (typeof p === 'string' ? to(p) ?? p : p);
  const nodes = canvas.nodes.map((n) => {
    if (!isRecord(n)) return n;
    if (MAKE_KINDS.includes(String(n.make))) {
      const opts = isRecord(n.opts) ? { ...n.opts, ...('mask' in n.opts ? { mask: name(n.opts.mask) } : {}), ...('markup' in n.opts ? { markup: name(n.opts.markup) } : {}) } : n.opts;
      return { ...n, ...('path' in n ? { path: name(n.path) } : {}), ...(Array.isArray(n.versions) ? { versions: n.versions.map(name) } : {}), ...(opts === undefined ? {} : { opts }) };
    }
    if (n.cut === true || typeof n.path !== 'string') return n;
    return { ...n, path: name(n.path) };
  });
  return /** @type {T} */ ({ ...canvas, nodes });
}

/**
 * An agent's steps (boards.mjs applyCanvasOps) with the files they name named anew by `to`: a step's `path`, its
 * `opts`' mask and markup.
 * @param {unknown} ops @param {(path: string) => string | null} to
 */
export function stepsNamed(ops, to) {
  if (!Array.isArray(ops)) return ops;
  const name = (/** @type {unknown} */ p) => (typeof p === 'string' ? to(p) ?? p : p);
  return ops.map((op) => {
    if (!isRecord(op)) return op;
    const opts = isRecord(op.opts) ? { ...op.opts, ...('mask' in op.opts ? { mask: name(op.opts.mask) } : {}), ...('markup' in op.opts ? { markup: name(op.opts.markup) } : {}) } : op.opts;
    return { ...op, ...('path' in op ? { path: name(op.path) } : {}), ...(opts === undefined ? {} : { opts }) };
  });
}

/** The ways a home's part names files: into the project's naming (`in`) and out to the part's (`out`). @param {Pick<Home, 'part'>} home */
export function namingOf({ part }) {
  return {
    in: (/** @type {string} */ path) => intoProject(part, path),
    out: (/** @type {string} */ path) => intoPart(part, path),
  };
}

/** How many files one ask describes: what one board shows. */
const FILES_MAX = 200;

/**
 * The project's pictures, clips and sounds at `paths` (named as the part asking names them) described as Studio lists a
 * file, for the ones the page's own list has no word of: Studio lists a page the project's media and its own folder's,
 * never another timeline's own, and a board is the same from every timeline, so a picture a timeline's canvas made into
 * that timeline's own assets/ is on every timeline's board. Each path inside the project, in no dot folder (not
 * `.openfilm/`), there and a picture, a clip or a sound is told; the rest are left out.
 * @param {Pick<Home, 'root' | 'part'>} home @param {unknown[]} paths
 */
export async function filesOf({ root, part }, paths) {
  const asked = [...new Set(paths.filter((p) => typeof p === 'string'))].slice(0, FILES_MAX);
  const found = await Promise.all(asked.map(async (path) => {
    const own = odd(path) ? null : intoProject(part, path);
    if (!own || own.split('/').some((step) => step.startsWith('.'))) return null;
    const kind = clipKind(own);
    if (kind !== 'still' && kind !== 'video' && kind !== 'sound') return null;
    const info = await stat(join(root, ...own.split('/'))).catch(() => null);
    if (!info?.isFile()) return null;
    const dir = posix.dirname(path);
    return {
      path, name: posix.basename(path), dir: dir === '.' ? '' : dir,
      kind: kind === 'still' ? 'image' : kind === 'sound' ? 'audio' : 'video', size: info.size, mtimeMs: Math.round(info.mtimeMs),
    };
  }));
  return found.filter((f) => f !== null);
}
