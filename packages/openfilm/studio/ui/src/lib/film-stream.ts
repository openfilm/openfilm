/**
 * How a film the Community streams (HLS, made by community-playback.mjs: a master playlist, a playlist per size, an
 * init piece and 4-second pieces) starts playing with fewer network round trips.
 *
 * Each request to the Community's media costs a round trip, and a new connection several (measured 2026-12-11 on a
 * Mac behind a proxy: 1.1–1.6 s to connect, 0.4–0.8 s a request). hls.js as it was set up asked six things one after
 * the other before the first frame: the master, the smallest size's playlist and its first piece (a test of the
 * connection's speed, thrown away), then the chosen size's playlist, its init piece and first piece: 4.7–6.1 s.
 *
 * - No test piece (`testBandwidth: false`): the first size is chosen from how fast this computer's connection was
 *   last measured, kept here between films and visits (`rememberSpeed`), as YouTube starts at the size that played
 *   last time; on a first visit at 2.5 Mb/s (480p), then up as the pieces come.
 * - Read ahead (`warmStream`): a card the pointer rests on has its master, the size it would start in and that size's
 *   init piece read into the browser's cache (they are kept a year: a version of a film never changes), and its first
 *   piece once the pointer stays; so a press plays at once (measured: 0.26 s to the first frame once read ahead).
 * - The connection to the media opened as the pointer comes onto a film (`preconnect`), before anything is asked.
 * - A minute of film held ahead (was 30 s), so a connection that slows for a moment does not stop the picture.
 */
import type { HlsConfig } from 'hls.js';

const SPEED_KEY = 'openfilm.filmStream.speed';
/** Bits a second assumed when none was measured yet: 480p's pieces, which most connections carry. */
const FIRST_SPEED = 2_500_000;
/** Speeds kept between these: above the largest size's bits every size plays, so more says nothing. */
const LEAST_SPEED = 300_000;
const MOST_SPEED = 12_000_000;

let speed: number | null = (() => {
  try {
    const kept = Number(localStorage.getItem(SPEED_KEY));
    return Number.isFinite(kept) && kept > 0 ? kept : null;
  } catch { return null; }
})();

/** How fast this computer's connection to the Community's media was last measured, bits a second (null: never). */
export const lastSpeed = () => speed;

/**
 * One piece fetched: `bytes` in `ms` from asking to its last byte. Pieces read from the browser's cache (read ahead,
 * played before) say nothing of the connection and are left out (under 80 ms, or small); the rest averaged, the
 * newest weighing most, and kept on this computer.
 */
export function rememberSpeed(bytes: number, ms: number): void {
  if (!(bytes >= 100_000) || !(ms >= 80)) return;
  const measured = Math.min(MOST_SPEED, Math.max(LEAST_SPEED, (bytes * 8 * 1000) / ms));
  speed = speed === null ? measured : Math.round(speed * 0.6 + measured * 0.4);
  try { localStorage.setItem(SPEED_KEY, String(speed)); } catch { /* kept for this window only */ }
}

/** hls.js set up for a film of the Community: started at the size the connection carries, with no test piece. */
export function streamConfig(): Partial<HlsConfig> {
  return {
    capLevelToPlayerSize: true,
    startLevel: -1,
    testBandwidth: false,
    abrEwmaDefaultEstimate: speed ?? FIRST_SPEED,
    /* a minute ahead (two at most when pieces are small), a minute behind for going back a little */
    maxBufferLength: 60,
    maxMaxBufferLength: 120,
    backBufferLength: 60,
    startFragPrefetch: true,
    /* its picture and its sound only: subtitles a stream names are never shown */
    enableWebVTT: false,
  };
}

/* the origins a connection was opened to, and how (`pictures`: as a picture or a video asks), and when */
const opened = new Map<string, number>();
/** Asked again after this long: a browser lets a connection opened and not used go after 10 s (opening one that is
 *  there already costs nothing). */
const REOPEN_MS = 8_000;
/**
 * The connection to where a film streams from opened now, as hls.js will ask (no cookies: `crossorigin`), so its first
 * request does not wait for one. `pictures`: as a card's poster and its preview ask instead (a browser keeps the two
 * kinds of connection apart). Behind a proxy a connection took 1.1–1.6 s to open (2026-12-11).
 */
export function preconnect(url: string | null | undefined, { pictures = false, now = Date.now() }: { pictures?: boolean; now?: number } = {}): boolean {
  let origin: string;
  try { origin = new URL(url ?? '').origin; } catch { return false; }
  const kind = `${origin} ${pictures ? 'pictures' : 'stream'}`;
  const at = opened.get(kind);
  if (!/^https?:/.test(origin) || (at !== undefined && now - at < REOPEN_MS) || typeof document === 'undefined') return false;
  opened.set(kind, now);
  const link = document.createElement('link');
  link.rel = 'preconnect';
  link.href = origin;
  if (!pictures) link.crossOrigin = 'anonymous';
  document.head.appendChild(link);
  /* the connection outlives its link: taken away so asking again adds no more */
  setTimeout(() => link.remove(), 10_000);
  return true;
}

/* the origins a request was made to only to have a connection there, and when */
const touched = new Map<string, number>();
const TOUCH_AGAIN_MS = 30_000;
/**
 * A connection to where `url` is opened, and used, now, as a picture asks (with cookies, the way a card's poster is
 * fetched): a small request to it, never answered from the cache. A connection only opened (preconnect) is let go
 * unused after 10 s, so one opened as Studio opens was gone by the time the Community was: its first poster waited
 * 1.5 s for a new one behind a proxy (2026-12-11). Once a while at most for each origin; false when not made.
 */
export function touchOrigin(url: string | null | undefined, { now = Date.now() }: { now?: number } = {}): boolean {
  let origin: string;
  try { origin = new URL(url ?? '').origin; } catch { return false; }
  const at = touched.get(origin);
  if (!/^https:/.test(origin) || (at !== undefined && now - at < TOUCH_AGAIN_MS) || typeof fetch === 'undefined') return false;
  touched.set(origin, now);
  void fetch(url!, { mode: 'no-cors', credentials: 'include', cache: 'no-store' }).catch(() => { touched.delete(origin); });
  return true;
}

/** A playlist's lines that name something (its sizes in a master, its pieces in a size's). */
const named = (text: string) => text.split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !l.startsWith('#'));

type Warm = { lists: Promise<{ init: string | null; first: string | null } | null>; whole: boolean; at: number };
/* each film read ahead this window, by its master; read again after a while (the browser may have let it go) */
const warmed = new Map<string, Warm>();
const WARM_KEPT_MS = 10 * 60_000;
/** Read ahead at most this many films' first pieces at once (a pointer run along a shelf). */
let piecesReading = 0;
const MOST_PIECES = 2;

const fetched = (url: string) => fetch(url).then((r) => (r.ok ? r : Promise.reject(new Error(String(r.status)))));

/* pictures read ahead this window (a film's frames) */
const read = new Set<string>();
/**
 * A picture of a film's that is about to be shown read ahead, as a picture (the cache keeps what was asked without
 * cookies apart from what was asked with them): its frames for the bar and its chapters as it starts. Once a window;
 * only from the web. (Not a card's preview: a video asks for its file in ranges of its own, and read ahead it was
 * fetched twice, 2026-12-11.)
 */
export function warmPicture(url: string | null | undefined): void {
  if (!url || !/^https:/.test(url) || read.has(url) || typeof Image === 'undefined') return;
  read.add(url);
  const picture = new Image();
  picture.onerror = () => read.delete(url);
  picture.src = url;
}

/**
 * A film's start read ahead into the browser's cache, as hls.js will ask for it (streamConfig): its master, the
 * playlist of the size it will start in and that size's init piece; with `whole`, its first piece too. Each once a
 * while; nothing said when it fails (the player asks again).
 */
export function warmStream(master: string | null | undefined, whole = false): void {
  if (!master || !/\.m3u8(\?|#|$)/i.test(master)) return;
  preconnect(master);
  /* hls.js read ahead too, so the page's player starts without waiting for it */
  if (typeof window !== 'undefined') void import('hls.js').catch(() => {});
  let warm = warmed.get(master);
  if (!warm || Date.now() - warm.at > WARM_KEPT_MS) {
    const lists = (async () => {
      const text = await (await fetched(master)).text();
      const lines = text.split(/\r?\n/);
      const sizes: { bits: number; url: string }[] = [];
      lines.forEach((line, i) => {
        const inf = /^#EXT-X-STREAM-INF:(.*)$/.exec(line.trim());
        if (!inf) return;
        const uri = named(lines.slice(i + 1).join('\n'))[0];
        if (uri) sizes.push({ bits: Number(/(?:^|,)BANDWIDTH=(\d+)/.exec(inf[1]!)?.[1] ?? 0), url: new URL(uri, master).href });
      });
      sizes.sort((a, b) => a.bits - b.bits);
      /* the size hls.js starts in: the largest whose bits the connection carries (streamConfig's estimate) */
      const carried = speed ?? FIRST_SPEED;
      const size = [...sizes].reverse().find((s) => s.bits <= carried) ?? sizes[0];
      if (!size) return null;
      const playlist = await (await fetched(size.url)).text();
      const init = /#EXT-X-MAP:URI="([^"]+)"/.exec(playlist)?.[1];
      const first = named(playlist)[0];
      const initUrl = init ? new URL(init, size.url).href : null;
      if (initUrl) void fetched(initUrl).then((r) => r.arrayBuffer()).catch(() => {});
      return { init: initUrl, first: first ? new URL(first, size.url).href : null };
    })().catch(() => { warmed.delete(master); return null; });
    warm = { lists, whole: false, at: Date.now() };
    warmed.set(master, warm);
  }
  if (!whole || warm.whole || piecesReading >= MOST_PIECES) return;
  warm.whole = true;
  piecesReading++;
  void warm.lists
    .then((start) => (start?.first ? fetched(start.first).then((r) => r.arrayBuffer()) : null))
    .catch(() => { if (warm) warm.whole = false; })
    .finally(() => { piecesReading--; });
}

/**
 * A poster Studio has not kept yet is sent to its own address on the Community's media (studio/server
 * community-pictures.mjs keptOrAt), where it may not be yet (the service puts it there the first time it is asked):
 * then asked for again from Studio, which waits for it (`wait=1`). Null when there is no other way to ask.
 */
export function waitedPicture(src: string): string | null {
  if (!/^\/api\/community\/films\/[^?]+\/poster\?/.test(src) || /[?&]wait=1(&|$)/.test(src)) return null;
  return `${src}&wait=1`;
}
