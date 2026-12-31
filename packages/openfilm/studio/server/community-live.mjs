// @ts-check
/**
 * What changes in the Community, heard as it changes: one stream from OpenFilm's service (GET /v1/community/events,
 * Server-Sent Events) over Studio's kept connection (service-fetch.mjs), with the account's key when someone is
 * signed in. It says, as each happens:
 *
 *   hello          `{ index, signedIn, unread?, submissions? }`: first, the index's tag now, and the account's unread
 *                  count and its submissions' version, so what changed while no one listened is read again
 *   index          `{ tag }`: what the Community lists changed
 *   social         `{ ids, items? }`: likes, comments or remixes changed on these entries (`*`: any), `items` their
 *                  counts now
 *   notifications  `{ unread }`: the account's own, one more or some read elsewhere
 *   badges         `{}`: refresh the owner's receipt inbox
 *   submissions    `{}`: one of the account's submissions changed state (approved, declined, taken down)
 *
 * Studio tells its pages each (server.mjs), which then read again only what changed, instead of asking every few
 * minutes. While the stream is down (offline, a service from before it, Studio just started) they ask as before.
 *
 * It connects again by itself: soon after a stream that lasted (the service ends each after half an hour, and when it
 * is released anew), later and later after one that failed (to a minute), every ten minutes from a service that has no
 * such stream yet; at once when the account signed in changes.
 */
import { serviceFetch } from './service-fetch.mjs';
import { communityService } from './community-index.mjs';

/** Nothing heard for this long (the service says something every 25 s): the stream is taken for dead. */
export const SILENT_MS = 70_000;
/** How long a service with no stream yet (404) is left before it is asked again. */
export const ABSENT_MS = 10 * 60_000;
/** The longest wait between tries after failures. */
export const MOST_WAIT_MS = 60_000;
/** How often the account's key is looked at again (signed in or out, another account). */
export const KEY_EVERY_MS = 15_000;

/**
 * @typedef {{ event: string, data: any }} Heard
 * @typedef {{ live: boolean, signedIn: boolean }} LiveState
 */

/**
 * The events in a stream of Server-Sent Events, as its text comes: each `event:` with its `data:` (JSON), told when
 * a blank line ends it; `retry:` is said as a `retry` event; comment lines are nothing but proof of life.
 * @param {(heard: Heard) => void} on @returns {(text: string) => void}
 */
export function sseReader(on) {
  let rest = '';
  let event = 'message';
  /** @type {string[]} */
  let data = [];
  return (text) => {
    rest += text;
    const lines = rest.split(/\r\n|\r|\n/);
    rest = lines.pop() ?? '';
    for (const line of lines) {
      if (line === '') {
        if (data.length) {
          let parsed = null;
          try { parsed = JSON.parse(data.join('\n')); } catch { /* not ours */ }
          if (parsed !== null) on({ event, data: parsed });
        }
        event = 'message';
        data = [];
        continue;
      }
      if (line.startsWith(':')) continue;
      const at = line.indexOf(':');
      const field = at < 0 ? line : line.slice(0, at);
      const value = at < 0 ? '' : line.slice(at + 1).replace(/^ /, '');
      if (field === 'event') event = value;
      else if (field === 'data') data.push(value);
      else if (field === 'retry' && /^\d+$/.test(value)) on({ event: 'retry', data: Number(value) });
    }
  };
}

/**
 * Listens to the Community's changes until stopped.
 * @param {{
 *   key: () => Promise<string | null>,
 *   signedInOnly?: boolean,
 *   told: (heard: Heard) => void,
 *   changed?: (state: LiveState) => void,
 *   fetch?: typeof fetch,
 *   base?: () => string,
 *   wait?: (ms: number, signal: AbortSignal) => Promise<void>,
 * }} o
 */
export function startCommunityLive({ key, signedInOnly = false, told, changed = () => {}, fetch: get = serviceFetch, base = communityService, wait = pause }) {
  /** @type {LiveState} */
  let state = { live: false, signedIn: false };
  let stopped = false;
  /** @type {AbortController | null} */
  let current = null;
  /** the key the stream was opened with */
  let keyed = /** @type {string | null} */ (null);
  /** a key the service refused (401): the stream goes without it until the key changes */
  let refused = /** @type {string | null} */ (null);
  /** opened again at once, not after a wait (the account changed) */
  let soon = false;
  let failures = 0;
  let retryMs = 10_000;
  const set = (/** @type {LiveState} */ next) => {
    if (next.live === state.live && next.signedIn === state.signedIn) return;
    state = next;
    changed(state);
  };

  /* the account's key looked at again now and then: another one, the stream opened again with it */
  const keyWatch = setInterval(() => {
    void key().catch(() => null).then((k) => {
      const now = k === refused ? null : k ?? null;
      if (!stopped && now !== keyed) { soon = true; current?.abort(new Error('another account')); }
    });
  }, KEY_EVERY_MS);
  keyWatch.unref?.();

  /** One stream, until it ends: how long it lasted, and what the service said of it. */
  async function once() {
    const control = new AbortController();
    current = control;
    const k = await key().catch(() => null);
    if (k !== refused) refused = null;
    keyed = k === refused ? null : k;
    if (signedInOnly && !keyed) {
      set({ live: false, signedIn: false });
      return { status: 0, lasted: 0 };
    }
    const began = Date.now();
    /** @type {Response} */
    let res;
    try {
      res = await get(`${base()}/v1/community/events?with=award,contest`, {
        signal: control.signal, cache: 'no-store', redirect: 'error',
        headers: { accept: 'text/event-stream', ...(keyed ? { authorization: `Bearer ${keyed}` } : {}) },
      });
    } catch {
      return { status: 0, lasted: 0 };
    }
    if (res.status !== 200 || !res.body) {
      await res.body?.cancel().catch(() => {});
      return { status: res.status, lasted: 0 };
    }
    /* proof of life: anything at all within SILENT_MS, or it is ended and opened again */
    let silent = setTimeout(() => control.abort(new Error('silent')), SILENT_MS);
    const read = sseReader(({ event, data }) => {
      if (event === 'retry') { retryMs = Math.min(Math.max(Number(data) || 10_000, 1000), MOST_WAIT_MS); return; }
      if (event === 'hello') set({ live: true, signedIn: Boolean(data?.signedIn) });
      if (!control.signal.aborted) told({ event, data });
    });
    const decoder = new TextDecoder();
    try {
      for await (const chunk of /** @type {AsyncIterable<Uint8Array>} */ (/** @type {unknown} */ (res.body))) {
        clearTimeout(silent);
        silent = setTimeout(() => control.abort(new Error('silent')), SILENT_MS);
        read(decoder.decode(chunk, { stream: true }));
      }
    } catch { /* ended: cut, silent, another account, stopped */ }
    clearTimeout(silent);
    return { status: 200, lasted: Date.now() - began };
  }

  void (async () => {
    while (!stopped) {
      const { status, lasted } = await once();
      current = null;
      set({ live: false, signedIn: state.signedIn });
      if (stopped) break;
      /** @type {number} */
      let ms;
      if (status === 401) refused = keyed;
      if (soon) { ms = 0; soon = false; }
      else if (status === 404) { ms = ABSENT_MS; failures = 0; }
      /* a key the service does not take (signed out elsewhere): opened again without it in a moment */
      else if (status === 401) { ms = 1000; failures += 1; }
      else if (status === 200 && lasted > 60_000) { ms = 1000 + Math.random() * 4000; failures = 0; }
      else { failures += 1; ms = Math.min(retryMs * 2 ** Math.min(failures - 1, 3), MOST_WAIT_MS) * (0.75 + Math.random() * 0.5); }
      const control = new AbortController();
      current = control;
      await wait(ms, control.signal);
    }
  })();

  return {
    /** Whether a stream is open now, and whose. */
    state: () => state,
    /** Opened again now (the account changed). */
    again() { soon = true; current?.abort(new Error('again')); },
    stop() {
      stopped = true;
      clearInterval(keyWatch);
      current?.abort(new Error('stopped'));
    },
  };
}

/** Waits `ms`, or until `signal` is aborted. @param {number} ms @param {AbortSignal} signal */
function pause(ms, signal) {
  return new Promise((done) => {
    if (signal.aborted) { done(undefined); return; }
    const timer = setTimeout(done, ms);
    timer.unref?.();
    signal.addEventListener('abort', () => { clearTimeout(timer); done(undefined); }, { once: true });
  });
}
