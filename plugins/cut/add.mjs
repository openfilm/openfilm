// @ts-check
/**
 * Cut's `add` action (its plugin.json `actions`; src/actions.mjs in openfilm): files of the project put in the film,
 * each as a clip at the end of the track its kind goes on, one after the other. It is how Cut takes what others hand it
 * (a canvas's shots, what another plugin made, a file an agent fetched): the sender names the files, and where they go
 * is Cut's to say. An agent, a person or a script runs it as `openfilm cut add <file…>`.
 *
 * A video or a picture goes on the last track that shows pictures, a sound on the last track of sounds, a new track
 * when there is none; a picture stays STILL_SECONDS. Only a part of a file is asked for as film.html writes it,
 * `clip.mp4#t=3,6.5`: its seconds, from and to (of a picture, how long it stays). A video file that is a sound alone (a
 * song kept as an .mp4, film-doc soundOnly) is a sound: it goes in as one (`sound: true`), and a video clip of one
 * already there counts as one. A web page is not taken: how long it plays is its own to say, so it is written into
 * film.html by whoever made it. When the end of the track cannot be told (a clip there is a page with no `#t=`, or a
 * file that cannot be read), the clips go on a new track beside it, from 0.
 *
 * With `end` a picture goes where the film ends for who watches it: after the last clip of the main track (V1, the last
 * one that shows anything), be that a video, a picture or a page.
 *
 * Says each new clip as a link, `film.html#<its id>`, with where it is. The film is written as Studio writes it
 * (the film library's server/film.mjs): over the text it was read as, never over a film.html that does not read.
 */
import { existsSync, statSync } from 'node:fs';
import { isAbsolute, relative, resolve, sep } from 'node:path';
import { library } from 'openfilm/plugin-command';

/* the film library (Cut's manifest requires it): film.html read, changed by ops and written as Studio writes it */
const film = /** @type {typeof import('@openfilm/film')} */ (await library('film'));
const { applyOps, clipIdFor, clipKind, clipSpan, EditError, editProjectFilm, EMPTY_FILM, FILM_FILE, kindOf, MEDIA_END_TOLERANCE, readProjectFilm, soundOnly, studioKind, trackKind } = film;

/** How long a picture stays when it is added, in seconds. */
export const STILL_SECONDS = 4;

const round = (/** @type {number} */ seconds) => Math.round(seconds * 1000) / 1000;
/** A file with the part of it that is meant after it, in its seconds: `clip.mp4#t=3,6.5`. */
const PART = /^(.+)#t=(\d+(?:\.\d+)?),(\d+(?:\.\d+)?)$/s;

/**
 * Put `files` (paths, from `cwd`; `#t=from,to` after one where only that part of it is meant) in the film of the
 * project at `root`. `end`: a picture after all that the main track shows. `facts`: a video's or sound's length, picture
 * size and whether it has a sound (the default asks ffprobe, the film library's mediaFacts). Throws an Error that says
 * what is wrong with a file; nothing is written then.
 * @param {string} root @param {string[]} files
 * @param {{ cwd?: string, end?: boolean, facts?: (file: string) => Promise<{ duration: number, w?: number, audio?: boolean } | null> }} [how]
 * @returns {Promise<{ id: string, src: string, at: number, length: number, track: number, link: string }[]>}
 */
export async function addToFilm(root, files, { cwd = root, end = false, facts } = {}) {
  const lengthOf = facts ?? film.mediaFacts;
  if (!files.length) throw new Error('Name the files to add.');
  /** @type {{ src: string, kind: string, length: number, time: [number, number] | null, sound: boolean }[]} */
  const taken = [];
  for (const asked of files) {
    /* a file that is really called so is that file */
    const part = existsSync(resolve(cwd, asked)) ? null : PART.exec(asked);
    const given = part ? part[1] : asked;
    const file = resolve(cwd, given);
    const src = relative(root, file).split(sep).join('/');
    if (!src || src.split('/')[0] === '..' || isAbsolute(src)) throw new Error(`${given} is not in this project: copy it into ${root} first.`);
    if (!existsSync(file) || !statSync(file).isFile()) throw new Error(`${given}: there is no such file.`);
    if (/[#?]/.test(src)) throw new Error(`${given}: a file with # or ? in its name cannot be a clip's src.`);
    const kind = clipKind(src);
    if (!kind) throw new Error(`${given} is not a video, a picture or a sound.`);
    if (kind === 'page') throw new Error(`${given} is a web page: how long it plays is its own to say, so write its clip into ${FILM_FILE} yourself.`);
    const facts = kind === 'still' ? null : await lengthOf(file);
    const whole = kind === 'still' ? STILL_SECONDS : facts?.duration;
    if (!(whole && whole > 0)) throw new Error(`${given}: its length could not be read (\`openfilm doctor\` says whether ffprobe is there).`);
    const time = part ? /** @type {[number, number]} */ ([round(Number(part[2])), round(Number(part[3]))]) : null;
    if (time && time[1] <= time[0]) throw new Error(`${asked}: a part has to end after it starts.`);
    if (time && kind !== 'still' && time[1] > whole + MEDIA_END_TOLERANCE) throw new Error(`${asked}: the file ends at ${round(whole)} s.`);
    /* a picture has no time of its own: its part is how long it stays */
    taken.push({ src, kind, length: time ? round(time[1] - time[0]) : whole, time: time ? (kind === 'still' ? [0, round(time[1] - time[0])] : time) : kind === 'still' ? [0, STILL_SECONDS] : null, sound: soundOnly(src, facts) });
  }

  const current = await readProjectFilm(root);
  if (!current.value && current.text.trim()) throw new Error(current.problems.join('\n'));
  let value = /** @type {import('@openfilm/film').FilmValue} */ (structuredClone(current.value ?? EMPTY_FILM));
  /* how long each clip already there lasts: its `#t=`, else its file's length; and the video clips of a sound alone */
  /** @type {Map<string, number | null>} */
  const lengths = new Map();
  /** @type {Set<string>} */
  const alone = new Set();
  for (const clip of value.tracks.flatMap((t) => t.clips)) {
    const kind = kindOf(clip), time = /** @type {number[] | undefined} */ (clip.time);
    const facts = kind === 'video' || kind === 'sound' ? await lengthOf(resolve(root, clip.src)) : null;
    if (kind === 'video' && soundOnly(clip.src, facts)) alone.add(clip.id);
    const native = !(time?.length === 2) ? facts?.duration : undefined;
    try { lengths.set(clip.id, clipSpan(clip, native ?? NaN).length); } catch { lengths.set(clip.id, null); }
  }
  const trackOf = (/** @type {string} */ id) => value.tracks.findIndex((t) => t.clips.some((c) => c.id === id));
  /* the kind of track a track is, a video clip of a sound alone counted as the sound it is */
  const familyOf = (/** @type {import('@openfilm/film').Track} */ t) => trackKind({ ...t, clips: t.clips.map((c) => (alone.has(c.id) ? { ...c, sound: true } : c)) });

  /** @type {import('@openfilm/film').Op[]} */
  const ops = [];
  /** @type {{ id: string, src: string, at: number, length: number, track: number, link: string }[]} */
  const added = [];
  /** the clip added last of each kind of track: the next of its kind follows it @type {Record<string, { id: string, end: number }>} */
  const last = {};
  for (const { src, length, time, sound } of taken) {
    const id = clipIdFor(src, value.tracks.flatMap((t) => t.clips.map((c) => c.id)));
    const clip = { src, id, ...(sound ? { sound: true } : {}), ...(time ? { time } : {}) };
    const family = studioKind(clip);
    /** @type {import('@openfilm/film').Op} */
    let op;
    let at = 0;
    if (last[family]) {
      at = round(last[family].end);
      op = { op: 'insert', clip, at, track: trackOf(last[family].id) };
    } else {
      /* where a clip of this kind goes (ops.mjs, an insert on no named track): the last track showing its kind */
      const index = value.tracks.findLastIndex((t) => t.clips.length > 0 && (end && family !== 'audio' ? familyOf(t) !== 'audio' : familyOf(t) === family));
      const track = value.tracks[index];
      if (track?.locked) throw new Error(`Track ${index + 1} is locked: unlock it, or add the files to ${FILM_FILE} yourself.`);
      const ends = track ? track.clips.map((c) => (lengths.get(c.id) == null ? null : (Number(c.at) || 0) + /** @type {number} */ (lengths.get(c.id)))) : [];
      if (!track) op = { op: 'insert', clip };
      else if (ends.includes(null)) {
        /* after those whose end is known, at least */
        at = end ? round(Math.max(0, ...ends.map((one) => one ?? 0))) : 0;
        op = { op: 'insert', clip, at, track: { insert: index } };
      }
      else { at = round(Math.max(0, .../** @type {number[]} */ (ends))); op = { op: 'insert', clip, at, track: index }; }
    }
    value = applyOps(value, [op]);
    ops.push(op);
    last[family] = { id, end: at + length };
    added.push({ id, src, at, length: round(length), track: 0, link: `${FILM_FILE}#${id}` });
  }
  /* where each goes and what it is called was worked out on this film, and is said: never done on another */
  const done = await editProjectFilm(root, current.rev, ops, { asRead: true });
  for (const one of added) one.track = done.value.tracks.findIndex((t) => t.clips.some((c) => c.id === one.id)) + 1;
  return added;
}

/** The lines said for what was added. @param {Awaited<ReturnType<typeof addToFilm>>} added */
export const addedLines = (added) => added.map((c) => `${c.link}  ${c.src}, ${c.length} s from ${c.at} s on track ${c.track}`);

/**
 * Files added at the same moment, or while the person edits: done again on the film as it is then.
 * @template T @param {() => Promise<T>} adding @returns {Promise<T>}
 */
async function whileOthersWrite(adding) {
  for (let i = 1; ; i++) {
    try { return await adding(); } catch (e) { if (!(e instanceof EditError && e.kind === 'conflict') || i >= 100) throw e; }
  }
}

/**
 * The action: `files` put in the film of the project around where it was asked from.
 * @param {{ files?: string[], end?: boolean }} input @param {{ project: string | null, cwd: string }} context
 */
export async function add({ files = [], end = false }, { project, cwd }) {
  if (!project) return { ok: false, usage: true, lines: [`run it in a film's folder (one with ${FILM_FILE})`] };
  try {
    const added = await whileOthersWrite(() => addToFilm(project, files, { cwd, end }));
    return { ok: true, lines: addedLines(added), data: { added } };
  } catch (e) {
    if (!(e instanceof EditError) && !(e instanceof Error)) throw e;
    return { ok: false, lines: [e.message] };
  }
}
