/**
 * A clip's volume over its time on the timeline: its volume line through its points (lib/clip-volume), across its
 * sound. Straight between two points: the line goes by the volume's cube root, as its level does between them (SPEC §1),
 * so what is drawn is what is heard. Drawn whenever the clip has points, faint; on the clip under the pointer (`live`)
 * the line and its points take the hand: a point dragged moves (up and down its level, along the clip its time), the
 * line between two dragged moves both, ⌘/⌥-click on the line adds one, right-click on a point opens its menu.
 */
import * as React from 'react';
import { volumeLineY, type ClipKey } from '../lib/clip-volume';

export interface VolumeKeysLineProps {
  /** Its points as the clip shows them (ms into it on the film, the clip's own level). */
  keys: readonly ClipKey[];
  /** The clip's `volume`: the line is at its points' level times it. */
  volume: number;
  /** How far into the clip its drawn left edge is (ms): a clip drawn trimmed live starts later. */
  offsetMs: number;
  pxPerMs: number;
  width: number;
  /** Where its sound starts in the clip, and how high it is (px). */
  top: number;
  height: number;
  /** How far in from each end the line takes no press (px): the trim handles' grab there. */
  edge?: number;
  /** The line and its points take the hand (the clip under the pointer, in select mode, not locked). */
  live: boolean;
  /** The point picked (film.html's index), drawn lit. */
  picked: number | null;
  /** In hand: drawn plainly, without its hover. */
  held: boolean;
  label?: string;
  /** What the line's tooltip says: how to add a point. */
  hint?: string;
  onKeyDown: (e: React.PointerEvent, i: number) => void;
  onKeyMenu: (e: React.MouseEvent, i: number) => void;
  onLineDown: (e: React.PointerEvent) => void;
}

/** How near the top or bottom of its sound a point may be drawn (px): grabbed there, it stays inside the clip. */
const EDGE = 4;

export function VolumeKeysLine({ keys, volume, offsetMs, pxPerMs, width, top, height, edge = 0, live, picked, held, label, hint, onKeyDown, onKeyMenu, onLineDown }: VolumeKeysLineProps) {
  const y = (level: number) => Math.max(EDGE, Math.min(height - EDGE, volumeLineY(volume * level, height)));
  const x = (ms: number) => (ms - offsetMs) * pxPerMs;
  if (!keys.length || !(height > 2 * EDGE)) return null;
  const first = keys[0]!, last = keys[keys.length - 1]!;
  const d = [`M${Math.min(0, x(first.ms)).toFixed(1)} ${y(first.level).toFixed(1)}`,
    ...keys.map((k) => `L${x(k.ms).toFixed(1)} ${y(k.level).toFixed(1)}`),
    `L${Math.max(width, x(last.ms)).toFixed(1)} ${y(last.level).toFixed(1)}`].join(' ');
  /* the line that takes a press: from `edge` in from each end, the trim handles' grab outside it (straight between
     points, so cut where it crosses there) */
  const pts = keys.map((k) => [x(k.ms), y(k.level)] as const);
  const yAt = (px: number) => {
    if (px <= pts[0]![0]) return pts[0]![1];
    for (let i = 1; i < pts.length; i++) {
      const [x1, y1] = pts[i]!;
      if (px <= x1) { const [x0, y0] = pts[i - 1]!; return x1 > x0 ? y0 + ((y1 - y0) * (px - x0)) / (x1 - x0) : y1; }
    }
    return pts[pts.length - 1]![1];
  };
  const lo = Math.min(edge, width / 2), hi = Math.max(lo, width - edge);
  const grab = [`M${lo.toFixed(1)} ${yAt(lo).toFixed(1)}`, ...pts.filter(([px]) => px > lo && px < hi).map(([px, py]) => `L${px.toFixed(1)} ${py.toFixed(1)}`),
    `L${hi.toFixed(1)} ${yAt(hi).toFixed(1)}`].join(' ');
  /* only the points near the clip are drawn: one far past its edge (trimmed off) is kept, not shown */
  const shown = keys.filter((k) => x(k.ms) >= -6 && x(k.ms) <= width + 6);
  return (
    <svg aria-hidden={!live} role={live ? 'group' : undefined} aria-label={label}
      className="group/keys absolute left-0 z-[4] overflow-visible" width={Math.max(1, width)} height={height}
      style={{ top, pointerEvents: 'none' }} data-volume-keys={keys.length}>
      {live ? (
        <path d={grab} stroke="transparent" strokeWidth={7} fill="none" data-volume-line="" style={{ pointerEvents: 'stroke', cursor: 'ns-resize' }}
          onPointerDown={onLineDown}>
          {hint ? <title>{hint}</title> : null}
        </path>
      ) : null}
      <path d={d} fill="none" stroke="#fff" strokeWidth={1} strokeLinejoin="round"
        className={`pointer-events-none transition-opacity ${held ? 'opacity-80' : live ? 'opacity-70 group-hover/keys:opacity-90' : 'opacity-50'}`} />
      {shown.map((k) => {
        const lit = picked === k.i;
        return (
          <g key={k.i} data-volume-key={k.i} data-volume-key-picked={lit ? '' : undefined}>
            <circle cx={x(k.ms)} cy={y(k.level)} r={lit ? 3.5 : 3} className="pointer-events-none"
              fill={lit ? 'var(--accent)' : 'rgba(0,0,0,.45)'} stroke={lit ? 'var(--accent)' : '#fff'} strokeWidth={1.25} />
            {live ? (
              <circle cx={x(k.ms)} cy={y(k.level)} r={6} fill="transparent" data-volume-line="" style={{ pointerEvents: 'all', cursor: 'move' }}
                onPointerDown={(e) => onKeyDown(e, k.i)} onContextMenu={(e) => onKeyMenu(e, k.i)} />
            ) : null}
          </g>
        );
      })}
    </svg>
  );
}
