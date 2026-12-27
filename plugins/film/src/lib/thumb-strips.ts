/**
 * A video's strip: pictures from all along its file in one image (studio/server/derived.mjs `strip`), which the
 * timeline draws a clip's thumbnails from at once. One request a file, kept by the browser, where every cell of
 * every clip was a frame of its own to ask for, two at a time: a row stood empty, or on a picture borrowed from far
 * away, until its frames came, each time the film was opened, zoomed, or a clip of it trimmed. The frames asked for
 * one by one (ProjectView's `thumbs`) still come after, where a cell stands between two of the strip's pictures.
 *
 * A strip's picture is a shot like any other to the row (lib/thumb-pick takes the nearest in time): its address is
 * the strip's image with the place of the picture in it after the `#` (`stripCell`), which BlockThumbs draws from.
 *
 * A file whose key frames are far apart has a first strip of those alone, there in a moment, and a closer one made
 * behind it (the server says so: `closer`): asked for again a little later, it takes the first one's place.
 */
/** A strip as loaded: its image's address, its grid, each picture's size, and each one's moment in the file (ms). */
export type ThumbStrip = { url: string; cols: number; rows: number; w: number; h: number; times: readonly number[] };

/** A picture of a strip, as a shot's address: the strip's image, and after the `#` where the picture is in it. */
export function stripCell(strip: ThumbStrip, i: number): string {
  return `${strip.url}#cell=${i},${strip.cols},${strip.rows},${strip.w},${strip.h}`;
}

/** The place a shot's address names in a strip's image; null for a picture of its own. */
export function parseStripCell(url: string): { src: string; col: number; row: number; cols: number; rows: number; w: number; h: number } | null {
  const at = url.lastIndexOf('#cell=');
  if (at < 0) return null;
  const [i, cols, rows, w, h] = url.slice(at + 6).split(',').map(Number);
  if (!(cols! > 0 && rows! > 0 && w! > 0 && h! > 0) || !(i! >= 0)) return null;
  return { src: url.slice(0, at), col: i! % cols!, row: Math.floor(i! / cols!), cols: cols!, rows: rows!, w: w!, h: h! };
}

/**
 * How a strip's picture fills a cell `width` × `height` px: the strip's image as the cell's background, sized and
 * placed so that this one picture covers the cell, cropped about its middle as a picture of its own is (object-fit:
 * cover).
 */
export function stripCellStyle(cell: NonNullable<ReturnType<typeof parseStripCell>>, width: number, height: number) {
  const k = Math.max(width / cell.w, height / cell.h);
  const x = cell.col * cell.w * k + (cell.w * k - width) / 2;
  const y = cell.row * cell.h * k + (cell.h * k - height) / 2;
  return {
    backgroundImage: `url(${JSON.stringify(cell.src)})`,
    backgroundRepeat: 'no-repeat',
    backgroundSize: `${cell.cols * cell.w * k}px ${cell.rows * cell.h * k}px`,
    backgroundPosition: `${-x}px ${-y}px`,
  } as const;
}

/** First index whose time is at least `at` (times.length when none is). */
function firstAtLeast(times: readonly number[], at: number): number {
  let lo = 0;
  let hi = times.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (times[mid]! < at) lo = mid + 1; else hi = mid;
  }
  return lo;
}

/** How many of a strip's pictures past each edge a clip takes: an edge pulled out shows what it reveals. */
const PAST_EDGE = 3;

/**
 * The strip's pictures a clip that shows `fromMs`–`toMs` of its file draws from, by their place in the strip: those
 * inside, the one just before its start (the picture on screen at its first moment) and a few past each edge; a clip
 * between two pictures has its nearest ones.
 */
export function stripShots(times: readonly number[], fromMs: number, toMs: number): number[] {
  if (!times.length) return [];
  const first = Math.max(0, firstAtLeast(times, fromMs) - 1 - PAST_EDGE);
  const last = Math.min(times.length - 1, firstAtLeast(times, toMs) - 1 + PAST_EDGE);
  const out: number[] = [];
  for (let i = first; i <= last; i++) out.push(i);
  return out;
}

/**
 * Whether the strip has a picture within `withinMs` of `atMs`: the frame at `atMs` then need not be asked for, the
 * cell it is for shows as much of that moment from the strip.
 */
export function stripHas(times: readonly number[], atMs: number, withinMs: number): boolean {
  if (!times.length) return false;
  const i = firstAtLeast(times, atMs);
  return (i < times.length && times[i]! - atMs <= withinMs) || (i > 0 && atMs - times[i - 1]! <= withinMs);
}
