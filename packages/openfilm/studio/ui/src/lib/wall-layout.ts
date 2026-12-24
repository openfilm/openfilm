/**
 * How the Library's wall is laid out (components/library-page/Wall): pictures in their own shapes, none cut, side by
 * side in rows as wide as the page, every row about as high as asked. Worked out from the shapes alone, before one
 * picture is drawn, so the page knows how long it is and what is where: only the rows in sight are drawn, however many
 * thousand there are, and nothing moves as pictures arrive.
 */
export interface WallRow {
  /** the first picture in it, and the first after it, by their place in the list */
  from: number;
  to: number;
  /** its pictures' height, and each one's width */
  height: number;
  widths: number[];
}

/** A shape kept within reason: a strip a hundred times as wide as it is high would be a row on its own, a line high. */
const NARROW = 0.42;
const WIDE = 3.2;
export const shapeOf = (w: number | undefined, h: number | undefined, otherwise = 16 / 9): number =>
  (w && h && w > 0 && h > 0 ? Math.min(WIDE, Math.max(NARROW, w / h)) : otherwise);

/** How far a row's height is from the one asked, the same for twice as high and half as high. */
const off = (height: number, asked: number) => Math.abs(Math.log(height / asked));

/**
 * Rows of pictures of these `shapes` (width ÷ height) across `width`, about `height` high, `gap` between them. A row
 * ends where its height comes nearest what is asked; the last, not full, keeps that height and its room at the right.
 */
export function wallRows(shapes: readonly number[], width: number, height: number, gap = 8): WallRow[] {
  const rows: WallRow[] = [];
  if (!(width > 0) || !(height > 0)) return rows;
  const heightOf = (sum: number, n: number) => (width - gap * (n - 1)) / sum;
  let from = 0;
  let sum = 0;
  const close = (to: number, high: number) => {
    rows.push({ from, to, height: high, widths: shapes.slice(from, to).map((shape) => shape * high) });
    from = to;
    sum = 0;
  };
  for (let i = 0; i < shapes.length; i++) {
    const with_ = heightOf(sum + shapes[i]!, i - from + 1);
    if (with_ > height) { sum += shapes[i]!; continue; }
    /* it would be full with this one: ended with it or before it, whichever is nearer the height asked */
    if (i > from && off(heightOf(sum, i - from), height) < off(with_, height)) {
      close(i, heightOf(sum, i - from));
      i -= 1;
    } else close(i + 1, with_);
  }
  if (from < shapes.length) {
    /* what is left over: at the height asked, or filled out when it nearly is */
    const full = heightOf(sum, shapes.length - from);
    close(shapes.length, full < height * 1.25 ? full : height);
  }
  return rows;
}

/**
 * How high a row is on a page this wide: a sixth of it, and `size` times that (the person's own, 1 as it comes); in a
 * room beside something else (`narrow`), a quarter, for three or four to a row there.
 */
export const rowHeight = (width: number, size = 1, narrow = false): number => Math.round((narrow ? Math.min(120, Math.max(64, width / 4)) : Math.min(224, Math.max(120, width / 6))) * size);

/** A line of the wall: how far down it stands, how high it is, and its pictures (none: a part's name). */
export interface WallLine { top: number; height: number; part: number; row: WallRow | null }
export interface Box { left: number; top: number; right: number; bottom: number }

/** The pictures a box drawn over the wall touches, in the order they stand: each by its part and its place in that. */
export function inBox(lines: readonly WallLine[], box: Box, gap = 8): { part: number; at: number }[] {
  const touched: { part: number; at: number }[] = [];
  for (const { top, height, part, row } of lines) {
    if (!row || top >= box.bottom || top + height <= box.top) continue;
    let left = 0;
    row.widths.forEach((width, i) => {
      if (left < box.right && left + width > box.left) touched.push({ part, at: row.from + i });
      left += width + gap;
    });
  }
  return touched;
}
