// The window's own buttons and Studio's top bar as the page is zoomed (View → Zoom In / Zoom Out, ⌘+ / ⌘−, the same
// for each tab: they share an origin). The bar is the page's, so it grows and shrinks with it; the buttons are the
// system's, drawn at a place in the window. Put back at that place for each zoom, the buttons stay in the bar: on a
// Mac centred in its height, as far in from the window's left as from its top (at 100%: 12, 11, as before), and the
// page keeps the room they take, in its own px. Windows draws its buttons over the bar's right, as tall as the bar.
// Main moves the buttons (src/main.mjs), the page makes the room (shell/bridge.ts): both from here.

/** Studio's top bar, in the page's px (Studio's DESKTOP_TITLEBAR_HEIGHT). */
export const TITLEBAR_HEIGHT = 36;
/** A Mac's three buttons: 14 px each, 23 apart, 60 across (measured on macOS 26). The page puts its own space after them. */
const MAC_BUTTONS = { width: 60, height: 14 };
/** Windows' three buttons, 46 px each. */
const WINDOWS_BUTTONS_WIDTH = 138;
/**
 * The least zoom the menu's Zoom Out goes to (a zoom level: each step is 0.5, a factor of 1.2 per 1): 53%. Smaller,
 * the bar is shorter than a Mac's buttons, which then hang over what is under it.
 */
export const MIN_ZOOM_LEVEL = -3.5;

const factor = (zoom) => (Number.isFinite(zoom) && zoom > 0 ? zoom : 1);

/** Where a Mac's buttons go for the page at `zoom`, in the window's px (BaseWindow setWindowButtonPosition). */
export function macButtonsAt(zoom) {
  const offset = Math.max(0, Math.round((TITLEBAR_HEIGHT * factor(zoom) - MAC_BUTTONS.height) / 2));
  return { x: offset + 1, y: offset };
}

/** The room the page keeps at its top bar's left for a Mac's buttons at `zoom`, in the page's px. */
export function macInset(zoom) {
  return Math.ceil((macButtonsAt(zoom).x + MAC_BUTTONS.width) / factor(zoom));
}

/**
 * Whether the system draws the window's three buttons itself, over Studio's top bar at its right (titleBarOverlay):
 * on Windows and on Linux, where the frame is hidden too. A Mac keeps its own buttons at the bar's left (the traffic
 * lights) instead.
 */
export function overlayButtons(platform) {
  return platform === 'win32' || platform === 'linux';
}

/** The room the page keeps at its top bar's right for Windows' buttons at `zoom`, in the page's px. */
export function windowsInset(zoom) {
  return Math.ceil(WINDOWS_BUTTONS_WIDTH / factor(zoom));
}

/** How tall Windows draws its buttons for the page at `zoom`: the bar's height on screen. */
export function windowsButtonsHeight(zoom) {
  return Math.round(TITLEBAR_HEIGHT * factor(zoom));
}
