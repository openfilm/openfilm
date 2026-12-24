/** Where the arrow keys go in the Library (components/library-page/Keys): by where things are on the page. */
export interface Box { left: number; top: number; width: number; height: number }

/**
 * The nearest thing on that side: beside it on its own line, or the closest on the next line up or down. Past the end of
 * its line, left and right go on to the line before and after it, as reading does.
 */
export function towards(from: Box, boxes: readonly Box[], key: string): number {
  const across = key === 'ArrowLeft' || key === 'ArrowRight';
  const sign = key === 'ArrowLeft' || key === 'ArrowUp' ? -1 : 1;
  const middle = (box: Box) => ({ x: box.left + box.width / 2, y: box.top + box.height / 2 });
  const a = middle(from);
  let best = -1;
  let least = Infinity;
  boxes.forEach((box, i) => {
    const b = middle(box);
    const along = (across ? b.x - a.x : b.y - a.y) * sign;
    const beside = Math.abs(across ? b.y - a.y : b.x - a.x);
    if (along <= 1 || (across && beside > from.height * 0.6) || (!across && along < Math.min(from.height, box.height) * 0.5)) return;
    /* up and down: the next line first, on it the one straight above or below */
    const far = across ? along : along * 4 + beside;
    if (far < least) { least = far; best = i; }
  });
  if (best >= 0 || !across) return best;
  const at = boxes.findIndex((box) => box.left === from.left && box.top === from.top) + sign;
  return at >= 0 && at < boxes.length ? at : -1;
}
