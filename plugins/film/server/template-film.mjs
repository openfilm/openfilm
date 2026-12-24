// @ts-check
/**
 * A film begun from a template of the library (Studio's `POST /api/projects` with `begin`; plugin-hooks.mjs `created`):
 * its film.html is the template itself, each of its clips a clip of the film, laid out for the person's pictures, with
 * theirs in its places in the order they play and its music under it. So there is a film to watch the moment the project
 * opens, and what is said of it in the chat changes a film that is already there.
 *
 * The picture is tall or wide as it was asked for, else as most of the person's are. A video in a place plays in silence when the film has
 * music; one shorter than its place is played whole, once or more, a little slower or faster so it fills it. Fewer
 * pictures than places: they go round again, a video further into itself each time. None: the template's own examples
 * stay.
 */
import { clipIdFor, clipKind, readFilm } from '../lib/film-doc.mjs';
import { placedGroup } from '../lib/placed-group.mjs';
import { changeProjectFilm } from './film.mjs';

/**
 * @typedef {import('../lib/placed-group.mjs').GroupClip} GroupClip
 * @typedef {{ duration?: number, width?: number, height?: number, audio?: boolean }} Facts
 * @typedef {{ clips: GroupClip[], keyframes?: Record<string, string>, files?: string[], music?: string | null, shape?: string | null }} Begun
 *   a template as the project took it (studio/server/saved.mjs), the person's files there (paths in the project), its
 *   music's, when it has one, and the shape asked for (`tall`, `wide`)
 * @typedef {{ path: string, still: boolean, facts: Facts }} Picture
 */

export const WIDE = Object.freeze({ w: 1920, h: 1080 });
export const TALL = Object.freeze({ w: 1080, h: 1920 });

const round = (/** @type {number} */ seconds) => Math.round(seconds * 1000) / 1000;
const time = (/** @type {Record<string, unknown>} */ clip) => {
  const t = /** @type {unknown} */ (clip.time);
  return Array.isArray(t) && t.length === 2 ? round(Number(t[1]) - Number(t[0])) : 0;
};

/** A template's place for a picture: its `slot.html`, or the example picture in it. @param {unknown} src */
export const isPlace = (src) => typeof src === 'string' && /(^|\/)(?:slot\.html|example-\d+\.(?:jpe?g|png|webp))$/i.test(src);

/**
 * The picture's shape: the one asked for, else as most of the person's are, wide when there is none to go by.
 * @param {readonly Picture[]} pictures @param {string | null} [asked]
 */
export function shapeOf(pictures, asked) {
  if (asked === 'tall' || asked === 'wide') return asked === 'tall' ? TALL : WIDE;
  const sized = pictures.filter((p) => p.facts.width && p.facts.height);
  const tall = sized.filter((p) => /** @type {number} */ (p.facts.height) > /** @type {number} */ (p.facts.width)).length;
  return tall * 2 > sized.length ? TALL : WIDE;
}

/**
 * A place with a picture of the person's in it: the clips that fill its length (one, but for a very short video).
 * `turn` of `turns`: which of the places that show this picture it is.
 * @param {GroupClip} place @param {Picture} picture @param {{ turn: number, turns: number, silent: boolean }} o @returns {GroupClip[]}
 */
export function filled(place, picture, { turn, turns, silent }) {
  const length = time(place.clip);
  /* what it says of its page's layers is the page's; its fades are the place's, and stay */
  const { overrides, time: _time, src: _src, speed: _speed, speedCurve: _curve, volume: _volume, ...look } = place.clip;
  const fades = (Array.isArray(overrides) ? overrides : []).filter((o) => o && typeof o === 'object' && !('at' in o));
  const base = { ...look, src: picture.path, ...(fades.length ? { overrides: fades } : {}) };
  if (picture.still) return [{ ...place, clip: { ...base, time: [0, length] } }];
  const heard = silent ? { volume: 0 } : {};
  const has = picture.facts.duration ?? length;
  if (has >= length) {
    const from = turns > 1 ? round(((has - length) * turn) / (turns - 1)) : 0;
    return [{ ...place, clip: { ...base, ...heard, time: [from, round(from + length)] } }];
  }
  /* shorter: played whole, as many times as come nearest to the place's length, each a little slower or faster so they
     fill it with no end cut off. Once, slower, sooner than twice, faster */
  const times = Math.max(1, Math.round(length / has - 0.1));
  const each = length / times;
  const speed = Math.floor((has / each) * 1000) / 1000;
  return Array.from({ length: times }, (_, i) => {
    /* it fades in the first time and out the last, never between */
    const ends = fades.flatMap((o) => {
      if (!Array.isArray(o.fade)) return [o];
      const fade = [i ? 0 : o.fade[0], i < times - 1 ? 0 : o.fade[1]];
      return fade.some(Boolean) ? [{ ...o, fade }] : [];
    });
    const { overrides: _fades, ...shown } = base;
    return { ...place, at: round(place.at + i * each), clip: { ...shown, ...(ends.length ? { overrides: ends } : {}), ...heard, speed, time: [0, Math.floor(each * speed * 1000) / 1000] } };
  });
}

/**
 * The film a template makes of the person's pictures, as ops.mjs has a film.
 * @param {{ clips: readonly GroupClip[], keyframes?: Record<string, string> | undefined }} template @param {readonly Picture[]} pictures
 * @param {{ path: string, duration?: number | undefined } | null} [music] @param {string | { w: number, h: number } | null} [shape] the one asked for, or the picture it goes in
 * @returns {import('./ops.mjs').FilmValue}
 */
export function templateFilm({ clips, keyframes }, pictures, music = null, shape = null) {
  const stage = shape && typeof shape === 'object' ? shape : shapeOf(pictures, shape);
  const laid = placedGroup(clips, stage);
  const places = laid.filter((c) => isPlace(c.clip.src)).sort((a, b) => a.at - b.at || a.track - b.track);
  const into = new Map(pictures.length ? places.map((place, i) => [place, i]) : []);
  const full = laid.flatMap((c) => {
    const i = into.get(c);
    if (i === undefined) return [c];
    const which = i % pictures.length;
    return filled(c, pictures[which], { turn: Math.floor(i / pictures.length), turns: Math.ceil((places.length - which) / pictures.length), silent: Boolean(music) });
  });
  /** @type {string[]} */
  const used = [];
  const named = (/** @type {Record<string, unknown>} */ clip) => {
    const id = clipIdFor(String(clip.src ?? ''), used);
    used.push(id);
    return /** @type {import('./ops.mjs').FilmValue['tracks'][number]['clips'][number]} */ (/** @type {unknown} */ ({ id, ...clip }));
  };
  const tracks = [...new Set(full.map((c) => c.track))].sort((a, b) => a - b)
    .map((track) => ({ clips: full.filter((c) => c.track === track).sort((a, b) => a.at - b.at).map((c) => named({ ...c.clip, at: c.at })) }));
  const end = Math.max(0, ...full.map((c) => c.at + time(c.clip) / (Number(c.clip.speed) || 1)));
  if (music && end) {
    const plays = round(Math.min(end, music.duration ?? end));
    tracks.push({ clips: [named({ src: music.path, at: 0, time: [0, plays], overrides: [{ fade: [0, round(Math.min(1.5, plays / 3))] }] })] });
  }
  return /** @type {import('./ops.mjs').FilmValue} */ (/** @type {unknown} */ ({ stage: { ...stage }, tracks, ...(keyframes && Object.keys(keyframes).length ? { keyframes } : {}) }));
}

/**
 * What the agent that goes on with the film is told of it, beside the person's own words; `left`: how many of their
 * pictures it had no place for.
 * @param {number} left
 */
const madeSo = (left) => [
  'this project\'s film.html was just made from it and plays from start to end',
  'the person\'s pictures are in its places (the examples where they gave none) and its music is under it',
  'what is left is its words: a clip\'s data-props name the words on it (type text, at a selector) and its overrides set them ({"at": ".t1", "text": "…"}), one with no override still says the template\'s own',
  'in one edit of film.html, give every one of them words that say what the person asks, in the language they write in and about as long as the words there now, so they fit; where they gave no name, date, price or number, write words that claim none',
  ...(left ? [`${left} of their files had no place: add them, at the pace of the rest`] : []),
  'change nothing else of its look, timing or music unless they ask, and ask them nothing first; then say in a sentence or two what the film says now and that anything can be changed by saying so',
];

/**
 * Write the film a template makes in a project that has none. It is Studio's, not an edit of the person's, so the
 * agent's next write of it stands as it is. Answers what an agent is told of it; null when there was a film already.
 * @param {string} root @param {Begun} begun @param {{ facts: (path: string) => Promise<Facts | null> }} o @returns {Promise<string[] | null>}
 */
export async function beginTemplateFilm(root, { clips, keyframes, files = [], music = null, shape = null }, { facts }) {
  /** @type {Picture[]} */
  const pictures = [];
  for (const path of files) {
    const kind = clipKind(path);
    if (kind !== 'still' && kind !== 'video') continue;
    const found = await facts(path).catch(() => null);
    /* a video nothing can read the length of would leave its place empty */
    if (kind === 'video' && !(found?.duration && found.width)) continue;
    pictures.push({ path, still: kind === 'still', facts: found ?? {} });
  }
  const tune = music ? { path: music, duration: (await facts(music).catch(() => null))?.duration } : null;
  const value = templateFilm({ clips, keyframes }, pictures, tune, shape);
  const { doc, problems } = readFilm(structuredClone(value));
  if (!doc) throw new Error(problems.join('\n'));
  const written = await changeProjectFilm(root, (_now, current) => (current.text.trim() ? null : { value }), { by: 'studio' });
  return written && madeSo(Math.max(0, pictures.length - clips.filter((c) => isPlace(c.clip.src)).length));
}
