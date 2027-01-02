/**
 * The main window while someone new is shown round (Studio's components/first): as small as what is shown, in the
 * middle of the screen it is on, and not to be made larger; then as it was. What it was is what is kept for the next
 * start, never the small one. Reads no Electron module, so `node --test` can use it.
 */
// The floating sheet in first.module.css uses the same dimensions at 100% zoom.
export const FIRST_SIZE = { width: 760, height: 600 };

/**
 * @param {{ win: () => any, areaOf: (bounds: { x: number, y: number, width: number, height: number }) => { x: number, y: number, width: number, height: number },
 *   least: { width: number, height: number }, mac: boolean }} given
 */
export function createFirstWindow({ win, areaOf, least, mac }) {
  /** @type {{ bounds: { x: number, y: number, width: number, height: number }, maximized: boolean } | null} */
  let before = null;
  let centered = false;
  return {
    /** How it was before it was made small; null while it is as usual. */
    before: () => before,
    /** Keep the page at its normal size throughout the Mac guide. Growing and
     * moving the page together would briefly show the old frame in one corner. */
    pageBounds() {
      if (!centered || !before || win().isFullScreen()) return null;
      const { width, height } = before.bounds;
      const frame = win().getBounds();
      return { x: Math.round((frame.width - width) / 2), y: Math.round((frame.height - height) / 2), width, height };
    },
    /** @param {boolean} on @param {number} [zoom] the page's @param {boolean} [animate] */
    set(on, zoom = 1, animate = false) {
      const w = win();
      if (!w || w.isDestroyed() || on === (before !== null) || w.isFullScreen()) return;
      if (on) {
        // On macOS maximize() itself animates the whole window. Float the guide here as in full screen.
        if (mac && w.isMaximized()) return;
        before = { bounds: w.getNormalBounds(), maximized: w.isMaximized() };
        if (before.maximized) w.unmaximize();
        const area = areaOf(before.bounds);
        const sheetWidth = Math.round(FIRST_SIZE.width * zoom);
        const sheetHeight = Math.round(FIRST_SIZE.height * zoom);
        const width = Math.min(area.width, sheetWidth);
        const height = Math.min(area.height, sheetHeight);
        centered = mac && width === sheetWidth && height === sheetHeight &&
          width <= before.bounds.width && height <= before.bounds.height;
        w.setMinimumSize(width, height);
        w.setBounds({ x: area.x + Math.round((area.width - width) / 2), y: area.y + Math.round((area.height - height) / 2), width, height });
        w.setResizable(false);
        w.setMaximizable(false);
        w.setFullScreenable(false);
        return;
      }
      const { bounds, maximized } = /** @type {NonNullable<typeof before>} */ (before);
      w.setResizable(true);
      w.setMaximizable(true);
      w.setFullScreenable(true);
      /* A zoomed guide can have a larger minimum than the original window. */
      w.setMinimumSize(least.width, least.height);
      // macOS delivers intermediate resize events synchronously. Only the crop changes.
      w.setBounds(bounds, centered && animate);
      before = null;
      if (maximized) w.maximize();
    },
  };
}
