// @ts-check
/**
 * Where something in a video goes, for the editor: what is under a mask, or in a box put on the picture, followed from
 * the moment it was shown at to both ends of the part of the file that is asked about (src/follow.mjs finds it, on small
 * gray pictures; src/follow-worker.mjs reads them in a thread of its own, so the server answers meanwhile). Nothing is
 * kept and nothing leaves this computer: what comes of it are the clip's keyframes, which the editor writes.
 */
import { existsSync } from 'node:fs';
import { Worker } from 'node:worker_threads';
import { gradedCopy } from '../../src/seekable.mjs';
import { MediaError, probe } from './derived.mjs';
import { readable } from './files.mjs';

/** A region of the picture, in % of its width and its height: the middle, the size, the turn (degrees), and whether it is an ellipse. */
/** @typedef {{ x: number, y: number, w: number, h: number, turn: number, round: boolean }} Region */
/** @typedef {import('../../src/follow-worker.mjs').Found} Found */

/** The pictures looked at are about this large (px of area); larger where what is followed is small, up to four times as wide. */
const AREA = 480 * 270;
/** Its shorter half is to be so many px, if it can. */
const HALF = 26;
/** No more pictures a second than this are looked at. */
const MOST_FPS = 32;

/** A size for the small pictures of a `width` × `height` video, in which `region` can be told. @param {number} width @param {number} height @param {Region} region */
export function followSize(width, height, region) {
  const base = Math.sqrt(AREA / (width * height));
  const half = Math.min((region.w / 200) * width, (region.h / 200) * height) * base;
  const k = Math.min(1, base * Math.min(4, Math.max(1, HALF / Math.max(1, half))));
  return { w: Math.max(32, Math.round(width * k)), h: Math.max(32, Math.round(height * k)) };
}

/**
 * Followed from `at` (s of the file) on to `to`, then back to `from`; `onFound` is given the places as they are found.
 * Answers how it ended each way: 'over' (all of it), 'lost' (it went out of the picture, or behind something); 'plain':
 * nothing in the region stands out, so there is nothing to follow it by. `copy`: read in the copy of the file a player
 * shows in its place (a steadied clip's, seekable.mjs: `key`, its name; `from`, the second of the file it begins at),
 * where the picture is not where the file has it.
 * @param {string} root @param {string} rel
 * @param {{ at: number, from: number, to: number, region: Region, copy?: { key: string, from: number } | null }} what
 * @param {(places: Found[]) => void} onFound @param {AbortSignal} [signal]
 * @returns {Promise<{ end: 'over' | 'lost' | 'plain', back?: 'over' | 'lost' }>}
 */
export async function followed(root, rel, { at, from, to, region, copy = null }, onFound, signal) {
  const abs = readable(root, rel);
  if (!existsSync(abs)) throw new MediaError(`${rel} is not there`, 404);
  if (![at, from, to, region.x, region.y, region.w, region.h, region.turn].every(Number.isFinite) || from < 0 || to <= from || at < from - 0.001 || at > to + 0.001 || region.w <= 0 || region.h <= 0) {
    throw new MediaError('Expected a part of the video, a moment in it and a region of its picture', 400);
  }
  const since = copy ? copy.from : 0, file = copy ? gradedCopy(root, copy.key) : abs;
  if (!file || !(since >= 0) || since > from + 0.001) throw new MediaError(`${rel} has no such copy`, 404);
  const facts = await probe(root, rel);
  if (!facts?.width || !facts.height || !facts.duration) throw new MediaError(`${rel} has no moving picture`, 422);
  const { w, h } = followSize(facts.width, facts.height, region);
  const fps = facts.fps > 0 ? facts.fps : 30;
  signal?.throwIfAborted();
  return await new Promise((resolve, reject) => {
    const worker = new Worker(new URL('../../src/follow-worker.mjs', import.meta.url), {
      workerData: { file, at: at - since, from: from - since, to: to - since, w, h, step: Math.max(1, Math.round(fps / MOST_FPS)) / fps,
        region: { x: (region.x / 100) * w, y: (region.y / 100) * h, hw: (region.w / 200) * w, hh: (region.h / 200) * h, turn: region.turn, round: region.round } },
    });
    const stop = () => { void worker.terminate(); reject(signal?.reason); };
    const over = () => { signal?.removeEventListener('abort', stop); void worker.terminate(); };
    signal?.addEventListener('abort', stop, { once: true });
    worker.on('message', (/** @type {{ places?: Found[], end?: 'over' | 'lost' | 'plain' | 'none', back?: 'over' | 'lost', error?: string }} */ said) => {
      if (said.places) return onFound(since ? said.places.map((p) => ({ ...p, t: p.t + since })) : said.places);
      over();
      if (said.error || said.end === 'none') reject(new MediaError(said.error ?? 'the video has no picture there', 422));
      else if (said.end) resolve({ end: said.end, ...(said.back ? { back: said.back } : {}) });
    });
    worker.on('error', (error) => { over(); reject(error); });
  });
}
