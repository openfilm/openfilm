/**
 * A video one wants a film like, watched before anything is made: one behind a link is played through once by the app,
 * out of sight and without a sound, a file is read where it is, and either is taken apart into its shots and colours
 * (studio/server/watched.mjs). One at a time, begun as soon as there is a link, so that it is known what the film will
 * be like by the time one has said what goes into it. What was watched once here is known for as long as it is there.
 *
 * What the agent is told of it (`watchedReference`) is where it is, for as long as it is there, and its shots.
 */
import type { HostWatched, HostWatching, HostWatchWhy } from './host.ts';
import type { Reference } from './references.ts';

export type Watched = HostWatched;
/** `file`: one of the person's own that could not be read. */
export type Why = HostWatchWhy | 'file';
export interface Watching {
  /** the link, or the file's path */
  of: string;
  state: 'looking' | 'before' | 'playing' | 'learning' | 'known' | 'failed';
  /** what its page says of it */
  seen?: Extract<HostWatching, { do: 'seen' }>['page'];
  /** how far it is played, of how much (ms), and small pictures of what was seen, each at the share of it where it was */
  at: number; length: number; stills: readonly { share: number; src: string }[];
  watched?: Watched;
  why?: Why;
  /** something waits for it: the film is begun once it is known */
  awaited: boolean;
}

export interface Ways {
  /** play the video behind an address through once */
  play?: (address: string, told: (now: HostWatching) => void, signal: AbortSignal) => Promise<Watched | { failed: HostWatchWhy }>;
  /** one of it taken apart not long ago, and still here */
  had: (address: string) => Promise<Watched | null>;
  /** a file of this computer taken apart */
  apart: (path: string) => Promise<Watched>;
}

const isLink = (of: string) => /^https?:\/\//i.test(of);
/** What has less time left than this is as good as gone (ms). */
const SHORT = 30 * 60_000;

export function createWatching(ways: () => Ways) {
  let now: Watching | null = null;
  let stop: AbortController | null = null;
  let ended: Promise<void> = Promise.resolve();
  const known = new Map<string, Watched>();
  const still = (of: string): Watched | null => { const had = known.get(of); if (had?.until && had.until - Date.now() < SHORT) known.delete(of); return known.get(of) ?? null; };
  const listeners = new Set<() => void>();
  const set = (next: Watching | null) => { now = next; for (const listener of listeners) listener(); };

  /** Whether there is a way to it here. */
  const can = (of: string): boolean => Boolean(of) && (!isLink(of) || Boolean(ways().play));
  /** Watch it, unless it is being watched or was; what was watched before is let go of. */
  function begin(of: string): void {
    if (!can(of) || (now?.of === of && now.state !== 'failed' && (now.state !== 'known' || still(of)))) return;
    stop?.abort();
    const mine = stop = new AbortController();
    const had = still(of);
    const first: Watching = { of, state: 'looking', at: 0, length: 0, stills: [], awaited: false };
    if (had) { set({ ...first, state: 'known', watched: had }); ended = Promise.resolve(); return; }
    set(first);
    const tell = (part: Partial<Watching>) => { if (stop === mine && now?.of === of) set({ ...now, ...part }); };
    const told = (is: HostWatching) => {
      if (is.do === 'seen') tell({ seen: is.page });
      else if (is.do === 'watching') tell({ state: 'playing', at: is.at, length: is.length, ...(is.still && is.length ? { stills: [...(now?.stills ?? []), { share: is.at / is.length, src: is.still }] } : {}) });
      else tell({ state: is.do });
    };
    ended = (async () => {
      const { play, had: before, apart } = ways();
      const got = isLink(of) ? await before(of).catch(() => null) ?? (mine.signal.aborted ? { failed: 'left' as const } : await play!(of, told, mine.signal)) : await apart(of);
      if ('failed' in got) { tell({ state: 'failed', why: got.failed }); return; }
      known.set(of, got);
      tell({ state: 'known', watched: got });
    })().catch(() => tell({ state: 'failed', why: isLink(of) ? 'stopped' : 'file' }));
  }
  /** Nothing is watched any more: what was going on is given up. */
  function end(): void { stop?.abort(); stop = null; if (now) set(null); }
  /**
   * What is known of it once it was watched, begun now if it was not; null when nothing came of it, or it is not waited
   * for any longer (`skip`).
   */
  async function settled(of: string): Promise<Watched | null> {
    if (!can(of)) return null;
    if (now?.of !== of || (now.state === 'known' && !still(of))) begin(of);
    if (now?.of === of && now.state !== 'known' && now.state !== 'failed') set({ ...now, awaited: true });
    const mine = ended;
    await mine;
    if (now?.of === of && now.awaited) set({ ...now, awaited: false });
    return known.get(of) ?? null;
  }
  /** Not waited for: the film is begun without it. */
  function skip(): void {
    if (!now || now.state === 'known' || now.state === 'failed') return;
    const { of } = now;
    stop?.abort();
    set({ ...now, of, state: 'failed', why: 'left' });
  }
  return { get: () => now, subscribe: (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; }, can, begin, end, settled, skip };
}

/* as many of its shots as are told one by one: the rest is measured again where it is */
const SHOTS_TOLD = 120;
const sec = (ms: number) => `${Math.round(ms / 10) / 100}`;

/**
 * A video of the web that was watched, for the agent: where it is until its day is over, what is known of it, and what is
 * not done with it. `rows`: the pill's card, in the person's language.
 */
export function watchedReference(watched: Watched, rows: [string, string][]): Reference {
  const { id, title, page, site, length, w, h, shots, colors, file, until, part } = watched;
  const more = shots.length - SHOTS_TOLD;
  return {
    id: page ?? `library:watched:${id}`, ...(page ? { link: page } : {}), owner: 'library', kind: 'watched', label: title.slice(0, 200), icon: 'clapperboard', shows: false,
    image: { src: `/api/watched/${id}/0.jpg` }, card: { title: title.slice(0, 200), rows },
    facts: [
      `the video to follow, ${JSON.stringify(title.slice(0, 120))}${site ? ` on ${site}` : ''}: ${w}×${h}, ${sec(length)} s${part ? ' (only its beginning was to be had)' : ''}`,
      `It was played through once for you and is at ${file}${until ? ` until ${new Date(until).toISOString().slice(0, 16)}Z, then it is deleted by itself` : ''}: look at it and measure it there, with everything written into this project (measure.mjs --out references/<name>), and do not download it again`,
      `It is only to learn from: neither it nor any picture, music or voice of it goes into the project or the film`,
      `Its shots begin at (s): ${shots.slice(0, SHOTS_TOLD).map(({ at }) => sec(at)).join(', ')}${more > 0 ? ` and ${more} more` : ''}${colors.length ? `. Its colours: ${colors.join(', ')}` : ''}`,
    ].join('. ').slice(0, 2000),
  };
}
