/**
 * A transition's edit: its plan on the timeline (lib/transitions of the film), and with it, in the same write, the
 * clips' ways in and out (lib/film-joint of the film, as the Library's own are put on).
 *
 * Pure: made on the film as it is read (TransitionState), so the same transition can be put on every cut of a track, each on
 * what the one before left, in one write and one undo step (transitionEverywhere).
 */
import {
  addedTransition, applyOps, cutHalf, cutMovesOn, findTransitions, pictureCuts, planRemoveTransition, planResizeTransition, planTransition, removedTransition,
  type EditModel, type FactsOf, type FilmTransition, type Op, type TransitionAsk, type TransitionOpts, type TransitionPlan,
} from '@openfilm/film/page';

/** The timeline a transition is planned on, and what film.html says of its clips. */
export interface TransitionState {
  model: EditModel;
  facts: FactsOf;
  styleOf: (clip: string) => string;
}

export type TransitionRefusal = 'locked' | 'none' | 'short';

/** What `ask` writes, or why it cannot be. `durationMs` of one put on: on the frame grid already. */
export function transitionOps(state: TransitionState, ask: TransitionAsk, durationMs: number, opts: TransitionOpts): { ops: Op[] } | { error: TransitionRefusal } {
  const { model, facts, styleOf } = state;
  const tr = ask.kind === 'add' ? null : findTransitions(model, facts).find((x) => x.key === ask.key);
  if (ask.kind !== 'add' && !tr) return { error: 'none' };
  const plan: TransitionPlan = ask.kind === 'add' ? planTransition(model, facts, ask.type, ask.cut, durationMs, opts)
    : ask.kind === 'remove' ? planRemoveTransition(model, facts, tr!, opts) : planResizeTransition(model, facts, tr!, ask.durationMs, opts);
  if ('error' in plan) return { error: plan.error };
  if (ask.kind === 'add') return { ops: addedTransition(plan, ask.cut, ask.move, styleOf) };
  if (ask.kind === 'remove') return { ops: removedTransition(plan, tr!, styleOf) };
  if (tr!.kind !== 'move') return { ops: plan.ops };
  const edits = ([['out', tr!.a], ['in', tr!.b]] as const).flatMap(([edge, clip]) => {
    const was = styleOf(clip), value = cutHalf(was, edge, cutMovesOn(was)[edge], plan.lapMs);
    return value === was ? [] : [{ clip, prop: 'style', value: value || null }];
  });
  return { ops: [...plan.ops, ...(edits.length ? [{ op: 'props', edits } as Op] : [])] };
}

/**
 * The transition `tr` put on every cut between two pictures of its track, as long as it is (a shorter shot: as long as
 * it has room for): one write, each cut planned on the film the ones before it left (`read`). `put`: how many cuts got
 * it, the ones that had it already among them; `refused`: how many could not (too short, a locked track in the way).
 */
export function transitionEverywhere<Film>(film: Film, read: (film: Film) => TransitionState, tr: FilmTransition, ask: Extract<TransitionAsk, { kind: 'add' }>, durationMs: number, optsOf: (state: TransitionState, clip: string) => TransitionOpts): { ops: Op[]; put: number; refused: number } {
  let now = structuredClone(film);
  let state = read(now);
  const ops: Op[] = [];
  let put = 0, refused = 0;
  /* the track is known by its first clip: that one comes in over no other, so it stays on it whatever opens above */
  const first = state.model.find((t) => t.clips.some((c) => c.id === tr.a))?.clips[0]?.id;
  const cuts = () => {
    const track = state.model.find((t) => t.clips.some((c) => c.id === first))?.index;
    return pictureCuts(state.model, state.facts).filter((c) => c.track === track);
  };
  for (let i = 0; ; i++) {
    const cut = cuts()[i];
    if (!cut) break;
    if (cut.a === tr.a && (cut.b === tr.b || cut.b === tr.rest)) { put++; continue; }
    const one = transitionOps(state, { ...ask, cut: { a: cut.a, b: cut.b } }, durationMs, optsOf(state, cut.a));
    if ('error' in one) { refused++; continue; }
    put++;
    if (!one.ops.length) continue;
    ops.push(...one.ops);
    now = applyOps(now as never, structuredClone(one.ops) as never) as Film;
    state = read(now);
  }
  return { ops, put, refused };
}
