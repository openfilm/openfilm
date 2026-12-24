// @ts-check
/**
 * The pages a transition puts under its clips (the timeline's dip to white, plugins/film/src/lib/transitions.ts): one
 * per kind, in the project's `transitions/` folder, written once and then kept as it is (the person or an agent may
 * have changed it).
 *
 *   POST transition-pages { name, html } → { path }: `transitions/<name>.html`, written when there is none
 *
 * An edit that puts the white page in has it written first (film.mjs editProjectFilm, `pagesOf`).
 */
import { open, mkdir } from 'node:fs/promises';
import { dirname } from 'node:path';
import { inside } from 'openfilm/kernel/server/files';
import { HttpError, json, readJson } from 'openfilm/kernel/server/http';

export const TRANSITIONS_DIR = 'transitions';
/** Where a project keeps the white page (plugins/film/src/lib/film-now.ts WHITE_SRC). */
export const WHITE_SRC = `${TRANSITIONS_DIR}/white.html`;
/** The white page under a dip to white: white, the stage's size, still. */
export const WHITE_PAGE = `<!doctype html>
<html>
<head>
<meta charset="utf-8">
<title>White</title>
<style>html, body { margin: 0; height: 100%; background: #fff; }</style>
</head>
<body>
<script>
/* a still white picture, under a dip to white (OpenFilm Studio's Transitions) */
window.film = { frame() {} };
</script>
</body>
</html>
`;
/** A transition's page is small: a color and a few lines of script. */
const MAX_PAGE = 64 << 10;

/** Keep a transition's page as `transitions/<name>.html` unless one is there. Returns its path. @param {string} root @param {string} name @param {string} html */
export async function writeTransitionPage(root, name, html) {
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(name) || name.length > 40) throw new HttpError(400, `"${name}" is not a transition page's name`);
  if (typeof html !== 'string' || html.length > MAX_PAGE || !/^<!doctype html>/i.test(html) || !html.includes('window.film')) {
    throw new HttpError(400, 'a transition page is a page: <!doctype html> … window.film');
  }
  const path = `${TRANSITIONS_DIR}/${name}.html`;
  const file = inside(root, path);
  await mkdir(dirname(file), { recursive: true });
  /* `wx`: made here or not at all, so one there already is never written over */
  const handle = await open(file, 'wx').catch((e) => (e?.code === 'EEXIST' ? null : Promise.reject(e)));
  if (handle) { try { await handle.writeFile(html, 'utf8'); } finally { await handle.close(); } }
  return path;
}

/** The pages of its own that an edit puts into the film, written where they are not there yet. @param {string} root @param {import('./ops.mjs').Op[]} ops */
export async function pagesOf(root, ops) {
  const src = (/** @type {import('./ops.mjs').Op} */ op) => (op.op === 'insert' ? String(op.clip?.src ?? '').split('#')[0] : '');
  if (Array.isArray(ops) && ops.some((op) => op && src(op) === WHITE_SRC)) await writeTransitionPage(root, 'white', WHITE_PAGE);
}

/**
 * The route under /api/projects/:id/ (see the top). Returns whether it answered.
 * @param {import('openfilm/kernel/server/http').Req} req @param {import('openfilm/kernel/server/http').Res} res @param {string} root @param {string} rest
 */
export async function transitionPageRoutes(req, res, root, rest) {
  if (rest !== 'transition-pages' || req.method !== 'POST') return false;
  const { name, html } = /** @type {{ name?: unknown, html?: unknown }} */ (await readJson(req));
  if (typeof name !== 'string' || typeof html !== 'string') throw new HttpError(400, 'which page? { name, html }');
  json(res, 200, { path: await writeTransitionPage(root, name, html) });
  return true;
}
