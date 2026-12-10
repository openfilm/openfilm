// @ts-check
/**
 * Studio's helpers for the plugins whose server code the plugin host runs, their `studio.*` as Studio gives the
 * libraries' (plugin-servers.mjs PluginStudio; internal/plugin-spec.md §17.3, §17.6). The host asks with the plugin's
 * own token (`x-openfilm-token`, plugin-host.mjs), which stands for that plugin alone (and for one a project brings, that
 * project), and names the project the request it answers is for: `?project=<its folder or id>`. JSON both ways, but for
 * `wrote`:
 *
 *   POST translate   { lines, language, kind? } → { lines }   words in another language: the person's agent, else the
 *                    service set for translating (get.mjs subtitleTranslator)
 *   POST transcribe  { path } → {}   what is said in a sound of the project written down, by the speech service set
 *                    (get.mjs subtitleTranscriber: its transcript beside it)
 *   POST open        { path } → {}   a file of the project opened in the app the computer opens it with
 *   POST cover       {} → {}   the project's cover changed: the pages showing it read it again
 *   GET  prefs       → Studio's preferences (prefs.mjs), to read
 *   GET  example?id= → { folder }   an example film's folder (the Community's), fetched when it is not here yet
 *   GET  folder      → { url }   where the project's files are served for its pages
 *   POST wrote?path=&session=&follows=   the file's new bytes → { told }   a file of the project the plugin is about
 *                    to put in place (atomic.mjs replaceFile, in the host), told to Studio as its own writes are
 *                    (atomic.mjs toldWrite): the person's, or (`session`, the request it answers came from an agent's
 *                    conversation) that conversation's turn's; `follows`, it finishes someone else's. `bytes=0`: sent
 *                    without them (a large one)
 *   POST placed?path=  → {}   the same file in place
 *
 * Translating and transcribing may spend the person's money (their key, their credits): only a plugin that says it may
 * spend (its manifest's `permissions.spend`, shown to the person before they turn it on) is let.
 */
import { isAbsolute, relative, sep } from 'node:path';
import { HttpError, json, readJson } from './http.mjs';
import { readable } from './files.mjs';
import { readPrefs } from './prefs.mjs';
import { toldPlaced, toldWrite } from './atomic.mjs';
import { outerProject } from '../../src/project-folder.mjs';

/**
 * @typedef {{
 *   translator: (root: string) => ReturnType<typeof import('./get.mjs').subtitleTranslator>,
 *   transcriber: typeof import('./get.mjs').subtitleTranscriber,
 *   open: (file: string) => void,
 *   projectCoverChanged: (projectId: string) => void,
 *   exampleFolder: (id: string) => Promise<string>,
 *   folderOf: (project: { id: string, path: string }) => string,
 *   spends: (uid: string, root: string) => boolean,
 *   projectOf: (named: string) => Promise<{ id: string, path: string } | null>,
 * }} Helpers   Studio's own, as its plugins' server code gets them (server.mjs); `projectOf`, a project of the person's
 *   list by its id or its folder
 */

/** The most of a file's bytes a plugin tells Studio of as it writes it (atomic.mjs keeps a text's): past it, none. */
const WROTE_BYTES = 32 << 20;
/** A conversation of the app's, as `openfilm` names it (server.mjs `x-openfilm-session`). */
const SESSION = /^[\w:.-]{1,120}$/;
/** A path in a folder, or null. @param {string} root @param {string} path */
const within = (root, path) => {
  if (!isAbsolute(path)) return null;
  const rel = relative(root, path);
  return rel && !rel.startsWith(`..${sep}`) && rel !== '..' && !isAbsolute(rel) ? rel : null;
};

/**
 * What nothing here can do (no agent, no service connected for it) answered 409 with Studio's words, as its own routes do.
 * @template T @param {() => Promise<T>} doing @returns {Promise<T>}
 */
async function unconnected(doing) {
  try {
    return await doing();
  } catch (e) {
    const err = /** @type {any} */ (e);
    if (err?.code === 'not-connected' || err?.status === 401) throw new HttpError(409, err.message, { code: 'not-connected' });
    throw e;
  }
}

/** The helpers there are, by method. */
export const PROGRAM_HELPERS = Object.freeze({ POST: ['translate', 'transcribe', 'open', 'cover', 'wrote', 'placed'], GET: ['prefs', 'example', 'folder'] });
/** The helpers that need no project. */
const PROJECTLESS = new Set(['prefs', 'example']);

/**
 * The project a helper is asked for: the run's, or the one it names (`?project=`), which a plugin a project brings may
 * not (its run is that project's alone).
 * @param {URL} url @param {{ source?: string, project: { id: string, path: string } | null }} run @param {Helpers} helpers
 */
async function projectFor(url, run, helpers) {
  const named = url.searchParams.get('project');
  if (!named || (run.project && (named === run.project.id || named === run.project.path))) return run.project;
  if (run.source === 'project') throw new HttpError(403, 'A plugin a project brings works in that project alone.');
  const found = await helpers.projectOf(named);
  if (!found) throw new HttpError(404, 'There is no such project in the person\'s list.');
  return found;
}

/**
 * Answer one helper for a plugin in the plugin host (`run`: whom its token stands for, plugin-host.mjs `told`).
 * @param {import('./http.mjs').Req} req @param {import('./http.mjs').Res} res @param {string} helper @param {URL} url
 * @param {{ uid: string, source?: string, project: { id: string, path: string } | null }} run @param {Helpers} helpers
 */
export async function programHelper(req, res, helper, url, run, helpers) {
  const method = req.method === 'POST' ? 'POST' : req.method === 'GET' ? 'GET' : null;
  if (!method || !PROGRAM_HELPERS[method].includes(helper)) throw new HttpError(404, `no such helper: ${req.method} ${helper}`);
  const project = PROJECTLESS.has(helper) ? null : await projectFor(url, run, helpers);
  if (!project && !PROJECTLESS.has(helper)) throw new HttpError(400, 'Which project: this run is for none; name one (?project=<its folder>).');
  const root = project?.path ?? '';
  if (helper === 'wrote' || helper === 'placed') {
    const path = url.searchParams.get('path') ?? '';
    /* a file of its project's (of the project it is a part of, a timeline's: one made from its tab), or none told:
       one elsewhere is no project's history */
    if (within(root ? outerProject(root) : root, path) === null) { req.resume(); return json(res, 200, { told: false }); }
    if (helper === 'placed') { await toldPlaced(path); return json(res, 200, {}); }
    const session = url.searchParams.get('session') ?? '';
    /** @type {Buffer[]} */
    const chunks = [];
    let size = 0;
    for await (const chunk of req) { size += chunk.length; if (size <= WROTE_BYTES) chunks.push(chunk); }
    const bytes = url.searchParams.get('bytes') === '0' || size > WROTE_BYTES ? null : Buffer.concat(chunks);
    const told = await toldWrite(path, bytes, { follows: url.searchParams.get('follows') === '1', ...(SESSION.test(session) ? { session } : {}) });
    return json(res, 200, { told });
  }
  const body = method === 'POST' ? /** @type {Record<string, unknown>} */ ((await readJson(req, 4 << 20)) ?? {}) : {};
  /* OpenFilm's own (`shipped`) spend as Studio does, the person's own settings deciding */
  if ((helper === 'translate' || helper === 'transcribe') && run.source !== 'shipped' && !helpers.spends(run.uid, root)) {
    throw new HttpError(403, `This may spend the person's money: a plugin says so first (its manifest's permissions.spend), shown to them before they turn it on.`);
  }
  switch (helper) {
    case 'translate': {
      const lines = Array.isArray(body.lines) ? body.lines.map(String).slice(0, 2000) : null;
      const language = typeof body.language === 'string' ? body.language : '';
      if (!lines || !language) throw new HttpError(400, 'Give { lines: [...], language }.');
      const translate = await helpers.translator(root);
      if (!translate) throw new HttpError(409, 'Nothing here translates: the person connects an agent or a service for it.');
      const kind = body.kind === 'text' ? 'text' : 'subtitles';
      return json(res, 200, { lines: await unconnected(() => translate(/** @type {any} */ ({ lines, language, kind }))) });
    }
    case 'transcribe': {
      const path = typeof body.path === 'string' ? body.path : '';
      readable(root, path);
      await unconnected(async () => (await helpers.transcriber())(root, path, AbortSignal.timeout(30 * 60_000)));
      return json(res, 200, {});
    }
    case 'open': {
      const path = typeof body.path === 'string' ? body.path : '';
      helpers.open(readable(root, path));
      return json(res, 200, {});
    }
    case 'cover':
      helpers.projectCoverChanged(/** @type {{ id: string }} */ (project).id);
      return json(res, 200, {});
    case 'prefs':
      return json(res, 200, readPrefs());
    case 'example': {
      const id = url.searchParams.get('id') ?? '';
      if (!/^[\w.-]{1,120}$/.test(id)) throw new HttpError(400, 'Name the example: ?id=<its id>.');
      return json(res, 200, { folder: await helpers.exampleFolder(id) });
    }
    case 'folder':
      return json(res, 200, { url: helpers.folderOf(/** @type {{ id: string, path: string }} */ (project)) });
    default:
      throw new HttpError(404, `no such helper: ${helper}`);
  }
}
