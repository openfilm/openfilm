import { chainOf, ownLayer, partsOf, withChain } from 'openfilm/color';
import type { Film, Op } from './records.ts';

const FX_PREFIX = 'looks/fx-';

/**
 * Keep `fx` layer URLs that exist in `currentStyle` but were added after the step's old `targetStyle` was recorded,
 * so undoing/restoring an older step's whole `style` field never erases AI/agent color-filter entries mid-chain.
 * Non-`fx` changes from `targetStyle` (CSS properties and non-fx chain URLs) are left as the step wanted them.
 * Returns `targetStyle` itself (same reference) when there is nothing to preserve.
 */
export function preserveCurrentFxInStyle(
  currentStyle: string | null | undefined,
  targetStyle: string | null | undefined,
  clipId: string,
): string | null | undefined {
  const curFx = chainOf(currentStyle ?? undefined).filter((u: string) => u.startsWith(FX_PREFIX));
  if (!curFx.length) return targetStyle;
  const targetChain: string[] = chainOf(targetStyle ?? undefined);
  const missing = curFx.filter((u: string) => !targetChain.includes(u));
  if (!missing.length) return targetStyle;
  const p = partsOf(targetChain);
  const layers = [...p.layers];
  const ownIdx = layers.indexOf(ownLayer(clipId));
  const at = ownIdx >= 0 ? ownIdx : layers.length;
  layers.splice(at, 0, ...missing);
  const nextChain = [
    ...(p.input ? [p.input] : []),
    ...layers,
    ...(p.output ? [p.output] : []),
    ...p.after,
  ];
  return withChain(targetStyle ?? '', nextChain);
}

/**
 * Pure rebase of `fields { style }` and `props` `style` ops in an undo/redo against the film as it is NOW,
 * before it is applied locally and sent to Studio. Returns original `ops` array reference if nothing changed.
 */
export function rebaseChainStyleOps(currentFilm: Film, ops: readonly Op[]): Op[] {
  let touched = false;
  const out = ops.map((op) => {
    if (op.op === 'fields' && op.fields && Object.prototype.hasOwnProperty.call(op.fields, 'style')) {
      const fields = op.fields as Record<string, unknown>;
      const cur = currentFilm.tracks?.flatMap((t) => t.clips ?? []).find((c) => c.id === op.clip) as { style?: string | null } | undefined;
      const nextStyle = preserveCurrentFxInStyle(cur?.style, fields.style as string | null | undefined, String(op.clip));
      if (nextStyle !== fields.style) {
        touched = true;
        return { ...op, fields: { ...fields, style: nextStyle ?? null } } as Op;
      }
      return op;
    }
    if (op.op === 'props' && Array.isArray((op as { edits?: unknown }).edits)) {
      const edits = (op as unknown as { edits: Array<{ clip?: string, prop?: string, value?: unknown }> }).edits;
      let subChanged = false;
      const nextEdits = edits.map((e) => {
        if (e?.prop !== 'style' || !e.clip) return e;
        const cur = currentFilm.tracks?.flatMap((t) => t.clips ?? []).find((c) => c.id === e.clip) as { style?: string | null } | undefined;
        const nextVal = preserveCurrentFxInStyle(cur?.style, e.value as string | null | undefined, e.clip);
        if (nextVal === e.value) return e;
        subChanged = true;
        return { ...e, value: nextVal ?? '' };
      });
      if (subChanged) {
        touched = true;
        return { ...op, edits: nextEdits } as unknown as Op;
      }
    }
    return op;
  });
  return touched ? out : (ops as Op[]);
}
