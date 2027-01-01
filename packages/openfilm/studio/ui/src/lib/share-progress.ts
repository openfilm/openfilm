/**
 * What a share on its way is told by, wherever it shows (the publish pages' PublishProgress, the sidebar's
 * PublishingNotice): where it was begun, so its card goes back there and the page opened again finds it; which shares a
 * page of this window follows now (the sidebar leaves those to it); every window told as one begins; what is done once
 * it is (its page left long before: a share goes on in the background, River, 2026-12-06: "上传最好可以后台进行"); its
 * step, how far it is in it, and how long is left.
 */
import * as React from 'react';
import { dropCached } from './community-cache';
import type { ShareJob } from './community-share';

/** A publish page's place in the Community: its line, and the line's sub-level (an article's draft). */
export interface SharePlace { line: string; sub?: string | null }

/* where each share was begun, by its job: in the browser's storage, which every window of the app shares */
const PLACES_KEY = 'openfilm.shares.places';
const PLACES_KEPT = 40;

export function sharePlaces(): Record<string, SharePlace> {
  try {
    const kept: unknown = JSON.parse(localStorage.getItem(PLACES_KEY) ?? '{}');
    return kept && typeof kept === 'object' ? kept as Record<string, SharePlace> : {};
  } catch { return {}; }
}

export function keepSharePlace(job: string, place: SharePlace): void {
  const all = sharePlaces();
  const ids = Object.keys(all);
  for (const id of ids.slice(0, Math.max(0, ids.length - PLACES_KEPT + 1))) delete all[id];
  all[job] = { line: place.line, ...(place.sub ? { sub: place.sub } : {}) };
  try { localStorage.setItem(PLACES_KEY, JSON.stringify(all)); } catch { /* a private window: its card does not go back */ }
}

export const samePlace = (a: SharePlace | undefined, b: SharePlace | undefined): boolean =>
  Boolean(a && b && a.line === b.line && (a.sub ?? null) === (b.sub ?? null));

/* the shares a page of this window follows now */
const followed = new Set<string>();
const followers = new Set<() => void>();
let followedAt = 0;
const toldFollowers = () => { followedAt += 1; for (const fn of [...followers]) fn(); };

/** A share followed by the page showing it, until the returned function is called (the page left). */
export function followShare(id: string): () => void {
  followed.add(id);
  toldFollowers();
  return () => { followed.delete(id); toldFollowers(); };
}

/** The shares a page of this window follows now; whoever reads it hears each change. */
export function useFollowedShares(): ReadonlySet<string> {
  React.useSyncExternalStore((fn) => { followers.add(fn); return () => { followers.delete(fn); }; }, () => followedAt);
  return followed;
}

/* every window told as a share begins or ends here: each sidebar asks Studio again at once */
const CHANNEL = 'openfilm-shares';

export function tellShares(): void {
  try {
    const channel = new BroadcastChannel(CHANNEL);
    channel.postMessage('changed');
    channel.close();
  } catch { /* no channel: the sidebars ask in a few seconds anyway */ }
}

/** `fn` called whenever a window says a share began or ended. */
export function onShares(fn: () => void): () => void {
  try {
    const channel = new BroadcastChannel(CHANNEL);
    channel.onmessage = () => fn();
    return () => channel.close();
  } catch { return () => {}; }
}

/* what is done once a share is, by its job (its draft cleared, the film's name kept): whoever sees it done first runs it,
   once, its page or the sidebar */
type WhenDone = (submission: ShareJob['submission']) => void;
const whenDone = new Map<string, WhenDone>();

/** `fn` run once the share `id` is done, by whichever part of this window sees it so first. */
export function onShareDone(id: string, fn: WhenDone): void { whenDone.set(id, fn); }

/** The share `id` seen done: what was to be done then, done (once). */
export function shareDone(id: string, submission?: ShareJob['submission']): void {
  const fn = whenDone.get(id);
  whenDone.delete(id);
  try { fn?.(submission); } catch { /* its page's bookkeeping: the share itself is done */ }
}

/** The share `id` cancelled or failed for good: nothing is done for it. */
export function shareDropped(id: string): void { whenDone.delete(id); }

/* each share's state as last seen in this window, by its job: a change of it is a change of what the person published */
const lastSeen = new Map<string, ShareJob['state']>();

/**
 * The share `id` seen in `state`, by whatever in this window follows it (its page, the sidebar's card). As it starts
 * uploading (the Community has its submission then), and as it ends, what the person published is read again at once by
 * every page of the creator studio that shows it (its works, its dashboard: lib/community-cache dropCached), not half a
 * minute later (River, 2026-12-11: a withdrawn film published again was still said to be withdrawn). One first seen
 * getting ready changed nothing there yet.
 */
export function sawShare(id: string, state: ShareJob['state']): void {
  const before = lastSeen.get(id);
  if (before === state) return;
  lastSeen.set(id, state);
  if (before === undefined && state === 'preparing') return;
  dropCached('works:mine:');
}

/** Whether a share has ended, one way or another. */
export const shareEnded = (state: ShareJob['state']): boolean => state === 'done' || state === 'failed' || state === 'cancelled';

/** Whether it can still be stopped: on its way and not yet being handed over (the Community may have it then). */
export const shareStoppable = (job: Pick<ShareJob, 'state'>): boolean => job.state === 'preparing' || job.state === 'uploading';

/** A share's steps as shown: making it ready (a film: its render made, cut for streaming), sending its files, the Community taking it. */
export type ShareStep = 'prepare' | 'upload' | 'hand';
export const SHARE_STEPS: readonly ShareStep[] = ['prepare', 'upload', 'hand'];

export function stepOf(job: Pick<ShareJob, 'state'>): ShareStep {
  return job.state === 'uploading' ? 'upload' : job.state === 'handing' ? 'hand' : 'prepare';
}

/** How far it is in its step, 0 to 1; null when that cannot be said (asking the service, handing over). */
export function stepShare(job: ShareJob): number | null {
  if (job.state === 'uploading') return job.total ? Math.min(1, job.sent / job.total) : 1;
  if (job.state !== 'preparing') return null;
  if (job.doing === 'rendering') return job.rendering ?? 0;
  if (job.doing === 'shrinking') return job.shrinking ?? 0;
  if (job.doing === 'encoding') return job.encoding ?? 0;
  if (job.doing === 'reading' && job.files) return Math.min(1, (job.read ?? 0) / job.files);
  return null;
}

/** How much a while of samples must hold before what is left is said (a guess from the first second jumps about). */
const SPEED_WINDOW_MS = 8000;
const SPEED_LEAST_MS = 1500;

/**
 * How fast the step goes and how long is left of it, from how far it was over the last seconds: `rate` in its unit
 * per second (bytes while uploading), `left` in seconds; null while that cannot be said yet.
 */
export function useShareSpeed(job: ShareJob | null): { rate: number | null; left: number | null } {
  const samples = React.useRef<{ step: string; points: Array<{ at: number; done: number }> }>({ step: '', points: [] });
  if (!job) return { rate: null, left: null };
  const step = `${job.state}:${job.doing ?? ''}`;
  const uploading = job.state === 'uploading';
  const done = uploading ? job.sent : stepShare(job);
  const whole = uploading ? job.total : 1;
  if (done === null || !whole) return { rate: null, left: null };
  const now = Date.now();
  const kept = samples.current;
  if (kept.step !== step) { kept.step = step; kept.points = []; }
  if (!kept.points.length || kept.points.at(-1)!.done !== done) kept.points.push({ at: now, done });
  while (kept.points.length > 2 && now - kept.points[0]!.at > SPEED_WINDOW_MS) kept.points.shift();
  const first = kept.points[0]!;
  const took = now - first.at;
  const moved = done - first.done;
  if (took < SPEED_LEAST_MS || moved <= 0) return { rate: null, left: null };
  const rate = moved / (took / 1000);
  return { rate, left: Math.max(0, (whole - done) / rate) };
}
