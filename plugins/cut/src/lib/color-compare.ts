/**
 * Grade compare state (`on` / `split` / `off`) shared between the viewer (`ProjectView`) and the inspector
 * (`inspector-color` / `ColorCompareBar`), plus the Shift+D toggle cycle.
 *
 * Pure: safe to import in Node tests without a DOM.
 */
export type CompareMode = 'on' | 'split' | 'off';

export interface ColorCompareFlags {
  ungraded: boolean;
  split: number | null;
}

function clampSplit(value: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return 0.5;
  return Math.min(1, Math.max(0, value));
}

export function modeFromFlags(ungraded: boolean, split: number | null): CompareMode {
  if (ungraded) return 'off';
  if (split != null) return 'split';
  return 'on';
}

export function flagsForMode(mode: CompareMode, split = 0.5): ColorCompareFlags {
  if (mode === 'off') return { ungraded: true, split: null };
  if (mode === 'split') return { ungraded: false, split: clampSplit(split) };
  return { ungraded: false, split: null };
}

export function nextAfterShiftD(mode: CompareMode): CompareMode {
  if (mode === 'split') return 'on';
  return 'split';
}

/** Each mounted timeline owns one comparison, including the position while the split is hidden. */
export function createColorCompare() {
  let current: { mode: CompareMode; split: number } = { mode: 'on', split: 0.5 };
  const listeners = new Set<() => void>();
  return {
    getSnapshot: () => current,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    setMode(mode: CompareMode, split = current.split) {
      const position = clampSplit(split);
      if (mode === current.mode && position === current.split) return;
      current = { mode, split: position };
      for (const listener of listeners) listener();
    },
  };
}
