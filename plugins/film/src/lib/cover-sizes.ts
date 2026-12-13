/**
 * A cover's size, by its pixels (lib/covers): the sizes offered, a size's ratio and words, whether a size can be one,
 * and where a cover's clips go when it is made another size. Nothing of Studio's in it, so it is tested as it is.
 */

/**
 * The sizes a cover is offered in, by its pixels (River, 2026-12-09: "more resolutions, and a resolution of one's
 * own; a resolution, not a ratio"): each its width and height, and what it is made for (`hint`, said as
 * `plugin.cut.covers.size_<hint>`). Any other size from 64 to 4096 on a side is made as asked.
 */
export interface CoverSize { w: number; h: number; hint: string }
export const COVER_SIZES: readonly CoverSize[] = [
  { w: 1920, h: 1080, hint: 'hd' },
  { w: 1280, h: 720, hint: 'thumb' },
  { w: 2560, h: 1440, hint: 'qhd' },
  { w: 3840, h: 2160, hint: 'uhd' },
  { w: 1440, h: 1080, hint: 'classic' },
  { w: 1080, h: 1920, hint: 'vertical' },
  { w: 720, h: 1280, hint: 'verticalSmall' },
  { w: 1080, h: 1440, hint: 'feed' },
  { w: 1080, h: 1350, hint: 'insta' },
  { w: 1080, h: 1080, hint: 'square' },
];
/** The least and the most a cover is on a side (plugins/film/server/covers.mjs `stageOf`). */
export const COVER_SIDE = { least: 64, most: 4096 } as const;

const COMMON_RATIOS: readonly [number, number][] = [[16, 9], [9, 16], [4, 3], [3, 4], [1, 1], [4, 5], [5, 4], [3, 2], [2, 3], [21, 9], [16, 10], [10, 16]];
const gcd = (a: number, b: number): number => (b ? gcd(b, a % b) : a);
/** A size's ratio in words: `16:9`, or `1.91:1` where its own numbers would be long. */
export function coverRatio(size: { w: number; h: number }): string {
  const g = gcd(Math.round(size.w), Math.round(size.h)) || 1;
  const a = Math.round(size.w) / g, b = Math.round(size.h) / g;
  if (a <= 32 && b <= 32) return `${a}:${b}`;
  /* near a ratio people know: said as about it */
  const r = size.w / size.h;
  const near = COMMON_RATIOS.find(([x, y]) => Math.abs(Math.log((x / y) / r)) < 0.015);
  return near ? `≈${near[0]}:${near[1]}` : `${r.toFixed(2).replace(/\.?0+$/, '')}:1`;
}
/** A size in words: `1920 × 1080`. */
export const coverSizeText = (size: { w: number; h: number }): string => `${size.w} × ${size.h}`;
/** The offered size a stage is exactly, if it is one. */
export const coverSizeOf = (stage: { w: number; h: number }): CoverSize | null => COVER_SIZES.find((s) => s.w === stage.w && s.h === stage.h) ?? null;
/** Whether a size is one a cover can be. */
export const coverSizeFits = (size: { w: number; h: number }): boolean =>
  Number.isInteger(size.w) && Number.isInteger(size.h) && size.w >= COVER_SIDE.least && size.h >= COVER_SIDE.least && size.w <= COVER_SIDE.most && size.h <= COVER_SIDE.most;

/**
 * Where a cover's clips go on another stage, as a new cover copied from it is laid out (the server's `restaged`): a clip
 * that filled the old stage fills the new one, as far into its picture as it was; any other keeps its size, scaled as
 * the stage's short side is, its center where it was. Each clip's id with its new box (those with none left out).
 */
export function restagedBoxes(film: { stage?: { w: number; h: number }; tracks: readonly { clips: readonly { id?: string; box?: unknown; size?: unknown }[] }[] }, stage: { w: number; h: number }): { id: string; box: Record<string, number> }[] {
  const from = film.stage ?? { w: 1920, h: 1080 };
  const k = Math.min(stage.w, stage.h) / Math.min(from.w, from.h);
  const out: { id: string; box: Record<string, number> }[] = [];
  for (const track of film.tracks) {
    for (const c of track.clips) {
      const own = c.box as { x?: number; y?: number; w?: number; h?: number; r?: number } | undefined;
      if (!c.id || !own) continue;
      const size = c.size as { w?: number; h?: number } | undefined;
      const ownH = own.h ?? (own.w != null && size?.w && size.h ? (own.w * size.h) / size.w : undefined);
      if (own.x == null || own.y == null || own.w == null || ownH == null) continue;
      const b = { ...own, x: own.x, y: own.y, w: own.w, h: ownH };
      const filled = b.x <= 0 && b.y <= 0 && b.x + b.w >= from.w && b.y + b.h >= from.h;
      if (filled) {
        const fill = Math.max(stage.w / b.w, stage.h / b.h) * Math.min(b.w / from.w, b.h / from.h);
        const w = Math.round(b.w * fill), h = Math.round(b.h * fill);
        out.push({ id: c.id, box: { ...b, x: Math.round((stage.w - w) / 2), y: Math.round((stage.h - h) / 2), w, h } });
        continue;
      }
      const w = Math.round(b.w * k), h = Math.round(b.h * k);
      const cx = ((b.x + b.w / 2) / from.w) * stage.w, cy = ((b.y + b.h / 2) / from.h) * stage.h;
      const box: Record<string, number> = { ...b, x: Math.round(cx - w / 2), y: Math.round(cy - h / 2), w, h };
      if (own.h == null) delete box.h;
      out.push({ id: c.id, box });
    }
  }
  return out;
}

/**
 * The size a film's first cover is: the film's own (a 4:3 film's cover 4:3, not the nearest offered shape: River,
 * 2026-12-09, "the size a cover opens at should be the video's own resolution"), brought within what a cover may be, its shape kept.
 */
export function filmCoverSize(stage: { w: number; h: number } | null | undefined): { w: number; h: number } {
  const w = stage?.w && stage.w > 0 ? stage.w : 1920, h = stage?.h && stage.h > 0 ? stage.h : 1080;
  const k = Math.min(1, COVER_SIDE.most / Math.max(w, h), Math.max(1, COVER_SIDE.least / Math.min(w, h)));
  const side = (n: number) => Math.max(COVER_SIDE.least, Math.min(COVER_SIDE.most, Math.round(n * k)));
  return { w: side(w), h: side(h) };
}
