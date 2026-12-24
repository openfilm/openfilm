// @ts-check
/**
 * The extension's worker: what only the extension may do for a page. It reaches the app (../../src/extension-door.mjs),
 * takes pictures of the page as it is seen, and answers the toolbar's button and the menu of a right click. What is
 * asked and drawn on the page runs there (page.mjs), as this is stopped by the browser whenever it has been idle a while.
 *
 * It touches a page only when the person presses it there. Only the button on pictures (`marks`) is on every page, and
 * only once the person turned it on and the browser asked them.
 */
import { settingsOf } from '../../../../packages/openfilm/src/page-keep.mjs';
import { keepWords } from '../../../../packages/openfilm/src/i18n/page-keep.mjs';
import { extensionWords } from '../i18n/words.mjs';
import { joinShots } from './shots.mjs';

const chrome = /** @type {any} */ (globalThis).chrome;
const { local, session } = chrome.storage;
/** Where the app may listen: what the browser lets this ask (../../src/extension-known.mjs). */
const PORTS = /** @type {string[]} */ (chrome.runtime.getManifest().host_permissions).flatMap((one) => { const port = /^http:\/\/127\.0\.0\.1:(\d+)\//.exec(one)?.[1]; return port ? [Number(port)] : []; });
/** Where the button on pictures works, once it may. */
const EVERYWHERE = { origins: ['http://*/*', 'https://*/*'] };
const MARKS = 'marks';
const PICTURE = 'picture', PAGE = 'page';
/** A browser takes no more than two pictures of a page a second. */
const BETWEEN_SHOTS = 520;
/** What is held for a page between two of its questions goes after this (ms). */
const HELD_MS = 120_000;

/* the key it reaches the app by is not for the part of it that runs in pages */
void local.setAccessLevel?.({ accessLevel: 'TRUSTED_CONTEXTS' });

/**
 * What is kept: the key it reaches the app by, how the app was last (its language and look, and the scheme that opens
 * it), what the person chose, and the folders as they were heard of last.
 * @returns {Promise<{ key?: string, language?: string, theme?: 'light' | 'dark', scheme?: string, settings: import('../../../../packages/openfilm/src/page-keep.mjs').Settings, places: import('../../../../packages/openfilm/src/page-keep.mjs').Place[] }>}
 */
async function kept() {
  const had = await local.get(['key', 'language', 'theme', 'scheme', 'settings', 'places']);
  return { ...had, settings: { marks: false, ...settingsOf(had.settings) }, places: Array.isArray(had.places) ? had.places : [] };
}
/** How things are, for the part of it on a page: the key is not for that. `follows`: the app that is open can begin a film like a video. */
async function told() {
  const { key: _, ...had } = await kept(), { follows } = await session.get('follows');
  return { ...had, language: languageOf(had), follows: follows === true };
}
const languageOf = (/** @type {{ language?: string }} */ had) => had.language ?? chrome.i18n.getUILanguage();

/* ── the app ── */

/** Something asked of the app at one of its ports. @param {number} port @param {string} path @param {{ method?: string, key?: string, body?: unknown, bytes?: Blob, wait?: number }} [how] */
async function ask(port, path, { method = 'POST', key, body, bytes, wait = 28_000 } = {}) {
  const res = await fetch(`http://127.0.0.1:${port}${path}`, {
    method, cache: 'no-store', credentials: 'omit', signal: AbortSignal.timeout(wait),
    headers: { 'content-type': bytes ? 'application/octet-stream' : 'application/json', ...(key ? { 'x-openfilm-key': key } : {}) },
    body: bytes ?? JSON.stringify(body ?? {}),
  });
  return { status: res.status, body: await res.json().catch(() => null) };
}
/** This browser, as the app names it to the person. */
function browser() {
  const names = /** @type {any} */ (navigator).userAgentData?.brands?.map((/** @type {{ brand: string }} */ one) => one.brand) ?? [];
  const mine = names.find((/** @type {string} */ name) => !/not.*brand|^chromium$/i.test(name)) ?? 'Chrome';
  return mine.replace(/^(?:Google|Microsoft) /, '');
}
/** The app that is open: the one that knows this browser, else any. @returns {Promise<{ port: number, known: boolean } | null>} */
async function find() {
  const { key } = await local.get('key');
  const all = await Promise.all(PORTS.map(async (port) => {
    const said = await ask(port, '/hello', { body: { browser: browser(), key }, wait: 2000 }).catch(() => null);
    return said?.status === 200 && said.body?.app === 'openfilm' ? { port, ...said.body } : null;
  }));
  const app = all.find((one) => one?.known) ?? all.find(Boolean);
  if (!app) { await session.remove('port'); return null; }
  const { port, known, language, theme, scheme, follows } = app;
  const had = await kept();
  await Promise.all([session.set({ port, follows: follows === true }), local.set({ language, theme, scheme })]);
  if (had.language !== language) void menus();
  return { port, known };
}
/** Asked of the app that is known, found anew when it is not where it was. @param {string} path @param {Parameters<typeof ask>[2]} [how] */
async function toApp(path, how = {}) {
  const { key } = await local.get('key');
  const { port } = await session.get('port');
  if (port && key) {
    const said = await ask(port, path, { ...how, key }).catch((error) => { if (error?.name === 'TimeoutError') throw error; return null; });
    if (said && said.status !== 401 && said.status !== 403) return said;
  }
  const app = await find();
  if (!app) return { status: 0, body: null };
  return app.known ? ask(app.port, path, { ...how, key }) : { status: 401, body: null };
}

/* ── pictures of the page ── */

/** @type {Map<string, Blob>} */
const held = new Map();
function hold(/** @type {Blob} */ one) {
  const id = crypto.randomUUID();
  held.set(id, one);
  setTimeout(() => held.delete(id), HELD_MS);
  return id;
}
const wait = (/** @type {number} */ ms) => new Promise((done) => { setTimeout(done, ms); });
/** @type {Promise<unknown>} */
let shots = Promise.resolve();
/** The page as it is seen, one at a time and no faster than the browser lets. @param {number} windowId @param {boolean} more @returns {Promise<string | null>} */
function shoot(windowId, more) {
  const one = shots.then(async () => {
    for (let tries = 0; tries < 4; tries += 1) {
      const shot = await chrome.tabs.captureVisibleTab(windowId, more ? { format: 'jpeg', quality: 94 } : { format: 'png' }).catch(() => null);
      if (shot) return hold(await (await fetch(shot)).blob());
      await wait(BETWEEN_SHOTS);
    }
    return null;
  });
  shots = one.catch(() => {}).then(() => wait(BETWEEN_SHOTS));
  return one;
}

/* ── the button on pictures ── */

/** On every page from now on, or on none. The browser has to have asked the person. @param {boolean} on @returns {Promise<boolean>} */
async function marks(on) {
  const may = on && await chrome.permissions.contains(EVERYWHERE);
  const there = await chrome.scripting.getRegisteredContentScripts({ ids: [MARKS] });
  if (may && !there.length) await chrome.scripting.registerContentScripts([{ id: MARKS, matches: EVERYWHERE.origins, js: ['page.js'], runAt: 'document_idle' }]);
  if (!may && there.length) await chrome.scripting.unregisterContentScripts({ ids: [MARKS] });
  const { settings } = await kept();
  await local.set({ settings: { ...settings, marks: may } });
  return may;
}

/* ── pressed ── */

/** The extension's page, with what it is opened for. @param {string} [why] */
const ownPage = (why = '') => chrome.tabs.create({ url: chrome.runtime.getURL(`home.html${why ? `#${why}` : ''}`) });

/** Something done on a tab's page: what does it is put there first, as it is only there once it was pressed. @param {any} tab @param {Record<string, unknown>} what */
async function on(tab, what) {
  try {
    await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ['page.js'] });
    await chrome.tabs.sendMessage(tab.id, what, { frameId: 0 });
  } catch {
    /* one of the browser's own, or its store: said where it can be, under the button */
    await chrome.action.setPopup({ tabId: tab.id, popup: 'home.html#unable' });
    await chrome.action.openPopup({ windowId: tab.windowId }).catch(() => {});
    await chrome.action.setPopup({ tabId: tab.id, popup: '' });
  }
}

/** The entries of a right click: on a picture it is kept where things go now, elsewhere the page is asked about. */
async function menus() {
  const had = await kept(), language = languageOf(had), w = extensionWords(language);
  const name = (had.places.find((place) => place.path === had.settings.into) ?? had.places[0])?.name ?? keepWords(language).liked;
  await chrome.contextMenus.removeAll();
  const sites = EVERYWHERE.origins;
  /* & marks a letter in some systems' menus */
  const said = (/** @type {string} */ text) => text.replaceAll('&', '&&').replaceAll('%', '%%');
  chrome.contextMenus.create({ id: PICTURE, title: said(w.one.replace('{name}', () => name ?? '')), contexts: ['image'], documentUrlPatterns: sites, targetUrlPatterns: sites }, () => void chrome.runtime.lastError);
  chrome.contextMenus.create({ id: PAGE, title: said(w.page), contexts: ['page', 'video'], documentUrlPatterns: sites }, () => void chrome.runtime.lastError);
}

chrome.action.onClicked.addListener((/** @type {any} */ tab) => void on(tab, { do: 'ask' }));
chrome.contextMenus.onClicked.addListener((/** @type {any} */ said, /** @type {any} */ tab) => { if (tab) void on(tab, said.menuItemId === PICTURE ? { do: 'one', at: said.srcUrl } : { do: 'ask' }); });
chrome.runtime.onInstalled.addListener((/** @type {{ reason: string }} */ { reason }) => {
  void menus();
  /* what was turned on stays so over an update, which forgets it */
  void kept().then(({ settings }) => marks(settings.marks === true));
  if (reason === 'install') void ownPage();
});
chrome.permissions.onRemoved.addListener(() => void kept().then(({ settings }) => marks(settings.marks === true)));

/* ── what the page asks ── */

/** @type {Record<string, (said: any, sender: any) => Promise<unknown>>} */
const ANSWERS = {
  /** How things are, without asking the app. */
  here: () => told(),
  /** The app looked for. */
  async hello() { const app = await find(); return { ...await told(), state: !app ? 'closed' : app.known ? 'known' : 'new' }; },
  /** The person is asked in the app; asked again with `turn` until they answered. */
  async connect({ turn }, sender) {
    const { port } = await session.get('port');
    const said = port ? await ask(port, '/connect', { body: { browser: browser(), ...(turn ? { turn } : {}) } }).catch(() => null) : null;
    if (said?.status !== 200) return { state: 'closed' };
    if (said.body.state === 'yes') {
      await local.set({ key: said.body.key });
      /* back to where the person was */
      if (sender.tab) await chrome.windows.update(sender.tab.windowId, { focused: true }).catch(() => {});
    }
    return { state: said.body.state, turn: said.body.turn };
  },
  async ask({ path, method, body, bytes }) {
    const sent = bytes ? held.get(bytes) : undefined;
    if (bytes && !sent) return { error: 'gone' };
    const said = await toApp(path, { method, body, ...(sent ? { bytes: sent } : {}) }).catch((error) => ({ status: 0, body: { error: String(error?.message ?? error) } }));
    if (sent && said.status === 200) held.delete(bytes);
    return said.status === 200 ? { answer: said.body } : { error: said.body?.error ?? (said.status === 401 ? 'unknown' : 'closed'), status: said.status };
  },
  async open({ paths }) { await toApp('/open', { body: { paths } }).catch(() => {}); },
  async follow({ address }) { return (await toApp('/follow', { body: { url: address } }).catch(() => null))?.status === 200; },
  async shoot({ more }, sender) { return sender.tab ? shoot(sender.tab.windowId, more === true) : null; },
  async cut({ shots: all, box }) {
    const parts = all.flatMap((/** @type {{ at: number, shot: string }} */ { at, shot }) => { const one = held.get(shot); held.delete(shot); return one ? [{ at, shot: one }] : []; });
    const made = parts.length === all.length ? await joinShots(parts, box) : null;
    return made && { bytes: hold(made.whole), small: made.small };
  },
  /** A picture as who is signed in at its site gets it, where the extension may ask there; or as the page itself got it (`bytes`). */
  async picture({ address, bytes }) {
    if (bytes) return hold(new Blob([Uint8Array.from(atob(bytes), (one) => one.charCodeAt(0))]));
    const { origin, protocol } = new URL(address);
    if (!/^https?:$/.test(protocol) || !await chrome.permissions.contains({ origins: [`${origin}/*`] })) return null;
    const res = await fetch(address, { credentials: 'include', signal: AbortSignal.timeout(20_000) });
    return res.ok && /^image\//.test(res.headers.get('content-type') ?? '') ? hold(await res.blob()) : null;
  },
  async set({ settings: next }) {
    const { settings } = await kept(), { marks: on, ...rest } = settingsOf(next);
    await local.set({ settings: { ...settings, ...rest } });
    if (rest.into && rest.into !== settings.into) void menus();
    if (on === undefined || on === (settings.marks === true)) return;
    if (!await marks(on) && on) void ownPage('marks');
  },
  /** The browser asked the person, on the extension's own page. */
  async marks({ on }) { return marks(on === true); },
  async heard({ places }) {
    const had = await kept();
    await local.set({ places });
    if (JSON.stringify(had.places) !== JSON.stringify(places)) void menus();
  },
};
chrome.runtime.onMessage.addListener((/** @type {any} */ said, /** @type {any} */ sender, /** @type {(answer: unknown) => void} */ answer) => {
  const does = sender.id === chrome.runtime.id && Object.hasOwn(ANSWERS, said?.do) ? ANSWERS[said.do] : null;
  if (!does) return false;
  does(said, sender).then((given) => answer(given ?? null), () => answer(null));
  return true;
});
