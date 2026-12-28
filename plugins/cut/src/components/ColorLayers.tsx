/**
 * A clip's layers of color, over the pages that change them: which is in hand, one more put over them, and, once there
 * are several, their order (one dragged, or moved by the arrow keys with Alt) and the one in hand put out and on again,
 * or taken away. Each has all of the pages for itself, on what the ones before it make of the picture.
 */
import * as React from 'react';
import { Eye, EyeOff, Plus, Trash2 } from 'lucide-react';
import type { useT } from 'openfilm/studio/react';
import { FieldRow, SectionAction, fieldStyles } from './inspector-fields';

/** How far the pointer goes before a press is a drag (px). */
const DRAG = 4;

/** `list` with its `from`th in the `to`th place. */
export function movedTo<V>(list: readonly V[], from: number, to: number): V[] {
  const next = [...list], [one] = next.splice(from, 1);
  next.splice(to, 0, one!);
  return next;
}

export function ColorLayers({ numbers, at, off, full, disabled, onPick, onAdd, onOrder, onOff, onDrop, t }: {
  /** Their numbers, in order; which is in hand; which are put out; whether there may be no more. */
  numbers: readonly number[]; at: number; off: (number: number) => boolean; full: boolean; disabled: boolean;
  onPick: (number: number) => void; onAdd: () => void; onOrder: (numbers: number[]) => void; onOff: (off: boolean) => void; onDrop: () => void; t: ReturnType<typeof useT>;
}) {
  const named = (i: number) => t('plugin.cut.inspector.colorLayerOf').replace('{n}', String(i + 1));
  const out = off(at), several = numbers.length > 1;
  const group = React.useRef<HTMLDivElement>(null);
  const [held, setHeld] = React.useState<{ from: number; to: number } | null>(null);
  const press = React.useRef<{ from: number; x: number; y: number; moved: boolean } | null>(null);
  const places = held ? movedTo(numbers.map((_, i) => i), held.from, held.to) : numbers.map((_, i) => i);
  /** Which place the pointer is over: the nearest one's. */
  const placeAt = (x: number, y: number) => {
    let best = 0, off = Infinity;
    [...(group.current?.children ?? [])].forEach((el, i) => { const r = el.getBoundingClientRect(), d = Math.hypot(r.left + r.width / 2 - x, (r.top + r.height / 2 - y) * 3); if (d < off) { off = d; best = i; } });
    return best;
  };
  const down = (e: React.PointerEvent<HTMLButtonElement>, from: number) => {
    if (!several || disabled || e.button !== 0) return;
    press.current = { from, x: e.clientX, y: e.clientY, moved: false };
    e.currentTarget.setPointerCapture(e.pointerId);
  };
  const move = (e: React.PointerEvent) => {
    const p = press.current;
    if (!p || (!p.moved && Math.hypot(e.clientX - p.x, e.clientY - p.y) < DRAG)) return;
    p.moved = true;
    const to = placeAt(e.clientX, e.clientY);
    if (held?.to !== to) setHeld({ from: p.from, to });
  };
  const up = (drop: boolean) => {
    const p = press.current;
    if (drop && p?.moved && held && held.to !== p.from) onOrder(movedTo(numbers, p.from, held.to));
    setHeld(null);
    /* the click that follows a drag picks nothing */
    if (p?.moved) window.setTimeout(() => { press.current = null; }, 0); else press.current = null;
  };
  return (
    <FieldRow label={t('plugin.cut.inspector.colorLayers')} data-color-layers="">
      <div className={fieldStyles.layers}>
        <div ref={group} role="radiogroup" aria-label={t('plugin.cut.inspector.colorLayers')} data-dragging={held ? '' : undefined}>
          {places.map((i, place) => {
            const n = numbers[i]!;
            return (
              <button key={n} type="button" role="radio" aria-checked={n === at} aria-label={named(i)} title={several ? t('plugin.cut.inspector.colorLayerMove') : undefined} data-out={off(n) || undefined} data-held={held?.from === i || undefined}
                onPointerDown={(e) => down(e, i)} onPointerMove={move} onPointerUp={() => up(true)} onPointerCancel={() => up(false)}
                onKeyDown={(e) => {
                  const by = e.key === 'ArrowLeft' ? -1 : e.key === 'ArrowRight' ? 1 : 0;
                  if (!e.altKey || !by || disabled || !numbers[i + by]) return;
                  e.preventDefault(); e.stopPropagation();
                  onOrder(movedTo(numbers, i, i + by));
                }}
                onClick={() => { if (!press.current?.moved && n !== at) onPick(n); }}>{place + 1}</button>
            );
          })}
        </div>
        <SectionAction label={t('plugin.cut.inspector.colorLayerAdd')} disabled={disabled || full} onClick={onAdd}><Plus size={15} aria-hidden /></SectionAction>
        {several || out ? (
          <span>
            <SectionAction label={t(out ? 'plugin.cut.inspector.colorLayerOn' : 'plugin.cut.inspector.colorLayerOff')} disabled={disabled} pressed={out} onClick={() => onOff(!out)}>{out ? <EyeOff size={14} aria-hidden /> : <Eye size={14} aria-hidden />}</SectionAction>
            {several ? <SectionAction label={t('plugin.cut.inspector.colorLayerDrop')} disabled={disabled} onClick={onDrop}><Trash2 size={13} aria-hidden /></SectionAction> : null}
          </span>
        ) : null}
      </div>
    </FieldRow>
  );
}
