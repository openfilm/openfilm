// @ts-check
/**
 * A whole film's sound set right at once: everyone who speaks is as loud as the others, and music lies under them. What
 * a sound is, is what its clip or its file says it is, and where neither does, what is heard in it. Written are a
 * clip's `volume` and its `audio.duck` (the film's format), nothing else: volume drawn by hand stays as it was drawn.
 * Pieces of one recording get one volume, so that no cut in it is heard.
 */
import { existsSync } from 'node:fs';
import { loudness, mixLoudness, probe } from 'openfilm/kernel/server/derived';
import { speechIn } from 'openfilm/kernel/speech';

/** How much further down than the voices music lies while nobody speaks (LU); only what is louder is turned down. */
const UNDER = 4;
/** The most a clip's volume goes to. */
const VOLUME_MAX = 5;
/** Of a video's sound this much has to be speech for it to be a voice, of a sound by itself this much. */
const SPOKEN = { video: 0.1, sound: 0.25 };
/** A sound by itself with nobody in it is music from this long on (s); a shorter one may be anything. */
const MUSIC_LEAST = 8;

const round = (/** @type {number} */ v) => Math.round(v * 1000) / 1000;

/** @typedef {{ clip: string, is: 'voice' | 'music', lufs: number | null, from: number, volume: number, duck?: number, short?: boolean, keyed?: boolean, locked?: boolean }} Row */

/**
 * @param {typeof import('@openfilm/film')} film @param {string} root
 * @param {import('@openfilm/film').FilmValue} value the film
 * @param {(src: string) => string} pathOf a file of the project on this computer
 * @param {{ target: number, duck?: number }} how `duck`: how far music goes down (dB; none: as each has it, 10 where it has none)
 */
export async function planMix(film, root, value, pathOf, { target, duck }) {
  /** @type {string[]} */
  const skipped = [];
  const there = (/** @type {string} */ src) => { try { return existsSync(pathOf(src)); } catch { return false; } };
  const clips = value.tracks.flatMap((track) => (track.muted || track.hidden ? [] : track.clips.filter((clip) => (
    ['sound', 'video'].includes(film.kindOf(clip) ?? '') && !clip.disabled && clip.volume !== 0
  )).map((clip) => ({ clip, locked: track.locked }))));
  /** One recording as it is heard: the pieces of it, how long each is and how loud. @type {Map<string, { seconds: number, lufs: number, row: Row }[]>} */
  const takes = new Map();
  /** @type {(Row | null)[]} */
  const rows = await Promise.all(clips.map(async ({ clip, locked }) => {
    const id = String(clip.id), video = film.kindOf(clip) === 'video';
    const repair = film.audioRepairOf(clip);
    try {
      const repaired = repair && there(repair.src);
      const src = repaired ? repair.src : clip.src, stream = repaired ? 1 : clip.stream ?? 1;
      const facts = await probe(root, src);
      if (!facts.audio) return null;
      const from = clip.time?.[0] ?? 0, to = Math.min(clip.time?.[1] ?? Infinity, facts.duration ?? Infinity);
      if (!(to > from) || !Number.isFinite(to)) return null;
      const audio = film.clipAudio(clip);
      let is = clip.attrs?.['data-sound-role'] ?? (audio?.duck ? 'music' : video ? null : film.soundSays(clip.src));
      if (is !== 'music' && is !== 'voice') {
        if (is && is !== 'mixed') return null;
        const words = await speechIn(root, pathOf(src), { stream, ranges: [[from, to]] });
        const spoken = words.reduce((sum, [a, b]) => sum + Math.max(0, Math.min(b, to) - Math.max(a, from)), 0) / (to - from);
        is = spoken >= SPOKEN[video ? 'video' : 'sound'] ? 'voice' : !video && to - from >= MUSIC_LEAST ? 'music' : null;
        if (!is) return null;
      }
      const chain = film.audioSteps(audio);
      const { lufs } = chain.length
        ? await mixLoudness(root, [{ src: src.split('/').map(encodeURIComponent).join('/'), stream, at: 0, from, to, speed: 1, volume: 1, chain }], to - from)
        : await loudness(root, src, from, to, stream);
      /** @type {Row} */
      const row = { clip: id, is: /** @type {'voice' | 'music'} */ (is), lufs, from: clip.volume ?? 1, volume: clip.volume ?? 1, ...(film.clipVolumeKeys(clip) ? { keyed: true } : {}), ...(locked ? { locked: true } : {}),
        ...(is === 'music' ? { duck: locked ? audio?.duck : duck ?? audio?.duck ?? film.AUDIO_DUCK } : {}) };
      if (lufs !== null) {
        const take = JSON.stringify([src, stream, is, chain]);
        takes.set(take, [...takes.get(take) ?? [], { seconds: to - from, lufs, row }]);
      }
      return row;
    } catch (error) {
      skipped.push(`${id} (${error instanceof Error ? error.message : String(error)})`);
      return null;
    }
  }));
  const heard = rows.filter((row) => row !== null);
  const spoken = heard.some((row) => row.is === 'voice');
  for (const pieces of takes.values()) {
    const loud = 10 * Math.log10(pieces.reduce((sum, p) => sum + p.seconds * 10 ** (p.lufs / 10), 0) / pieces.reduce((sum, p) => sum + p.seconds, 0));
    for (const { row } of pieces) row.lufs = Math.round(loud * 10) / 10;
  }
  /** @type {{ clip: string, prop: 'volume' | 'audio', value: any }[]} */
  const edits = [];
  for (const row of heard) {
    if (!spoken) { delete row.duck; continue; }
    if (row.locked) continue;
    const { clip } = /** @type {(typeof clips)[number]} */ (clips.find((c) => c.clip.id === row.clip));
    /* a volume drawn by hand is the person's: the line is left, and what is under it */
    if (row.lufs !== null && !row.keyed) {
      const wanted = 10 ** (((row.is === 'voice' ? target : target - UNDER) - row.lufs) / 20);
      row.volume = round(Math.min(VOLUME_MAX, row.is === 'voice' ? wanted : Math.min(wanted, row.from)));
      if (row.is === 'voice' && wanted > VOLUME_MAX + 0.0005) row.short = true;
      if (row.volume !== row.from) edits.push({ clip: row.clip, prop: 'volume', value: row.volume });
    }
    if (row.duck !== undefined) {
      const audio = film.clipAudio(clip), next = film.tidyAudio({ ...audio, duck: row.duck });
      if ((audio?.duck ?? 0) !== row.duck) edits.push({ clip: row.clip, prop: 'audio', value: next });
    }
  }
  return { rows: heard, edits, skipped, spoken };
}
