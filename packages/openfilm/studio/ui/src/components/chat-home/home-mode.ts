/**
 * Which of the two Chat's home shows: the place to write, or the canvas's cards. Kept apart from the page's own state, so
 * that going from one to the other draws the switch and the stage again and nothing else: the page under them (the
 * activities, the tools, every film) used to be drawn again within the switch's own movement, which stood still for it.
 */
import * as React from 'react';

export const MODES = ['chat', 'canvas'] as const;
export type Mode = typeof MODES[number];

export interface HomeMode { get: () => Mode; set: (mode: Mode) => void; subscribe: (on: () => void) => () => void }

export function createHomeMode(): HomeMode {
  let now: Mode = 'chat';
  const told = new Set<() => void>();
  return {
    get: () => now,
    set: (mode) => { if (mode === now) return; now = mode; for (const on of told) on(); },
    subscribe: (on) => { told.add(on); return () => { told.delete(on); }; },
  };
}

export const useHomeMode = (mode: HomeMode): Mode => React.useSyncExternalStore(mode.subscribe, mode.get);
