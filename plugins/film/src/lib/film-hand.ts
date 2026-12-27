/**
 * A thing of the Library in hand over a film (`openfilm/studio` FilmHand): what it is there (`handKindOf`), where it
 * goes from where the film stands (`whereOf`), the edit that puts it in (`putFilter`, `putLaid`, `putMusic`, …), and
 * what of the Library a film uses, to be found and taken out again (`usesOf`, `takeOut`).
 *
 * The rules, one place for each kind:
 *   a filter      over the whole film, in place of its filter: above its pictures, under its words
 *   an effect     over the shot seen, in place of the effect on it, going round for as long as the shot is seen
 *   a sticker     on the shot seen, over everything but the captions
 *   a text        from where the film stands, for as long as it takes to read
 *   a transition  where two shots meet nearest, in place of what crosses there (lib/film-joint)
 *   music         under the whole film, in place of its music and as loud, again and again to its end
 *   a sound       from where the film stands
 *   a picture     after the shot seen, everything after it moving along, the filter and the music growing with the film;
 *                 over the shot, silent, when somebody goes on speaking across its end or it is a long one; the first
 *                 one seen in a film gives it its shape
 * A film never gets longer by what is laid on it, and a locked track is never written to.
 *
 * Pure: no React, no DOM, so `node --test` runs it.
 */
import type { FilmUse, HandKind, HandThing, HandWhere, LibraryItem } from 'openfilm/studio';
import type { ClipAudio } from '../../lib/clip-audio.mjs';
import { LOOP_ATTR, clipAudio, isPage, isStill, kindOf } from '../../lib/film-doc.mjs';
import { filmAudioRoleOf, filmClipKind, filmSrcIsLibrary } from './film.ts';
import { presetsOn } from './clip-presets.ts';
import { clearJoint, crossJoint, jointAt, jointsOf, type Crossing, type Joint, type JointEdit, type JointError } from './film-joint.ts';
import { shotAt, type FilmNow, type Shot } from './film-now.ts';
import { isFilterLayer, isLibraryEffect, isLibrarySticker, isLibraryTitle } from './library-clips.ts';
import type { Clip, Op, PropEdit } from './records.ts';
import { textWords } from './text-look.ts';
import { endLater, isWhitePage, roomPastEnd, soundTrackFor, type EditClip, type EditTrack, type TrackDest } from './timeline-edit.ts';
import { TRANSITION_MS } from './transitions.ts';
import { captionPresetSet, withLookOnAll } from './caption-look.ts';
import type { Vtt } from './caption-edits.ts';

type NewClip = Partial<Clip> & { src: string };
type Span = { from: number; to: number };
export type HandEdit = { ops: Op[] } & Span | { error: JointError };

/** From this long on a shot is not looked at as one: what is laid on it goes from where the film stands. */
export const LONG_SHOT_MS = 10_000;
/** How long a thing is when it does not say: a still picture, a line of words. */
export const STILL_MS = 4000;
export const WORDS_MS = 3000;
/** Under a voice, when the film had no music to be as loud as. */
const UNDER_VOICE = 0.3;

const secs = (ms: number) => Math.round(ms) / 1000;
const NO = (why: Extract<HandWhere, { on: 'none' }>['why']): HandWhere => ({ on: 'none', why });

/* ── what it is ── */

const forCaptions = (item: Pick<LibraryItem, 'tags'>) => Boolean(item.tags?.includes('subtitle') || item.tags?.includes('caption'));

/** What a thing of the Library is to a film; null: nothing of its own (how a clip moves). */
export function handKindOf(item: LibraryItem): HandKind | null {
  switch (item.kind) {
    case 'look': return 'filter';
    case 'fade': return 'transition';
    case 'motion': return item.place === 'cut' ? 'transition' : null;
    case 'group': return 'template';
    case 'textstyle': return forCaptions(item) ? 'captions' : 'text';
    case 'textmotion': return 'text';
    case 'sound': return item.cat === 'music' ? 'music' : 'sound';
    case 'file': return item.media === 'audio' ? 'recording' : 'picture';
    default: break;
  }
  if (item.place === 'cut') return 'transition';
  return item.cat === 'effect' || item.cat === 'sticker' || item.cat === 'text' ? item.cat : null;
}

const HEARD = { music: 'music', sfx: 'sound', voice: 'recording' } as const;
const LAID = ['sticker', 'text', 'effect', 'transition'] as const;
type Role = keyof typeof HEARD | (typeof LAID)[number];
/** What a file is to a film: what it is said to be (`role`), else a sound is what its folder or its name says, and anything seen a picture. */
export function fileKindOf({ path, kind, role }: { path: string; kind: string; role?: Role | undefined }): HandKind {
  const laid = LAID.find((one) => one === role);
  if (kind !== 'audio') return laid ?? 'picture';
  return HEARD[role && !laid ? role as keyof typeof HEARD : filmAudioRoleOf(path)];
}
/** What a thing in hand is to a film. */
export const kindOfHand = (thing: HandThing): HandKind | null => (thing.of === 'item' ? handKindOf(thing.item) : thing.kind === 'other' ? null : fileKindOf(thing));

/** How long a thing in hand is by itself, ms; undefined: it has no length of its own (words, a still), or is not known. */
export function lengthOfHand(thing: HandThing): number | undefined {
  if (thing.of === 'file') return thing.range ? thing.range.outMs - thing.range.inMs : thing.kind === 'image' ? STILL_MS : thing.durationMs;
  const { item } = thing;
  if (item.kind === 'fade') return TRANSITION_MS;
  if (item.kind === 'motion') return item.motion?.in ? Math.round(item.motion.in.secs * 1000) : item.motion?.out ? Math.round(item.motion.out.secs * 1000) : undefined;
  /* a style of words, or how they move, is as long as words take to read */
  return item.kind === 'textstyle' || item.kind === 'textmotion' ? WORDS_MS : item.durationMs;
}

/* ── the film's tracks and clips, as these rules see them ── */

type Placed = { c: Clip; e: EditClip; track: EditTrack };
function placed(now: FilmNow, is: (c: Clip) => boolean): Placed[] {
  return now.model.flatMap((track) => track.clips.flatMap((e) => { const c = now.clip(e.id); return c && is(c) ? [{ c, e, track }] : []; }));
}
const pathOf = (c: { src: string }) => c.src.split('#')[0]!;
const isFilter = (c: Clip) => isFilterLayer(c.src);
const isEffect = (c: Clip) => isLibraryEffect(c.src);
const isSticker = (c: Clip) => isLibrarySticker(c.src);
const isText = (c: Clip) => isLibraryTitle(c.src);
const isMusic = (c: Clip) => kindOf(c) === 'sound' && filmAudioRoleOf(pathOf(c)) === 'music';
const isVoice = (c: Clip) => kindOf(c) === 'sound' && filmAudioRoleOf(pathOf(c)) === 'voice' && c.volume !== 0 && !c.disabled;

const free = (track: EditTrack, span: Span, skip: ReadonlySet<string> = new Set()) => track.clips.every((c) => skip.has(c.id) || c.endMs <= span.from + 1 || c.startMs >= span.to - 1);

/** The topmost track that holds the film's own pictures: footage and stills, or in a film of pages alone its pages. */
function pictureTop(now: FilmNow): number {
  const seen = placed(now, (c) => !c.disabled && !filmSrcIsLibrary(c.src) && !isWhitePage(pathOf(c)) && filmClipKind(c) !== 'audio')
    .filter(({ track }) => track.role !== 'audio' && !now.film.tracks[track.index]?.hidden);
  const shot = seen.filter(({ c }) => !isPage(pathOf(c)));
  const from = shot.length ? shot : seen;
  return from.length ? Math.min(...from.map(({ track }) => track.index)) : 0;
}
/** Right over the pictures and what tints or covers them already, under every word. */
function overPictures(now: FilmNow): number {
  let at = pictureTop(now);
  for (;;) {
    const above = now.model.find((t) => t.index === at - 1);
    if (!above || !above.clips.length || !above.clips.every((e) => { const c = now.clip(e.id); return c && (isFilter(c) || isEffect(c)); })) return at;
    at -= 1;
  }
}
/** The topmost place under the captions that lie over everything. */
function underCaptions(now: FilmNow): number {
  let at = 0;
  while (now.film.tracks[at]?.captions) at += 1;
  return at;
}

/* ── where it goes ── */

/** `ms` from a moment, within `bounds`; nearer their end than a second, as much of it as fits before that end. */
function fitted(atMs: number, ms: number, bounds: Span): Span {
  const least = Math.min(ms, 1000, bounds.to - bounds.from);
  const from = Math.max(bounds.from, bounds.to - atMs < least ? bounds.to - Math.min(ms, bounds.to - bounds.from) : atMs);
  return { from, to: Math.min(from + ms, bounds.to) };
}

const isEmpty = (now: FilmNow) => now.lengthMs < 1 || !now.film.tracks.some((t) => t.clips.length);
const spokenAcross = (now: FilmNow, atMs: number) => placed(now, isVoice).some(({ e }) => e.startMs < atMs - 100 && e.endMs > atMs + 100);

function pictureWhere(now: FilmNow, ms: number, headMs: number): HandWhere {
  const shot = shotAt(now.shots, headMs);
  if (!shot) return { on: 'time', ...fitted(headMs, ms, { from: 0, to: now.lengthMs }) };
  const long = shot.endMs - shot.startMs > LONG_SHOT_MS && headMs < shot.endMs - 1000;
  const locked = now.model.find((t) => t.index === shot.track)?.locked;
  if (!long && !locked && !spokenAcross(now, shot.endMs)) return { on: 'after', n: shot.n, from: shot.endMs, to: shot.endMs + ms };
  /* over the shot; hardly any of it left, over the next */
  const next = now.shots[shot.n];
  const host = shot.endMs - headMs < 1000 && next ? next : shot;
  return { on: 'over', n: host.n, ...fitted(Math.max(host.startMs, headMs), ms, { from: host.startMs, to: host.endMs }) };
}

/**
 * Where a thing of `kind`, `ms` long by itself, goes with the film standing at `headMs`.
 * `lap`: a transition of two shots over each other, which need to be longer than it.
 */
export function whereOf(now: FilmNow, { kind, ms }: { kind: HandKind; ms?: number | undefined }, headMs: number): HandWhere {
  const own = ms && ms > 0 ? ms : undefined;
  const head = Math.max(0, Math.min(headMs, now.lengthMs));
  const all = { from: 0, to: now.lengthMs };
  if (isEmpty(now)) {
    return kind === 'filter' || kind === 'effect' || kind === 'transition' || kind === 'captions' ? NO('empty')
      : { on: 'start', from: 0, to: own ?? (kind === 'text' ? WORDS_MS : STILL_MS) };
  }
  switch (kind) {
    case 'filter': return placed(now, isFilter).some(({ track }) => track.locked) ? NO('locked') : { on: 'film', ...all };
    case 'music': return placed(now, isMusic).some(({ track }) => track.locked) ? NO('locked') : { on: 'film', ...all };
    case 'captions': {
      const cues = now.model.filter((t) => t.captions).flatMap((t) => t.clips);
      return cues.length ? { on: 'captions', from: Math.min(...cues.map((c) => c.startMs)), to: Math.max(...cues.map((c) => c.endMs)) } : NO('no-captions');
    }
    case 'effect': case 'sticker': {
      const shot = shotAt(now.shots, head);
      if (shot && shot.endMs - shot.startMs <= LONG_SHOT_MS) return { on: 'shot', n: shot.n, from: shot.startMs, to: shot.endMs };
      return { on: 'time', ...fitted(head, own ?? WORDS_MS, shot ? { from: shot.startMs, to: shot.endMs } : all) };
    }
    case 'text': return { on: 'time', ...fitted(head, own ?? WORDS_MS, all) };
    case 'sound': return { on: 'time', ...fitted(head, own ?? WORDS_MS, all) };
    /* somebody speaking is heard to the end, whatever the film shows then */
    case 'recording': return { on: 'time', from: head, to: head + (own ?? WORDS_MS) };
    case 'transition': {
      const joint = jointAt(jointsOf(now), head);
      if (!joint) return NO('no-joint');
      const middle = (joint.startMs + joint.endMs) / 2, half = Math.min((own ?? 500) / 2, 2000);
      return { on: 'joint', n: joint.n, from: Math.max(0, middle - half), to: Math.min(now.lengthMs, middle + half), before: Math.max(0, joint.startMs - 40), after: Math.min(now.lengthMs, joint.endMs + 40) };
    }
    default: return pictureWhere(now, own ?? STILL_MS, head);
  }
}

/* ── putting it in ── */

const removed = (them: readonly Placed[]): Op[] => them.map(({ c }) => ({ op: 'remove', clip: c.id }));
const lockedAmong = (them: readonly Placed[]) => them.some(({ track }) => track.locked);

/** A filter's layer (its `backdrop-filter` in its style) over the whole film, in place of the ones there. */
export function putFilter(now: FilmNow, clip: NewClip): HandEdit {
  const was = placed(now, isFilter);
  if (lockedAmong(was)) return { error: 'locked' };
  const gone = new Set(was.map(({ c }) => c.id));
  /* where the one before was, when it was alone there: a person may have put it above their words on purpose */
  const kept = was.find(({ track }) => track.clips.every((c) => gone.has(c.id)))?.track.index;
  const track: TrackDest = kept ?? { insert: pictureTop(now) };
  return { ops: [...removed(was), { op: 'insert', clip: { ...clip, time: [0, secs(now.lengthMs)] }, at: 0, track }], from: 0, to: now.lengthMs };
}

/** How much two stretches share of the shorter one. */
const shared = (a: Span, b: Span) => Math.max(0, Math.min(a.to, b.to) - Math.max(a.from, b.from)) / Math.max(1, Math.min(a.to - a.from, b.to - b.from));
const spanOf = (e: EditClip): Span => ({ from: e.startMs, to: e.endMs });

/**
 * An effect or a sticker over a stretch of the film, going round for as long as it is seen. An effect takes the place
 * of the one there; a sticker joins what is there.
 */
export function putLaid(now: FilmNow, kind: 'effect' | 'sticker', clip: NewClip, span: Span): HandEdit {
  const was = kind === 'effect' ? placed(now, isEffect).filter(({ e }) => shared(spanOf(e), span) >= 0.5) : [];
  if (lockedAmong(was)) return { error: 'locked' };
  const gone = new Set(was.map(({ c }) => c.id));
  const own = kind === 'effect' ? isEffect : (c: Clip) => isSticker(c) || isText(c);
  const top = kind === 'effect' ? pictureTop(now) : Infinity;
  const kept = now.model.find((t) => !t.locked && !t.captions && t.index < top && t.clips.length > 0 && !now.film.tracks[t.index]?.hidden
    && t.clips.every((e) => { const c = now.clip(e.id); return c && own(c); }) && free(t, span, gone));
  const track: TrackDest = kept ? kept.index : { insert: kind === 'effect' ? overPictures(now) : underCaptions(now) };
  const laid: NewClip = { ...clip, time: [0, secs(span.to - span.from)], ...(isPage(pathOf(clip)) ? { attrs: { ...clip.attrs, [LOOP_ATTR]: '' } } : {}) };
  return { ops: [...removed(was), { op: 'insert', clip: laid, at: secs(span.from), track }], ...span };
}

/** A line of words (or a page of them) over a stretch of the film. */
export function putText(now: FilmNow, clip: NewClip, span: Span): HandEdit {
  const kept = now.model.find((t) => !t.locked && !t.captions && t.clips.length > 0 && !now.film.tracks[t.index]?.hidden
    && t.clips.every((e) => { const c = now.clip(e.id); return c && (isSticker(c) || isText(c)); }) && free(t, span));
  const track: TrackDest = kept ? kept.index : { insert: isEmpty(now) ? 0 : underCaptions(now) };
  return { ops: [{ op: 'insert', clip: { ...clip, time: [0, secs(span.to - span.from)] }, at: secs(span.from), track }], ...span };
}

/** A song under `lengthMs` of film: again and again to its end, where it fades out. */
export function songClips(song: { src: string; ms: number; volume?: number | undefined; sound?: true | undefined; audio?: ClipAudio | undefined }, lengthMs: number): { clip: NewClip; at: number }[] {
  const out: { clip: NewClip; at: number }[] = [];
  const whole = song.ms > 0 ? song.ms : lengthMs;
  for (let at = 0; at < lengthMs - 1; at += whole) {
    const ms = Math.min(whole, lengthMs - at);
    const last = at + whole >= lengthMs - 1;
    /* what little is left of the film after a whole round is not worth beginning it again */
    if (at > 0 && ms < 400) break;
    const own = { ...(last ? { fade: [0, secs(Math.min(1500, ms / 3))] } : {}), ...(song.audio ? { audio: song.audio } : {}) };
    out.push({ at, clip: {
      src: song.src, time: [0, secs(ms)], ...(song.sound ? { sound: true as const } : {}), ...(song.volume != null && song.volume !== 1 ? { volume: song.volume } : {}),
      ...(Object.keys(own).length ? { overrides: [own] } : {}),
    } });
  }
  return out;
}

/** Whether the film's music is one song laid under all of it, as `songClips` lays one: it can be laid anew for another length. */
function laidSong(now: FilmNow): { src: string; ms: number; volume?: number; sound?: true; audio?: ClipAudio; was: Placed[] } | null {
  const was = placed(now, isMusic).sort((a, b) => a.e.startMs - b.e.startMs);
  const first = was[0];
  if (!first || lockedAmong(was) || was.some(({ c }) => c.src !== first.c.src || (c.time?.[0] ?? 0) !== 0 || c.speed || c.reverse || (c.overrides ?? []).some((o) => 'volume' in (o as object)))) return null;
  const audio = clipAudio(first.c);
  if (was.some(({ c }) => JSON.stringify(clipAudio(c)) !== JSON.stringify(audio))) return null;
  let at = 0;
  for (const { e } of was) { if (Math.abs(e.startMs - at) > 60) return null; at = e.endMs; }
  if (at < now.lengthMs - 450) return null;
  const { sourceMs } = first.e;
  if (!isFinite(sourceMs)) return null;
  return { src: first.c.src, ms: sourceMs, ...(first.c.volume != null ? { volume: first.c.volume } : {}), ...(first.c.sound ? { sound: true as const } : {}), ...(audio ? { audio } : {}), was };
}

/** The song under the film anew, for a film `lengthMs` long. */
function songAnew(song: NonNullable<ReturnType<typeof laidSong>>, lengthMs: number): Op[] {
  const { was, ...of } = song;
  const track = was[0]!.track.index;
  return [...removed(was), ...songClips(of, lengthMs).map(({ clip, at }) => ({ op: 'insert' as const, clip, at: secs(at), track }))];
}

/** Music under the whole film, in place of the film's own and as loud as that was. */
export function putMusic(now: FilmNow, song: { src: string; ms: number; sound?: true | undefined }): HandEdit {
  const length = isEmpty(now) ? song.ms : now.lengthMs;
  if (length < 1) return { error: 'none' };
  const was = placed(now, isMusic).sort((a, b) => a.e.startMs - b.e.startMs);
  if (lockedAmong(was)) return { error: 'locked' };
  const spoken = placed(now, isVoice).length > 0 || now.model.some((t) => t.captions && t.clips.length > 0);
  const loud = was.find(({ c }) => c.volume !== 0)?.c.volume;
  const volume = was.length ? loud : spoken ? UNDER_VOICE : undefined;
  const gone = new Set(was.map(({ c }) => c.id));
  const kept = was.find(({ track }) => free(track, { from: 0, to: length }, gone))?.track.index;
  const model = now.model.map((t) => ({ ...t, clips: t.clips.filter((c) => !gone.has(c.id)) }));
  const track: TrackDest = kept ?? soundTrackFor(model.filter((t) => t.clips.length), { startMs: 0, endMs: length }, -1);
  const dest = typeof track === 'number' ? track : Math.min(track.insert, now.film.tracks.length);
  return {
    ops: [...removed(was), ...songClips({ ...song, volume }, length).map(({ clip, at }, i) => ({ op: 'insert' as const, clip, at: secs(at), track: i === 0 && typeof track === 'object' ? { insert: dest } : dest }))],
    from: 0, to: length,
  };
}

/** A sound from a moment on, on a track of sounds with room for it. */
export function putSound(now: FilmNow, sound: { src: string; ms: number; sound?: true | undefined }, span: Span): HandEdit {
  const cut = span.to - span.from < sound.ms - 1;
  const clip: NewClip = { src: sound.src, ...(sound.sound ? { sound: true as const } : {}), ...(cut ? { time: [0, secs(span.to - span.from)] } : {}) };
  const track = soundTrackFor(now.model.filter((t) => t.clips.length), { startMs: span.from, endMs: span.to }, -1);
  return { ops: [{ op: 'insert', clip, at: secs(span.from), track }], ...span };
}

/** A transition where two shots meet, in place of what crosses there. */
export function putCrossing(now: FilmNow, n: number, what: Crossing, ownMotion?: (name: string) => boolean): HandEdit {
  const joint = jointsOf(now).find((j) => j.n === n);
  if (!joint) return { error: 'none' };
  const edit: JointEdit = crossJoint(now, joint, what, ownMotion);
  return 'error' in edit ? edit : { ops: edit.ops, from: edit.startMs, to: edit.endMs };
}

/**
 * Room for `byMs` made in the film at a moment where nothing of it is cut: all that begins from there on moves along,
 * captions and voices too; a filter or an effect lying across grows with it, and so does the music. A locked track
 * stays as it is.
 */
export function roomAt(now: FilmNow, atMs: number, byMs: number): Op[] {
  const edits: PropEdit[] = [];
  const song = laidSong(now);
  const music = placed(now, isMusic).map(({ e }) => e).sort((a, b) => a.startMs - b.startMs);
  for (const track of now.model) {
    if (track.locked) continue;
    for (const e of track.clips) {
      const c = now.clip(e.id);
      const tune = Boolean(c && isMusic(c));
      if (tune && song) continue;
      if (e.startMs >= atMs - 1) edits.push({ clip: e.id, prop: 'at', value: secs(e.startMs + byMs) });
      else if (e.endMs > atMs + 100 && c && (isFilter(c) || isEffect(c))) edits.push(...endLater(e, byMs).edits);
      else if (tune && e.endMs > atMs + 100) {
        /* what it had to cover it goes on covering, as far as its file goes: to the film's end, or to the next song */
        const next = music.find((m) => m.startMs >= e.endMs - 60);
        const reaches = e.endMs >= now.lengthMs - 250 || (next && next.startMs - e.endMs < 100);
        const more = roomPastEnd(e);
        if (reaches && more > 1) edits.push(...endLater(e, Math.min(more, byMs)).edits);
      }
    }
  }
  return [...(edits.length ? [{ op: 'props' as const, edits }] : []), ...(song ? songAnew(song, now.lengthMs + byMs) : [])];
}

/** A picture (a clip, a still, a page, a template's film) where `where` says: see the head of this file. */
export function putPicture(now: FilmNow, clip: NewClip, where: HandWhere, ownMotion?: (name: string) => boolean): HandEdit {
  if (where.on === 'none') return { error: 'none' };
  const span = { from: where.from, to: where.to };
  if (where.on === 'start') return { ops: [{ op: 'insert', clip, at: 0, track: { insert: 0 } }], ...span };
  if (where.on === 'time') return { ops: [{ op: 'insert', clip, at: secs(span.from), track: { insert: underCaptions(now) } }], ...span };
  const shot = where.on === 'after' || where.on === 'over' ? now.shots[where.n - 1] : undefined;
  if (!shot) return { error: 'none' };
  if (where.on === 'over') return putOver(now, clip, shot, span);
  const joint = jointsOf(now).find((j) => j.a === shot.id);
  const cleared = joint && (joint.tr || joint.pages.length || joint.endMs - joint.startMs > 1) ? clearJoint(now, joint, ownMotion) : null;
  if (cleared && 'error' in cleared) return cleared;
  const then = cleared?.now ?? now;
  const home = then.model.find((t) => t.clips.some((c) => c.id === shot.id));
  const host = home?.clips.find((c) => c.id === shot.id);
  if (!home || !host || home.locked) return { error: 'locked' };
  const ms = span.to - span.from;
  return { ops: [...(cleared?.ops ?? []), ...roomAt(then, host.endMs, ms), { op: 'insert', clip, at: secs(host.endMs), track: home.index }], from: host.endMs, to: host.endMs + ms };
}

/** Over a shot, silent: on the track of such pictures over it with room there, else on one of its own over the film's pictures. */
function putOver(now: FilmNow, clip: NewClip, shot: Shot, span: Span): HandEdit {
  const kept = now.model.find((t) => t.index < shot.track && !t.locked && !t.captions && t.role !== 'audio' && t.clips.length > 0 && !now.film.tracks[t.index]?.hidden
    && t.clips.every((e) => { const c = now.clip(e.id); return c && !filmSrcIsLibrary(c.src) && !isPage(pathOf(c)); }) && free(t, span));
  const track: TrackDest = kept ? kept.index : { insert: pictureTop(now) };
  const ms = span.to - span.from;
  const first = clip.time?.[0] ?? 0;
  const speed = clip.speed ?? 1;
  /* what it is over goes on being heard */
  const silent = !isStill(clip.src) && !isPage(pathOf(clip)) ? { volume: 0 } : {};
  return { ops: [{ op: 'insert', clip: { ...clip, ...silent, time: [first, first + secs(ms * speed)] }, at: secs(span.from), track }], ...span };
}

/* ── a thing once its files are there ── */

/** What a thing is with its files there (library/hand-bring): laid into a film as often as is asked. */
export interface Brought {
  kind: HandKind;
  /** the @keyframes it plays, which go into the film with it */
  keyframes?: Record<string, string> | undefined;
  /** what is seen: a filter's layer, an effect, a sticker, words, a picture, a template's film */
  clip?: NewClip | undefined;
  sound?: { src: string; ms: number; sound?: true | undefined } | undefined;
  crossing?: Crossing | undefined;
  /** what stands for the project's white page while a dip to white is only tried: a see-through page, lent (lib/film-trying) */
  white?: string | undefined;
  /** a look of captions: the text's variables */
  look?: Record<string, string> | undefined;
  /** the canvas the film takes with it, a picture that is the first one seen in it (lib/canvas-shape) */
  canvas?: { w: number; h: number } | undefined;
}

/** The edit that puts a thing where `where` says. A look of captions is no edit of the film: see `captionsIn`. */
export function layIn(now: FilmNow, it: Brought, where: HandWhere, ownMotion?: (name: string) => boolean): HandEdit {
  if (where.on === 'none') return { error: where.why === 'locked' || where.why === 'short' ? where.why : 'none' };
  const span = { from: where.from, to: where.to };
  const { clip, sound } = it;
  const edit: HandEdit = ((): HandEdit => {
    switch (it.kind) {
      case 'filter': return clip ? putFilter(now, clip) : { error: 'none' };
      case 'effect': case 'sticker': return clip ? putLaid(now, it.kind, clip, span) : { error: 'none' };
      case 'text': return clip ? putText(now, clip, span) : { error: 'none' };
      case 'music': return sound ? putMusic(now, sound) : { error: 'none' };
      case 'sound': case 'recording': return sound ? putSound(now, sound, span) : { error: 'none' };
      case 'transition': return it.crossing && where.on === 'joint' ? putCrossing(now, where.n, it.crossing, ownMotion) : { error: 'none' };
      case 'captions': return { error: 'none' };
      default: return clip ? putPicture(now, clip, where, ownMotion) : { error: 'none' };
    }
  })();
  if ('error' in edit) return edit;
  const first: Op[] = [
    ...(it.canvas ? [{ op: 'stage' as const, ...it.canvas }] : []),
    ...(it.keyframes && Object.keys(it.keyframes).length ? [{ op: 'keyframes' as const, set: it.keyframes }] : []),
  ];
  return first.length ? { ...edit, ops: [...first, ...edit.ops] } : edit;
}

/** Every caption of the film in a look: the caption files that change, as they would be. */
export function captionsIn(now: FilmNow, look: Record<string, string>): { src: string; next: Vtt }[] {
  const set = captionPresetSet(look);
  return now.film.tracks.flatMap((track) => {
    const held = track.captions ? now.vttOf(track.captions.src) : null;
    return track.captions && held?.cues.length ? [{ src: track.captions.src, next: withLookOnAll(held, set) }] : [];
  });
}

/* ── what a film uses ── */

/** One thing where its clips touch: a song going round, an effect cut in two. */
function together(them: readonly Placed[]): Placed[][] {
  const out: Placed[][] = [];
  for (const one of [...them].sort((a, b) => a.e.startMs - b.e.startMs)) {
    const last = out.find((group) => pathOf(group[0]!.c) === pathOf(one.c) && Math.abs(group.at(-1)!.e.endMs - one.e.startMs) <= 100);
    if (last) last.push(one); else out.push([one]);
  }
  return out;
}

/** The transition that has one shot go out by the motion `out`, then the next come in by `into`. */
export type TurnOf = (out: string | undefined, into: string | undefined) => LibraryItem | null;
/**
 * What of the Library the film uses, and its music, in the order of the kinds and then of time. `itemOf`: the thing a
 * file is; `turnOf`: the transition two shots make, each moving in its turn.
 */
export function usesOf(now: FilmNow, itemOf: (src: string) => LibraryItem | null = () => null, turnOf: TurnOf = () => null): FilmUse[] {
  const all = (kind: FilmUse['kind'], is: (c: Clip) => boolean): FilmUse[] => together(placed(now, (c) => !c.disabled && is(c))).map((group) => {
    const from = group[0]!.e.startMs, to = group.at(-1)!.e.endMs;
    const { c } = group[0]!;
    const src = pathOf(c);
    const item = itemOf(src);
    const on = now.shots.find((shot) => shared({ from: shot.startMs, to: shot.endMs }, { from, to }) >= 0.6 && to - from <= (shot.endMs - shot.startMs) * 1.5);
    const words = kind === 'text' ? textWords(c.overrides) : null;
    return {
      key: `${kind}:${c.id}`, kind, ids: group.map((x) => x.c.id), src, from, to,
      ...(to - from >= now.lengthMs * 0.95 ? { whole: true as const } : {}), ...(on ? { n: on.n } : {}),
      ...(item ? { item } : {}), ...(words ? { words } : {}),
    };
  });
  const crossings = jointsOf(now).flatMap((joint): FilmUse[] => {
    const span = { from: joint.startMs, to: joint.endMs };
    const { out } = presetsOn(now.clip(joint.a)?.style), { in: into } = presetsOn(now.clip(joint.b)?.style);
    const turn = !joint.tr && (out || into) ? turnOf(out?.name, into?.name) : null;
    return [
      ...(turn ? [{ key: `joint:${joint.a}`, kind: 'transition' as const, ids: [], n: joint.n, from: span.from - (out?.secs ?? 0) * 1000, to: span.to + (into?.secs ?? 0) * 1000, item: turn }] : []),
      ...(joint.tr ? [{ key: `joint:${joint.a}`, kind: 'transition' as const, ids: [], n: joint.n, from: joint.tr.startMs, to: joint.tr.endMs, crossing: joint.tr.move ?? joint.tr.kind }] : []),
      ...joint.pages.map((id) => {
        const src = pathOf(now.clip(id)!);
        const item = itemOf(src);
        const e = now.model.flatMap((t) => t.clips).find((c) => c.id === id);
        return { key: `transition:${id}`, kind: 'transition' as const, ids: [id], src, n: joint.n, from: e?.startMs ?? span.from, to: e?.endMs ?? span.to, ...(item ? { item } : {}) };
      }),
    ];
  });
  const sound = (c: Clip) => kindOf(c) === 'sound' && filmAudioRoleOf(pathOf(c)) === 'sfx';
  return [
    ...all('music', isMusic), ...all('filter', isFilter), ...crossings, ...all('effect', isEffect), ...all('sticker', isSticker),
    ...all('text', isText), ...all('sound', sound),
  ];
}

/** The edit that takes one out again; a transition of the shots themselves leaves a plain cut and the film as long as it is. */
export function takeOut(now: FilmNow, use: Pick<FilmUse, 'ids' | 'kind' | 'n'>, ownMotion?: (name: string) => boolean): HandEdit {
  if (!use.ids.length) {
    const joint: Joint | undefined = jointsOf(now).find((j) => j.n === use.n);
    if (!joint) return { error: 'none' };
    const cleared = clearJoint(now, joint, ownMotion);
    return 'error' in cleared ? cleared : { ops: cleared.ops, from: joint.startMs, to: joint.endMs };
  }
  const them = placed(now, (c) => use.ids.includes(c.id));
  if (!them.length) return { error: 'none' };
  if (lockedAmong(them)) return { error: 'locked' };
  return { ops: removed(them), from: them[0]!.e.startMs, to: them.at(-1)!.e.endMs };
}
