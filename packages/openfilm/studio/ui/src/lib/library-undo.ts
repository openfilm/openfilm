/**
 * What the Library says it did, and the way back from it. Every change made there (put into a film, moved, thrown away,
 * starred by the dozen) is said in a line above the foot of the page, with Undo in it, and is a step ⌘Z goes back
 * through, the last one first: nobody has to be careful to try something.
 */
import * as React from 'react';

export interface Said {
  id: number;
  text: string;
  error?: boolean;
  /** the way back, while it is the last step; none: nothing changed */
  undo?: (() => Promise<unknown> | unknown) | undefined;
  /** one more thing to do about it (open the film it went into) */
  also?: { label: string; run: () => void } | undefined;
  /** it is still being done: said until it is taken away or something else is said */
  busy?: boolean;
}

const STEPS = 50;
/** How long a line stays: longer when there is something to press in it. */
const STAYS = 4000;
const STAYS_WITH = 7000;

let said: Said | null = null;
let steps: Said[] = [];
let count = 0;
let timer: ReturnType<typeof setTimeout> | undefined;
const listeners = new Set<() => void>();
const show = (next: Said | null) => {
  said = next;
  clearTimeout(timer);
  if (next && !next.busy) timer = setTimeout(() => show(null), next.undo || next.also ? STAYS_WITH : STAYS);
  for (const fn of listeners) fn();
};

/** Say what was done; with `undo` it is a step to go back from. Answers what takes that step away again, once there is no way back (what is `busy`: once it is done). */
export function say(text: string, more: Omit<Said, 'id' | 'text'> = {}): () => void {
  /* how far something is, said again and again: the same line, which goes on standing */
  const next: Said = { id: more.busy && said?.busy ? said.id : ++count, text, ...more };
  if (next.undo) steps = [...steps, next].slice(-STEPS);
  show(next);
  return () => { steps = steps.filter((one) => one !== next); if (said === next && (next.undo || next.busy)) show(null); };
}
export const sayError = (text: string): void => { say(text, { error: true }); };
export const quiet = (): void => show(null);
/** Whether the line there now has a way back. */
export const canUndoSaid = (): boolean => Boolean(said?.undo);

/** The last step taken back. False: there is none. */
export async function undoLast(words: { undone: string; failed: string }): Promise<boolean> {
  const last = steps.at(-1);
  if (!last?.undo) return false;
  steps = steps.slice(0, -1);
  try { await last.undo(); say(words.undone); } catch { sayError(words.failed); }
  return true;
}
/** Nothing to go back to (the Library was closed for another person's, a test). */
export const forgetSteps = (): void => { steps = []; show(null); };

export const useSaid = (): Said | null => React.useSyncExternalStore((fn) => { listeners.add(fn); return () => { listeners.delete(fn); }; }, () => said, () => null);
