/**
 * Studio's background requests for media (a file's length and size, a waveform, and the pictures: the timeline's
 * thumbnails, a clip's poster, the media pane's covers): a few at a time.
 *
 * A browser keeps six connections to Studio. Opening a project used to ask for every file's facts and every picture at
 * once, and those requests held all six for half a minute: an edit made meanwhile (a sound dropped at the film's end)
 * waited for a free one, and the person saw it not land. So they go in lines: a web page's facts and pictures are
 * found by drawing it in the headless browser, one at a time on the server, so one at a time here (more would only
 * wait there, each holding a connection); a media file's come from ffmpeg, MEDIA_IN_FLIGHT at a time. The editor's own
 * requests always find a connection. A media file's facts go before its pictures (a video's length decides which
 * frames are asked for). Visible cards go first. A scan of the whole project waits behind the work for the parts the
 * person is looking at.
 *
 * A page's pictures have a line of their own, apart from its facts (the server draws them apart too, pageframes.mjs):
 * they are what the person waits to see, and most are kept already and answered at once. In one line, a page that
 * could not say its facts (a draft in the folder whose file is missing: the server waits a quarter of a minute before
 * it gives it up) held every page's thumbnail and poster behind it, each time the project was opened. The server
 * draws a few pages' pictures at once (pageframes.mjs PICTURE_LANES), so two are asked for at a time: with the two
 * of the files and the one of the facts, one connection of the six is still the editor's own.
 *
 * While the film plays, no picture is made: that would take the computer from the preview. One that is made already
 * costs next to nothing and is shown all the same, one at a time (`showKept`): Studio is asked whether it has it. Held
 * with the others, a media pane opened over a playing film had an icon on every card until it was paused (2026-12-27).
 *
 * The library's own pictures (a sticker, a look's poster, a song's cover) are made already: the first time on a
 * computer Studio fetches each from the web, ever after it only reads the file. In the desktop app, which takes as many
 * connections to its own Studio as it asks for and says so (lib/host `manyConnections`), they have a line of their own
 * and many at a time: behind the two of the files, a new computer showed its eighty stickers pair by pair for twenty
 * seconds.
 */
import * as React from 'react';

export const MEDIA_IN_FLIGHT = 2;
export const PAGES_IN_FLIGHT = 1;
export const PAGE_PICTURES_IN_FLIGHT = 2;
export const LIBRARY_PICTURES_IN_FLIGHT = 24;

/** An entire timeline's probes are not individual requests for a clip the person needs right now. */
type Priority = 'visible' | 'thumbnail' | 'normal' | 'timeline' | 'background';
type Job = {
  start: () => Promise<unknown>; defer: boolean;
  /** A picture: its address, whether it is still wanted, and the hold Studio was last asked in whether it has it. */
  picture?: { url: string; wanted: () => boolean; asked: number };
};
type Line = {
  running: number; most: number;
  visible: Job[]; facts: Job[]; timeline: Job[]; pictures: Job[]; background: Job[];
};
const makeLine = (most: number): Line => ({ running: 0, most, visible: [], facts: [], timeline: [], pictures: [], background: [] });
const files = makeLine(MEDIA_IN_FLIGHT);
const pages = makeLine(PAGES_IN_FLIGHT);
const pagePictures = makeLine(PAGE_PICTURES_IN_FLIGHT);
const libraryPictures = makeLine(LIBRARY_PICTURES_IN_FLIGHT);

/** Not held to a browser's six connections (the app says so before Studio runs). */
const manyConnections = () => typeof window !== 'undefined' && (window as { openfilmHost?: { manyConnections?: true } }).openfilmHost?.manyConnections === true;

/** A request about a web page (its `path`) is drawn in the headless browser: its pictures in a line, its facts in
    another. A picture of the library is a file ready to send. */
function lineOf(url: string, picture = false): Line {
  const { pathname, searchParams } = new URL(url, 'http://studio');
  if (/\.html?$/i.test(searchParams.get('path') ?? '')) return picture ? pagePictures : pages;
  return picture && pathname === '/api/library/file' && manyConnections() ? libraryPictures : files;
}

let holds = 0;
let seeks = 0;
/** Which hold it is: a picture not made in one is asked about again in the next. */
let held = 0;

/** Let requests in flight finish. A short seek also skips looking up every waiting thumbnail in the cache. */
export function holdMediaQueue(reason: 'playback' | 'seek' = 'playback'): () => void {
  holds += 1;
  if (reason === 'seek') seeks += 1;
  if (holds === 1) held += 1;
  if (!seeks) void showKept();
  let released = false;
  return () => {
    if (released) return;
    released = true;
    holds -= 1;
    if (reason === 'seek') seeks -= 1;
    if (!holds) for (const line of [files, pages, pagePictures, libraryPictures]) drain(line);
    else if (!seeks) void showKept();
  };
}

function nextJob(line: Line) {
  if (!holds) return line.visible.shift() ?? line.facts.shift() ?? line.timeline.shift() ?? line.pictures.shift() ?? line.background.shift();
  /* A visible probe can still pass pictures waiting in the same line. */
  const at = line.visible.findIndex((job) => !job.defer);
  return at < 0 ? line.facts.shift() : line.visible.splice(at, 1)[0];
}

function drain(line: Line) {
  while (line.running < line.most) {
    const next = nextJob(line);
    if (!next) return;
    line.running += 1;
    void next.start();
  }
}

/** Whether a picture is made already: a file of the library is one; of a project's media and the person's own, Studio says. */
async function madeAlready(url: string): Promise<boolean> {
  const { pathname, searchParams } = new URL(url, 'http://studio');
  if (pathname === '/api/library/file') return true;
  if (!/^\/api\/(?:projects\/[^/]+|saved)\/media$/.test(pathname) || !/^(?:poster|frame)$/.test(searchParams.get('what') ?? '')) return false;
  const said = await fetch(`${url}&kept=1`).then((res) => (res.ok ? res.json() : null)).catch(() => null) as { kept?: unknown } | null;
  return said?.kept === true;
}

let showing = false;
/** While the queue is held: the pictures waiting that are made already have their turn, one after another. */
async function showKept(): Promise<void> {
  if (showing) return;
  showing = true;
  try {
    while (holds && !seeks) {
      const found = nextPicture();
      if (!found) return;
      const { line, jobs, job } = found;
      job.picture!.asked = held;
      /* one not wanted any more only leaves the line */
      if (job.picture!.wanted() && !(await madeAlready(job.picture!.url))) continue;
      const at = jobs.indexOf(job);
      if (at < 0) continue; // the film was paused meanwhile: it had its turn
      jobs.splice(at, 1);
      line.running += 1;
      await job.start().catch(() => {});
    }
  } finally { showing = false; }
}

function nextPicture() {
  for (const line of [pagePictures, files, libraryPictures, pages]) {
    for (const jobs of [line.visible, line.pictures]) {
      const job = jobs.find((j) => j.picture && j.picture.asked !== held);
      if (job) return { line, jobs, job };
    }
  }
}

/** Wait for a turn, run, give the turn on. `still`: asked when the turn comes; false skips it (not wanted any more). */
function inTurn<T>(run: () => Promise<T>, line: Line, picture: string | null, priority: Priority, still?: () => boolean, signal?: AbortSignal | null): Promise<T | undefined> {
  const waiting = priority === 'visible' || priority === 'thumbnail' ? line.visible : priority === 'background' ? line.background
    : picture ? line.pictures : priority === 'timeline' ? line.timeline : line.facts;
  const defer = picture !== null || priority === 'background' || priority === 'thumbnail' || priority === 'timeline';
  const execute = async () => (still && !still() ? undefined : run());
  let started = false;
  return new Promise<T | undefined>((resolve, reject) => {
    signal?.throwIfAborted();
    const cancel = () => {
      const at = waiting.indexOf(job);
      if (at >= 0) waiting.splice(at, 1);
      reject(signal!.reason);
    };
    const job: Job = {
      start: () => {
        started = true;
        signal?.removeEventListener('abort', cancel);
        const done = execute(); resolve(done); return done;
      }, defer,
      ...(picture !== null ? { picture: { url: picture, wanted: still ?? (() => true), asked: 0 } } : {}),
    };
    signal?.addEventListener('abort', cancel, { once: true });
    waiting.push(job);
    if (!holds || !defer) drain(line);
    else if (!seeks && picture) void showKept();
  }).finally(() => {
    if (!started) return;
    line.running -= 1;
    drain(line);
  });
}

/** `fetch`, waiting its turn among the media requests. */
export async function mediaFetch(url: string, init?: RequestInit, priority: Priority = 'normal'): Promise<Response> {
  return (await inTurn(() => fetch(url, init), lineOf(url), null, priority, undefined, init?.signal))!;
}

/** Pictures loaded once: the browser has them, so they are shown again without waiting a turn. */
const LOADED = new Set<string>();
const LOADED_MAX = 2000;
/** Pictures waiting their turn or loading, each asked for once. */
const WAITING = new Map<string, { done: Promise<boolean | null>; stills: Array<() => boolean> }>();

/**
 * Load a picture into the browser's cache, waiting its turn; true when it loaded, false when it did not. `still` is
 * asked when its turn comes: a picture not wanted any more by then (another zoom, a tile scrolled away) is not asked
 * for at all (null).
 */
export async function mediaImage(url: string, still?: () => boolean, priority: Priority = 'normal'): Promise<boolean | null> {
  if (LOADED.has(url)) return true;
  /* asked again while waiting (the timeline asks again on every change): one request, wanted while anyone wants it */
  const queued = WAITING.get(url);
  if (queued) { queued.stills.push(still ?? (() => true)); return queued.done; }
  const stills = [still ?? (() => true)];
  const done = inTurn(() => new Promise<boolean>((loaded) => {
    const img = new Image();
    img.onload = () => loaded(true);
    img.onerror = () => loaded(false);
    img.src = url;
  }), lineOf(url, true), url, priority, () => stills.some((s) => s())).then((ok) => {
    WAITING.delete(url);
    if (ok) {
      LOADED.add(url);
      if (LOADED.size > LOADED_MAX) LOADED.delete(LOADED.values().next().value!);
    }
    return ok ?? null;
  });
  WAITING.set(url, { done, stills });
  return done;
}

/**
 * A picture's address once it has had its turn (loaded or not: a failure is the `<img>`'s to show and retry), else
 * the last one that had it, so a picture made again never flickers. `wanted` false: not asked for yet (off screen).
 */
export function useMediaImage(url: string | null | undefined, wanted = true, priority: Priority = 'normal'): string | null {
  const [ready, setReady] = React.useState<string | null>(() => (url && LOADED.has(url) ? url : null));
  React.useEffect(() => {
    if (!url || !wanted || ready === url) return undefined;
    let live = true;
    void mediaImage(url, () => live, priority).then((had) => { if (live && had !== null) setReady(url); });
    return () => { live = false; };
  }, [url, wanted, priority, ready]);
  return url && LOADED.has(url) ? url : ready;
}

/**
 * The pictures of `urls` (by any key) that have had their turn: what can be drawn now. A key whose address changed
 * (its file made again) keeps the last one it had until the new one has had its turn, as useMediaImage does.
 */
export function useMediaImages(urls: Readonly<Record<string, string>>): Readonly<Record<string, string>> {
  const [ready, setReady] = React.useState<ReadonlySet<string>>(() => new Set());
  const wanted = React.useRef(urls);
  wanted.current = urls;
  const last = React.useRef<Record<string, string>>({});
  React.useEffect(() => {
    for (const url of new Set(Object.values(urls))) {
      if (ready.has(url)) continue;
      void mediaImage(url, () => Object.values(wanted.current).includes(url))
        .then((had) => { if (had !== null) setReady((cur) => (cur.has(url) ? cur : new Set(cur).add(url))); });
    }
  }, [urls]); // eslint-disable-line react-hooks/exhaustive-deps
  return React.useMemo(() => {
    const shown: Record<string, string> = {};
    for (const [key, url] of Object.entries(urls)) {
      const had = ready.has(url) || LOADED.has(url) ? url : last.current[key];
      if (had) shown[key] = had;
    }
    last.current = shown;
    return shown;
  }, [urls, ready]);
}
