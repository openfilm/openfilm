/**
 * The large windows (settings, features, projects, export, version history): one size, one surface, one side. The side
 * is on the left in the panel color in dark mode, with the page on the right in the raised color. In light mode,
 * the side is a step darker than the white page (globals.css `--dialog-side`, `--dialog-main`).
 * Settings and Features are framed by components/LargeDialog.
 */
export const LARGE_DIALOG_SIZE = 'h-[88dvh] max-h-[1000px] w-[92vw] max-w-[1600px]';
/** Where a large window sits: over everything, the page dimmed under it. */
export const LARGE_DIALOG_BACKDROP =
  'fixed inset-0 z-[130] flex items-center justify-center bg-[var(--dialog-shade)] p-3 sm:p-5 lg:p-6';
/** A large window's surface: its edge, its corners, its shadow and the page's color. */
export const LARGE_DIALOG_SURFACE =
  'rounded-[14px] border border-[var(--dialog-line)] bg-[var(--dialog-main)] shadow-[var(--dialog-shadow)]';
export const LARGE_DIALOG = `relative flex ${LARGE_DIALOG_SIZE} min-h-0 min-w-0 overflow-hidden ${LARGE_DIALOG_SURFACE}`;
/**
 * Settings' window: sized to its rows (a title and its control read as one), not to the screen; one sheet, its side a
 * breath darker (globals.css --settings-…).
 */
export const COMPACT_DIALOG = 'relative flex h-[min(800px,88dvh)] w-[min(1060px,92vw)] min-h-0 min-w-0 overflow-hidden rounded-[14px] border border-[var(--dialog-line)] bg-[var(--settings-page)] shadow-[var(--dialog-shadow)]';
export const COMPACT_DIALOG_SIDE = 'flex min-h-0 w-[212px] shrink-0 flex-col border-r border-[var(--settings-line)] bg-[var(--settings-side)]';
/** A large window's side, on its left. */
export const LARGE_DIALOG_SIDE = 'flex min-h-0 w-[264px] shrink-0 flex-col border-r border-[var(--border)] bg-[var(--dialog-side)]';
/**
 * A page of a large window: its column 920 px wide in the middle (the same as its lists), its scrollbar at the window's
 * edge. In a desktop sidebar page the column is the page's own (`--page-x`, components/SidePage).
 */
export const LARGE_DIALOG_COLUMN = 'px-[var(--page-x,max(40px,calc((100%-920px)/2)))]';
