/** How much room the page has for its things, and how many stand side by side in it. */
import { cell } from './cell';

/** The inner width of the page's scrolling part (Frame says it as it changes). */
export const roomCell = cell(typeof window === 'undefined' ? 1200 : Math.max(320, window.innerWidth - 290));
/** How wide the page is with all that stands beside its things (LibraryPage says it as it changes). */
export const wideCell = cell(typeof window === 'undefined' ? 1200 : Math.max(640, window.innerWidth - 220));

/** The least width of a thing in each grid, and the space between two: as tiles.module.css and folders.module.css have them. */
const GRID = { songs: [400, 24], tiles: [200, 16], wide: [248, 16], stickers: [88, 8], sounds: [232, 8], voices: [232, 8], folders: [192, 8] } as const;
export type Grid = keyof typeof GRID;
export function columnsOf(grid: Grid, room: number): number {
  const [least, gap] = GRID[grid];
  /* songs stand out over the page's sides by 8 px each, so their covers line up with everything else */
  return Math.max(1, Math.floor(((grid === 'songs' ? room + 16 : room) + gap) / (least + gap)));
}
/** How many of a part are shown among the other parts: one full row, two where few stand side by side, three of one column. */
export const rowOf = (columns: number): number => (columns === 1 ? 3 : columns === 2 ? 4 : columns);
