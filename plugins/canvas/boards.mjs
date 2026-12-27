// @ts-check
/**
 * A project's canvas (`.openfilm/canvas.json`): the board beside the edit where its material is laid out, notes written,
 * and what leads to what drawn. The canvas plugin's, beside film.html, not in it (SPEC §1: an editor's own state lives
 * in `.openfilm/`): nothing on it is in the film until it is put on the timeline. Its routes are the plugin's (server.mjs),
 * under `/api/plugins/canvas/`.
 *
 * A node is a note (`text`, its `title`, a `color` tinting it, and its earlier words, `versions`), a file of the
 * project (`path`, project-relative), a group (`group`, its name, and a `color`) or a node that makes something with
 * the person's services (`make`: image, video, sfx or music; its `prompt`, `via` and `model`, its `opts`, the files it
 * made, `versions`, the one shown `path`, and `made` what it was asked when it last made one), at `x`, `y` on the
 * board, `w` wide (and `h` high, for a note or a group). A node in a group names it (`parent`), and its `x`, `y` are
 * from the group's corner; one an agent put there names it (`by`). A cut (`cut`) is the order what is wired into it
 * goes onto the timeline in. An edge goes from one node to another, `order` its place among those into that node.
 *
 *   GET projects/<p>/boards/main                  → { nodes, edges, name?, rev }
 *   PUT projects/<p>/boards/main { nodes, edges, base? } → { nodes, edges, name?, rev }: the whole board, as kept (the
 *                                                   board in Studio writes it); with `base`, only while the board is
 *                                                   still that revision, else `{ stale: true, canvas, rev }`: what is
 *                                                   there now, for the page to merge with its own and write again
 *
 * A board's revision (`rev`) is a hash of its file as it is. Every write of a project's boards is made one at a time
 * (`exclusive`), each reading the board and writing it back, so an agent's steps and the person's board, sent at once,
 * never write over each other: whichever comes second finds the board changed (River, 2026-12-05: every kind of
 * work at once in one project, fully supported and without errors).
 *
 * A project can have more boards than one: the first is `.openfilm/canvas.json` (`main`), the others
 * `.openfilm/canvases/<id>.json`, each with its `name` (none: "Canvas 1"…, as Studio numbers them).
 *
 * They are the project's, whichever of its timelines (a part of it) is shown: kept in its own folder, the outermost
 * (home.mjs). A part's page reads and writes them as the project's, its files named as the part names them; those a
 * part kept before are brought into the project's once (adopt.mjs).
 *
 *   GET, PUT projects/<p>/boards/<id>        → one of the others, as above
 *   GET projects/<p>/boards                  → { boards: [{ id, name?, nodes }] }, the first first, then as made
 *   POST projects/<p>/boards { name?, from? } → { id, name? }: a new board, empty or a copy of `from`
 *   PATCH projects/<p>/boards/<id> { name }  → { id, name }
 *   DELETE projects/<p>/boards/<id>          → { boards }: into the trash; the first gone, the next one made first
 *
 * An agent changes it a step at a time (`openfilm canvas`, canvas.mjs), each step checked and all of them kept or none
 * (applyCanvasOps): the board shown in Studio takes them at once (the plugin's event, `{ changed: true, board }`).
 * Which board: the one it names (`board`, an id or a name); else the one its conversation (`by.session`) worked on
 * before; else the one the person has in front, which the conversation keeps from then on, whatever the person looks
 * at later, as a conversation keeps its timeline. An agent in no conversation of the app's has the one in front.
 *
 *   POST agent { folder, ops?, by?, board? } → { ok: true, canvas, added, board: { id, name? }, boards } or { ok: false, text }
 */
import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readdir, rename, stat } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { HttpError, TOOL_DIR, isProjectFolder, json, moveToTrash, readJson, readStore, writeAtomic } from 'openfilm/plugin-server';
import { homeOf, named, namingOf, stepsNamed } from './home.mjs';
import { pictureRefs } from './picture-refs.mjs';
import { noteMade } from './made.mjs';

export const CANVAS_FILE = `${TOOL_DIR}/canvas.json`;
/** the project's other boards, and the first one's id */
export const BOARDS_DIR = `${TOOL_DIR}/canvases`;
export const MAIN_BOARD = 'main';
const BOARD_ID = /^[a-z0-9]{1,32}$/;
const BOARDS_MAX = 100;
const MAX_NODES = 2000;
const MAX_EDGES = 4000;
/** a board as the page sends it, at most (as much as the history keeps of one): more is refused, never cut */
const BOARD_BYTES = 32 << 20;
/** how far from the origin a node may be, and how big, in board pixels */
const FAR = 1e6;
const SIZE_MIN = 40;
const SIZE_MAX = 8000;

/** a group's colors, as the board draws them */
const GROUP_COLORS = ['gray', 'red', 'orange', 'yellow', 'green', 'blue', 'purple'];
const NAME_MAX = 80;

/** what a node can make, and how much of what it made it keeps */
const MAKE_KINDS = ['image', 'video', 'sfx', 'music', 'tts'];
const VERSIONS_MAX = 50;
const SHORT_MAX = 120;

/**
 * @typedef {{ id: string, x: number, y: number, w?: number, h?: number, z?: number, parent?: string, by?: { agent: string, session?: string } } & ({ text: string, title?: string, color?: string, versions?: string[] } | { path: string, title?: string } | { group: string, color: string } | { make: string, title?: string } | { cut: true })} CanvasNode
 * @typedef {{ id: string, from: string, to: string, order?: number }} CanvasEdge
 * @typedef {{ nodes: CanvasNode[], edges: CanvasEdge[], name?: string }} Canvas
 */

/** @param {unknown} v @returns {v is Record<string, unknown>} */
const isRecord = (v) => typeof v === 'object' && v !== null && !Array.isArray(v);
/** @param {unknown} v */
const isId = (v) => typeof v === 'string' && v.length > 0 && v.length <= 64;
/** @param {unknown} v */
const place = (v) => (typeof v === 'number' && Number.isFinite(v) && Math.abs(v) <= FAR ? Math.round(v) : null);
/** @param {unknown} v */
const size = (v) => (typeof v === 'number' && Number.isFinite(v) ? Math.round(Math.min(SIZE_MAX, Math.max(SIZE_MIN, v))) : undefined);
/** A project-relative path that stays in the project and out of Studio's own folder. @param {unknown} v */
const projectPath = (v) => typeof v === 'string' && v.length > 0 && v.length <= 1024 && !v.startsWith('/') && !v.includes('\\')
  && !v.split('/').some((part) => part === '..' || part === '' || part === TOOL_DIR);

/** The canvas as kept: what is not a node or an edge is left out, and so is an edge to a node that is not there. @param {unknown} raw @returns {Canvas} */
export function parseCanvas(raw) {
  /** @type {Canvas} */
  const out = { nodes: [], edges: [] };
  if (!isRecord(raw)) return out;
  const ids = new Set();
  for (const n of Array.isArray(raw.nodes) ? raw.nodes : []) {
    if (out.nodes.length >= MAX_NODES) break;
    if (!isRecord(n) || !isId(n.id) || ids.has(n.id)) continue;
    const x = place(n.x);
    const y = place(n.y);
    if (x == null || y == null) continue;
    const w = size(n.w);
    const h = size(n.h);
    const box = { id: /** @type {string} */ (n.id), x, y, ...(w ? { w } : {}), ...(h ? { h } : {}),
      ...(typeof n.z === 'number' && Number.isSafeInteger(n.z) && n.z > 0 ? { z: n.z } : {}) };
    const parent = { ...(isId(n.parent) ? { parent: /** @type {string} */ (n.parent) } : {}), ...readBy(n.by) };
    const title = typeof n.title === 'string' ? n.title.trim().slice(0, SHORT_MAX) : '';
    const named = title ? { title } : {};
    if (MAKE_KINDS.includes(String(n.make))) out.nodes.push({ ...box, ...parent, ...named, ...readMake(n), make: String(n.make) });
    else if (n.cut === true) out.nodes.push({ ...box, ...parent, cut: true });
    else if (projectPath(n.path)) out.nodes.push({ ...box, ...parent, ...named, path: /** @type {string} */ (n.path) });
    else if (typeof n.text === 'string') {
      /* a note's color is a tint over its card: none is its own */
      const tint = n.color !== 'gray' && GROUP_COLORS.includes(String(n.color)) ? { color: String(n.color) } : {};
      /* a note's earlier words, the ones its agent's writing took the place of (oldest first) */
      const earlier = (Array.isArray(n.versions) ? n.versions : []).filter((v) => typeof v === 'string' && v.trim()).slice(-VERSIONS_MAX);
      out.nodes.push({ ...box, ...parent, ...named, text: n.text, ...tint, ...(earlier.length ? { versions: earlier } : {}) });
    }
    else if (typeof n.group === 'string') {
      out.nodes.push({ ...box, ...readBy(n.by), group: n.group.trim().slice(0, NAME_MAX), color: GROUP_COLORS.includes(String(n.color)) ? String(n.color) : 'gray' });
    }
    else continue;
    ids.add(n.id);
  }
  /* in a group only when that group is on the board (a group is in none) */
  const groups = new Set(out.nodes.flatMap((n) => ('group' in n ? [n.id] : [])));
  for (const n of out.nodes) if (n.parent && !groups.has(n.parent)) delete n.parent;
  const edges = new Set();
  for (const e of Array.isArray(raw.edges) ? raw.edges : []) {
    if (out.edges.length >= MAX_EDGES) break;
    if (!isRecord(e) || !isId(e.id) || !ids.has(e.from) || !ids.has(e.to) || e.from === e.to) continue;
    const key = `${e.from}>${e.to}`;
    if (edges.has(key)) continue;
    edges.add(key);
    const order = typeof e.order === 'number' && Number.isInteger(e.order) && e.order >= 0 && e.order < MAX_EDGES ? { order: e.order } : {};
    out.edges.push({ id: /** @type {string} */ (e.id), from: /** @type {string} */ (e.from), to: /** @type {string} */ (e.to), ...order });
  }
  if (typeof raw.name === 'string' && raw.name.trim()) out.name = raw.name.trim().slice(0, NAME_MAX);
  return out;
}

/** Who put a node there, when an agent did: `{ by: { agent, session? } }`, else nothing. @param {unknown} by */
function readBy(by) {
  /** @param {unknown} v */
  const short = (v) => (typeof v === 'string' && v.length > 0 && v.length <= SHORT_MAX ? v : undefined);
  if (!isRecord(by) || !short(by.agent)) return {};
  return { by: { agent: /** @type {string} */ (by.agent), ...(short(by.session) ? { session: /** @type {string} */ (by.session) } : {}) } };
}

/** A making node's own fields, as kept (its kind aside). @param {Record<string, unknown>} n */
function readMake(n) {
  /** @param {unknown} v */
  const short = (v) => (typeof v === 'string' && v.length > 0 && v.length <= SHORT_MAX ? v : undefined);
  const o = isRecord(n.opts) ? n.opts : {};
  const opts = {
    ...(short(o.ratio) ? { ratio: o.ratio } : {}),
    ...(typeof o.sec === 'number' && Number.isFinite(o.sec) && o.sec > 0 && o.sec <= 600 ? { sec: o.sec } : {}),
    ...(o.frames === true ? { frames: true } : {}),
    ...(short(o.quality) ? { quality: o.quality } : {}),
    ...(['text', 'omni', 'first', 'firstLast', 'refs'].includes(/** @type {string} */ (o.mode)) ? { mode: o.mode } : {}),
    ...(short(o.size) ? { size: o.size } : {}),
    ...(o.transparent === true ? { transparent: true } : {}),
    ...(o.format === 'gif' || o.format === 'svg' ? { format: o.format } : {}),
    ...(typeof o.gifFrames === 'number' && o.gifFrames >= 2 && o.gifFrames <= 16 ? { gifFrames: Math.round(o.gifFrames) } : {}),
    ...(typeof o.frameMs === 'number' && o.frameMs >= 20 && o.frameMs <= 2000 ? { frameMs: Math.round(o.frameMs) } : {}),
    ...(projectPath(o.mask) ? { mask: o.mask } : {}),
    ...(projectPath(o.markup) ? { markup: o.markup } : {}),
    ...(o.count === 2 || o.count === 4 ? { count: o.count } : {}),
    ...(short(o.voice) ? { voice: o.voice } : {}),
    /* a style, a camera move, a camera (`body|lens|focal|aperture`) picked from the canvas's libraries: their words go in when it is made */
    ...(short(o.style) ? { style: o.style } : {}),
    ...(short(o.effect) ? { effect: o.effect } : {}),
    ...(short(o.camera) ? { camera: o.camera } : {}),
  };
  const versions = (Array.isArray(n.versions) ? n.versions : []).filter(projectPath).slice(-VERSIONS_MAX);
  const fields = {
    prompt: typeof n.prompt === 'string' ? n.prompt : '',
    pictureRefs: pictureRefs(n.prompt, n.pictureRefs),
    via: short(n.via), model: short(n.model), preset: short(n.preset),
    opts: Object.keys(opts).length ? opts : undefined,
    versions: versions.length ? versions : undefined,
    path: versions.includes(n.path) ? n.path : versions.at(-1),
    made: short(n.made),
  };
  return Object.fromEntries(Object.entries(fields).filter(([, v]) => v !== undefined));
}

/** Fields an agent can set or clear on a making node. */
const MAKE_OPT_FIELDS = ['ratio', 'sec', 'frames', 'quality', 'mode', 'size', 'transparent', 'format', 'gifFrames', 'frameMs', 'mask', 'markup', 'count', 'voice', 'style', 'effect', 'camera'];
/** Refuse an agent's unknown or invalid opts field instead of letting parseCanvas drop it unseen. @param {unknown} value @param {string} step */
function checkMakeOpts(value, step) {
  const all = MAKE_OPT_FIELDS.join(', ');
  if (!isRecord(value)) throw new CanvasOpError(`${step}: opts is an object; its fields are ${all}`);
  const keys = Object.keys(value);
  const odd = keys.filter((k) => !MAKE_OPT_FIELDS.includes(k));
  if (odd.length) throw new CanvasOpError(`${step}: opts has no ${odd.join(', ')}; opts fields are ${all}`);
  /** @param {unknown} v */
  const short = (v) => typeof v === 'string' && v.length > 0 && v.length <= SHORT_MAX;
  /** @param {string} k @param {unknown} v */
  const ok = (k, v) => {
    // readMake omits cleared fields and defaults (false flags, count 1) after the patch is merged.
    if (v === null) return true;
    switch (k) {
      case 'sec': return typeof v === 'number' && Number.isFinite(v) && v > 0 && v <= 600;
      case 'frames':
      case 'transparent': return typeof v === 'boolean';
      case 'mode': return ['text', 'omni', 'first', 'firstLast', 'refs'].includes(/** @type {string} */ (v));
      case 'format': return v === 'gif' || v === 'svg';
      case 'gifFrames': return typeof v === 'number' && v >= 2 && v <= 16;
      case 'frameMs': return typeof v === 'number' && v >= 20 && v <= 2000;
      case 'mask':
      case 'markup': return projectPath(v);
      case 'count': return v === 1 || v === 2 || v === 4;
      default: return short(v);
    }
  };
  const bad = keys.filter((k) => !ok(k, value[k]));
  if (bad.length) throw new CanvasOpError(`${step}: bad value for opts.${bad.join(', opts.')}; opts fields are ${all}`);
}

/** where a board is kept. @param {string} root @param {string} board */
const boardFile = (root, board) => (board === MAIN_BOARD ? join(root, CANVAS_FILE) : join(root, BOARDS_DIR, `${board}.json`));
/** @param {string} root @param {string} board */
const isBoard = async (root, board) => board === MAIN_BOARD || (BOARD_ID.test(board) && Boolean((await stat(boardFile(root, board)).catch(() => null))?.isFile()));

/** Bind revisions to a board even when a copy has identical contents. Keep the first board's existing revisions.
 * @param {string | null} text @param {string} [board] */
export const revOf = (text, board = MAIN_BOARD) => (text == null ? '' : createHash('sha256')
  .update(board === MAIN_BOARD ? '' : board + '\0').update(text).digest('hex').slice(0, 16));

/** @param {string} root @param {string} [board] @returns {Promise<Canvas>} */
export async function readCanvas(root, board = MAIN_BOARD) {
  return (await readCanvasRev(root, board)).canvas;
}

/** The board and its revision, from one read of its file; one that cannot be read now throws, never an empty board. @param {string} root @param {string} [board] @returns {Promise<{ canvas: Canvas, rev: string }>} */
export async function readCanvasRev(root, board = MAIN_BOARD) {
  const text = await readStore(boardFile(root, board));
  let canvas;
  try { canvas = parseCanvas(JSON.parse(text ?? '')); } catch { canvas = { nodes: [], edges: [] }; }
  return { canvas, rev: revOf(text, board) };
}

/* One write of a project's boards at a time: each reads a board (or two: the first deleted, the next made the first)
   and writes it back, so two at once would each write over the other's. */
/** @type {Map<string, Promise<void>>} */
const boardTurns = new Map();
/** @template T @param {string} root @param {() => Promise<T>} change @returns {Promise<T>} */
export function exclusive(root, change) {
  const run = (boardTurns.get(root) ?? Promise.resolve()).then(change, change);
  const tail = run.then(() => {}, () => {});
  boardTurns.set(root, tail);
  void tail.then(() => { if (boardTurns.get(root) === tail) boardTurns.delete(root); });
  return run;
}

/** The board kept; written without a name, it keeps the one it has. @param {string} root @param {unknown} canvas @param {string} [board] @returns {Promise<Canvas>} */
export async function writeCanvas(root, canvas, board = MAIN_BOARD) {
  return (await exclusive(root, () => keepCanvas(root, canvas, board))).canvas;
}

/**
 * writeCanvas, inside a write of the project's boards already (`exclusive`); with the revision it leaves. `part`: the
 * part of the project it was written from (home.mjs), whose record of how its media was made is read too.
 * @param {string} root @param {unknown} canvas @param {string} board @param {string} [part] @returns {Promise<{ canvas: Canvas, rev: string }>}
 */
async function keepCanvas(root, canvas, board, part = '') {
  if (!isRecord(canvas) || !Array.isArray(canvas.nodes)) throw new HttpError(400, 'canvas: { nodes: [{ id, x, y, text | path }], edges: [{ id, from, to }] }');
  const kept = parseCanvas(canvas);
  if (!('name' in canvas)) {
    const { name } = await readCanvas(root, board);
    if (name) kept.name = name;
  }
  const text = `${JSON.stringify(kept, null, 1)}\n`;
  await mkdir(dirname(boardFile(root, board)), { recursive: true });
  await writeAtomic(boardFile(root, board), text);
  /* what it was given to show, noted for its history (made.mjs); not now: with the next write. The board is written,
     and an agent told that it is not would take its steps again */
  await noteMade(root, /** @type {{ nodes: Array<Record<string, unknown>> }} */ (/** @type {unknown} */ (kept)), { part }).catch(() => {});
  return { canvas: kept, rev: revOf(text, board) };
}

/**
 * A new board in the project, after the others (its id goes up with each made, so the list is in the order they were
 * made), inside a write of the project's boards already (`exclusive`). Its id.
 * @param {string} root @param {{ nodes: unknown[], edges: unknown[], name?: string }} canvas
 */
export async function addBoard(root, canvas) {
  if ((await listBoards(root)).length >= BOARDS_MAX) throw new HttpError(409, `a project has at most ${BOARDS_MAX} canvases`);
  lastMade = Math.max(Date.now(), lastMade + 1);
  const made = `${lastMade.toString(36)}${Math.random().toString(36).slice(2, 6).padEnd(4, '0')}`;
  await keepCanvas(root, canvas, made);
  return made;
}

/** The project's boards: the first, then the others as they were made (their ids go up); one that cannot be read now, without its name. @param {string} root */
export async function listBoards(root) {
  const others = (await readdir(join(root, BOARDS_DIR)).catch(() => /** @type {string[]} */ ([])))
    .flatMap((f) => (f.endsWith('.json') && BOARD_ID.test(f.slice(0, -5)) ? [f.slice(0, -5)] : [])).sort((a, b) => a.length - b.length || (a < b ? -1 : 1));
  return Promise.all([MAIN_BOARD, ...others].map(async (id) => {
    const { name, nodes } = await readCanvas(root, id).catch(() => /** @type {Canvas} */ ({ nodes: [], edges: [] }));
    return { id, ...(name ? { name } : {}), nodes: nodes.length };
  }));
}

/** when the last board was made (ms): the next is made later, even within a millisecond */
let lastMade = 0;

/** the board each project shows in Studio now, which an agent's steps go to when its conversation has none yet */
const shown = new Map();
/** @type {Map<string, Set<string>>} the folders, by project, whose pages read its boards: the project's own and its parts' */
const viewers = new Map();
const VIEWERS_MAX = 40;
/** The folders whose pages read a project's boards (its own, its timelines'): those told when an agent changes one. @param {string} root */
export const viewersOf = (root) => [...(viewers.get(root) ?? [])];
/** @type {Map<string, Map<string, string>>} the board each conversation's agent works on, by project */
const held = new Map();
const HELD_MAX = 200;

/**
 * A project's `canvas[/<board>]` and `canvases[/<board>]`. True when it was this route. `home`: the part of the
 * project asking (home.mjs; none, the project itself), whose page names the board's files from where it is.
 * @param {import('openfilm/plugin-server').Req} req @param {import('openfilm/plugin-server').Res} res @param {string} root @param {string} rest
 * @param {Partial<import('./home.mjs').Home>} [home]
 */
export async function canvasRoute(req, res, root, rest, home = {}) {
  const [head, id, more] = rest.split('/');
  if ((head !== 'canvas' && head !== 'canvases') || more !== undefined) return false;
  const part = home.part ?? '';
  const naming = namingOf({ part });
  /** the board as the page asking names its files @param {Canvas} canvas */
  const toPage = (canvas) => named(canvas, naming.out);
  if (head === 'canvas') {
    const board = id === undefined ? MAIN_BOARD : decodeURIComponent(id);
    if (!(await isBoard(root, board))) throw new HttpError(404, 'no such canvas');
    if (req.method === 'GET') {
      shown.set(root, board);
      seen(root, home.folder ?? root);
      const { canvas, rev } = await readCanvasRev(root, board);
      json(res, 200, { ...toPage(canvas), rev });
      return true;
    }
    if (req.method === 'PUT') {
      const body = await readJson(req, BOARD_BYTES);
      json(res, 200, await exclusive(root, async () => {
        /* written over the revision the page had: another write since (an agent's steps, another window, another
           timeline's page), and the page is given the board as it is now to merge its own with */
        if (isRecord(body) && typeof body.base === 'string') {
          const now = await readCanvasRev(root, board);
          if (now.rev !== body.base) return { stale: true, canvas: toPage(now.canvas), rev: now.rev };
        }
        const { canvas, rev } = await keepCanvas(root, named(body, naming.in), board, part);
        return { ...toPage(canvas), rev };
      }));
      return true;
    }
    return false;
  }
  if (id === undefined) {
    /* and whose they are (`home`, the project's id): the same list from each of its timelines */
    if (req.method === 'GET') { json(res, 200, { boards: await listBoards(root), ...(home.project ? { home: home.project } : {}) }); return true; }
    if (req.method !== 'POST') return false;
    const body = /** @type {{ name?: unknown, from?: unknown }} */ (await readJson(req));
    json(res, 200, await exclusive(root, async () => {
      const from = typeof body.from === 'string' && (await isBoard(root, body.from)) ? await readCanvas(root, body.from) : { nodes: [], edges: [] };
      const name = typeof body.name === 'string' ? body.name.trim().slice(0, NAME_MAX) : '';
      const made = await addBoard(root, { nodes: from.nodes, edges: from.edges, ...(name ? { name } : {}) });
      return { id: made, ...(name ? { name } : {}) };
    }));
    return true;
  }
  const board = decodeURIComponent(id);
  if (!(await isBoard(root, board))) throw new HttpError(404, 'no such canvas');
  if (req.method === 'PATCH') {
    const body = /** @type {{ name?: unknown }} */ (await readJson(req));
    const name = typeof body.name === 'string' ? body.name.trim().slice(0, NAME_MAX) : '';
    await exclusive(root, async () => {
      const { name: _old, ...rest } = await readCanvas(root, board);
      await keepCanvas(root, name ? { ...rest, name } : rest, board);
    });
    json(res, 200, { id: board, ...(name ? { name } : {}) });
    return true;
  }
  if (req.method === 'DELETE') {
    json(res, 200, await exclusive(root, async () => {
      const boards = await listBoards(root);
      if (boards.length < 2) throw new HttpError(409, 'the only canvas stays');
      const file = boardFile(root, board);
      if ((await stat(file).catch(() => null))?.isFile()) await moveToTrash(file);
      /* the first gone: the next one is made the first */
      const next = /** @type {string} */ (boards[1]?.id);
      if (board === MAIN_BOARD) await rename(boardFile(root, next), file);
      if (shown.get(root) === board) shown.delete(root);
      /* the conversations on it: on none now (the one in front next); on the next, now the first: on the first */
      for (const [session, on] of held.get(root) ?? []) {
        if (on === board && board !== MAIN_BOARD) held.get(root)?.delete(session);
        else if (board === MAIN_BOARD && on === next) held.get(root)?.set(session, MAIN_BOARD);
      }
      return { boards: await listBoards(root) };
    }));
    return true;
  }
  return false;
}

/** A page of `folder` (the project's own, or one of its parts') read one of the project's boards. @param {string} root @param {string} folder */
function seen(root, folder) {
  let own = viewers.get(root);
  if (!own) viewers.set(root, (own = new Set()));
  own.delete(folder);
  own.add(folder);
  while (own.size > VIEWERS_MAX) own.delete(/** @type {string} */ (own.values().next().value));
}

/**
 * The board an agent's steps go to (see the top): the one named (an id or a name, as the list says it), the one its
 * conversation is on, or the one in front, which its conversation is then on. Throws CanvasOpError for a board named
 * that is not there.
 * @param {string} root @param {{ agent: string, session?: string } | undefined} by @param {unknown} named
 */
async function boardFor(root, by, named) {
  const session = by?.session;
  /** @param {string} board */
  const hold = (board) => {
    if (!session) return board;
    let own = held.get(root);
    if (!own) held.set(root, (own = new Map()));
    own.delete(session);
    own.set(session, board);
    while (own.size > HELD_MAX) own.delete(/** @type {string} */ (own.keys().next().value));
    return board;
  };
  if (typeof named === 'string' && named.trim()) {
    const want = named.trim();
    const boards = await listBoards(root);
    const found = boards.find((b) => b.id === want) ?? boards.find((b, i) => (b.name ?? `Canvas ${i + 1}`).toLowerCase() === want.toLowerCase());
    if (!found) {
      const names = boards.map((b, i) => `${b.id}${b.name ? ` ("${b.name}")` : i === 0 ? ' (the first)' : ''}`).join(', ');
      throw new CanvasOpError(`board: no canvas "${want}" in this project; it has ${names}`);
    }
    return hold(found.id);
  }
  const mine = session ? held.get(root)?.get(session) : undefined;
  if (mine && (await isBoard(root, mine))) return mine;
  const showing = shown.get(root);
  return hold(showing && (await isBoard(root, showing)) ? showing : MAIN_BOARD);
}

/* ── an agent's steps ─────────────────────────────────────────────────────── */

const MAKE_W = 320;
const KIND_SIZE = /** @type {Record<string, { w: number, h: number }>} */ ({
  note: { w: 240, h: 140 }, file: { w: 280, h: 160 }, group: { w: 480, h: 320 }, make: { w: MAKE_W, h: 320 },
});
/** the room left between what an agent adds and what is there */
const GAP = 80;
/** the room over a card its title takes */
const CARD_HEAD = 28;
/** a card's height on the board (src/lib/canvas CARD_H) */
const CARD_H = 350;
const GROUP_PAD = 32;
/** the room at a group's top, under its name */
const GROUP_HEAD = 20;

/** An agent's step that cannot be taken: which, and why. */
export class CanvasOpError extends Error {}

/** what kind of node, as its size is guessed: @param {CanvasNode} n */
const kindOf = (n) => ('group' in n ? 'group' : 'make' in n || 'cut' in n ? 'make' : 'path' in n ? 'file' : 'note');
/** a node's box on the board (in a group: the group's corner added) @param {CanvasNode} n @param {Map<string, CanvasNode>} byId */
function boxOf(n, byId) {
  /* as the board draws a card until it is resized: 350 high, as wide as its shape (a sound 320, a note or a cut 350
     square); its name row above it */
  const kind = kindOf(n);
  const m = /** @type {{ make?: string, opts?: { ratio?: string } }} */ (n);
  const shaped = (/** @type {string | undefined} */ ratio) => { const [a, b] = String(ratio ?? '16:9').split(':').map(Number); return a && b ? Math.round(CARD_H * a / b) : 622; };
  const w = n.w ?? (kind === 'make' ? (m.make === 'sfx' || m.make === 'music' || m.make === 'tts' ? 320 : shaped(m.opts?.ratio)) : kind === 'file' ? 622 : kind === 'group' ? KIND_SIZE.group.w : CARD_H);
  const h = n.h ?? (kind === 'group' ? KIND_SIZE.group.h : CARD_H);
  const parent = n.parent ? byId.get(n.parent) : undefined;
  return { x: n.x + (parent?.x ?? 0), y: n.y + (parent?.y ?? 0), w, h };
}

/**
 * The board after an agent's steps, each checked: all are taken or none (a CanvasOpError says which step and why).
 * A step is one of
 *   { op: 'add', kind: note|file|image|video|sfx|music|group, id?, text?, path?, prompt?, via?, model?, opts?, name?,
 *     color?, x?, y?, w?, h?, group?, inputs?: [id…], around?: [id…] }
 *       a new node (`id` names it for later steps; else one is made). Where it goes, unless `x`, `y` say (on the
 *       board, also in a group): right of its `inputs`, which are wired into it in that order, else below the rest.
 *       `group`: the group it goes in; a group made `around` nodes holds them.
 *   { op: 'set', id, …the fields above that the node has }   { op: 'remove', id }   (a group's nodes go with it)
 *   { op: 'wire', from, to, order? }   { op: 'unwire', from, to }
 *   { op: 'version', id, path }   a file of the project as the newest version of a node that makes something
 * `by`: the agent taking them, kept on what it adds. `exists(path)`: whether a file is in the project.
 * @param {Canvas} canvas @param {unknown} ops @param {{ by?: unknown, exists: (path: string) => Promise<boolean> }} how
 * @returns {Promise<{ canvas: Canvas, added: string[] }>}
 */
export async function applyCanvasOps(canvas, ops, { by, exists }) {
  if (!Array.isArray(ops)) throw new CanvasOpError('ops is a list of steps, e.g. [{"op":"add","kind":"note","text":"…"}]');
  const nodes = canvas.nodes.map((n) => ({ ...n }));
  let edges = canvas.edges.map((e) => ({ ...e }));
  const byId = () => new Map(nodes.map((n) => [n.id, n]));
  const added = /** @type {string[]} */ ([]);
  const who = readBy(by);
  let fresh = 0;
  const newId = (/** @type {string} */ prefix) => {
    for (;;) { const id = `${prefix}${Date.now().toString(36)}${(fresh++).toString(36)}`; if (!nodes.some((n) => n.id === id)) return id; }
  };
  for (const [i, raw] of ops.entries()) {
    const step = `step ${i + 1}`;
    if (!isRecord(raw)) throw new CanvasOpError(`${step}: a step is an object with an op`);
    const op = /** @type {Record<string, any>} */ (raw);
    /** @param {unknown} id */
    const node = (id) => {
      const n = nodes.find((m) => m.id === id);
      if (!n) throw new CanvasOpError(`${step}: there is no node ${JSON.stringify(id)} on the board`);
      return n;
    };
    /** @param {unknown} path @param {string} what */
    const file = async (path, what) => {
      if (!projectPath(path)) throw new CanvasOpError(`${step}: ${what} is a path in the project, e.g. assets/image/dawn.png`);
      if (!(await exists(/** @type {string} */ (path)))) throw new CanvasOpError(`${step}: ${path} is not in the project`);
      return /** @type {string} */ (path);
    };
    const wire = (/** @type {string} */ from, /** @type {string} */ to, /** @type {unknown} */ order) => {
      if (from === to) throw new CanvasOpError(`${step}: a node is not wired into itself`);
      if (edges.some((e) => e.from === from && e.to === to)) return;
      const next = edges.filter((e) => e.to === to).reduce((max, e) => Math.max(max, (e.order ?? -1) + 1), 0);
      const place = typeof order === 'number' && Number.isInteger(order) && order >= 0 ? order : next;
      edges.push({ id: newId('e'), from, to, order: place });
    };
    if (op.op === 'add') {
      const kind = String(op.kind);
      const id = op.id === undefined ? newId('n') : op.id;
      if (!isId(id)) throw new CanvasOpError(`${step}: id is a short name, up to 64 characters`);
      if (nodes.some((n) => n.id === id)) throw new CanvasOpError(`${step}: there is a node ${id} on the board already`);
      /** @type {Record<string, unknown>} */
      let fields;
      if (kind === 'note') fields = { text: typeof op.text === 'string' ? op.text : '' };
      else if (kind === 'file') fields = { path: await file(op.path, 'path') };
      else if (kind === 'group') fields = { group: typeof op.name === 'string' ? op.name : 'Group', color: op.color };
      else if (kind === 'cut') fields = { cut: true };
      else if (MAKE_KINDS.includes(kind)) {
        const path = op.path === undefined ? undefined : await file(op.path, 'path');
        fields = { make: kind, prompt: op.prompt, via: op.via, model: op.model, preset: op.preset, opts: op.opts, ...(path ? { versions: [path], path } : {}) };
      } else throw new CanvasOpError(`${step}: kind is one of note, file, image, video, sfx, music, tts, cut, group`);
      const inputs = Array.isArray(op.inputs) ? op.inputs.map((input) => node(input).id) : [];
      const around = kind === 'group' && Array.isArray(op.around) ? op.around.map((a) => node(a)) : [];
      const group = op.group === undefined ? undefined : node(op.group);
      if (group && !('group' in group)) throw new CanvasOpError(`${step}: ${group.id} is not a group`);
      const ids = byId();
      const size = KIND_SIZE[MAKE_KINDS.includes(kind) || kind === 'cut' ? 'make' : kind];
      let x = Number.isFinite(op.x) ? op.x : null;
      let y = Number.isFinite(op.y) ? op.y : null;
      let w = Number.isFinite(op.w) ? op.w : undefined;
      let h = Number.isFinite(op.h) ? op.h : undefined;
      if (around.length) {
        /* round what it holds, as a group made on the board is */
        const boxes = around.map((n) => boxOf(n, ids));
        const x0 = Math.min(...boxes.map((b) => b.x)); const y0 = Math.min(...boxes.map((b) => b.y));
        x ??= x0 - GROUP_PAD; y ??= y0 - GROUP_PAD - 20;
        w ??= Math.max(...boxes.map((b) => b.x + b.w)) - x0 + 2 * GROUP_PAD;
        h ??= Math.max(...boxes.map((b) => b.y + b.h)) - y0 + 2 * GROUP_PAD + 20;
      } else if (x === null || y === null) {
        const from = inputs.map((input) => boxOf(/** @type {CanvasNode} */ (ids.get(input)), ids));
        const all = nodes.filter((n) => !n.parent).map((n) => boxOf(n, ids));
        if (from.length) { x ??= Math.max(...from.map((b) => b.x + b.w)) + GAP; y ??= from[0].y; }
        else if (all.length) { x ??= Math.min(...all.map((b) => b.x)); y ??= Math.max(...all.map((b) => b.y + b.h)) + GAP; }
        else { x ??= 0; y ??= 0; }
      }
      /** @type {Record<string, unknown>} */
      const made = { id, x, y, ...(w ? { w } : kind === 'group' ? { w: size.w } : {}), ...(h ? { h } : kind === 'group' ? { h: size.h } : {}), ...fields, ...who };
      if (group) { made.parent = group.id; made.x = /** @type {number} */ (made.x) - group.x; made.y = /** @type {number} */ (made.y) - group.y; }
      const [kept] = parseCanvas({ nodes: [...(group ? [group] : []), made], edges: [] }).nodes.slice(group ? 1 : 0);
      if (!kept) throw new CanvasOpError(`${step}: this node could not be kept`);
      nodes.push(/** @type {CanvasNode} */ (kept));
      for (const n of around) {
        if ('group' in n) throw new CanvasOpError(`${step}: a group is not put in another group`);
        const at = boxOf(n, ids);
        n.parent = id; n.x = at.x - /** @type {number} */ (kept.x); n.y = at.y - /** @type {number} */ (kept.y);
      }
      for (const input of inputs) wire(input, id, undefined);
      added.push(id);
    } else if (op.op === 'set') {
      const n = node(op.id);
      const { op: _op, id: _id, kind: _kind, ...change } = op;
      if ('path' in n && !('make' in n) && change.path !== undefined) change.path = await file(change.path, 'path');
      if ('make' in n && change.path !== undefined) {
        if (!(/** @type {{ versions?: string[] }} */ (n).versions ?? []).includes(change.path)) throw new CanvasOpError(`${step}: path names one of its versions; a new one is added with op version`);
      }
      if ('group' in n && change.name !== undefined) { change.group = change.name; delete change.name; }
      if ('make' in n && 'opts' in change) {
        checkMakeOpts(change.opts, step);
        change.opts = { ...((/** @type {{ opts?: Record<string, unknown> }} */ (n).opts) ?? {}), ...change.opts };
      }
      /* where it goes is said on the board, as for a new node: in a group, from the group's corner */
      const parent = n.parent ? byId().get(n.parent) : undefined;
      if (parent && Number.isFinite(change.x)) change.x -= parent.x;
      if (parent && Number.isFinite(change.y)) change.y -= parent.y;
      const allowed = new Set(['x', 'y', 'w', 'h', ...('text' in n ? ['text'] : []), ...('make' in n ? ['prompt', 'via', 'model', 'preset', 'opts', 'path'] : []),
        ...('group' in n ? ['group', 'color'] : []), ...('path' in n && !('make' in n) ? ['path'] : [])]);
      const odd = Object.keys(change).filter((k) => !allowed.has(k));
      if (odd.length) throw new CanvasOpError(`${step}: a ${kindOf(n)} node has no ${odd.join(', ')}; it has ${[...allowed].join(', ')}`);
      const [kept] = parseCanvas({ nodes: [{ ...n, ...change }], edges: [] }).nodes;
      if (!kept) throw new CanvasOpError(`${step}: ${n.id} could not be kept so`);
      nodes[nodes.indexOf(n)] = { ...kept, ...(n.parent ? { parent: n.parent } : {}) };
    } else if (op.op === 'remove') {
      const n = node(op.id);
      const gone = new Set([n.id, ...nodes.filter((m) => m.parent === n.id).map((m) => m.id)]);
      for (let k = nodes.length - 1; k >= 0; k--) if (gone.has(nodes[k].id)) nodes.splice(k, 1);
      edges = edges.filter((e) => !gone.has(e.from) && !gone.has(e.to));
    } else if (op.op === 'wire') {
      wire(node(op.from).id, node(op.to).id, op.order);
    } else if (op.op === 'unwire') {
      const before = edges.length;
      edges = edges.filter((e) => !(e.from === op.from && e.to === op.to));
      if (edges.length === before) throw new CanvasOpError(`${step}: there is no wire from ${op.from} to ${op.to}`);
    } else if (op.op === 'version') {
      const n = node(op.id);
      if (!('make' in n)) throw new CanvasOpError(`${step}: ${n.id} does not make anything; a file goes on the board with op add, kind file`);
      const path = await file(op.path, 'path');
      const m = /** @type {CanvasNode & { versions?: string[], path?: string, made?: string }} */ (n);
      m.versions = [...(m.versions ?? []).filter((v) => v !== path), path];
      m.path = path;
      delete m.made;
    } else throw new CanvasOpError(`${step}: op is one of add, set, remove, wire, unwire, version`);
  }
  settle(nodes, added);
  const kept = parseCanvas({ nodes, edges });
  if (kept.nodes.length < nodes.length) throw new CanvasOpError(`the board would have more than ${MAX_NODES} nodes`);
  return { canvas: kept, added };
}

/**
 * After an agent's steps: what it added kept clear of what is there (moved right of what it would lie on, as a row
 * goes on), and every group round what is in it (grown, never shrunk; what is in it stays where it is on the board).
 * @param {CanvasNode[]} nodes @param {string[]} added
 */
function settle(nodes, added) {
  const byId = new Map(nodes.map((n) => [n.id, n]));
  /* a card's title is drawn over it: it takes its room too */
  const overlap = (/** @type {{ x: number, y: number, w: number, h: number }} */ a, /** @type {typeof a} */ b) =>
    a.x < b.x + b.w && b.x < a.x + a.w && a.y - CARD_HEAD < b.y + b.h && b.y - CARD_HEAD < a.y + a.h;
  /* in the order they were added: each clear of what was there and of what was added before it */
  const later = new Set(added);
  for (const id of added) {
    const n = byId.get(id);
    later.delete(id);
    if (!n || 'group' in n) continue;
    for (let tries = 0; tries < 200; tries++) {
      const me = boxOf(n, byId);
      const hit = nodes.find((o) => o !== n && !later.has(o.id) && !('group' in o) && overlap(me, boxOf(o, byId)));
      if (!hit) break;
      const there = boxOf(hit, byId);
      n.x += there.x + there.w + GAP / 2 - me.x;
    }
  }
  for (const g of nodes) {
    if (!('group' in g)) continue;
    const kids = nodes.filter((n) => n.parent === g.id);
    if (!kids.length) continue;
    const sizes = kids.map((k) => boxOf(k, byId));
    const left = Math.min(0, ...kids.map((k) => k.x - GROUP_PAD));
    const top = Math.min(0, ...kids.map((k) => k.y - GROUP_PAD - GROUP_HEAD));
    if (left < 0 || top < 0) {
      g.x += left; g.y += top;
      for (const k of kids) { k.x -= left; k.y -= top; }
    }
    g.w = Math.max(g.w ?? KIND_SIZE.group.w, ...kids.map((k, i) => k.x + sizes[i].w + GROUP_PAD));
    g.h = Math.max(g.h ?? KIND_SIZE.group.h, ...kids.map((k, i) => k.y + sizes[i].h + GROUP_PAD));
  }
}

/**
 * The board as an agent reads it: a node in a group at its position on the board, as `add` and `set` take x, y. Kept as
 * it is on disk (x, y from the group's corner); only what is answered to an agent is turned into board coordinates.
 * @param {Canvas} canvas @returns {Canvas}
 */
function onBoard(canvas) {
  const ids = new Map(canvas.nodes.map((n) => [n.id, n]));
  return { ...canvas, nodes: canvas.nodes.map((n) => {
    const parent = n.parent ? ids.get(n.parent) : undefined;
    return parent ? { ...n, x: n.x + parent.x, y: n.y + parent.y } : n;
  }) };
}

/** @typedef {{ board: string }} BoardPage */
/** @type {Map<string, Map<string, BoardPage>>} Each visit gets a fresh registration, even on the same board. */
const boardPages = new Map();

/** Register (or leave with `leave`) a page on a board; leaves never create entries. @param {string} root @param {string} board @param {string} viewerId @param {boolean} [leave] */
export function boardPageSeen(root, board, viewerId, leave = false) {
  const b = String(board ?? '').slice(0, 80), id = String(viewerId ?? '').slice(0, 80);
  if (!b || !id) return;
  let pages = boardPages.get(root);
  if (leave) { if (pages?.get(id)?.board === b) { pages.delete(id); if (!pages.size) boardPages.delete(root); } return; }
  if (!pages) boardPages.set(root, (pages = new Map()));
  pages.set(id, { board: b });
}

/** @type {Map<string, { root: string, board: string, pending: Map<string, BoardPage>, failed: string, done: () => void }>} */
const flushWaits = new Map();

/** A page's flush reply (also re-marks it open, so a slow-but-live page is never left unregistered after a timeout). */
export function noteBoardFlushAck(root, token, board, viewerId, ok, text = '') {
  const w = flushWaits.get(String(token ?? ''));
  if (w && (w.root !== root || w.board !== board)) return false;
  const id = String(viewerId ?? '');
  if (!boardPages.get(root)?.has(id)) boardPageSeen(root, board, id);
  if (!w || !w.pending.delete(id)) return false;
  if (!ok && !w.failed) w.failed = String(text || 'the page could not save the board');
  if (w.failed || !w.pending.size) w.done();
  return true;
}

/** Ask open pages on `board` to save unsaved edits and wait for all acks (`{ ok: true }` at once if none); bounded by
 * `timeoutMs`, timing-out viewers are pruned so the next write is not held by them. Call outside `exclusive`.
 * @param {string} root @param {string} board @param {(folder: string, data: unknown) => void} emit @param {number} [timeoutMs] */
export function requestBoardFlush(root, board, emit, timeoutMs = 2000) {
  const pending = new Map([...(boardPages.get(root) ?? [])].filter(([, page]) => page.board === board));
  if (!pending.size) return Promise.resolve({ ok: true });
  return new Promise((resolve) => {
    const token = randomUUID();
    const w = { root, board, pending, failed: '', done: () => finish(!w.failed, w.failed) };
    const finish = (ok, text, prune = false) => {
      clearTimeout(timer);
      flushWaits.delete(token);
      if (prune) {
        const pages = boardPages.get(root);
        for (const [id, page] of pending) if (pages?.get(id) === page) pages.delete(id);
        if (!pages?.size) boardPages.delete(root);
      }
      resolve(ok ? { ok: true } : { ok: false, text });
    };
    const timer = setTimeout(() => finish(false, 'an open canvas page did not finish saving in time; nothing was written, read the canvas again and retry', true), timeoutMs);
    flushWaits.set(token, w);
    for (const folder of new Set([root, ...viewersOf(root)])) emit(folder, { canvasFlush: { token, board } });
  });
}

/**
 * The plugin's `agent` route (its command, with Studio's key): `{ folder, ops?, base?, by?, board? }` → the board after the steps,
 * kept and shown at once (`changed`), or why not. Without steps: the board and its `rev` as it is. With steps: `base`
 * is the `rev` they were made on; a board changed since is refused (`stale: true`, nothing written). A folder that is
 * a part of a project (a timeline's, run there) works on the project's boards, its files named from there. `ready`:
 * what is done first in the project (its parts' boards brought in, adopt.mjs). `flush`: save open pages first.
 * @param {import('openfilm/plugin-server').Req} req @param {import('openfilm/plugin-server').Res} res @param {(root: string, board: string) => void} changed
 * @param {{ ready?: (root: string) => Promise<unknown>, flush?: (root: string, board: string) => Promise<{ ok: boolean, text?: string }> }} [o]
 */
export async function agentCanvasRoute(req, res, changed, { ready, flush } = {}) {
  if (req.method !== 'POST') throw new HttpError(404, 'no such API');
  const body = /** @type {{ folder?: unknown, ops?: unknown, base?: unknown, by?: unknown, board?: unknown, flush?: boolean }} */ (await readJson(req));
  const folder = resolve(String(body.folder ?? ''));
  /* a project, film or none (src/project-folder.mjs): a board needs no film */
  if (!isProjectFolder(folder)) return json(res, 200, { ok: false, code: 2, text: `${folder} is not a project; \`openfilm open\` makes one` });
  const { root, part } = homeOf(folder);
  const naming = namingOf({ part });
  await ready?.(root);
  const by = readBy(body.by).by;
  try {
    /* make open pages save debounced edits first (outside exclusive, since their PUT also takes exclusive) */
    const target = (body.ops !== undefined || body.flush === true) && flush ? await exclusive(root, () => boardFor(root, by, body.board)) : undefined;
    const f = target && flush && await flush(root, target);
    if (f && !f.ok) return json(res, 200, { ok: false, code: 'flush-failed', text: f.text || 'the canvas is still saving; nothing was written, read again and retry' });
    /* read and written in one go, so steps sent at once by two agents, or with the person's board, each find the
       other's there */
    const done = await exclusive(root, async () => {
      // The person can switch boards while saving. Write only to the board we asked to flush.
      const board = target ?? await boardFor(root, by, body.board);
      const boards = await listBoards(root);
      const own = boards.find((b) => b.id === board);
      if (!own) throw new CanvasOpError('the canvas was removed while saving; read the canvas again');
      const which = { id: board, ...(own.name ? { name: own.name } : {}) };
      const { canvas, rev } = await readCanvasRev(root, board);
      if (body.ops === undefined) return { canvas: named(onBoard(canvas), naming.out), rev, added: [], board: which, boards, wrote: false };
      /* taken on the revision the agent read: a write since (the person's, or another agent's) is not blinded over */
      if (typeof body.base !== 'string') throw new CanvasOpError('base: pass the rev `openfilm canvas` printed (the board you read, "" before its first write); without it steps could overwrite changes made since');
      if (body.base !== rev) return { stale: true, base: body.base, rev, canvas: named(onBoard(canvas), naming.out), added: [], board: which, boards, wrote: false };
      const exists = async (/** @type {string} */ path) => Boolean((await stat(join(root, path)).catch(() => null))?.isFile());
      const after = await applyCanvasOps(canvas, stepsNamed(body.ops, naming.in), { by: body.by, exists });
      const kept = await keepCanvas(root, after.canvas, board, part);
      return { canvas: named(onBoard(kept.canvas), naming.out), rev: kept.rev, added: after.added, board: which, boards, wrote: true };
    });
    if ('stale' in done) {
      return json(res, 200, {
        ok: false, code: 'stale', stale: true, base: done.base, rev: done.rev, canvas: done.canvas, board: done.board, boards: done.boards,
        text: `the board changed since rev ${done.base} (now rev ${done.rev}); nothing was written. Read it again (openfilm canvas) and take the steps on that board with its rev as base`,
      });
    }
    if (done.wrote) changed(root, done.board.id);
    const { wrote: _wrote, ...answer } = done;
    return json(res, 200, { ok: true, ...answer });
  } catch (e) {
    if (!(e instanceof CanvasOpError)) throw e;
    return json(res, 200, { ok: false, code: 2, text: e.message });
  }
}
