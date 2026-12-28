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
 * `widest`: in that one none is wider than so many times its height: a panorama is as wide as the others and lower.
 */
export function wallRows(shapes: readonly number[], width: number, height: number, gap = 8, widest = Infinity): WallRow[] {
  const rows: WallRow[] = [];
  if (!(width > 0) || !(height > 0)) return rows;
  const heightOf = (sum: number, n: number) => (width - gap * (n - 1)) / sum;
  let from = 0;
  let sum = 0;
  const close = (to: number, high: number, most = Infinity) => {
    rows.push({ from, to, height: high, widths: shapes.slice(from, to).map((shape) => Math.min(shape, most) * high) });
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
    if (full < height * 1.25) close(shapes.length, full); else close(shapes.length, height, Math.max(widest, 1));
  }
  return rows;
}

/** How high a picture is on a page, as it comes: a wider window has more of them, not larger ones. */
const HIGH = 138;
/**
 * How high a row is, and `size` times that (the person's own, 1 as it comes); in a room this wide beside something else
 * (`narrow`), a quarter of it, for three or four to a row there; with names under them (`named`) two or three, so that
 * a name can be read under the narrowest.
 */
export const rowHeight = (width: number, size = 1, narrow = false, named = false): number => Math.round((narrow ? Math.min(120, Math.max(named ? 96 : 64, width / 4)) : HIGH) * size);

/**
 * From `size`, the next one in steps of `by` at which the things look another way (`looks`): rows fill the page, so a
 * little larger may well draw the very same ones, and a press that changes nothing seems not to work. At the end of what
 * there is (`of`), that end.
 */
export function nextSize(size: number, by: number, of: { min: number; max: number }, looks: (size: number) => string): number {
  const now = looks(size);
  let next = size;
  do next = Math.min(of.max, Math.max(of.min, Math.round((next + by) * 100) / 100)); while (next > of.min && next < of.max && looks(next) === now);
  return next;
}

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
