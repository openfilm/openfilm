// @ts-check
/**
 * What the extension does on a page: it asks what there is to keep, and keeps it. All of it is the same as in the app's
 * own Browser (openfilm/kernel/page-keep and what it draws); here is only how it reaches what the page can not: the app,
 * and the page as it is seen, by the extension's worker (worker.mjs).
 *
 * It is put on a page when the person presses the extension there, and runs in a world of the extension's own: the page
 * sees none of it.
 */
import { pageAsSeen } from '../../../../packages/openfilm/src/page-finds.mjs';
import { keepWords } from '../../../../packages/openfilm/src/i18n/page-keep.mjs';
import { pageKeeping, settingsOf } from '../../../../packages/openfilm/src/page-keep.mjs';
import { pageKeeper } from '../../../../packages/openfilm/src/page-keeper.mjs';
import { extensionWords } from '../i18n/words.mjs';

const here = /** @type {any} */ (globalThis), { chrome } = here;
/** Asked of the worker. Null when it has gone: the extension was turned off, or a newer one is there. */
const ask = async (/** @type {Record<string, unknown>} */ said) => { try { return await chrome.runtime.sendMessage(said); } catch { return null; } };
const wait = (/** @type {number} */ ms) => new Promise((done) => { setTimeout(done, ms); });
/** The person's answer in the app is asked for this often (ms). */
const ASKS_MS = 700;

function made() {
  /** @type {{ language: string, theme?: 'light' | 'dark', scheme?: string | null, follows?: boolean, settings: import('../../../../packages/openfilm/src/page-keep.mjs').Settings, places: import('../../../../packages/openfilm/src/page-keep.mjs').Place[] }} */
  let now = { language: navigator.language, settings: { marks: false }, places: [] };
  const own = () => extensionWords(now.language);
  const words = () => ({ ...keepWords(now.language), away: own().closed });
  const heard = (/** @type {any} */ said) => { if (said) now = { ...now, ...(said.language ? { language: said.language } : {}), theme: said.theme, scheme: said.scheme, follows: said.follows === true, settings: { marks: false, ...settingsOf(said.settings) }, places: Array.isArray(said.places) ? said.places : [] }; };
  const say = (/** @type {string} */ text, /** @type {Record<string, unknown>} */ more = {}) => pageKeeper(/** @type {any} */ ({ show: 'said', text, words: words(), theme: now.theme, ...more }));

  /** @type {ReturnType<typeof pageKeeping> | null} */
  let page = null;
  const keeping = () => page ??= pageKeeping({
    run: async (does, ...given) => does(...given),
    async ask(path, { method, body, bytes } = {}) {
      const said = await ask({ do: 'ask', path, method: method ?? (body ? 'POST' : 'GET'), body, bytes });
      if (!said || said.error) throw new Error(said?.error ?? 'gone');
      return said.answer;
    },
    async picture(address) {
      const got = await ask({ do: 'picture', address });
      if (got) return got;
      /* what the page itself may read, it may be given */
      const res = await fetch(address, { credentials: 'same-origin', signal: AbortSignal.timeout(20_000) }).catch(() => null);
      if (!res?.ok || !/^image\//.test(res.headers.get('content-type') ?? '')) return null;
      let text = '';
      for (const one of new Uint8Array(await res.arrayBuffer())) text += String.fromCharCode(one);
      return ask({ do: 'picture', address, bytes: btoa(text) });
    },
    shoot: (more) => ask({ do: 'shoot', more }),
    cut: (shots, box) => ask({ do: 'cut', shots, box }),
    words, theme: () => now.theme, settings: () => now.settings,
    set(next) {
      const had = now.settings.marks;
      now.settings = { ...now.settings, ...settingsOf(next) };
      /* on every page only once the browser asked the person: the worker says so by putting it there */
      if (next.marks && !had) now.settings.marks = false;
      void ask({ do: 'set', settings: next });
    },
    /* the app reads its Library again by itself as something lands */
    changed: () => {},
    open: (paths) => void ask({ do: 'open', paths }),
    follow: () => (now.follows ? async (address) => { if (!await ask({ do: 'follow', address })) throw new Error('closed'); } : null),
    head: () => own().connected,
    places: () => now.places,
    heard: (places) => { now.places = places; void ask({ do: 'heard', places }); },
  });

  /** Whether the app is there and lets this browser in; what is in the way is said, and the person asked in the app. */
  let joining = false;
  async function joined() {
    if (joining) return false;
    joining = true;
    try {
      const app = await ask({ do: 'hello' });
      heard(app);
      const w = own();
      if (!app) return false;
      if (app.state === 'known') return true;
      if (app.state === 'closed') {
        const said = await say(w.closed, { error: true, note: w.closedNote, ...(now.scheme ? { press: w.start } : {}) });
        if (said?.do === 'press') location.assign(`${now.scheme}://`);
        return false;
      }
      let stopped = false, turn;
      void say(w.allowIt, { busy: true }).then((/** @type {any} */ said) => { if (said?.do === 'stop') stopped = true; });
      while (!stopped) {
        const said = await ask({ do: 'connect', turn });
        if (said?.state === 'yes') { heard(await ask({ do: 'hello' })); await pageKeeper(/** @type {any} */ ({ show: 'away', what: 'said', words: words() })); return true; }
        if (said?.state !== 'asked') { void (said?.state === 'no' ? say(w.refused, { note: w.refusedNote }) : say(w.closed, { error: true, note: w.closedNote })); return false; }
        ({ turn } = said);
        await wait(ASKS_MS);
      }
      return false;
    } finally { joining = false; }
  }

  chrome.runtime.onMessage.addListener((/** @type {any} */ said, /** @type {any} */ from, /** @type {(answer: unknown) => void} */ answer) => {
    if (from.id !== chrome.runtime.id) return false;
    answer(true);
    if (said.do === 'ask') {
      /* pressed again it goes */
      if (page?.open()) void page.away();
      else void joined().then((yes) => { if (yes) void keeping().ask(); });
    } else if (said.do === 'one') {
      void joined().then((yes) => {
        if (!yes) return;
        const seen = pageAsSeen().pictures.find((one) => one.at === said.at) ?? { at: said.at };
        void keeping().one(seen);
      });
    }
    return false;
  });

  return {
    /** Whether the extension that put it here is still the one there is. */
    alive: () => Boolean(chrome.runtime?.id),
    /** On a page that opens: the button on pictures, where it was turned on. */
    async begin() {
      heard(await ask({ do: 'here' }));
      if (now.settings.marks) void keeping().watch(true);
    },
  };
}

if (window === window.top && !here.openfilmExtension?.alive()) {
  here.openfilmExtension = made();
  void here.openfilmExtension.begin();
}
