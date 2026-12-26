// @ts-check
/**
 * How the extension in a person's own browser reaches the app, so that what they keep of a web page lands in the
 * Library (../extension; what it does on a page is openfilm/kernel/page-keep, the same as in the app's own Browser).
 *
 * It listens on this computer only, and answers nobody but our extension: a browser says itself which page or extension
 * asks, and a page of the web that asks is told nothing, not even that somebody is here. The first time, the person is
 * asked in the app whether that browser may; from then on it has a key of its own, of which only a digest is kept here.
 * With it, it can do five things: see which folders there are and what is had of a page, put something in, put what it
 * put in elsewhere, have it shown in the app, and have a film like a page's video begun there, which the person does.
 *
 *   POST /hello     { browser, key? } → { app, name, scheme, known, language, theme, follows }   `follows`: /follow is there
 *   POST /connect   { browser, turn? } → { state: 'asked' | 'yes' | 'no', turn?, key? }   the person is asked; asked again with `turn` until answered
 *   POST /open      { paths } → the Library with these in sight
 *   POST /follow    { url } → the window that begins a film like the video there
 *   and those of Studio's own service in PASSED, with `x-openfilm-key`
 */
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { dirname } from 'node:path';

/** What is passed on to Studio's service (studio/server/web-finds.mjs), and moving what was just kept. */
const PASSED = new Set(['POST /api/saved/web/page', 'POST /api/saved/web/take', 'PUT /api/saved/web/take', 'PATCH /api/saved/files']);
/** The most one of them holds: words, and a picture of a page. */
const MOST_WORDS = 2 << 20, MOST_BYTES = 80 << 20;
/** An answer the person gave waits this long for the extension to come and get it (ms). */
const WAITS_MS = 120_000;

/** @typedef {{ id: string, name: string, since: number }} JoinedBrowser */

const digestOf = (/** @type {string} */ key) => createHash('sha256').update(key).digest('hex');
/** A browser's name as the person knows it, as it may be shown to them. @param {unknown} said */
const nameOf = (said) => (typeof said === 'string' ? said.replace(/[^\p{L}\p{N} .-]/gu, '').replace(/\s+/g, ' ').trim().slice(0, 40) : '') || 'Chrome';

/** @param {import('node:http').IncomingMessage} req @param {number} most @returns {Promise<Buffer>} */
async function read(req, most) {
  const parts = [];
  let size = 0;
  for await (const part of req) {
    size += part.length;
    if (size > most) throw Object.assign(new Error('too large'), { status: 413 });
    parts.push(part);
  }
  return Buffer.concat(parts);
}

/**
 * @param {{
 *   file: string,
 *   ports: readonly number[],
 *   ids: readonly string[],
 *   name: string,
 *   scheme: string | null,
 *   ask: (path: string, how: { method: string, body?: unknown, bytes?: Uint8Array }) => Promise<unknown>,
 *   letIn: (browser: string) => Promise<boolean>,
 *   changed: () => void,
 *   open: (paths: string[]) => void,
 *   follow: (address: string) => void,
 *   language: () => string,
 *   dark: () => boolean,
 *   onJoined?: () => void,
 *   log?: (line: string) => void,
 * }} o
 *   `file`: where the browsers let in are kept. `scheme`: that of the links that open the app. `ask`: Studio's service.
 *   `letIn`: the person is asked whether a browser may. `changed`: there is something new in the Library.
 */
export function createExtensionDoor(o) {
  const { log = () => {}, onJoined = () => {} } = o;
  const origins = new Set(o.ids.map((id) => `chrome-extension://${id}`));

  /** @type {(JoinedBrowser & { digest: string })[]} */
  let joined = (() => {
    try {
      const said = JSON.parse(readFileSync(o.file, 'utf8'));
      return (Array.isArray(said?.browsers) ? said.browsers : []).filter((/** @type {any} */ one) => typeof one?.id === 'string' && /^[0-9a-f]{64}$/.test(one.digest)).map((/** @type {any} */ one) => ({ id: one.id, name: nameOf(one.name), since: Number(one.since) || 0, digest: one.digest }));
    } catch { return []; }
  })();
  const keep = () => { mkdirSync(dirname(o.file), { recursive: true }); writeFileSync(o.file, `${JSON.stringify({ browsers: joined }, null, 1)}\n`, { mode: 0o600 }); onJoined(); };
  const known = (/** @type {unknown} */ key) => { const digest = typeof key === 'string' && key ? digestOf(key) : ''; return joined.some((one) => one.digest === digest); };

  /* ── the person's say ── */

  /** @type {Map<string, { name: string, said: 'asked' | 'yes' | 'no', key?: string }>} */
  const turns = new Map();
  /** One question at a time: a second browser's waits until the first is answered. @type {Promise<unknown>} */
  let before = Promise.resolve();
  function askPerson(/** @type {string} */ name) {
    const asked = [...turns].find(([, one]) => one.name === name && one.said === 'asked');
    if (asked) return asked[0];
    const turn = randomUUID();
    /** @type {{ name: string, said: 'asked' | 'yes' | 'no', key?: string }} */
    const one = { name, said: 'asked' };
    turns.set(turn, one);
    before = before.then(() => o.letIn(name)).then((yes) => {
      one.said = yes ? 'yes' : 'no';
      if (yes) {
        one.key = randomBytes(32).toString('base64url');
        /* the same browser let in once more takes the place it had */
        joined = [...joined.filter((had) => had.name !== name), { id: randomUUID(), name, since: Date.now(), digest: digestOf(one.key) }];
        keep();
      }
    }).catch((error) => { one.said = 'no'; log(`extension: the person was not asked (${error instanceof Error ? error.message : error})`); })
      .finally(() => { setTimeout(() => turns.delete(turn), WAITS_MS).unref?.(); });
    return turn;
  }
  function connect(/** @type {{ browser?: unknown, turn?: unknown }} */ said) {
    if (typeof said.turn !== 'string') return { state: 'asked', turn: askPerson(nameOf(said.browser)) };
    const one = turns.get(said.turn);
    if (one?.said === 'asked') return { state: 'asked', turn: said.turn };
    turns.delete(said.turn);
    return one?.key ? { state: 'yes', key: one.key } : { state: 'no' };
  }

  /* ── what it asks ── */

  /** @type {ReturnType<typeof setTimeout> | undefined} */
  let soon;
  /** Many land one after the other: the Library is read again once for them. */
  const changed = () => { clearTimeout(soon); soon = setTimeout(o.changed, 250); };

  /** @param {import('node:http').IncomingMessage} req @param {URL} url @returns {Promise<unknown>} */
  async function answer(req, url) {
    const what = `${req.method} ${url.pathname}`;
    const words = async () => { const text = (await read(req, MOST_WORDS)).toString('utf8'); try { return JSON.parse(text || '{}') ?? {}; } catch { throw Object.assign(new Error('not JSON'), { status: 400 }); } };
    if (what === 'POST /hello') {
      const said = await words();
      return { app: 'openfilm', name: o.name, scheme: o.scheme, known: known(said.key), language: o.language(), theme: o.dark() ? 'dark' : 'light', follows: true };
    }
    if (what === 'POST /connect') return connect(await words());
    if (!known(req.headers['x-openfilm-key'])) throw Object.assign(new Error('unknown'), { status: 401 });
    if (what === 'POST /open') {
      const { paths } = await words();
      o.open((Array.isArray(paths) ? paths : []).filter((path) => typeof path === 'string' && path.startsWith('saved/')).slice(0, 500));
      return {};
    }
    if (what === 'POST /follow') {
      const { url: address } = await words();
      if (typeof address !== 'string' || address.length > 4000 || !/^https?:\/\//i.test(address)) throw Object.assign(new Error('no address'), { status: 400 });
      o.follow(address);
      return {};
    }
    if (!PASSED.has(what)) throw Object.assign(new Error('not found'), { status: 404 });
    const path = `${url.pathname}${url.search}`;
    if (req.method === 'PUT') { const answered = await o.ask(path, { method: 'PUT', bytes: await read(req, MOST_BYTES) }); changed(); return answered; }
    const body = await words();
    /* of what can be done to files, moving them alone */
    const answered = await o.ask(path, { method: /** @type {string} */ (req.method), body: req.method === 'PATCH' ? { moves: body.moves } : body });
    if (!url.pathname.endsWith('/page')) changed();
    return answered;
  }

  /** @type {import('node:http').Server | null} */
  let server = null;
  let port = 0;
  /** @param {import('node:http').IncomingMessage} req @param {import('node:http').ServerResponse} res */
  async function serve(req, res) {
    const origin = String(req.headers.origin ?? '');
    /* a page whose own name was made to lead here still says that name */
    const ours = origins.has(origin) && req.headers.host === `127.0.0.1:${port}`;
    const say = (/** @type {number} */ status, /** @type {unknown} */ body) => {
      const text = body === undefined ? '' : JSON.stringify(body);
      res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'x-content-type-options': 'nosniff', 'cache-control': 'no-store', ...(ours ? { 'access-control-allow-origin': origin, vary: 'Origin' } : {}) });
      res.end(text);
    };
    if (!ours) { req.resume(); say(403, undefined); return; }
    if (req.method === 'OPTIONS') {
      res.writeHead(204, { 'access-control-allow-origin': origin, 'access-control-allow-methods': 'POST, PUT, PATCH', 'access-control-allow-headers': 'content-type, x-openfilm-key', 'access-control-allow-private-network': 'true', 'access-control-max-age': '600' });
      res.end();
      return;
    }
    try { say(200, await answer(req, new URL(req.url ?? '/', `http://127.0.0.1:${port}`)) ?? {}); } catch (error) {
      req.resume();
      const status = /** @type {{ status?: number }} */ (error).status ?? 502;
      say(status, { error: error instanceof Error ? error.message : 'failed' });
    }
  }

  return {
    /** Listens; answers the port, or 0 when none of them is free. */
    async start() {
      for (const at of o.ports) {
        const made = createServer((req, res) => { void serve(req, res).catch(() => { res.destroy(); }); });
        const free = await new Promise((done) => { made.once('error', () => done(false)); made.listen(at, '127.0.0.1', () => done(true)); });
        if (!free) continue;
        server = made;
        port = /** @type {import('node:net').AddressInfo} */ (made.address()).port;
        return port;
      }
      log('extension: none of its ports is free');
      return 0;
    },
    close() { clearTimeout(soon); server?.close(); server?.closeAllConnections(); server = null; },
    /** The browsers let in. @returns {JoinedBrowser[]} */
    joined: () => joined.map(({ id, name, since }) => ({ id, name, since })),
    /** One of them no longer: its key opens nothing from now on. @param {string} id */
    part(id) { if (!joined.some((one) => one.id === id)) return; joined = joined.filter((one) => one.id !== id); keep(); },
  };
}
