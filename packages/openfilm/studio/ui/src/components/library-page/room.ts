/** How much room the page has for its things, and how many stand side by side in it. */
import type { Place } from '@/lib/library-place';
import { cell } from './cell';

/** The inner width of the page's scrolling part (Frame says it as it changes). */
export const roomCell = cell(typeof window === 'undefined' ? 1200 : Math.max(320, window.innerWidth - 290));
/** How wide the page is with all that stands beside its things (LibraryPage says it as it changes). */
export const wideCell = cell(typeof window === 'undefined' ? 1200 : Math.max(640, window.innerWidth - 220));

/** The least width of a thing in each grid, and the space between two: as tiles.module.css and folders.module.css have them. */
const GRIDS = {
  page: { songs: [400, 24], tiles: [200, 16], wide: [248, 16], stickers: [88, 8], sounds: [232, 8], voices: [232, 8], folders: [150, 16] },
  /* beside a film: what is small is told apart all the same, and what is heard is a line */
  film: { songs: [300, 16], tiles: [76, 8], wide: [100, 8], stickers: [58, 4], sounds: [300, 16], voices: [300, 16], folders: [130, 8] },
} as const satisfies Record<Place, unknown>;
export type Grid = keyof typeof GRIDS.page;
/** Rows stand out over the sides by this much each, so that their covers line up with everything else. */
const OUT = { page: 8, film: 6 } as const;
export function columnsOf(grid: Grid, room: number, place: Place = 'page'): number {
  const [least, gap] = GRIDS[place][grid];
  const out = grid === 'songs' || (place === 'film' && (grid === 'sounds' || grid === 'voices')) ? 2 * OUT[place] : 0;
  return Math.max(1, Math.floor((room + out + gap) / (least + gap)));
}
/** How many of a part are shown among the other parts: one full row, two where few stand side by side, three of one column. */
export const rowOf = (columns: number, place: Place = 'page'): number => (columns === 1 ? 3 : place === 'film' ? columns * 2 : columns === 2 ? 4 : columns);
