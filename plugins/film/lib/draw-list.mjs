// @ts-check
// The draw list: what every frame of a part of a film is made of, whoever draws it. The planner writes it from the page
// itself (metal.mjs metalPlan). The Mac's compositor (metal-render.swift) and the one for any graphics chip
// (openfilm/kernel/compose, rust/compose) read the same one, and are held against the browser by the same tests
// (metal-looks.test.mjs, metal-colors.test.mjs; draw-raw.mjs). docs/design/draw-list.zh-CN.md says it in words.

/** Counted up when a compositor that knows the list before would draw this one otherwise. */
export const DRAW_LIST = 1;

/** How many numbers a look is (metal-look.mjs), and the place of plain footage (metal.mjs metalParams). */
export const LOOK_NUMBERS = 176, PLAIN_NUMBERS = 56;

/** @typedef {[number, number]} Size
 * @typedef {{ file: string, times: number[] }} Movie One reading of a file from front to back: the moments wanted of it, in
 *   microseconds of its own clock, each time a frame shows it.
 * @typedef {{ file: string, size: Size }} Still A photo, and its size upright.
 * @typedef {{ size: Size, look: number, blur?: number, ink?: number[], clear?: number[], together?: number[] }} Behind What a clip
 *   fills the stage behind it with: a small picture of itself, blurred, or one color, laid down by a look of its own; where the
 *   clip lies on it, and the opacity and blend the two have as one.
 * @typedef {{ movie?: number, still?: number, params?: number[], fit?: 'contain' | 'fill', look?: number, size?: Size, grade?: number,
 *   matrix?: number, behind?: Behind }} Layer Footage or a photo by its number, or only what is behind it. Plain footage says where
 *   it goes in `params`; all else is one of the `looks`. `matrix` (709, 601, 2020): how its numbers become colors, where its file
 *   does not say. `grade`: the tables they go through then.
 * @typedef {{ width: number, height: number, frames: Layer[][], movies: Movie[], stills?: Still[], looks?: number[][], grades?: string[][],
 *   raster?: number, draftLayer?: boolean, overlay?: string, overlays?: string[], overlayIndices?: number[] }} DrawList `frames`: the
 *   layers of each, the lowest first. `raster`: delivery pixels to one of the page's. `overlay`: the pages over all of them, a PNG
 *   in base64, or `overlays` and which of them lies over each frame, -1 for none. `draftLayer`: one clip alone, what shows
 *   through it kept. */

/** The first thing wrong with a list, null when there is none. No compositor is given one with a fault (metal.mjs
 * encodeMetal).
 * @param {DrawList} list @returns {string | null} */
export function drawListFault(list) {
  const { width, height, frames, movies, stills = [], looks = [], grades = [], raster = 1, draftLayer, overlay, overlays, overlayIndices } = list;
  const numbers = (/** @type {unknown} */ of, /** @type {number} */ count) => Array.isArray(of) && of.length === count && of.every(Number.isFinite);
  const sized = (/** @type {number[]} */ size, /** @type {number} */ most) => size.length === 2 && size.every((n) => Number.isInteger(n) && n > 0 && n <= most);
  const among = (/** @type {number | undefined} */ i, /** @type {unknown[]} */ of) => i === undefined || (Number.isInteger(i) && i >= 0 && i < of.length);
  if (!sized([width, height], 4096) || !(raster > 0 && raster < Infinity)) return 'size';
  if (!frames?.length || movies.length > 128 || stills.length > 256 || grades.length > 64) return 'length';
  if (!movies.every(({ times }) => times.length && times.every((t, i) => Number.isSafeInteger(t) && t >= (times[i - 1] ?? 0)))) return 'times';
  if (!looks.every((look) => numbers(look, LOOK_NUMBERS))) return 'looks';
  if (!grades.every((tables) => tables.length > 0 && tables.length <= 4)) return 'grades';
  if (!stills.every(({ size }) => sized(size, 16384))) return 'photos';
  if ((overlays || overlayIndices) && (overlay || !overlays || overlays.length > 64 || overlayIndices?.length !== frames.length
    || !overlayIndices.every((i) => i === -1 || among(i, overlays)))) return 'pages';
  if (draftLayer && (overlay || overlays || frames.some((layers) => layers.length > 1))) return 'draft';
  const asked = movies.map(() => 0);
  for (const layers of frames) {
    if (layers.length > 17) return 'layers';
    for (const { movie, still, params, look, grade, matrix, behind } of layers) {
      if (!among(movie, movies) || !among(still, stills) || !among(look, looks) || !among(grade, grades) || !among(behind?.look, looks)) return 'layers';
      if (params && !numbers(params, PLAIN_NUMBERS)) return 'layers';
      if (matrix !== undefined && ![709, 601, 2020].includes(matrix)) return 'footage';
      if (behind && !(sized(behind.size, 4096) && (behind.blur ?? 0) >= 0 && (behind.blur ?? 0) <= 512)) return 'fills';
      if (movie !== undefined ? still !== undefined || !(params || look !== undefined || behind)
        : still !== undefined ? !!params : !behind?.ink || look !== undefined) return 'layers';
      if (movie !== undefined) asked[movie]++;
    }
  }
  return asked.every((n, i) => n === movies[i].times.length) ? null : 'movies';
}
