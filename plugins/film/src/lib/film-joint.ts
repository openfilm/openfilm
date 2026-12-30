/**
 * Where two shots meet, and what crosses it: a dissolve, a dip, a move of both shots, a page of the Library laid over
 * the cut, or nothing. One is put on (`crossJoint`) in place of whatever was there, or taken off (`clearJoint`), and
 * the film stays as long as it was: while two shots overlap, the outgoing one runs on under the incoming one (its file
 * has more; a still or a page holds), so no shot after the cut moves against the voice and the captions. Only when the
 * outgoing shot has nothing more to show does the incoming one begin that much earlier, and only when that one has
 * nothing more either does what follows close up, as the timeline's own transitions do (lib/transitions).
 *
 * `addedTransition` and `removedTransition` are a transition's edit whole, for the timeline too: what its plan moves
 * and fades, the two shots' ways in and out in the same write, and the @keyframes a move plays.
 *
 * Pure: no React, no DOM, so `node --test` runs it.
 */
import { withPreset } from '../../lib/clip-motion.mjs';
import { isPage } from '../../lib/film-doc.mjs';
import { headStyle, joinedStyle, presetsOn, restStyle, withCutMove, type Preset } from './clip-presets.ts';
import { filmLibraryPath } from './film.ts';
import { filmAfter, type FilmNow } from './film-now.ts';
import type { Clip, Op, PropEdit } from './records.ts';
import { snapToFrame } from './timecode.ts';
import { endLater, isWhitePage, linkedIds, roomPastEnd, WHITE_SRC, withEdges, type EditClip, type EditModel, type EditTrack } from './timeline-edit.ts';
import { findTransitions, planRemoveTransition, planTransition, type CutPreset, type CutRef, type FactsOf, type FilmTransition, type TransitionPlan } from './transitions.ts';

type Planned = Exclude<TransitionPlan, { error: unknown }>;
type StyleOf = (clip: string) => string;
const secs = (ms: number) => Math.round(ms) / 1000;
/** Times are kept to the millisecond, each rounded alone. */
const EPS = 1.5;
/** A shorter overlap is not seen. */
const LEAST = 80;
/** What is left of an incoming shot once its head is over the cut. */
const REST = 40;

/* ── a transition's edit whole ── */

const restyled = (styles: { clip: string; prop: string; value: string | null }[]): Op[] => (styles.length ? [{ op: 'props', edits: styles }] : []);
function restyler(styleOf: StyleOf) {
  const styles: { clip: string; prop: string; value: string | null }[] = [];
  return { styles, put: (id: string, value: string, was = styleOf(id)) => { if (value !== was) styles.push({ clip: id, prop: 'style', value: value || null }); } };
}
/** One half of a move at a clip's edge, as long as the shots overlap; none: the half there is taken off. */
export const cutHalf = (style: string, edge: 'in' | 'out', move: { name: string; ease: string } | undefined, lapMs: number | undefined): string => (
  withCutMove(style, edge, move && lapMs ? { name: move.name, secs: lapMs / 1000, ease: move.ease } : null)
);

/**
 * A transition put on, as planned (planTransition): a shot cut for it on one track keeps its way in on its head and its
 * ways out on its rest, and a move's two halves are put on, made as long as the overlap (or the last ones taken off).
 */
export function addedTransition(plan: Planned, cut: CutRef, move: { in: CutPreset; out?: CutPreset | undefined } | undefined, styleOf: StyleOf): Op[] {
  const { styles, put } = restyler(styleOf);
  const cutFor = new Set((plan.pieces ?? []).map((p) => p.head));
  /* Strip the entrance before the split assigns the rest its own keyframes and duration. */
  const ops = plan.ops.map((op) => {
    if (op.op !== 'split' || !('right' in op) || !cutFor.has(op.clip)) return op;
    const was = styleOf(op.clip), style = restStyle(was);
    return style === was ? op : { ...op, right: { ...op.right, style: style || null } };
  });
  const out = plan.replaced?.a ?? cut.a;
  const into = plan.replaced?.b ?? cut.b;
  if (out) put(out, cutHalf(styleOf(out), 'out', move?.out, plan.lapMs));
  if (into) put(into, cutHalf(cutFor.has(into) ? headStyle(styleOf(into)) : styleOf(into), 'in', move?.in, plan.lapMs));
  for (const id of cutFor) if (id !== into) put(id, headStyle(styleOf(id)));
  const keyframes: Op[] = move ? [{ op: 'keyframes', set: Object.fromEntries([move.in, move.out].flatMap((p) => (p ? [[p.name, p.body]] : []))) }] : [];
  return [...ops, ...keyframes, ...restyled(styles)];
}

/** A transition taken off, as planned (planRemoveTransition): a shot cut for it whole again, a move's halves gone. */
export function removedTransition(plan: Planned, tr: FilmTransition, styleOf: StyleOf): Op[] {
  const { styles, put } = restyler(styleOf);
  put(tr.a, withCutMove(styleOf(tr.a), 'out', null));
  put(tr.b, tr.rest ? joinedStyle(styleOf(tr.b), styleOf(tr.rest), tr.b, tr.rest) : withCutMove(styleOf(tr.b), 'in', null));
  return [...plan.ops, ...restyled(styles)];
}

/* ── the joints of a film ── */

export interface Joint {
  /** It is between the n-th shot and the next. */
  n: number;
  /** The outgoing shot, and the incoming one (cut for a transition on one track: its head). */
  a: string;
  b: string;
  /** From where the incoming shot is seen to where the outgoing one is gone: the same moment for a plain cut. */
  startMs: number;
  endMs: number;
  /** What the two shots themselves do there. */
  tr: FilmTransition | null;
  /** The Library's pages laid over it. */
  pages: readonly string[];
}

/** A page of the Library made for a cut, its middle on it (the Community's, or OpenFilm's own of before). */
export const isCutPage = (src: string | undefined): boolean => {
  const path = filmLibraryPath(src);
  return path !== null && /^saved\/openfilm\/(?:transitions-|community-v\d+-transition-)/.test(path) && !isWhitePage(path);
};

const pageClips = (now: FilmNow) => now.model.flatMap((t) => t.clips.filter((c) => isCutPage(now.clip(c.id)?.src)));

/** Every place two shots meet, in order. Shots with nothing between them for a while do not. */
export function jointsOf(now: FilmNow): Joint[] {
  const found = findTransitions(now.model, now.facts);
  const pages = pageClips(now);
  return now.shots.slice(0, -1).flatMap((a, i) => {
    const b = now.shots[i + 1]!;
    if (b.startMs > a.endMs + EPS) return [];
    const tr = found.find((x) => x.a === a.id && (x.b === b.id || x.rest === b.id)) ?? null;
    const startMs = Math.min(a.endMs, tr?.rest ? tr.startMs : b.startMs);
    const middle = (startMs + a.endMs) / 2;
    return [{
      n: a.n, a: a.id, b: tr?.rest ? tr.b : b.id, startMs, endMs: a.endMs, tr,
      pages: pages.filter((p) => p.startMs <= middle + EPS && p.endMs >= middle - EPS && Math.abs((p.startMs + p.endMs) / 2 - middle) <= (p.endMs - p.startMs) * 0.35).map((p) => p.id),
    }];
  });
}

/** The joint nearest a moment. */
export function jointAt(joints: readonly Joint[], atMs: number): Joint | null {
  const off = (j: Joint) => Math.max(0, j.startMs - atMs, atMs - j.endMs);
  return joints.reduce<Joint | null>((best, j) => (!best || off(j) < off(best) ? j : best), null);
}

/* ── putting on and taking off ── */

/** What can cross a joint. */
export type Crossing =
  | { kind: 'dissolve' | 'dip-black' | 'dip-white'; ms: number }
  /** both shots moving at once, the incoming one over the outgoing one */
  | { kind: 'move'; in: CutPreset; out?: CutPreset | undefined }
  /** the outgoing shot going out by one motion, then the incoming one coming in by another */
  | { kind: 'turn'; in?: Preset | undefined; out?: Preset | undefined }
  /** a page over the cut, its middle on it */
  | { kind: 'page'; clip: Partial<Clip> & { src: string }; ms: number; keyframes?: Record<string, string> | undefined };
export type JointError = 'locked' | 'short' | 'none';
export type JointEdit = { ops: Op[]; startMs: number; endMs: number } | { error: JointError };

/** An edit made in steps, each planned on what the one before leaves. */
function steps(now: FilmNow) {
  const ops: Op[] = [];
  let at = now;
  return {
    ops, get now() { return at; },
    take(more: readonly Op[]): boolean {
      const next = filmAfter(at, more);
      if (!next) return false;
      ops.push(...more);
      at = next;
      return true;
    },
  };
}

const inModel = (model: EditModel, id: string): { clip: EditClip; track: EditTrack } | null => {
  for (const track of model) { const clip = track.clips.find((c) => c.id === id); if (clip) return { clip, track }; }
  return null;
};
/** A clip and those linked to it that share its edge there: a picture and the sound taken off it. */
function going(model: EditModel, id: string, edge: 'startMs' | 'endMs'): { clip: EditClip; track: EditTrack }[] {
  const self = inModel(model, id);
  if (!self) return [];
  return [self, ...linkedIds(model, [id]).flatMap((other) => {
    const x = other === id ? null : inModel(model, other);
    return x && Math.abs(x.clip[edge] - self.clip[edge]) <= EPS ? [x] : [];
  })];
}
const lengthOf = (c: EditClip) => c.endMs - c.startMs;

/** How much longer a clip can show, ms: what its file has past its end (played backwards, before its start); a still and a page hold. */
function roomAfter(now: FilmNow, c: EditClip): number {
  if (c.still || isPage(now.clip(c.id)?.src ?? '')) return Infinity;
  return roomPastEnd(c);
}

/**
 * The model with the outgoing shot `byMs` longer and the incoming one that much later: planned on it, an overlap put on
 * (or taken off, `byMs` below 0) leaves the incoming shot and all that follows where they are.
 */
function held(now: FilmNow, joint: Joint, byMs: number): { model: EditTrack[]; facts: FactsOf; ops: Op[] } {
  const out = new Set(going(now.model, joint.a, 'endMs').filter(({ clip }) => clip.id === joint.a || roomAfter(now, clip) >= byMs - EPS).map(({ clip }) => clip.id));
  const heads = going(now.model, joint.b, 'startMs').map(({ clip }) => clip);
  const into = new Set(heads.map((c) => c.id));
  /* the rests of a shot cut for a transition on one track, and of the sounds cut with it */
  for (const t of now.model) for (const c of t.clips) if (heads.some((h) => h.id !== c.id && h.link && h.link === c.link && Math.abs(h.endMs - c.startMs) <= EPS && now.clip(h.id)?.src === now.clip(c.id)?.src)) into.add(c.id);
  const edits: PropEdit[] = [];
  const model = now.model.map((t) => ({ ...t, clips: t.clips.map((c) => {
    if (out.has(c.id)) { const later = endLater(c, byMs); edits.push(...later.edits); return later.clip; }
    if (into.has(c.id)) { edits.push({ clip: c.id, prop: 'at', value: secs(c.startMs + byMs) }); return { ...c, startMs: c.startMs + byMs, endMs: c.endMs + byMs }; }
    return c;
  }) }));
  return { model, facts: now.facts, ops: [{ op: 'props', edits }] };
}

const styleIn = (now: FilmNow): StyleOf => (id) => now.clip(id)?.style ?? '';
const fadeEdit = (now: FilmNow, id: string, edge: 'in' | 'out', ms: number): PropEdit => {
  const [was, out] = now.facts(id)?.fade ?? [0, 0];
  return { clip: id, prop: 'fade', value: edge === 'in' ? [secs(ms), secs(out)] : [secs(was), secs(ms)] };
};

/**
 * What crosses a joint taken off, the outgoing shot ending where the incoming one begins, everything else where it is.
 * `ownMotion`: whether a clip's way in or out is a transition's of the Library's (one put on the clip itself stays).
 */
export function clearJoint(now: FilmNow, joint: Joint, ownMotion: (name: string) => boolean = () => false): { ops: Op[]; now: FilmNow } | { error: JointError } {
  if ([joint.a, joint.b, ...joint.pages].some((id) => inModel(now.model, id)?.track.locked)) return { error: 'locked' };
  const edit = steps(now);
  if (joint.pages.length && !edit.take(joint.pages.map((clip) => ({ op: 'remove', clip })))) return { error: 'none' };
  const { tr } = joint;
  const lap = joint.endMs - joint.startMs;
  if (tr && (tr.rest || tr.kind === 'dip-black' || tr.kind === 'dip-white')) {
    const base = tr.rest ? held(edit.now, joint, -lap) : { model: edit.now.model, facts: edit.now.facts, ops: [] };
    const there = findTransitions(base.model, base.facts).find((x) => x.a === tr.a && x.b === tr.b);
    const plan = there ? planRemoveTransition(base.model, base.facts, there, { ripple: false, linked: true }) : { error: 'none' as const };
    if ('error' in plan) return plan;
    if (!edit.take([...base.ops, ...removedTransition(plan, there!, styleIn(edit.now))])) return { error: 'none' };
  } else if (lap > EPS) {
    /* the incoming shot on a track of its own, over the outgoing one's end: that one ends where it begins */
    const edits: PropEdit[] = [
      ...going(edit.now.model, joint.a, 'endMs').flatMap(({ clip }) => [...endLater(clip, -lap).edits, ...((edit.now.facts(clip.id)?.fade[1] ?? 0) > 0 ? [fadeEdit(edit.now, clip.id, 'out', 0)] : [])]),
      ...going(edit.now.model, joint.b, 'startMs').flatMap(({ clip }) => ((edit.now.facts(clip.id)?.fade[0] ?? 0) > 0 ? [fadeEdit(edit.now, clip.id, 'in', 0)] : [])),
    ];
    const { styles, put } = restyler(styleIn(edit.now));
    put(joint.a, withCutMove(styleIn(edit.now)(joint.a), 'out', null));
    put(joint.b, withCutMove(styleIn(edit.now)(joint.b), 'in', null));
    if (!edit.take([{ op: 'props', edits: [...edits, ...styles] }])) return { error: 'none' };
  }
  const { styles, put } = restyler(styleIn(edit.now));
  for (const [id, slot] of [[joint.a, 'out'], [joint.b, 'in']] as const) {
    const style = styleIn(edit.now)(id);
    const on = presetsOn(style)[slot];
    if (on && ownMotion(on.name)) put(id, withPreset(style, slot, null));
  }
  if (styles.length && !edit.take(restyled(styles))) return { error: 'none' };
  return { ops: edit.ops, now: edit.now };
}

/**
 * `what` put on a joint in place of what was there. Where it is seen (`startMs`, `endMs`) is said with the edit.
 */
export function crossJoint(before: FilmNow, joint: Joint, what: Crossing, ownMotion?: (name: string) => boolean): JointEdit {
  const cleared = clearJoint(before, joint, ownMotion);
  if ('error' in cleared) return cleared;
  const edit = steps(cleared.now);
  const { now } = cleared;
  const a = inModel(now.model, joint.a), b = inModel(now.model, joint.b);
  if (!a || !b) return { error: 'none' };
  const cut: CutRef = { a: joint.a, b: joint.b };
  const cutMs = b.clip.startMs;
  const styleOf = styleIn(now);
  const done = (startMs: number, endMs: number): JointEdit => ({ ops: [...cleared.ops, ...edit.ops], startMs, endMs });

  if (what.kind === 'page') {
    const from = Math.max(0, cutMs - what.ms / 2), to = from + what.ms;
    const over = Math.min(a.track.index, b.track.index);
    /* on the track of such pages over them with room there, else on one of its own right above the two shots */
    const kept = now.model.find((t) => t.index < over && !t.locked && !t.captions && t.clips.length > 0
      && t.clips.every((c) => isCutPage(now.clip(c.id)?.src) && (c.endMs <= from + 1 || c.startMs >= to - 1)));
    const ops: Op[] = [
      ...(what.keyframes && Object.keys(what.keyframes).length ? [{ op: 'keyframes' as const, set: what.keyframes }] : []),
      { op: 'insert', clip: { ...what.clip, time: what.clip.time ?? [0, secs(what.ms)] }, at: secs(from), track: kept ? kept.index : { insert: over } },
    ];
    return edit.take(ops) ? done(from, to) : { error: 'none' };
  }
  if (what.kind === 'turn') {
    const { styles, put } = restyler(styleOf);
    if (what.out) put(joint.a, withPreset(styleOf(joint.a), 'out', what.out));
    if (what.in) put(joint.b, withPreset(styleOf(joint.b), 'in', what.in));
    const set = Object.fromEntries([what.in, what.out].flatMap((p) => (p ? [[p.name, p.body]] : [])));
    if (!edit.take([{ op: 'keyframes', set }, ...restyled(styles)])) return { error: 'none' };
    return done(cutMs - Math.min((what.out?.secs ?? 0) * 1000, lengthOf(a.clip)), cutMs + Math.min((what.in?.secs ?? 0) * 1000, lengthOf(b.clip)));
  }
  if (what.kind === 'dip-black' || what.kind === 'dip-white') {
    const plan = planTransition(now.model, now.facts, what.kind, cut, snapToFrame(what.ms), { ripple: false, linked: true, whiteSrc: WHITE_SRC });
    if ('error' in plan) return plan;
    const half = Math.min(what.ms / 2, lengthOf(a.clip), lengthOf(b.clip));
    return edit.take(addedTransition(plan, cut, undefined, styleOf)) ? done(cutMs - half, cutMs + half) : { error: 'none' };
  }

  /* the two shots over each other */
  const move = what.kind === 'move' ? { in: what.in, out: what.out } : undefined;
  const most = Math.min(lengthOf(a.clip), ...going(now.model, joint.b, 'startMs').map(({ clip }) => lengthOf(clip) - REST));
  const want = Math.min(snapToFrame(what.kind === 'move' ? what.in.secs * 1000 : what.ms), most);
  if (want < LEAST) return { error: 'short' };
  const room = roomAfter(now, a.clip);
  const lap = room >= want - EPS ? want : room >= Math.max(200, want / 2) ? Math.floor(room) : want;

  if (a.track.index === b.track.index) {
    const runsOn = room >= lap - EPS;
    const base = runsOn ? held(now, { ...joint, startMs: cutMs, endMs: cutMs, tr: null }, lap) : { model: now.model, facts: now.facts, ops: [] };
    /* the outgoing shot has no more: the incoming one begins earlier, and goes on for as much longer at its end if its
       file has it; else what follows closes up */
    const longer = !runsOn && roomAfter(now, b.clip) >= lap - EPS;
    const plan = planTransition(base.model, base.facts, what.kind, cut, lap, { ripple: !runsOn && !longer, linked: true, whiteSrc: WHITE_SRC });
    if ('error' in plan) return plan;
    const later = longer ? (plan.pieces ?? []).flatMap((p): PropEdit[] => {
      const c = inModel(now.model, p.head)?.clip;
      /* the rest is what the head leaves of it */
      return c && roomAfter(now, c) >= lap - EPS ? endLater(withEdges(c, c.startMs + lap, c.endMs), c.still ? 0 : lap).edits.map((e) => ({ ...e, clip: p.rest })) : [];
    }) : [];
    if (!edit.take([...base.ops, ...addedTransition(plan, cut, move, styleOf), ...(later.length ? [{ op: 'props' as const, edits: later }] : [])])) return { error: 'none' };
    return runsOn ? done(cutMs, cutMs + lap) : done(cutMs - lap, cutMs);
  }

  /* each on a track of its own: the incoming one over the outgoing one (opened a track above it when it lies under) */
  const over = b.track.index < a.track.index;
  const starts = room >= lap - EPS ? cutMs : cutMs - lap;
  const edits: PropEdit[] = [];
  for (const { clip } of going(now.model, joint.a, 'endMs')) {
    if (starts === cutMs && roomAfter(now, clip) >= lap - EPS) edits.push(...endLater(clip, lap).edits);
    if (!now.facts(clip.id)?.picture) edits.push(fadeEdit(now, clip.id, 'out', lap));
  }
  for (const { clip } of going(now.model, joint.b, 'startMs')) {
    if (starts !== cutMs) {
      edits.push({ clip: clip.id, prop: 'at', value: secs(clip.startMs - lap) });
      if (roomAfter(now, clip) >= lap - EPS) edits.push(...endLater(clip, lap).edits);
    }
    if (!move || !now.facts(clip.id)?.picture) edits.push(fadeEdit(now, clip.id, 'in', lap));
  }
  const { styles, put } = restyler(styleOf);
  put(joint.a, cutHalf(styleOf(joint.a), 'out', move?.out, lap));
  put(joint.b, cutHalf(styleOf(joint.b), 'in', move?.in, lap));
  const ops: Op[] = [
    ...(over ? [] : [{ op: 'move' as const, clip: joint.b, at: secs(b.clip.startMs), newTrack: a.track.index }]),
    ...(move ? [{ op: 'keyframes' as const, set: Object.fromEntries([move.in, move.out].flatMap((p) => (p ? [[p.name, p.body]] : []))) }] : []),
    { op: 'props', edits: [...edits, ...styles] },
  ];
  return edit.take(ops) ? done(starts, starts + lap) : { error: 'none' };
}

