/** Where words stand beside what they are about. */
export type Side = 'under' | 'over' | 'right' | 'left' | 'in';
export interface Box { left: number; top: number; width: number; height: number }
export interface Placed { left: number; top: number; /** the arrow, from the words' own left or top edge */ at: number; side: Side }

const GAP = 12;
const EDGE = 10;
/** the arrow keeps clear of the round corners */
const CORNER = 16;
const clamp = (value: number, min: number, max: number) => Math.min(Math.max(value, min), Math.max(min, max));

/**
 * `side` is where they stand: under it, over it, at its right or left, or in it, at its foot, for a whole picture. Where
 * there is no room for them there they stand at the other side; they never leave the window.
 */
export function placeTip(of: Box, tip: { width: number; height: number }, side: Side, room: { width: number; height: number }): Placed {
  const right = of.left + of.width;
  const foot = of.top + of.height;
  if (side === 'under' && foot + GAP + tip.height > room.height - EDGE && of.top - GAP - tip.height >= EDGE) side = 'over';
  else if (side === 'over' && of.top - GAP - tip.height < EDGE && foot + GAP + tip.height <= room.height - EDGE) side = 'under';
  else if (side === 'right' && right + GAP + tip.width > room.width - EDGE && of.left - GAP - tip.width >= EDGE) side = 'left';
  else if (side === 'left' && of.left - GAP - tip.width < EDGE && right + GAP + tip.width <= room.width - EDGE) side = 'right';
  const across = clamp(of.left + of.width / 2 - tip.width / 2, EDGE, room.width - EDGE - tip.width);
  if (side === 'in') return { side, left: across, top: clamp(foot - 20 - tip.height, EDGE, room.height - EDGE - tip.height), at: tip.width / 2 };
  if (side === 'under' || side === 'over') {
    const top = clamp(side === 'under' ? foot + GAP : of.top - GAP - tip.height, EDGE, room.height - EDGE - tip.height);
    return { side, left: across, top, at: clamp(of.left + of.width / 2 - across, CORNER, tip.width - CORNER) };
  }
  /* beside something tall: at its head, where one reads it */
  const middle = of.top + Math.min(of.height, 40) / 2;
  const top = clamp(middle - tip.height / 2, EDGE, room.height - EDGE - tip.height);
  return { side, left: clamp(side === 'right' ? right + GAP : of.left - GAP - tip.width, EDGE, room.width - EDGE - tip.width), top, at: clamp(middle - top, CORNER, tip.height - CORNER) };
}
