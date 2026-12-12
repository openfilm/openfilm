/**
 * A clip's volume over its time on the timeline: its volume line through its points (lib/clip-volume), across its
 * sound. Straight between two points: the line goes by the volume's cube root, as its level does between them (SPEC §1),
 * so what is drawn is what is heard; where a point's stretch has a curve (Ease In, Ease Out, Ease), that curve. Drawn on
 * every clip with points, quiet (its points grey) but on the clip under the pointer or selected: its points diamonds,
 * white, lit when picked. On the clip under the pointer (`live`) the line and its points take the hand: a point dragged moves (up and down its
 * level, along the clip its time), the line between two dragged moves both, ⌘/⌥-click on the line adds one,
 * right-click on a point opens its menu.
 */
import * as React from 'react';
import { eased } from '@openfilm/film/page';
import { volumeLineY, type ClipKey } from '../lib/clip-volume';
import { bezierOf } from '../lib/motion-keys';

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
  /** Its clip is selected: its points drawn white, not grey. */
  selected?: boolean;
  label?: string;
  /** What the line's tooltip says: how to add a point. */
  hint?: string;
  onKeyDown: (e: React.PointerEvent, i: number) => void;
  onKeyMenu: (e: React.MouseEvent, i: number) => void;
  onLineDown: (e: React.PointerEvent) => void;
}

/** How near the top or bottom of its sound a point may be drawn (px): grabbed there, it stays inside the clip. */
const EDGE = 4;

export function VolumeKeysLine({ keys, volume, offsetMs, pxPerMs, width, top, height, edge = 0, live, picked, held, selected = false, label, hint, onKeyDown, onKeyMenu, onLineDown }: VolumeKeysLineProps) {
  const y = (level: number) => Math.max(EDGE, Math.min(height - EDGE, volumeLineY(volume * level, height)));
  const x = (ms: number) => (ms - offsetMs) * pxPerMs;
  if (!keys.length || !(height > 2 * EDGE)) return null;
  const last = keys[keys.length - 1]!;
  const pts = keys.map((k) => [x(k.ms), y(k.level)] as const);
  const f = (n: number) => n.toFixed(1);
  /* each stretch from a point to the next: straight, or its curve's handles laid on it (y goes by the level's cube
     root, as the curve does, so the curve drawn is the one heard) */
  const stretch = (i: number) => {
    const [x0, y0] = pts[i - 1]!, [x1, y1] = pts[i]!;
    const b = keys[i - 1]!.ease ? bezierOf(keys[i - 1]!.ease) : null;
    return b ? `C${f(x0 + (x1 - x0) * b[0])} ${f(y0 + (y1 - y0) * b[1])} ${f(x0 + (x1 - x0) * b[2])} ${f(y0 + (y1 - y0) * b[3])} ${f(x1)} ${f(y1)}` : `L${f(x1)} ${f(y1)}`;
  };
  const d = [`M${f(Math.min(0, pts[0]![0]))} ${f(pts[0]![1])}`, `L${f(pts[0]![0])} ${f(pts[0]![1])}`,
    ...keys.slice(1).map((_, k) => stretch(k + 1)),
    `L${f(Math.max(width, x(last.ms)))} ${f(y(last.level))}`].join(' ');
  /* the line that takes a press: from `edge` in from each end, the trim handles' grab outside it (cut where it crosses
     there; a curve followed every few px) */
  const yAt = (px: number) => {
    if (px <= pts[0]![0]) return pts[0]![1];
    for (let i = 1; i < pts.length; i++) {
      const [x1, y1] = pts[i]!;
      if (px <= x1) { const [x0, y0] = pts[i - 1]!; return x1 > x0 ? y0 + (y1 - y0) * eased(keys[i - 1]!.ease, (px - x0) / (x1 - x0)) : y1; }
    }
    return pts[pts.length - 1]![1];
  };
  const lo = Math.min(edge, width / 2), hi = Math.max(lo, width - edge);
  const along: (readonly [number, number])[] = [[lo, yAt(lo)]];
  if (pts[0]![0] > lo && pts[0]![0] < hi) along.push(pts[0]!);
  for (let i = 1; i < pts.length; i++) {
    const x0 = pts[i - 1]![0], x1 = pts[i]![0];
    if (keys[i - 1]!.ease) for (let px = Math.max(lo, x0) + 3; px < Math.min(hi, x1); px += 3) along.push([px, yAt(px)]);
    if (x1 > lo && x1 < hi) along.push(pts[i]!);
  }
  along.push([hi, yAt(hi)]);
  const grab = along.map(([px, py], i) => `${i ? 'L' : 'M'}${f(px)} ${f(py)}`).join(' ');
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
        className={`pointer-events-none transition-opacity ${held ? 'opacity-80' : live ? 'opacity-70 group-hover/keys:opacity-90' : selected ? 'opacity-60' : 'opacity-40'}`} />
      {shown.map((k) => {
        const lit = picked === k.i;
        const cx = x(k.ms), cy = y(k.level);
        return (
          <g key={k.i} data-volume-key={k.i} data-volume-key-picked={lit ? '' : undefined}>
            {/* a diamond, 9 px across, as a keyframe is drawn on any clip */}
            <path d={`M${cx.toFixed(1)} ${(cy - 4.5).toFixed(1)}l4.5 4.5l-4.5 4.5l-4.5 -4.5Z`} className="pointer-events-none"
              fill={lit ? 'var(--accent)' : selected || live ? '#fff' : 'rgb(190 190 190)'}
              stroke={lit ? '#fff' : 'rgb(0 0 0 / 0.5)'} strokeWidth={1} strokeLinejoin="round" />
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
