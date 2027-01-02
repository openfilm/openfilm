// @ts-check
/**
 * The websites of the Library (社区): they open on the Library's own page, with no project to them. They are tabs of the
 * app's one browser (browser.mjs), signed in where the person is signed in there, under a name of their own that no
 * project has, so no agent reaches them. The page draws the tabs and the line under them, and says where in the window
 * the one in front goes. A tab that has been nowhere is a new one: the page shows the websites there are in it.
 */

import { googleAccountHost } from './browser-policy.mjs';
import { profileAddress } from './profile-browser.mjs';

/** What the browser calls them, where it asks whose tabs they are. */
export const SITES = 'library:sites';
/** What can be asked for of a tab: the one named, or the one in front. */
const DOES = new Set(['back', 'forward', 'reload', 'stop', 'keep', 'outside', 'select', 'close', 'new']);
/** How many marks of websites are looked for at a time, and how large one may be to be kept (characters). */
const AT_ONCE = 8, MARK_MAX = 48_000;

/**
 * @typedef {{ x: number, y: number, width: number, height: number }} Bounds
 * @typedef {ReturnType<typeof import('./browser.mjs').createBrowser>} Browser
 * @param {{
 *   ipcMain: Pick<Electron.IpcMain, 'handle'>,
 *   fromPage: (event: Electron.IpcMainInvokeEvent) => boolean,
 *   browser: () => Browser | null,
 *   tabOf: (contents: Electron.WebContents) => string | null | undefined,
 *   placeAgain: () => void,
 *   openOutside: (address: string) => void,
 *   marks?: { read: () => string, write: (text: string) => void },
 * }} o `tabOf`: the page of the main window it is, or none; `placeAgain`: the page in front is asked again where its
 *   browser goes (place); `marks`: where the websites' own marks are kept
 */
export function registerLibrarySites({ ipcMain, fromPage, browser, tabOf, placeAgain, openOutside, marks }) {
  /** Where each page of the main window shows it, as the page last said. @type {Map<string, Bounds>} */
  const at = new Map();
  /** The page that has it. @type {Electron.WebContents | null} */
  let page = null;

  /** The tabs as the page draws them, and which is in front. */
  const now = () => {
    const state = browser()?.state(SITES);
    return {
      active: state?.active ?? null,
      tabs: (state?.tabs ?? []).map((tab) => ({
        id: tab.id, title: tab.title, icon: tab.icon, address: tab.address.text, host: tab.address.host, loading: tab.loading, crashed: tab.crashed,
        blank: !tab.address.text && !tab.loading && !tab.failed, failed: Boolean(tab.failed), back: tab.back, forward: tab.forward, keepable: tab.keepable, keeping: tab.keeping,
      })),
    };
  };
  const mute = (/** @type {boolean} */ on) => { const it = browser()?.pageOf(SITES); if (it && !it.isDestroyed()) it.setAudioMuted(on); };
  const does = (/** @type {string} */ what, /** @type {string | null} */ id) => {
    const web = browser();
    const state = web?.state(SITES);
    if (what === 'new') { web?.open(SITES, null); tell(); return; }
    const tab = state?.tabs.find((one) => one.id === (id ?? state.active));
    if (!web || !tab) return;
    if (what === 'select') { web.select(SITES, tab.id); mute(false); tell(); }
    else if (what === 'close') { web.close(SITES, tab.id); tell(); }
    else if (what === 'back') web.back(SITES, tab.id);
    else if (what === 'forward') web.forward(SITES, tab.id);
    else if (what === 'reload') web.reload(SITES, tab.id);
    else if (what === 'stop') web.stop(SITES, tab.id);
    else if (what === 'keep') web.keep(SITES, tab.id);
    else if (what === 'outside' && /^https?:\/\//i.test(tab.address.text)) {
      const url = googleAccountHost(tab.address.host) ? profileAddress(tab.address.text) : tab.address.text;
      if (url) openOutside(url);
    }
  };
  function tell() { if (page && !page.isDestroyed()) page.send('desktop:sites', now()); }

  const handle = (/** @type {string} */ channel, /** @type {(id: string, value: any, contents: Electron.WebContents) => unknown} */ fn) => ipcMain.handle(channel, (event, value) => {
    const id = fromPage(event) ? tabOf(event.sender) : null;
    if (!id) throw new Error('not a page of the main window');
    return fn(id, value, event.sender);
  });
  /* a website: in the tab in front when that one is new, else in one of its own; `behind`: not in front. False: as many
     are open as there may be */
  handle('desktop:sites:open', (_id, asked, contents) => {
    const address = asked?.address;
    if (typeof address !== 'string' || !/^https?:\/\//i.test(address)) return false;
    page = contents;
    const opened = browser()?.open(SITES, address.slice(0, 4000), { front: asked.behind !== true }) ?? null;
    tell();
    return opened !== null;
  });
  /* what was typed in the address field, in the tab in front: an address, or words that are looked for */
  handle('desktop:sites:go', (_id, text, contents) => {
    if (typeof text !== 'string' || !text.trim()) return;
    page = contents;
    browser()?.go(SITES, null, text.slice(0, 4000));
    tell();
  });
  handle('desktop:sites:state', (_id, _value, contents) => { page = contents; return now(); });
  handle('desktop:sites:do', (_id, asked) => { if (DOES.has(asked?.what)) does(asked.what, typeof asked.id === 'string' ? asked.id : null); });
  /* where the page shows it, in its px; none: something of the page's lies over it */
  handle('desktop:sites:place', (id, bounds) => {
    const b = bounds && typeof bounds === 'object' ? { x: Number(bounds.x), y: Number(bounds.y), width: Number(bounds.width), height: Number(bounds.height) } : null;
    if (b && Object.values(b).every(Number.isFinite)) { at.set(id, b); mute(false); } else at.delete(id);
    placeAgain();
  });
  /* gone on to another page of the app: it waits as it is, and is not heard */
  handle('desktop:sites:away', (id) => { at.delete(id); mute(true); placeAgain(); });
  /* what a site calls itself, and its own mark, for one that is added */
  handle('desktop:sites:about', (_id, address) => (typeof address === 'string' && /^https?:\/\//i.test(address) ? browser()?.about(address.slice(0, 4000)) ?? null : null));

  /* the marks of the websites offered, found once and kept: those known are answered, the rest is looked for a few at a
     time while the page is there, and each is told as it is found */
  /** @type {Record<string, string> | null} */
  let known = null;
  const looked = new Set();
  /** @type {string[]} */
  const queue = [];
  let busy = 0;
  const next = () => {
    while (busy < AT_ONCE && queue.length) {
      const address = /** @type {string} */ (queue.shift());
      busy += 1;
      Promise.resolve(browser()?.about(address)).then((about) => {
        const icon = about?.icon;
        if (!known || !icon || icon.length > MARK_MAX) return;
        known[address] = icon;
        try { marks?.write(JSON.stringify(known)); } catch { /* looked for again another time */ }
        if (page && !page.isDestroyed()) page.send('desktop:sites:marks', { [address]: icon });
      }, () => {}).finally(() => { busy -= 1; next(); });
    }
  };
  handle('desktop:sites:marks', (_id, addresses, contents) => {
    page = contents;
    if (!known) {
      try { const kept = JSON.parse(marks?.read() ?? '{}'); known = Object.fromEntries(Object.entries(kept ?? {}).filter(([, icon]) => typeof icon === 'string' && icon.startsWith('data:image/'))); } catch { known = {}; }
    }
    const asked = Array.isArray(addresses) ? addresses.filter((one) => typeof one === 'string' && /^https:\/\//i.test(one)).slice(0, 200) : [];
    for (const one of asked) if (!known?.[one] && !looked.has(one)) { looked.add(one); queue.push(one); }
    next();
    return Object.fromEntries(asked.flatMap((one) => (known?.[one] ? [[one, known[one]]] : [])));
  });

  return {
    tell,
    /** The keyboard goes to the address field of the page (⌘L, ⌘T in a website). */
    focusAddress: () => { if (page && !page.isDestroyed()) { page.focus(); page.send('desktop:sites:address'); } },
    /** Where the page `id` of the main window shows a site, in its px; none: it shows none. */
    boundsOf: (/** @type {string | null} */ id) => (id ? at.get(id) ?? null : null),
    /** A page let go: it says again where it goes when it is back. */
    gone: (/** @type {string} */ id) => { at.delete(id); },
  };
}
