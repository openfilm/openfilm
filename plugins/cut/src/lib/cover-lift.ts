/**
 * Where Cut's cover design lifts the edit's own player over the cover while a moment is picked (CoverDesigner): its
 * film drawn where and as large as the cover draws its own, so the moment taken from the screen is the cover's picture
 * as it was held.
 */

/** How far past the cover's box the edit's player is lifted where it cannot be drawn as the cover is, px on each side. */
export const LIFT_PAST = 2;

export type LiftedBox = { left: number; top: number; width: number; height: number };

/** Fit at one scale. The window captures whole pixels, so snap the edges in the page before
 * converting the position back to the room's coordinates. The room itself may start between pixels. */
export function fittedCover(room: LiftedBox, stage: { w: number; h: number }): LiftedBox {
  const k = Math.max(0, Math.min(room.width / stage.w, room.height / stage.h));
  const width = Math.floor(stage.w * k + 1e-6), height = Math.floor(stage.h * k + 1e-6);
  return {
    left: Math.round(room.left + (room.width - width) / 2) - room.left,
    top: Math.round(room.top + (room.height - height) / 2) - room.top,
    width, height,
  };
}

/**
 * The box the edit's player is lifted to for its film to be drawn just as the cover draws its own: `r`, the box the
 * cover's Preview draws in (whole px), `f` the film's stage. The player's Preview fits the film to the most whole px its
 * box allows on each side (Preview: the stage at the scale that fits, floored), centered: a box of the film's shape at a
 * scale that floors to `r`'s px, centered on `r`, has it drawn there, by the same frame as the cover's, so a moment held,
 * let go and set is the same picture in the same place. Null for a film of another shape than the cover's (no scale fits
 * it to those px).
 */
export function drawnAsCover(r: { left: number; top: number; width: number; height: number }, f: { w: number; h: number }): LiftedBox | null {
  const w = Math.round(r.width), h = Math.round(r.height);
  const lo = Math.max(w / f.w, h / f.h), hi = Math.min((w + 1) / f.w, (h + 1) / f.h);
  if (!(lo < hi)) return null;
  const k = (lo + hi) / 2;
  const width = f.w * k, height = f.h * k;
  return { left: r.left - (width - w) / 2, top: r.top - (height - h) / 2, width, height };
}

/**
 * Otherwise the film covering `r` and `past` px more on each side (cut to `r`): the player draws its film whole px in
 * from its own box (a px short of it on a side, its black there), and a line of that black along the cover's edge was
 * taken with the moment.
 */
export function liftedPast(r: { left: number; top: number; width: number; height: number }, f: { w: number; h: number }, past: number): LiftedBox {
  const k = Math.max((r.width + 2 * past) / f.w, (r.height + 2 * past) / f.h);
  const width = Math.ceil(f.w * k), height = Math.ceil(f.h * k);
  return { left: Math.round(r.left + (r.width - width) / 2), top: Math.round(r.top + (r.height - height) / 2), width, height };
}
