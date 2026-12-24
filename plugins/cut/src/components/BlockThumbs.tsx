import * as React from 'react';

import { THUMB_CELL_PX } from '../lib/thumb-cache';
import { thumbCellStyle } from '../lib/thumb-cell';
import { pickShot } from '../lib/thumb-pick';
import { parseStripCell, stripCellStyle } from '../lib/thumb-strips';
import { retryImage } from 'openfilm/studio';

/** Shares the gesture scale with the thumbnail strips without rendering the whole timeline. */
export function createThumbZoom() {
  let scale = 1;
  const listeners = new Set<() => void>();
  return {
    get: () => scale,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    set(nextScale: number) {
      if (nextScale === scale) return;
      scale = nextScale;
      for (const listener of listeners) listener();
    },
  };
}

const restingZoom = createThumbZoom();

/**
 * The row of thumbnails on a picture clip. The pictures come from outside (the `thumbs` prop); this only lays them
 * out, on the source's own time grid (cells at whole steps from the source's start), cut by the clip's edges — as in
 * any editor: trimming a clip crops its first and last pictures, it does not start the row again at its new edge.
 * Laid out from the clip's left edge instead, a trim drew the first picture whole and the next one over it, and the
 * row jumped to a new grid on every release.
 *
 * Every cell gets a picture, even one shot for another cell: zooming changes which time each cell stands for, and
 * waiting for exact shots would blank the row on every zoom. So each cell takes the nearest shot (lib/thumb-pick:
 * the cell straddling the clip's start stands for that start, and a shot from inside the clip comes first), with no
 * distance limit — a far picture beats a half-empty clip that looks broken; exact shots replace it as they arrive.
 * A shot may be a picture of its file's strip (lib/thumb-strips), which is there from the start: drawn from the
 * strip's image, cropped to the cell as a picture of its own is.
 */
export function BlockThumbs({
  thumbs, startMs, endMs, pxPerMs, height, topOffset = 0, thumbWidthPx = THUMB_CELL_PX, visiblePx, zoom = restingZoom, reverse = false, sourceAt,
}: {
  thumbs: ReadonlyMap<number, string>;
  startMs: number;
  endMs: number;
  pxPerMs: number;
  height: number;
  /** How far below the clip's top to start: the info strip (name + length) is there and must stay visible. */
  topOffset?: number;
  thumbWidthPx?: number;
  /**
   * The stretch worth drawing (px from the clip's left edge); the whole clip without. A long source zoomed in is
   * hundreds of cells while a screen shows dozens. The window is rounded to whole screens (see Timeline thumbWindow).
   */
  visiblePx?: { from: number; to: number } | undefined;
  zoom?: ReturnType<typeof createThumbZoom> | undefined;
  reverse?: boolean;
  /**
   * For a clip whose speed changes: `startMs`, `endMs` and `pxPerMs` are then its time on the film (the grid too), and
   * this says which ms of its file each moment shows.
   */
  sourceAt?: ((ms: number) => number) | undefined;
}): React.ReactElement | null {
  const scale = React.useSyncExternalStore(zoom.subscribe, zoom.get);
  /* the shot times, sorted: the one for each cell is found by binary search */
  const times = React.useMemo(
    () => [...thumbs.keys()].sort((a, b) => a - b),
    [thumbs],
  );

  const cells = React.useMemo(() => {
    if (!(pxPerMs > 0) || height <= 0 || !times.length) return [];
    const livePxPerMs = pxPerMs * scale;
    const stepMs = thumbWidthPx / livePxPerMs;
    const out: { left: number; url: string }[] = [];
    /* the cell straddling the clip's start begins before it (a negative left) and is cut by the clip's edge */
    const direction = reverse ? -1 : 1;
    const origin = reverse ? endMs : startMs;
    const first = (reverse ? Math.ceil(origin / stepMs) : Math.floor(origin / stepMs)) * stepMs;
    const firstLeft = (first - origin) * direction * livePxPerMs;
    const firstVisible = visiblePx
      ? Math.max(0, Math.ceil((visiblePx.from * scale - firstLeft) / thumbWidthPx) - 1)
      : 0;
    const visibleEnd = visiblePx ? visiblePx.to * scale : Infinity;
    const edges = sourceAt ? [sourceAt(startMs), sourceAt(endMs)] : null;
    for (let i = firstVisible; ; i++) {
      const t = first + direction * i * stepMs;
      const left = firstLeft + i * thumbWidthPx;
      if ((reverse ? t <= startMs : t >= endMs) || left > visibleEnd) break;
      const shown = reverse ? Math.min(t - 1, endMs - 1) : t;
      const shot = edges ? pickShot(times, Math.round(sourceAt!(Math.max(t, startMs))), Math.min(...edges), Math.max(...edges))
        : pickShot(times, Math.round(shown), startMs, reverse ? Math.max(startMs, endMs - 1) : endMs);
      const url = shot == null ? undefined : thumbs.get(shot);
      if (!url) continue;
      out.push({ left, url });
    }
    return out;
  }, [thumbs, times, startMs, endMs, pxPerMs, height, thumbWidthPx, visiblePx, scale, reverse, sourceAt]);

  if (!cells.length) return null;

  return (
    <div
      className="pointer-events-none absolute inset-x-0 bottom-0 overflow-hidden"
      style={{ top: topOffset }}
    >
      {/* Cells are laid out at the live density. Counter the timeline's transform inside the clip boundary. */}
      <div className="absolute inset-0 origin-top-left" style={scale === 1 ? undefined : { transform: `scaleX(${1 / scale})` }}>
        {/* Key by index so zoom can reuse the images when their positions change. */}
        {cells.map((cell, i) => {
          const inStrip = parseStripCell(cell.url);
          return inStrip ? (
            <span
              key={i}
              aria-hidden
              data-thumb-cell=""
              className="absolute top-0"
              style={{ ...thumbCellStyle(cell.left, thumbWidthPx, height), ...stripCellStyle(inStrip, thumbWidthPx, height) }}
            />
          ) : (
          <img
            key={i}
            src={cell.url}
            alt=""
            draggable={false}
            className="absolute top-0 object-cover"
            style={thumbCellStyle(cell.left, thumbWidthPx, height)}
            /* a picture that fails is hidden (the clip color shows), better than a broken-image icon, and asked for
               again a little later; it comes back when it loads */
            onError={(e) => { e.currentTarget.style.visibility = 'hidden'; retryImage(e.currentTarget); }}
            onLoad={(e) => { e.currentTarget.style.visibility = ''; }}
          />
          );
        })}
      </div>
    </div>
  );
}
