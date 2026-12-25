// @ts-check
/**
 * The boards a part of a project kept as its own, brought into the project's once. Each timeline (a part of the
 * project, timelines/<folder>/, a project of its own to Studio) had a canvas of its own before the canvas was the
 * project's (home.mjs), and a person who had made a second timeline found its canvas near empty and thought their nodes
 * gone (a person's report, 2026-12-09).
 *
 * The first time a project's canvas is asked for after Studio starts, each of its parts' boards with something on it
 * becomes a canvas of the project's, after its others: named after its timeline (as the timelines' tabs call it, else
 * its folder), its files named as the project names them, so its pictures, clips and what its nodes made still show.
 * What its nodes made goes into the project's record too (made.mjs). The part's own files then go to the computer's
 * trash, so nothing reads them again (nor an agent looking in the timeline's folder). One with nothing on it only goes
 * to the trash; one the same as a board the project has is not brought twice. The revision of each one brought is noted
 * in the project (`.openfilm/canvas-parts.json`), so one put back there (a version of the timeline restored) is not
 * brought again.
 */
import { readFile, readdir, stat } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { TOOL_DIR, moveToTrash, projectParts, writeAtomic } from 'openfilm/plugin-server';
import { BOARDS_DIR, CANVAS_FILE, MAIN_BOARD, addBoard, exclusive, listBoards, parseCanvas, readCanvas, readCanvasRev } from './boards.mjs';
import { intoProject, named } from './home.mjs';
import { MADE_FILE, addMade, readMade } from './made.mjs';

/** the revisions of the parts' boards brought into the project, newest last */
export const TAKEN_FILE = `${TOOL_DIR}/canvas-parts.json`;
const TAKEN_MAX = 500;
/** how deep parts are looked for in parts (a compound clip's film in a timeline) */
const DEPTH = 3;
const NAME_MAX = 80;
/** the timelines' names, as the film library keeps them in the project (plugins/film/server/timelines.mjs) */
const TIMELINES_INDEX = `${TOOL_DIR}/timelines.json`;

/** the projects whose parts were looked at since Studio started */
const looked = new Set();
/** @type {Map<string, Promise<void>>} */
const looking = new Map();

/**
 * The boards the parts of the project at `root` (its folder, the outermost) kept, brought into its own, once since Studio
 * started: resolves once they are. What cannot be brought is said and left; the project's canvas answers all the same.
 * @param {string} root
 */
export function adoptPartBoards(root) {
  if (looked.has(root)) return Promise.resolve();
  let run = looking.get(root);
  if (!run) {
    run = takePartBoards(root)
      .catch((e) => { console.warn(`canvas: the boards of ${root}'s timelines could not all be brought into its own (${e instanceof Error ? e.message : e})`); })
      .finally(() => { looked.add(root); looking.delete(root); });
    looking.set(root, run);
  }
  return run;
}

/** The parts of the project at `root`, and theirs, each as a path from there (`timelines/Vertical`). @param {string} root */
async function partsOf(root) {
  const holders = projectParts();
  /** @type {string[]} */
  const out = [];
  const walk = async (/** @type {string} */ rel, /** @type {number} */ depth) => {
    for (const holder of holders) {
      const at = rel ? `${rel}/${holder}` : holder;
      const entries = await readdir(join(root, at), { withFileTypes: true }).catch(() => []);
      for (const entry of entries) {
        if (!entry.isDirectory() || entry.name.startsWith('.')) continue;
        out.push(`${at}/${entry.name}`);
        if (depth < DEPTH) await walk(`${at}/${entry.name}`, depth + 1);
      }
    }
  };
  await walk('', 1);
  return out;
}

/** What a part is called: a timeline as its tab says it, else its folder's name. @param {string} root @param {string} part */
async function nameOf(root, part) {
  const [holder, folder, more] = part.split('/');
  if (holder === 'timelines' && folder && more === undefined) {
    const index = await readFile(join(root, TIMELINES_INDEX), 'utf8').then(JSON.parse, () => null);
    const name = index?.names?.[folder];
    if (typeof name === 'string' && name.trim()) return name.trim();
  }
  return basename(part);
}

/** a board as what is on it, its name aside @param {{ nodes: unknown[], edges: unknown[] }} canvas */
const onIt = (canvas) => JSON.stringify({ nodes: canvas.nodes, edges: canvas.edges });

/**
 * The boards the parts of the project at `root` kept, brought into its own now (adoptPartBoards does it once), in a
 * write of its boards (boards.mjs exclusive).
 * @param {string} root
 */
export function takePartBoards(root) {
  return exclusive(root, () => take(root));
}

/** @param {string} root */
async function take(root) {
  const parts = await partsOf(root);
  if (!parts.length) return;
  const taken = await readFile(join(root, TAKEN_FILE), 'utf8').then((text) => {
    const list = JSON.parse(text)?.taken;
    return new Set(Array.isArray(list) ? list.filter((r) => typeof r === 'string') : []);
  }, () => new Set());
  const tookBefore = taken.size;
  /** @type {Set<string> | null} what the project's boards have on them, read when first needed */
  let theirs = null;
  /** @type {string[]} the parts' files to put in the trash once what they hold is the project's */
  const gone = [];
  for (const part of parts) {
    const at = join(root, part);
    /* one that cannot be read now stays where it is, for the next time */
    const read = await Promise.all([Promise.all((await listBoards(at)).map(async ({ id }) => ({ id, ...(await readCanvasRev(at, id)) }))), readMade(at)]).catch(() => null);
    if (!read) continue;
    const [boards, made] = read;
    /* a board whose file is there (the first is listed whether it is or not) */
    const there = boards.filter((b) => b.rev !== '');
    if (!there.length && !made.length) continue;
    const full = there.filter((b) => b.canvas.nodes.length || b.canvas.edges.length);
    const label = await nameOf(root, part);
    for (const [i, b] of full.entries()) {
      if (taken.has(b.rev)) continue;
      const kept = parseCanvas(named(b.canvas, (path) => intoProject(part, path)));
      theirs ??= new Set(await Promise.all((await listBoards(root)).map(async ({ id }) => onIt(await readCanvas(root, id)))));
      if (!theirs.has(onIt(kept))) {
        const own = b.canvas.name ?? (full.length > 1 ? String(i + 1) : '');
        await addBoard(root, { nodes: kept.nodes, edges: kept.edges, name: (own ? `${label} · ${own}` : label).slice(0, NAME_MAX) });
        theirs.add(onIt(kept));
      }
      taken.add(b.rev);
    }
    /* what its nodes made, noted in the project's record, named as the project names it */
    await addMade(root, made.flatMap((m) => {
      const path = intoProject(part, m.path);
      return path ? [{ ...m, path }] : [];
    }));
    gone.push(...there.map((b) => join(at, b.id === MAIN_BOARD ? CANVAS_FILE : `${BOARDS_DIR}/${b.id}.json`)));
    if ((await stat(join(at, MADE_FILE)).catch(() => null))?.isFile()) gone.push(join(at, MADE_FILE));
  }
  if (taken.size !== tookBefore) await writeAtomic(join(root, TAKEN_FILE), `${JSON.stringify({ taken: [...taken].slice(-TAKEN_MAX) }, null, 1)}\n`);
  /* each brought (or empty): the part's own no longer there to be read */
  for (const file of gone) await moveToTrash(file).catch((e) => { console.warn(`canvas: ${file} was brought into the project's canvases but stays where it was (${e instanceof Error ? e.message : e})`); });
}
