/**
 * Speed for many clips at once, and for the whole film (GitHub #477). Two edits, as mature editors have them:
 *
 *   · Several clips selected, one speed for all (the inspector's Speed with many clips): each clip and the clips linked
 *     to it take that speed and keep the part of its source it plays, so its length changes. On the main track with the
 *     magnet (rippling) what follows on their tracks moves and the gaps between them stay as they are; elsewhere each
 *     run of clips that touch keeps its start and stays together, and a speed too slow to fit before the next clip is
 *     refused (`slowest`). With linkage what rides on the main track stays on its footage; other clips (a music bed
 *     under the selection) stay.
 *   · The whole film at a factor (`1.1` = 10% faster), as a compound clip sped up
 *     would be: every time on the film is divided by it. Each clip's start and length, so cut points and
 *     overlaps scale and linked picture and dialogue stay in sync; the speed of videos, sounds and pages times the factor
 *     (each keeps its in and out points); pictures shorter or longer; fades, the clips' own animations (Studio's
 *     keyframes included), caption cues and the film's markers too. Locked tracks stay as they are. A factor a clip's
 *     speed cannot follow (0.1× to 100×) is out of reach (retimeRange).
 *
 * Both come back as film.html's operations (plugins/film/server/ops.mjs), one write and one undo step. Pure.
 */
import { averageSpeed, carry, curveAverage, curveSlid, draftOf, draftShots, emptyPlan, findInDraft, mainTrackOf, partEndMs, planOf, retimedStyle, ridersOf, setPace, shotOf, takesSpeed, SPEED_MAX, SPEED_MIN, TOUCH_MS, vttSeconds, vttTime, type Draft, type EditClip, type EditModel, type EditPlan, type EditTrack, type SpeedCurve, type Switches, type Vtt } from '@openfilm/film/page';
import { type Op, type PropValue } from '@openfilm/film/page';
import type { FadeMs } from './clip-fade.ts';
import type { Marker } from './markers.ts';
import { writtenCurve, type SpeedPoint } from './speed-curve.ts';

const lenOf = (c: EditClip): number => c.endMs - c.startMs;
const r3 = (n: number): number => Math.round(n * 1000) / 1000;

/* ── several clips, one speed ── */

/** The clips' span on the film, first start to last end (ms), before and after the edit. */
export interface SpanChange { beforeMs: number; afterMs: number }

/**
 * One speed for clips (`ids`: those selected and the clips linked to them, videos, sounds and pages): see the top of
 * this file. Locked clips and stills are left out. `slowest` (on the hundredth, up) says how slow they can go when
 * the speed is refused; `span` is how long the clips last together, first start to last end.
 *
 * `points`: each clip's speed changes along these over its own time, `speed` their average (lib/speed-curve); footage
 * linked to it bends at the same moments of the film, a page linked to it takes the average. `whole`: the clips are the
 * pieces of one shot (lib/whole-shot), and the points go along all of it. Without `points` a curve they had goes.
 */
export function planSpeeds(
  model: EditModel,
  ids: readonly string[],
  speed: number,
  opts: { ripple: boolean; points?: readonly SpeedPoint[]; whole?: boolean } & Partial<Switches>,
): EditPlan & { slowest?: number; span?: SpanChange } {
  const { d, film, hand } = draftShots(model, ids);
  const parts = hand.map((id) => findInDraft(d, id)).filter((x): x is { track: EditTrack; clip: EditClip } => Boolean(x && !x.track.locked && takesSpeed(x.clip)));
  if (!parts.length || !(speed > 0)) return emptyPlan();
  const target = new Set(parts.map((p) => p.clip.id));
  if (!opts.ripple) {
    const slowest = slowestOf(d, target);
    if (speed < slowest - 1e-9) return { ...emptyPlan(), slowest: Math.ceil(slowest * 100) / 100 };
  }
  const beforeMs = spanOf(parts.map((p) => p.clip));
  const rides = ridersOf(film, opts.linkage, mainTrackOf(model), target);
  const paces = opts.points ? pacesAlong(parts.map((p) => shotOf(d, p.clip)), opts.points, speed, Boolean(opts.whole)) : null;
  for (const track of new Set(parts.map((p) => p.track))) {
    let shift = 0;
    let prev: { id: string; endMs: number } | null = null;
    for (const c of [...track.clips].sort((a, b) => a.startMs - b.startMs)) {
      const was = { startMs: c.startMs, endMs: c.endMs };
      if (target.has(c.id)) {
        /* held in place, a run of clips that touch keeps its start: one apart from the one before starts afresh */
        if (!opts.ripple && !(prev && target.has(prev.id) && was.startMs - prev.endMs <= TOUCH_MS)) shift = 0;
        const pace = paces?.get(c.id) ?? { speed, curve: null };
        c.startMs += shift;
        c.endMs += shift;
        setPace(d, c, pace.speed, pace.curve);
        shift = c.endMs - was.endMs;
      } else if (opts.ripple) {
        c.startMs += shift;
        c.endMs += shift;
      } else {
        shift = 0;
      }
      prev = { id: c.id, endMs: was.endMs };
    }
  }
  carry(d, rides);
  return { ...planOf(d), span: { beforeMs, afterMs: spanOf(parts.map((p) => p.clip)) } };
}

interface Pace { speed: number; curve: SpeedCurve | null }

/** What each clip plays at with the points along it: its own curve, or, linked to one that has it, that one's where its file is then. */
function pacesAlong(clips: readonly EditClip[], points: readonly SpeedPoint[], speed: number, whole: boolean): Map<string, Pace> {
  const out = new Map<string, Pace>();
  const footage = (c: EditClip) => !c.page && !c.still;
  const own = (c: EditClip, curve: SpeedCurve): Pace => {
    const sourceMs = partEndMs(c) - c.inMs;
    return { curve, speed: averageSpeed(sourceMs, sourceMs / curveAverage(curve, c.inMs / 1000, partEndMs(c) / 1000)) };
  };
  const slid = (c: EditClip, lead: EditClip, curve: SpeedCurve) => curveSlid(curve, c.inMs - lead.inMs - (c.startMs - lead.startMs) * c.speed);
  if (whole) {
    const pieces = clips.filter(footage);
    const lead = pieces[0];
    if (lead) {
      const inMs = Math.min(...pieces.map((c) => c.inMs)), toMs = Math.max(...pieces.map(partEndMs));
      const { curve } = writtenCurve(points, { startMs: 0, endMs: toMs - inMs, inMs, speed: 1, ...(lead.reverse ? { reverse: true } : {}) });
      for (const c of pieces) out.set(c.id, own(c, curve));
    }
    return out;
  }
  const linked = new Map<string, EditClip[]>();
  for (const c of clips) linked.set(c.link ?? c.id, [...linked.get(c.link ?? c.id) ?? [], c]);
  for (const group of linked.values()) {
    const lead = group.find(footage);
    if (!lead) continue;
    const bent = writtenCurve(points, lead);
    for (const c of group) out.set(c.id, c === lead ? bent : footage(c) ? own(c, slid(c, lead, bent.curve)) : { speed, curve: null });
  }
  return out;
}

/**
 * How slow clips can go without a ripple (the clips linked to them counted, as planSpeeds refuses): each run of them
 * that touch grows only into the free time after it, up to the next clip on its track. On the hundredth, up; 0 when
 * nothing stops them. What the inspector's slider shades as out of reach.
 */
export function slowestSpeeds(model: EditModel, ids: readonly string[]): number {
  const unlocked = new Set(model.filter((t) => !t.locked).flatMap((t) => t.clips.filter(takesSpeed).map((c) => c.id)));
  const { d, hand } = draftShots(model, ids.filter((id) => unlocked.has(id)));
  return Math.ceil(slowestOf(d, new Set(hand)) * 100) / 100;
}

function slowestOf(d: Draft, target: ReadonlySet<string>): number {
  let slowest = 0;
  for (const track of d.tracks) {
    if (track.locked || !track.clips.some((c) => target.has(c.id))) continue;
    const clips = [...track.clips].sort((a, b) => a.startMs - b.startMs);
    for (let i = 0; i < clips.length; i++) {
      if (!target.has(clips[i]!.id)) continue;
      /* a run: the clips in hand that touch, from i on */
      const startMs = clips[i]!.startMs;
      let sourceMs = 0;
      /* what of it is under their dissolves, before each */
      let laps = 0;
      let j = i;
      for (; j < clips.length && target.has(clips[j]!.id); j++) {
        if (j > i && clips[j]!.startMs - clips[j - 1]!.endMs > TOUCH_MS) break;
        const shot = shotOf(d, clips[j]!);
        sourceMs += lenOf(shot) * shot.speed;
        laps += lenOf(shot) - lenOf(clips[j]!);
      }
      const next = clips[j];
      if (next) slowest = Math.max(slowest, sourceMs / Math.max(1e-9, next.startMs - startMs + laps));
      i = j - 1;
    }
  }
  return slowest;
}

const spanOf = (clips: readonly EditClip[]): number => (
  clips.length ? Math.max(...clips.map((c) => c.endMs)) - Math.min(...clips.map((c) => c.startMs)) : 0
);

/* ── the whole film ── */

/** The factors the whole film can be sped up by: each clip's speed times it stays inside 0.1× to 100×. */
export function retimeRange(model: EditModel, speedable: ReadonlySet<string>): { min: number; max: number } {
  const speeds = model.filter((t) => !t.locked && !t.captions)
    .flatMap((t) => t.clips.filter((c) => speedable.has(c.id) && takesSpeed(c)).map((c) => c.speed));
  if (!speeds.length) return { min: SPEED_MIN, max: SPEED_MAX };
  /* to the thousandth, inward: a factor shown as in reach is one */
  return {
    min: Math.ceil((SPEED_MIN / Math.min(...speeds)) * 1000) / 1000,
    max: Math.floor((SPEED_MAX / Math.max(...speeds)) * 1000) / 1000,
  };
}

/**
 * How fast the film plays: the speed most of its main track plays at, by length (most of the whole film, when nothing
 * there has a speed; 1 when nothing has). Clips slower or faster than the rest keep their place beside it, so the film
 * put at another speed and back is as it was.
 */
export function filmSpeed(model: EditModel, speedable: ReadonlySet<string>): number {
  const main = mainTrackOf(model);
  const clipsOf = (tracks: readonly EditTrack[]) => tracks.filter((t) => !t.locked && !t.captions)
    .flatMap((t) => t.clips.filter((c) => speedable.has(c.id) && takesSpeed(c)));
  const onMain = clipsOf(model.filter((t) => t.index === main));
  const by = new Map<number, { speed: number; ms: number }>();
  for (const c of onMain.length ? onMain : clipsOf(model)) {
    const key = Math.round(c.speed * 100);
    const at = by.get(key) ?? { speed: c.speed, ms: 0 };
    at.ms += lenOf(c);
    by.set(key, at);
  }
  /* two as long as each other: the first of them, whatever a rounded length says */
  let most: { speed: number; ms: number } | null = null;
  for (const one of by.values()) if (!most || one.ms > most.ms * 1.001) most = one;
  return most?.speed ?? 1;
}

/** How long the film is `factor` times as fast (ms): what is on locked tracks stays, as planRetime leaves it. */
export function retimedLength(model: EditModel, factor: number): number {
  return Math.max(0, ...model.filter((t) => !t.captions).flatMap((t) => t.clips.map((c) => (t.locked ? c.endMs : c.endMs / factor))));
}

/**
 * A clip's speed times `factor`, written with as few decimals as keep its length on the film within a quarter of a
 * millisecond of the exact one (`1 × 1.1` is `1.1`, `1.3333 × 1.1` is `1.4666`): cuts stay where the factor puts them.
 */
export function retimedSpeed(speed: number, factor: number, sourceMs: number): number {
  const exact = speed * factor;
  const fit = (s: number) => Math.min(SPEED_MAX, Math.max(SPEED_MIN, s));
  for (let places = 2; places <= 9; places++) {
    const s = Math.round(exact * 10 ** places) / 10 ** places;
    if (s > 0 && Math.abs(sourceMs / s - sourceMs / exact) < 0.25) return fit(s);
  }
  return fit(exact);
}

/** What the whole film's retime reads of each clip besides its place: whether it has a speed, its fades, its style. */
export interface RetimeFacts {
  /** The clips that take a speed (videos and sounds that play a part of their source, and pages). */
  speedable: ReadonlySet<string>;
  /** Fades by clip id, ms. */
  fades?: ReadonlyMap<string, FadeMs>;
  /** A clip's own style (film.html `style`), for its animations. */
  styleOf?: (id: string) => string | undefined;
}

/**
 * The whole film `factor` times as fast (see the top of this file): film.html's operations, and how long the film
 * is after them (ms, caption tracks not counted, as the film's length never counts them). Caption tracks are not
 * edited here: their files are retimed by retimeVtt.
 */
export function planRetime(model: EditModel, factor: number, facts: RetimeFacts): EditPlan & { lengthMs: number } {
  const tracks = model.filter((t) => !t.captions);
  if (!(factor > 0) || factor === 1) return { ...emptyPlan(), lengthMs: Math.max(0, ...tracks.flatMap((t) => t.clips.map((c) => c.endMs))) };
  const d = draftOf(tracks);
  const moved: EditClip[] = [];
  for (const track of d.tracks) {
    if (track.locked) continue;
    for (const c of track.clips) {
      const startMs = c.startMs / factor;
      if (facts.speedable.has(c.id) && takesSpeed(c)) {
        /* its in and out points stay: its length follows from its new speed */
        const sourceMs = lenOf(c) * c.speed;
        const speed = retimedSpeed(c.speed, factor, sourceMs);
        c.endMs = startMs + sourceMs / speed;
        c.speed = speed;
      } else {
        c.endMs /= factor;
      }
      c.startMs = startMs;
      moved.push(c);
    }
  }
  const plan = planOf(d);
  /* what the clips hold in their own seconds: fades, and their animations' durations and delays */
  const edits: { clip: string; prop: string; value: PropValue }[] = [];
  for (const c of moved) {
    const fade = facts.fades?.get(c.id);
    if (fade && (fade[0] > 0 || fade[1] > 0)) edits.push({ clip: c.id, prop: 'fade', value: [r3(fade[0] / factor / 1000), r3(fade[1] / factor / 1000)] });
    const style = facts.styleOf?.(c.id);
    const next = style ? retimedStyle(style, factor) : null;
    if (next != null) edits.push({ clip: c.id, prop: 'style', value: next || null });
  }
  const ops: Op[] = edits.length ? [...plan.ops, { op: 'props', edits } as Op] : plan.ops;
  return { ...plan, ops, lengthMs: Math.max(0, ...d.tracks.flatMap((t) => t.clips.map((c) => c.endMs))) };
}

/** A caption track's cues on the film retimed: their times and their words' timestamps divided by `factor`. */
export function retimeVtt(vtt: Vtt, factor: number): Vtt {
  return {
    ...vtt,
    cues: vtt.cues.map((c) => ({
      ...c,
      start: r3(c.start / factor),
      end: r3(c.end / factor),
      text: c.text.replace(/<(\d[\d:.]*)>/g, (all, at: string) => {
        const s = vttSeconds(at);
        return Number.isFinite(s) ? `<${vttTime(s / factor)}>` : all;
      }),
    })),
  };
}

/** The film's markers retimed (film seconds divided by `factor`); a marker on a clip is on its footage and stays. */
export function retimeMarkers(markers: readonly Marker[], factor: number): Marker[] {
  return markers.map((m) => (m.clip ? m : { ...m, t: r3(m.t / factor) }));
}
