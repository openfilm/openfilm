// @ts-check
/**
 * The projects' origin: their files, read only, on a port of their own. A project's pages (an agent's web page, the
 * film's preview), pictures and sounds load from here, so code an agent wrote runs on another origin than the editor:
 * it cannot read the editor, its cookie or its API. Every project shares this one origin, each under a token of its own
 * (`/p/<token>/…`). The token is the project's id signed with Studio's key: a page cannot work out another project's
 * address, and it is the same after Studio restarts (with the machine's key, see studioKey), so a page left open keeps
 * drawing from the address it has. That is all that keeps projects apart: they are not isolated from each other. Pages
 * of every project share the origin's storage (localStorage, IndexedDB, caches), and a page can reach another
 * project's pages open at the same time (and learn its address from them).
 *
 * Only the project's own files are served: no dot file or folder (`.openfilm/`, `.git/`, `.env`), no name with a `:` (a
 * Windows stream), nothing a link leads to out of the folder. Only requests addressed to 127.0.0.1, localhost or
 * [::1] at this port are answered (ownHost).
 *
 * What a plugin serves of a project beside, it says by its server code's `pages` (plugin-hooks.mjs), a page source
 * (PageSource): the film library's puts the film's clock and Studio's bridge in its pages, plays heavy footage from its
 * proxies and serves the preview's renders. Without one, a folder's files are served as they are. Everything may be
 * read by the editor's origin (its sound mixer fetches the media), which frames the pages. A media file asked for with
 * `?sound` is its sound, small (derived.mjs soundOf): what the mixer plays, never the whole of a video; 204 when it
 * has none. `?sound=2` is its second sound, and so on; `=1`, its first; `&sound-copy` a copy of it whatever the file
 * is (the mixer asks for one when its browser did not decode the file). `&sound-tempo=from,to,speed` asks for a
 * short cut at its edited speed, ready to schedule in Web Audio, and `&sound-curve=from,to,speed;points` for the part a
 * clip plays along its speed curve, as long as the clip. A sound file a browser does not play (AIFF,
 * CAF, Apple Lossless: derived.mjs playsAsIs) is played from a WAV of it, made once.
 */
import { pagesToken } from '../../src/pages-token.mjs';
import { realpathSync } from 'node:fs';
import { createServer } from 'node:http';
import { Worker } from 'node:worker_threads';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { folderServer } from '../../src/folder-server.mjs';
import { readableLink } from '../../src/media-links.mjs';
import { outerProject } from '../../src/project-folder.mjs';
import { recordProblem } from '../../src/problems.mjs';
import { onUndecoded, undecodedNow } from './proxies.mjs';
import { comingAt, landed, sendComing } from './coming.mjs';
import { MediaError, playableSound, playsAsIs, probe, soundOf, tempoSound } from './derived.mjs';
import { FileError } from './files.mjs';
import { curveOfText, curveProblem } from '../../src/speed-curve.mjs';

/**
 * What is tried on a project's film before it goes in (tried.mjs): kept in the project's cache, served as if it were in
 * the project, under a folder of this name that no project has.
 */
export const TRIED = '__tried';
export const triedRoot = (/** @type {string} */ root) => join(root, '.openfilm', 'cache', 'tried');

/** The header a file's sound (`?sound`) tells its length in (s): the editor's mixer decodes only short ones. */
export const SOUND_LENGTH = 'x-sound-length';
const SOUND_TEMPO = 'x-sound-tempo';

/**
 * What `&sound-curve=` says: `from,to,speed`, `,r` when it plays backwards and `,p` when its pitch goes with its speed,
 * then the curve's points (speed-curve.mjs); null when it says none.
 * @param {string} text @returns {import('../../src/media-tools.mjs').CurvedPart | null}
 */
function curveOf(text) {
  const [part, points = ''] = text.split(';');
  const m = /^(\d{1,9}(?:\.\d{1,6})?),(\d{1,9}(?:\.\d{1,6})?),(\d{1,3}(?:\.\d{1,17})?)(,r)?(,p)?$/.exec(part);
  const curve = curveOfText(points);
  if (!m || !curve || curveProblem(curve, 0.01, 100)) return null;
  const [from, to, speed] = [Number(m[1]), Number(m[2]), Number(m[3])];
  return to > from && speed > 0 ? { from, to, speed, curve, ...(m[4] ? { reverse: true } : {}), ...(m[5] ? { preservesPitch: false } : {}) } : null;
}

/**
 * Whether a request was addressed to this machine at `port` by name (its Host): another site whose name is made to
 * point at 127.0.0.1 (DNS rebinding) is the same origin as nothing here, but its requests say its own name, and are
 * refused. Studio's two origins both ask it.
 * @param {import('node:http').IncomingMessage} req @param {number} port
 */
export function ownHost(req, port) {
  const host = String(req.headers.host ?? '').toLowerCase();
  const names = ['127.0.0.1', 'localhost', '[::1]'];
  /* a browser leaves the port out when it is the scheme's own */
  return names.some((name) => host === `${name}:${port}` || (port === 80 && host === name));
}

/**
 * Whether the decoded path `plain` of a project folder may be served: no part of it hidden (`.openfilm`, `.git`, `.env`,
 * `..`) or with a `:` (on Windows `name::$DATA` is the file `name`, and `.openfilm:` the folder), and the file it names,
 * when there is one, really in the folder (not through a link out of it, but for media the person linked:
 * src/media-links.mjs) and not hidden by its real name either (on Windows `ENV~1` is the short name of `.env`).
 * @param {string} root @param {string} plain
 */
export function servable(root, plain) {
  const parts = plain.split(/[\\/]+/).filter(Boolean);
  if (parts.some((part) => part.startsWith('.') || part.includes(':'))) return false;
  let real;
  try { real = realpathSync.native(join(root, ...parts)); } catch { return true; /* not there: answered 404 */ }
  let home;
  try { home = realpathSync.native(root); } catch { return false; }
  const back = relative(home, real);
  if (isAbsolute(back) || back.split(sep)[0] === '..') return readableLink(root, join(root, ...parts));
  return !back || !back.split(sep).some((part) => part.startsWith('.'));
}

/**
 * What a plugin serves of the projects on their origin: its server code's `pages` is the module making it (a URL), whose
 * `pageSource({ editorOrigin, policy })` returns it (`policy()`: the headers every answer has). `files(root)`: the
 * handler serving a folder's files as it would (folder-server.mjs's, with hooks of its own); the first source that has
 * it serves them. `route`: an address of its own it answers before the folder's files (true when it did).
 * @typedef {import('node:http').IncomingMessage} Req
 * @typedef {import('node:http').ServerResponse} Res
 * @typedef {{
 *   files?: (root: string) => (req: Req, res: Res, path: string, query?: URLSearchParams) => boolean,
 *   route?: (o: { root: string, plain: string, req: Req, res: Res, query: URLSearchParams }) => boolean | Promise<boolean>,
 * }} PageSource
 */

/**
 * The projects' origin's server, not listening yet: the files of the folder each token reaches (`rootOf`, null for
 * none), answered as the module's head says. `editorOrigin`: the only origin its pages answer, and that may read them.
 * `sources`: the modules of the page sources there are now (PageSource), each made once.
 * @param {{ editorOrigin: string, rootOf: (token: string) => string | null | Promise<string | null>, sources?: () => readonly string[] }} options
 */
export function projectsServer({ editorOrigin, rootOf, sources = () => [] }) {
  /* read by the editor (its mixer fetches the media). Framed by it with no frame-ancestors rule: that rule is checked
     against every frame up to the window, so Studio shown inside another app's frame (an agent's preview pane) would
     lose its picture; a page is reached only through its project's token, which only the editor has */
  const policy = () => ({
    'access-control-allow-origin': editorOrigin,
    'x-content-type-options': 'nosniff',
  });

  /** a project's playable copies of the sound files a browser does not play (derived.mjs playableSound), served as
      its files are */
  const copiesOf = (/** @type {string} */ root) => folderServer(join(root, '.openfilm', 'cache', 'playable'), { headers: policy() });

  /** each page source, made once of its module @type {Map<string, Promise<PageSource | null>>} */
  const made = new Map();
  /** the page sources there are now, in the plugins' order */
  const sourcesNow = async () => (await Promise.all(sources().map((url) => {
    let source = made.get(url);
    if (!source) {
      source = import(url).then(
        (m) => /** @type {PageSource} */ (m.pageSource({ editorOrigin, policy })),
        (e) => { console.error(`a plugin's page source did not load (${url}):`, e); return null; });
      made.set(url, source);
    }
    return source;
  }))).flatMap((source) => (source ? [source] : []));

  /** each token's folder and its files, as last reached (and who served them) @type {Map<string, { root: string, by: PageSource | null, files: ReturnType<typeof folderServer> }>} */
  const byToken = new Map();
  const entryOf = async (/** @type {string} */ token) => {
    const root = await rootOf(token);
    if (!root) return null;
    /* the first source that serves a folder's files serves them; with none, they are served as they are */
    const by = (await sourcesNow()).find((source) => typeof source.files === 'function') ?? null;
    const known = byToken.get(token);
    if (known?.root !== root || known.by !== by) byToken.set(token, { root, by, files: by?.files ? by.files(root) : folderServer(root, { headers: policy() }) });
    return byToken.get(token) ?? null;
  };
  /** what is tried on the films, each folder's files served as the project's own are @type {Map<string, { root: string, by: PageSource | null, files: ReturnType<typeof folderServer> }>} */
  const byTried = new Map();
  /**
   * The folder an address of `entry`'s is in, and the rest of the address there: the project's, or for one of a thing
   * tried on its film (`__tried/…`, under the film's own folder) that thing's.
   * @param {{ root: string, by: PageSource | null, files: ReturnType<typeof folderServer> }} entry @param {string} path
   */
  const placeOf = (entry, path) => {
    const tried = new RegExp(`^((?:/[^/]+)*?)/${TRIED}(/.+)$`).exec(path);
    if (!tried) return { ...entry, path };
    let home = tried[1];
    try { home = decodeURIComponent(home); } catch { /* refused with the rest of it */ }
    if (!servable(entry.root, home)) return { ...entry, path };
    const root = triedRoot(join(entry.root, home));
    const known = byTried.get(root);
    if (!known || known.by !== entry.by) byTried.set(root, { root, by: entry.by, files: entry.by?.files ? entry.by.files(root) : folderServer(root, { headers: policy() }) });
    return { .../** @type {NonNullable<typeof known>} */ (byTried.get(root)), path: tried[2] };
  };

  const server = createServer(async (req, res) => {
    const headers = policy();
    if (!ownHost(req, /** @type {import('node:net').AddressInfo} */ (server.address()).port)) { res.writeHead(403, headers).end('not this address'); return; }
    const url = new URL(req.url ?? '/', 'http://pages');
    if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405, headers).end(); return; }
    const match = /^\/p\/([\w-]+)(\/.*)?$/.exec(url.pathname);
    const project = match && await entryOf(match[1]);
    if (!match || !project) { res.writeHead(404, headers).end('not found'); return; }
    const { path, ...entry } = placeOf(project, match[2] ?? '/');
    /* what the address names once decoded (an escaped dot or `\` is the same name): never a hidden file or folder, a
       Windows stream, or a file out of the folder */
    let plain = path;
    try { plain = decodeURIComponent(path); } catch { /* the folder's server refuses it */ }
    if (!servable(entry.root, plain)) { res.writeHead(404, headers).end('not found'); return; }
    /* a song of the cloud library tried on the film before all of it is here: sent as it comes; what is made of a sound
       (at another speed, played backwards) is made once it is */
    if (entry.root !== project.root) {
      const at = join(entry.root, plain), coming = comingAt(at);
      if (coming) {
        /** @type {Record<string, string>} */
        const length = coming.seconds ? { [SOUND_LENGTH]: String(coming.seconds), 'access-control-expose-headers': SOUND_LENGTH } : {};
        if (!['sound-tempo', 'sound-reverse', 'sound-copy'].some((key) => url.searchParams.has(key)) && await sendComing(req, res, at, coming, { ...headers, ...length })) return;
        await landed(at, () => res.destroyed);
      }
    }
    // Film's native index and packet requests carry the camera's full URL
    // pathname. Strip exactly this request's project prefix just as for path,
    // preserving escaping for the folder server's single decode.
    if (plain.endsWith('/__film/avc-index') || plain.endsWith('/__film/hevc-index') || plain.endsWith('/__film/hevc-packets')) {
      const of = url.searchParams.get('of') ?? '';
      const base = `/p/${match[1]}`;
      const media = of.slice(base.length);
      let allowed = false;
      try { allowed = url.searchParams.getAll('of').length === 1 && of.startsWith(base + '/') && servable(entry.root, decodeURIComponent(media)); } catch { /* invalid path */ }
      if (!allowed) { res.writeHead(404, headers).end('not found'); return; }
      url.searchParams.set('of', media);
    }
    if (url.searchParams.has('sound')) {
      /* waited for while it is made (a few seconds for a long recording): the mixer plays the film without it meanwhile */
      const source = plain.replace(/^\/+/, '');
      const requested = Number(url.searchParams.get('sound'));
      const stream = Number.isInteger(requested) && requested > 1 ? requested : 1;
      const bounds = url.searchParams.get('sound-reverse');
      const tempo = url.searchParams.get('sound-tempo');
      const pitch = url.searchParams.get('sound-pitch');
      /** @type {[number, number] | undefined} */
      let reverse;
      if (bounds !== null) {
        const match = /^(\d+(?:\.\d{1,3})?),(\d+(?:\.\d{1,3})?)$/.exec(bounds);
        const from = Number(match?.[1]), to = Number(match?.[2]);
        if (!Number.isFinite(to) || !(to > from)) {
          res.writeHead(400, headers).end('invalid reversed sound interval');
          return;
        }
        reverse = [from, to];
      }
      const bend = url.searchParams.get('sound-curve');
      const curve = bend === null ? undefined : curveOf(bend);
      if (curve === null || (curve && (reverse || tempo !== null))) { res.writeHead(400, headers).end('invalid speed curve'); return; }
      let file;
      try {
        if (tempo !== null) {
          const parts = tempo.split(',');
          if (reverse || parts.length !== 3 || ![...parts, ...(pitch === null ? [] : [pitch])].every((v) => /^\d{1,9}(?:\.\d{1,6})?$/.test(v))) {
            throw new MediaError('invalid sound tempo interval', 400);
          }
          const [from, to, speed] = parts.map(Number);
          if (res.destroyed) return;
          const controller = new AbortController();
          res.once('close', () => { if (!res.writableEnded) controller.abort(); });
          const wav = await tempoSound(entry.root, source, stream, from, to, speed, controller.signal, pitch === null ? 1 : Number(pitch));
          if (res.destroyed) return;
          if (!wav) { res.writeHead(204, headers).end(); return; }
          res.writeHead(200, { ...headers, 'content-type': 'audio/wav', 'content-length': wav.length, 'cache-control': 'no-store',
            [SOUND_LENGTH]: String(Number(((to - from) / speed).toFixed(9))), [SOUND_TEMPO]: '1',
            'access-control-expose-headers': `${SOUND_LENGTH}, ${SOUND_TEMPO}` }).end(req.method === 'HEAD' ? undefined : wav);
          return;
        }
        file = await soundOf(entry.root, source, stream, reverse, { copy: url.searchParams.has('sound-copy'), curve });
      } catch (e) {
        if (res.destroyed) return;
        const status = e instanceof MediaError || e instanceof FileError ? e.status : 500;
        if (status >= 422) {
          recordProblem({ area: 'studio', step: 'preview sound', project: entry.root,
            what: `${source}: ${e instanceof Error ? e.message : e}`, code: String(status) });
        }
        res.writeHead(status, { ...headers, 'cache-control': 'no-store' }).end(status === 404 ? 'not found' : 'could not read sound');
        return;
      }
      if (!file) { res.writeHead(204, headers).end(); return; }
      /* its length (s), known from the file's probe: a long one is played as it streams, never decoded whole */
      const length = reverse ? reverse[1] - reverse[0] : curve ? (curve.to - curve.from) / curve.speed : (await probe(entry.root, source).catch(() => null))?.duration;
      /** @type {Record<string, string>} */
      const told = Number.isFinite(length) ? { [SOUND_LENGTH]: String(length), 'access-control-expose-headers': SOUND_LENGTH } : {};
      if (!folderServer(dirname(file), { headers: { ...policy(), ...told } })(req, res, `/${basename(file)}`, url.searchParams)) res.writeHead(403, headers).end();
      return;
    }
    /* an address a page source answers itself (the film's: the preview's renders) */
    for (const source of await sourcesNow()) if (source.route && await source.route({ root: entry.root, plain, req, res, query: url.searchParams })) return;
    /* a sound file a browser does not play as it is (AIFF, CAF, Apple Lossless): its WAV, made once */
    const asked = plain.replace(/^\/+/, '');
    if (!(await playsAsIs(entry.root, asked).catch(() => true))) {
      const copy = await playableSound(entry.root, asked).catch(() => null);
      if (!copy) { res.writeHead(404, headers).end('not found'); return; }
      if (!copiesOf(entry.root)(req, res, `/${basename(copy)}`, url.searchParams)) res.writeHead(403, headers).end();
      return;
    }
    if (!entry.files(req, res, path, url.searchParams)) res.writeHead(403, headers).end();
  });
  server.on('forget', (token) => byToken.delete(token));
  return server;
}

/** How long the origin's thread may take to come up (ms). */
const START_MS = 20_000;

/**
 * The projects' origin, served in a thread of its own (pages-worker.mjs), so footage and pages load while Studio is busy
 * (a film read, a waveform made, an export prepared): served on Studio's own thread, every range request of a video
 * waited behind that work, and the preview stood still. Studio keeps the tokens: the thread is told each folder as
 * it is given an address, and asks for a token it was not told of. A thread that stops is started again on its port.
 *
 * `secret`: what tokens are signed with (Studio's key). `projects`: the projects there are, for a token not seen since
 * this launch (a page open from before Studio restarted). `sources`: the modules of the page sources of the plugins on
 * (PageSource), read again when one is turned on or off (`sourcesChanged`).
 * @param {{ port: number, editorOrigin: () => string, secret: string, projects: () => Promise<{ id: string, path: string }[]>, sources?: () => Promise<readonly string[]> }} options
 */
export async function startPages({ port, editorOrigin, secret, projects, sources = async () => [] }) {
  /** each token's folder, as given out @type {Map<string, string>} */
  const byToken = new Map();
  const tokenOf = (/** @type {string} */ id) => pagesToken(secret, id);
  /** @type {Worker | null} */
  let worker = null;
  let closing = false;
  /**
   * The project's token, pointing at its folder as it is now (a renamed folder keeps its token). A project that is a
   * part of another (src/project-folder.mjs outerProject: a compound clip's film) is served from the one it is in,
   * whose files it names (`../../assets/a.mp4`).
   */
  const serve = (/** @type {{ id: string, path: string }} */ project) => {
    const token = tokenOf(project.id);
    const root = outerProject(project.path);
    if (byToken.get(token) !== root) { byToken.set(token, root); worker?.postMessage({ token, root }); }
    return token;
  };
  /** Where the project's folder is in what its token serves: nothing, or a part's folder (`parts/<name>/`). */
  const within = (/** @type {string} */ path) => {
    const sub = relative(outerProject(path), resolve(path)).split(sep).join('/');
    return sub ? `${sub}/` : '';
  };
  /** The folder a token reaches: one given out since this launch, else the listed project it is the token of. */
  const rootOf = async (/** @type {string} */ token) => {
    if (!byToken.has(token)) {
      const project = (await projects().catch(() => [])).find((p) => tokenOf(p.id) === token);
      if (project) serve(project);
    }
    return byToken.get(token) ?? null;
  };
  /** @type {((file: string) => void) | null} */
  let tell = null;
  onUndecoded((file) => tell?.(file));

  /** The thread, listening on `at` (0: any port); resolves to its port. */
  const start = (/** @type {number} */ at) => new Promise((resolveStart, failStart) => {
    const w = new Worker(new URL('./pages-worker.mjs', import.meta.url), { workerData: { port: at, editorOrigin: editorOrigin(), roots: [...byToken], sources: told } });
    let up = false;
    const timer = setTimeout(() => { if (!up) { void w.terminate(); failStart(new Error('the projects\' origin did not start')); } }, START_MS);
    w.on('message', (/** @type {any} */ m) => {
      if (m.listening) {
        up = true;
        clearTimeout(timer);
        worker = w;
        tell = (file) => w.postMessage({ undecoded: file });
        resolveStart(m.listening);
        return;
      }
      if (m.failed) { clearTimeout(timer); failStart(Object.assign(new Error(m.failed), m.code ? { code: m.code } : {})); return; }
      if (m.find) void rootOf(m.token).then((root) => w.postMessage({ found: m.find, root }));
    });
    w.on('error', (e) => { if (!up) { clearTimeout(timer); failStart(e); } else console.error('projects\' origin:', e); });
    w.on('exit', () => {
      if (worker !== w) return;
      worker = null;
      tell = null;
      /* stopped by itself: started again on its port, so the pages open keep their address */
      if (!closing) void start(listening).catch((e) => console.error('the projects\' origin did not start again:', e));
    });
    /* the thread keeps Studio's process up only through Studio (its own servers): stopping Studio stops it */
    w.unref();
    for (const file of undecodedNow()) w.postMessage({ undecoded: file });
  });
  /** the page sources the thread was told */
  let told = [...await sources().catch(() => [])];
  const listening = /** @type {number} */ (await start(port));
  /* named `localhost`, not 127.0.0.1 as the editor is: another site to the browser, not only another origin, so it puts
     the projects' pages (footage decoding, pages drawing) in a process of its own, away from the editor's */
  const origin = `http://localhost:${listening}`;

  return {
    origin,
    /** The address of a project's folder on the projects' origin; a renamed folder keeps it (pass the project as it is now). */
    folderUrl: (/** @type {{ id: string, path: string }} */ project) => `${origin}/p/${serve(project)}/${within(project.path)}`,
    /** Serve a temporary download on its own, without registering a project.
     * @param {string} root @param {(url: string) => Promise<void>} check */
    async preview(root, check) {
      const token = tokenOf(root);
      byToken.set(token, root);
      worker?.postMessage({ token, root });
      try { await check(`${origin}/p/${token}/`); }
      finally { byToken.delete(token); worker?.postMessage({ forget: token }); }
    },
    /** Repoint only previews already issued, including those for parts of a renamed project. */
    moved: (/** @type {{ id: string, path: string }} */ project) => {
      if (byToken.has(tokenOf(project.id))) serve(project);
    },
    /** A plugin was turned on or off: the thread told the page sources there are now. */
    sourcesChanged: async () => {
      const now = [...await sources().catch(() => told)];
      if (now.join('\n') === told.join('\n')) return;
      told = now;
      worker?.postMessage({ sources: now });
    },
    close: async () => {
      closing = true;
      const w = worker;
      worker = null;
      if (w) await w.terminate();
    },
  };
}
