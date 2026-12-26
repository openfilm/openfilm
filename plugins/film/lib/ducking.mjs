// @ts-check
/**
 * Music that gives way to speech: a clip whose `audio` says `duck` (SPEC §1) goes down by so many dB while someone
 * speaks in the film's other sounds, and comes back after. The film keeps that and nothing of when: where someone
 * speaks is found by the host in the sounds themselves (openfilm's speech.mjs), and worked out here with where each of
 * them is on the film, so a line moved, trimmed or taken out is given way to where it is now.
 */
import { clipSpan, filmSecondOf, levelAt, soundSays } from './film-doc.mjs';

/** It is down this long (s) before the first word, and takes this long to come back after the last. */
const BEFORE = 0.18;
const AFTER = 0.65;
/** Between two words nearer than this (s) it stays down: it does not come up for a breath. */
const HOLD = 1.2;
/** Where two lines of volume both move, their product is told so many times along the way. */
const STEPS = 8;

/** @typedef {[number, number, string?]} Level seconds into a sound on the film, its level, the curve to the next */
/** @typedef {{ src: string, stream?: number, at: number, from: number, to: number, speed: number, volume?: number, curve?: [number, number][], reverse?: boolean, levels?: Level[], role?: string, audioOnly?: boolean }} Heard a sound as the film plays it */

const lengthOf = (/** @type {Heard} */ s) => (s.to - s.from) / s.speed;

/** Whether someone may be speaking in it: all but music and effects, as they are marked or as their files say. @param {Heard} s @param {string} [src] its own file, where another is played for it */
export function maySpeak(s, src = s.src) {
  const role = s.role ?? (s.audioOnly ? soundSays(src) : null);
  return role !== 'music' && role !== 'sfx' && (s.volume ?? 1) > 0;
}

/** Whether two sounds are near enough on the film for one to give way to the other. @param {Heard} a @param {Heard} b */
export const meets = (a, b) => a.at < b.at + lengthOf(b) + AFTER && b.at < a.at + lengthOf(a) + BEFORE;

/** The parts of a line of volume that are not silence, `[from, to]`. @param {readonly Level[] | undefined} levels @returns {[number, number][]} */
function open(levels) {
  if (!levels?.some(([, v]) => v === 0)) return [[-Infinity, Infinity]];
  /** @type {[number, number][]} */
  const out = [];
  for (let i = 0; i <= levels.length; i++) {
    const before = levels[i - 1], after = levels[i];
    if (!(before?.[1] || after?.[1])) continue;
    const a = before ? before[0] : -Infinity, b = after ? after[0] : Infinity;
    const last = out.at(-1);
    if (last && last[1] >= a) last[1] = b; else out.push([a, b]);
  }
  return out;
}

/** Where on the film the speech of a sound's file (`spans`, its seconds) is heard. @param {Heard} s @param {readonly (readonly [number, number])[]} spans @returns {[number, number][]} */
export function spokenAt(s, spans) {
  const span = s.curve ? clipSpan({ src: s.src, time: [s.from, s.to], speed: s.speed, speedCurve: s.curve }, undefined) : s;
  const audible = open(s.levels), length = lengthOf(s);
  return spans.flatMap(([a, b]) => {
    const from = Math.max(a, s.from), to = Math.min(b, s.to);
    if (!(to > from)) return [];
    const x = filmSecondOf(span, s.reverse ? to : from, Boolean(s.reverse)), y = filmSecondOf(span, s.reverse ? from : to, Boolean(s.reverse));
    return audible.flatMap(([lo, hi]) => {
      const u = Math.max(0, x, lo), v = Math.min(length, y, hi);
      return v > u ? [/** @type {[number, number]} */ ([s.at + u, s.at + v])] : [];
    });
  });
}

/**
 * A sound's volume over its time with the way it gives to `words` (film seconds, in any order) by `db`; what it had,
 * where nobody speaks.
 * @param {Heard} s @param {readonly (readonly [number, number])[]} words @param {number} db @returns {Level[] | undefined}
 */
export function duckedLevels(s, words, db) {
  const down = Math.round(10 ** (-db / 20) * 1e4) / 1e4, length = lengthOf(s);
  /** @type {[number, number][]} */
  const dips = [];
  for (const [a, b] of [...words].sort((x, y) => x[0] - y[0])) {
    const last = dips.at(-1);
    if (last && a - last[1] < HOLD) last[1] = Math.max(last[1], b);
    else dips.push([a, b]);
  }
  const t = (/** @type {number} */ x) => Math.round((x - s.at) * 1e4) / 1e4;
  /** @type {Level[]} */
  const line = dips.filter(([a, b]) => b + AFTER > s.at && a - BEFORE < s.at + length)
    .flatMap(([a, b]) => [[t(a - BEFORE), 1, 'ease-in-out'], [t(a), down], [t(b), down, 'ease-in-out'], [t(b + AFTER), 1]]);
  return line.length && down < 1 ? bothLevels(s.levels, line) : s.levels;
}

/** Two lines of volume as one, each as loud as the other lets it be. @param {readonly Level[] | null | undefined} a @param {readonly Level[]} b @returns {Level[]} */
export function bothLevels(a, b) {
  if (!a?.length) return [...b];
  const at = (/** @type {number} */ x) => Math.round(levelAt(a, x) * levelAt(b, x) * 1e6) / 1e6;
  /** The curve a line has from x to y, which are neighbours: null when it is a part of one, which no name tells. */
  const curve = (/** @type {readonly Level[]} */ line, /** @type {number} */ x, /** @type {number} */ y) => {
    const i = line.findLastIndex((p) => p[0] <= x), ease = i < 0 ? undefined : line[i][2];
    return !ease || ease === 'linear' ? '' : line[i][0] === x && line[i + 1]?.[0] === y ? ease : null;
  };
  const xs = [...new Set([...a, ...b].map((p) => p[0]))].sort((x, y) => x - y);
  return xs.flatMap((x, i) => {
    const y = xs[i + 1];
    if (y === undefined) return [/** @type {Level} */ ([x, at(x)])];
    const moves = [a, b].filter((line) => levelAt(line, x) !== levelAt(line, y));
    const ease = moves.length === 0 ? '' : moves.length === 1 ? curve(moves[0], x, y) : null;
    if (ease !== null) return [/** @type {Level} */ (ease ? [x, at(x), ease] : [x, at(x)])];
    return Array.from({ length: STEPS }, (_, k) => { const u = x + ((y - x) * k) / STEPS; return /** @type {Level} */ ([u, at(u)]); });
  });
}
