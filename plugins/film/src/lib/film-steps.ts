/**
 * What a person changes of a film where it is only played (Chat's player: a thing of the Library put in, taken out), one
 * step each, taken back and made again. The film's clips and the cues of its caption tracks are one step. A step is
 * undone by clip id (lib/undo), so what an agent wrote meanwhile stays.
 *
 * Plain TypeScript: what reads and writes is a `StepsHost`, so `node --test` runs it.
 */
import { cueEditOf } from './caption-blocks.ts';
import type { Vtt } from './caption-edits.ts';
import type { Film, Op } from './records.ts';
import { inverse, type OutsideStep } from './undo.ts';

export interface StepsHost {
  /** the film as it was read last, and its revision; null: not read */
  film: () => { value: Film; rev: string } | null;
  /** Write an edit made against `rev` (null: whichever is there); rejects with why it could not be. */
  write: (ops: Op[], rev: string | null) => Promise<{ value: Film; rev: string }>;
  /** the film as it is written now */
  took: (value: Film, rev: string) => void;
  cuesOf: (src: string) => Vtt | null;
  /** Write caption tracks: the way back and on again, null when nothing was new, or why one could not be. */
  writeCues: (files: readonly { src: string; next: Vtt }[]) => Promise<OutsideStep | string | null>;
}

interface Step { undo: Op[]; redo: Op[]; outside: OutsideStep | null }
const KEPT = 50;

const reason = (error: unknown) => (error instanceof Error ? error.message : String(error));

export function filmSteps(host: StepsHost) {
  let done: Step[] = [];
  let undone: Step[] = [];
  /* one after another: each is made on the film the one before left */
  let last: Promise<unknown> = Promise.resolve();
  const inTurn = <T>(task: () => Promise<T>): Promise<T> => {
    const run = last.then(task);
    last = run.catch(() => {});
    return run;
  };

  async function take(step: Step, kind: 'undo' | 'redo'): Promise<string | null> {
    const ops = step[kind];
    const why = await step.outside?.[kind]();
    if (why) return why;
    if (!ops.length) return null;
    try {
      const { value, rev } = await host.write(ops, null);
      host.took(value, rev);
      return null;
    } catch (error) {
      await step.outside?.[kind === 'undo' ? 'redo' : 'undo']();
      return reason(error);
    }
  }

  return {
    /** Whether there is one to take back, or to make again. */
    can: (kind: 'undo' | 'redo'): boolean => (kind === 'undo' ? done : undone).length > 0,
    /** The step `undo` would take back, to be told from another. */
    last: (): unknown => done.at(-1) ?? null,
    /** Make a step: null, or why it could not be made (nothing is changed then; `not-now`: the film is not read yet, or its captions cannot take that). `cues`: captions it changes itself. */
    edit: (ops: Op[], cues: readonly { src: string; next: Vtt }[] = []): Promise<string | null> => inTurn(async () => {
      const now = host.film();
      if (!now) return 'not-now';
      let files = cues, clips = ops;
      if (ops.length && !cues.length && now.value.tracks.some((track) => track.captions)) {
        const split = cueEditOf(now.value, ops, host.cuesOf);
        if (!split) return 'not-now';
        ({ files, ops: clips } = split);
      }
      const outside = files.length ? await host.writeCues(files) : null;
      if (typeof outside === 'string') return outside;
      let undo: Op[] = [];
      if (clips.length) {
        try {
          const { value, rev } = await host.write(clips, now.rev);
          undo = inverse(now.value, value, clips);
          host.took(value, rev);
        } catch (error) {
          await outside?.undo();
          return reason(error);
        }
      }
      if (clips.length || outside) { done = [...done.slice(1 - KEPT), { undo, redo: clips, outside }]; undone = []; }
      return null;
    }),
    /** Take the last step back: false when there is none, else null or why it could not be (it is no step any more). */
    undo: (): Promise<string | null | false> => inTurn(async () => {
      const step = done.at(-1);
      if (!step) return false;
      done = done.slice(0, -1);
      const why = await take(step, 'undo');
      if (!why) undone = [...undone, step];
      return why;
    }),
    redo: (): Promise<string | null | false> => inTurn(async () => {
      const step = undone.at(-1);
      if (!step) return false;
      undone = undone.slice(0, -1);
      const why = await take(step, 'redo');
      if (!why) done = [...done, step];
      return why;
    }),
  };
}
export type FilmSteps = ReturnType<typeof filmSteps>;
