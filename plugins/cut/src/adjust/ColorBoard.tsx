/**
 * The field of the color board: a puck for the whole picture, one for its shadows, one for its midtones and one for its
 * highlights, over a line in the middle where nothing is changed. Up is more, down is less. For the color, across is
 * which color; for the saturation and the brightness each puck keeps its own place across.
 *
 * Shift moves a puck finely; a double-click puts it back; the arrow keys move the one in focus a step (Shift: ten).
 */
import * as React from 'react';
import { hueColor } from './Wheels';
import styles from './ColorBoard.module.css';

export type BoardKind = 'color' | 'saturation' | 'exposure';
export interface BoardPuck<Z extends string> { zone: Z; label: string; /** 0–1 across, −1–1 up. */ x: number; y: number; said: string }

const HUES = Array.from({ length: 13 }, (_, i) => { const [r, g, b] = hueColor((i % 12) / 12); return `rgb(${[r, g, b].map((v) => Math.round(62 + v * 150)).join(' ')})`; }).join(', ');
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
/** How close to the line a puck dragged past it holds. */
const HOLD = 0.02;

export function ColorBoard<Z extends string>({ kind, label, pucks, step, disabled = false, onPreview, onCommit, onRevert, onReset }: {
  kind: BoardKind; label: string; pucks: readonly BoardPuck<Z>[]; disabled?: boolean;
  /** One step of an arrow key, across and up. */
  step: readonly [number, number];
  onPreview: (zone: Z, x: number, y: number) => void; onCommit: (zone: Z, x: number, y: number) => void;
  onRevert: () => void; onReset: (zone: Z) => void;
}) {
  const field = React.useRef<HTMLDivElement>(null);
  const [live, setLive] = React.useState<{ zone: Z; x: number; y: number } | null>(null);
  const drag = React.useRef<{ zone: Z; px: number; py: number; x: number; y: number; moved: boolean } | null>(null);
  const across = kind === 'color';

  const down = (e: React.PointerEvent<HTMLButtonElement>, puck: BoardPuck<Z>) => {
    if (e.button !== 0) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current = { zone: puck.zone, px: e.clientX, py: e.clientY, x: puck.x, y: puck.y, moved: false };
  };
  const move = (e: React.PointerEvent<HTMLButtonElement>) => {
    const d = drag.current, box = field.current?.getBoundingClientRect();
    if (!d || !box || (!d.moved && Math.hypot(e.clientX - d.px, e.clientY - d.py) < 2)) return;
    const fine = e.shiftKey ? 0.2 : 1;
    d.x = across ? clamp(d.x + (e.clientX - d.px) / box.width * fine, 0, 1) : d.x;
    d.y = clamp(d.y - (e.clientY - d.py) / (box.height / 2) * fine, -1, 1);
    d.px = e.clientX; d.py = e.clientY; d.moved = true;
    const y = Math.abs(d.y) < HOLD ? 0 : d.y;
    setLive({ zone: d.zone, x: d.x, y });
    onPreview(d.zone, d.x, y);
  };
  const up = (e: React.PointerEvent<HTMLButtonElement>) => {
    const d = drag.current;
    drag.current = null;
    if (!d?.moved) return;
    setLive(null);
    if (e.type === 'pointercancel') onRevert();
    else onCommit(d.zone, d.x, Math.abs(d.y) < HOLD ? 0 : d.y);
  };
  const key = (e: React.KeyboardEvent, puck: BoardPuck<Z>) => {
    const by = e.shiftKey ? 10 : 1;
    const dx = across ? (e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0) : 0, dy = e.key === 'ArrowUp' ? 1 : e.key === 'ArrowDown' ? -1 : 0;
    if (!dx && !dy) return;
    e.preventDefault();
    e.stopPropagation();
    onCommit(puck.zone, clamp(puck.x + dx * by * step[0], 0, 1), clamp(puck.y + dy * by * step[1], -1, 1));
  };

  return (
    <div className={styles.board} data-color-board={kind} data-off={disabled || undefined} role="group" aria-label={label} style={{ '--hues': HUES } as React.CSSProperties}>
      <div ref={field} className={styles.field}>
        <i className={styles.line} />
        {across ? null : <i className={styles.split} />}
        {pucks.map((puck) => {
          const at = live?.zone === puck.zone ? live : puck;
          return (
            <button key={puck.zone} type="button" role="slider" aria-label={puck.label} aria-valuemin={-100} aria-valuemax={100} aria-valuenow={Math.round(at.y * 100)} aria-valuetext={puck.said} title={puck.label} disabled={disabled}
              className={styles.puck} data-puck={puck.zone} data-held={live?.zone === puck.zone || undefined} style={{ left: `${at.x * 100}%`, top: `${50 - at.y * 50}%` }}
              onPointerDown={(e) => down(e, puck)} onPointerMove={move} onPointerUp={up} onPointerCancel={up} onKeyDown={(e) => key(e, puck)} onDoubleClick={() => onReset(puck.zone)} />
          );
        })}
      </div>
    </div>
  );
}
