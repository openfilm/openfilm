// @ts-check
/**
 * `openfilm film markers` (plugin.json `actions`, actions.mjs): the markers the person set on Studio's timeline
 * (markers.mjs), said for an agent: where each is on the film, the clips there with the second of its file each shows,
 * and the words said on both sides of it. Reads only.
 */
import { join, relative, resolve } from 'node:path';
import { probe } from 'openfilm/kernel/server/derived';
import { clipSpan, clipSpeed, filmSecondOf, playedAt } from '../lib/film-doc.mjs';
import { clipKind } from '../lib/media-kind.mjs';
import { readMarkers } from '../markers.mjs';
import { clock } from './caption-lines.mjs';
import { filmWords } from './captions.mjs';
import { readProjectFilm } from './film.mjs';
import { timelineEntries, timelineOuter } from './timelines.mjs';

/** @typedef {import('../lib/film-doc.d.mts').FilmDoc} FilmDoc @typedef {FilmDoc['tracks'][number]['clips'][number]} Clip */
/** @typedef {import('./caption-lines.mjs').HeardWord} HeardWord */

/** Words said this near a marker are shown with it, this many on each side at most. */
const NEAR_MS = 5000, NEAR_WORDS = 10;
/** Half a millisecond: a marker's time is kept in whole ones. */
const EPS = 0.0005;
const sec = (/** @type {number} */ s) => Math.round(s * 1000) / 1000;

/** The part of its file a clip plays; null when it does not say how long it is and its file cannot (a page's own length). @param {string} root @param {Clip} clip */
async function spanOf(root, clip) {
  const media = ['video', 'sound'].includes(String(clipKind(clip.src)));
  const native = clip.time?.length === 2 || !media ? undefined : await probe(root, clip.src).then((p) => p.duration, () => undefined);
  try { return clipSpan(clip, native ?? NaN); } catch { return null; }
}

/**
 * The clips at a second of the film, a track at a time from the top: on a track clips do not overlap, so it is the last
 * one that started. `at`: the second of its file it shows, null when its length, and so whether it still plays, is not known.
 * @param {string} root @param {FilmDoc} doc @param {number} t
 */
async function clipsAt(root, doc, t) {
  const out = [];
  for (const track of doc.tracks) {
    if (track.hidden) continue;
    const clip = track.clips.filter((c) => !c.disabled && (c.at ?? 0) <= t + EPS).sort((a, b) => (b.at ?? 0) - (a.at ?? 0))[0];
    if (!clip) continue;
    const span = await spanOf(root, clip);
    const local = t - (clip.at ?? 0);
    if (span && local >= span.length - EPS) continue;
    out.push({ clip: String(clip.id), src: clip.src, at: span ? sec(playedAt(span, local, clip.reverse)) : null });
  }
  return out;
}

/** What is said on both sides of a moment (a word being said there is before it), or null for nothing. @param {readonly HeardWord[]} words @param {number} ms */
function saidAround(words, ms) {
  const text = (/** @type {readonly HeardWord[]} */ list) => list.map((w) => w.text + w.tail).join('').trim();
  const before = text(words.filter((w) => w.startMs < ms && w.endMs > ms - NEAR_MS).slice(-NEAR_WORDS));
  const after = text(words.filter((w) => w.startMs >= ms && w.startMs < ms + NEAR_MS).slice(0, NEAR_WORDS));
  return before || after ? { before, after } : null;
}

/** One timeline's markers, in the film's order; those whose moment is not on the film now last. @param {string} root */
async function markersIn(root) {
  const markers = await readMarkers(root);
  if (!markers.length) return null;
  const doc = /** @type {FilmDoc | null} */ ((await readProjectFilm(root)).doc);
  const { words, untranscribed } = doc ? await filmWords(root, doc) : { words: [], untranscribed: [] };
  const clips = new Map(doc?.tracks.flatMap((track) => track.clips.map((clip) => [clip.id, clip])));
  const placed = await Promise.all(markers.map(async (m) => {
    /** @type {number | null} */
    let t = m.t;
    let durationUnknown = false;
    if (m.clip) {
      /* its time is a second of the clip's file: on the film while the clip plays that second */
      const clip = clips.get(m.clip);
      t = null;
      if (clip) {
        const span = await spanOf(root, clip);
        if (span) {
          const local = filmSecondOf(span, m.t, clip.reverse);
          if (local >= -EPS && local <= span.length + EPS) t = sec((clip.at ?? 0) + local);
        } else if (m.t >= (clip.time?.[0] ?? 0)) {
          /* A page may supply its duration at runtime. A forward, constant rate gives the marker's
             time without running it, though we cannot confirm the page still lasts that long. */
          durationUnknown = true;
          if (!clip.reverse && !clip.speedCurve) t = sec((clip.at ?? 0) + (m.t - (clip.time?.[0] ?? 0)) / clipSpeed(clip));
        }
      } else if (!doc) durationUnknown = true;
    }
    const { t: own, ...rest } = m;
    return {
      ...rest, t, ...(durationUnknown ? { durationUnknown } : {}), ...(m.clip ? { clipSecond: own } : {}),
      clips: doc && t !== null ? await clipsAt(root, doc, t) : [],
      said: t === null ? null : saidAround(words, t * 1000),
    };
  }));
  return { readable: Boolean(doc), untranscribed, markers: placed.sort((a, b) => (a.t ?? Infinity) - (b.t ?? Infinity)) };
}

/** The markers of the project's timelines, or of the one `root` is. @param {string} root @returns {Promise<{ ok: boolean, lines: string[], data: unknown }>} */
export async function markersOf(root) {
  const outer = timelineOuter(root);
  const own = relative(outer, resolve(root)).replaceAll('\\', '/');
  const lines = [], timelines = [];
  for (const { folder, name } of await timelineEntries(outer)) {
    if (own && folder !== own) continue;
    const found = await markersIn(join(outer, folder));
    if (!found) continue;
    const film = `${folder ? `${folder}/` : ''}film.html`;
    timelines.push({ film, name, ...found });
    lines.push(...(lines.length ? [''] : []), `# ${name ? `Timeline "${name}", ` : ''}${film}: ${found.markers.length} ${found.markers.length === 1 ? 'marker' : 'markers'}`);
    if (!found.readable) lines.push('film.html cannot be read (openfilm film look --check says why): only the markers\' own times are known.');
    for (const m of found.markers) {
      lines.push([
        m.t === null ? (m.durationUnknown ? 'time unknown' : 'not on the film now') : `${m.t} s (${clock(m.t * 1000)})`,
        ...(m.durationUnknown ? ['clip duration unknown'] : []), m.color, m.id, ...(m.name ? [`"${m.name}"`] : []),
        ...(m.clip ? [`on clip ${m.clip} at ${m.clipSecond} s of its file`] : []),
      ].join('  '));
      for (const c of m.clips) lines.push(`    ${c.clip}  ${c.src}${c.at === null ? ', if it is still playing: it does not say how long it is' : ` at ${c.at} s`}`);
      if (found.readable && m.t !== null && !m.clips.length) lines.push('    no clip there');
      if (m.said) lines.push(`    said: ${m.said.before} | ${m.said.after}`);
    }
    for (const src of found.untranscribed) lines.push(`No transcript yet, so its words are not shown: openfilm media get asr --src ${src}`);
  }
  if (!timelines.length) lines.push(`There are no markers ${own ? 'on this timeline' : 'in this project'}. The person sets one with M in Studio.`);
  return { ok: true, lines, data: { timelines } };
}
