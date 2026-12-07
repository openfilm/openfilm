// A place in the page, in the window. The page says where things are in its own px (getBoundingClientRect); the
// window places views and takes pictures in its own. They are the same at 100%; the page zoomed (View → Zoom In /
// Zoom Out), each of the page's px is `zoom` of the window's.

/**
 * `rect`, given in the page's px, in the window's: its edges each rounded, so two places side by side in the page
 * stay side by side.
 * @param {{ x: number, y: number, width: number, height: number }} rect @param {number} zoom
 */
export function windowRect(rect, zoom) {
  const z = Number.isFinite(zoom) && zoom > 0 ? zoom : 1;
  const x = Math.round(rect.x * z);
  const y = Math.round(rect.y * z);
  return { x, y, width: Math.round((rect.x + rect.width) * z) - x, height: Math.round((rect.y + rect.height) * z) - y };
}
