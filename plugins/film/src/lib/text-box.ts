/**
 * A line of the library's words (its text component) goes in with a box that hugs them: as tall as its catalog shape
 * gives it (lib/library libraryBox: the words take most of that height, the rest is room for them to move in), and as
 * wide as the words are, with the same room on each side. So the clip's box and its words are one frame on the picture,
 * and the words' motions (text.html: never further than that room) are never cut by the box. A look with more to it (a
 * box behind the words, a glow, columns, an arc) has its box made for all of it, its words as large as they would be.
 *
 * The words are measured as the page draws them, in a page of the library loaded out of sight at the box's size (the
 * same font and look, `vars`); a page that does not answer in time keeps the shape's box.
 */
type Box = { x: number; y: number; w: number; h: number };
type Size = { w: number; h: number };

/** The room the words keep on each side, of their font size: what their motions may use (text.html, unless a shadow or a glow goes further). */
export const TEXT_ROOM = 0.23;

/** Words as the page lays them out with nothing wrapped: their size with the box behind them, their font's, the room the page keeps around them (of their font size), and how they stand (stage.js unwrapped, alike). */
export interface WordsShape extends Size { font: number; room: number; stands: 'line' | 'columns' | 'arc' }

/**
 * The box of `words` in place of `box` (same middle), and its words' size as a share of its height where that is not
 * what it was made with (`vh`, else null). A line keeps the height and is never wider than `box` (the page makes longer
 * words smaller); columns and an arc go in whole, on a picture `stage` large. A little of the words' length is kept as
 * room too: a motion that grows them (a pulse) grows them by it.
 */
export function huggingBox(box: Box, words: WordsShape, stage: Size): { box: Box; vh: number | null } {
  const { w: nw, h: nh, font, stands } = words;
  if (!(nw > 0) || !(font > 0)) return { box, vh: null };
  const across = 2 * words.room * font, along = across + 0.08 * (stands === 'columns' ? nh : nw);
  const placed = (w: number, h: number, size = font): { box: Box; vh: number | null } => ({
    box: { x: Math.round(box.x + (box.w - w) / 2), y: h === box.h ? box.y : Math.max(0, Math.min(stage.h - h, Math.round(box.y + (box.h - h) / 2))), w, h },
    vh: h === box.h && size === font ? null : Math.round((100 * 100 * size) / h) / 100,
  });
  if (stands === 'line') {
    const w = Math.round(nw + along), h = Math.round(nh + across);
    return w >= box.w ? { box, vh: null } : placed(w, h > box.h + 2 ? Math.min(stage.h, h) : box.h);
  }
  const wide = nw + (stands === 'arc' ? along : across), tall = nh + (stands === 'arc' ? across : along);
  const k = Math.min(1, (0.9 * stage.w) / wide, (0.9 * stage.h) / tall);
  return placed(Math.round(wide * k), Math.round(tall * k), font * k);
}

/**
 * `box` hugging the words of the text page at `url` (lib/library pageUrl) with the look `vars` (lib/text-look), on a
 * picture `stage` large; `words`: what it says. Answers the box, and `vars` with its words' size in it.
 */
export function hugText(url: string, box: Box, stage: Size, vars: Record<string, string> = {}, words?: string): Promise<{ box: Box; vars: Record<string, string> }> {
  const asIs = { box, vars };
  /* words sized by the box's width (`vw`) would shrink with it: they keep their shape's box */
  if (typeof document === 'undefined' || /vw\s*$/.test(vars['--size'] ?? '')) return Promise.resolve(asIs);
  return new Promise((done) => {
    const frame = document.createElement('iframe');
    frame.setAttribute('aria-hidden', 'true');
    frame.tabIndex = -1;
    frame.style.cssText = `position:fixed;left:-20000px;top:0;width:${box.w}px;height:${box.h}px;border:0;visibility:hidden;pointer-events:none`;
    let over = false;
    const end = (out: typeof asIs) => { if (over) return; over = true; frame.remove(); done(out); };
    const late = window.setTimeout(() => end(asIs), 2500);
    frame.onload = () => {
      const doc = frame.contentDocument;
      const line = doc?.querySelector<HTMLElement>('.t');
      if (!doc || !line) { window.clearTimeout(late); end(asIs); return; }
      if (words) line.textContent = words;
      void (doc.fonts?.ready ?? Promise.resolve()).then(() => requestAnimationFrame(() => {
        window.clearTimeout(late);
        /* its layout size (a motion's transform and the page's own fitting not counted) */
        const whole = line.parentElement ?? line, css = getComputedStyle(line);
        const arc = Boolean(line.querySelector('.c')) && Boolean(parseFloat(getComputedStyle(doc.documentElement).getPropertyValue('--arc')));
        const hugging = huggingBox(box, {
          w: whole.offsetWidth, h: whole.offsetHeight, font: parseFloat(css.fontSize),
          room: parseFloat(getComputedStyle(whole.parentElement ?? whole).getPropertyValue('--room')) || TEXT_ROOM,
          stands: css.writingMode !== 'horizontal-tb' ? 'columns' : arc ? 'arc' : 'line',
        }, stage);
        end({ box: hugging.box, vars: hugging.vh == null ? vars : { ...vars, '--size': `${hugging.vh}vh` } });
      }));
    };
    const query = Object.keys(vars).length ? `?vars=${encodeURIComponent(JSON.stringify(vars))}` : '';
    frame.src = `${url}${query}`;
    document.body.append(frame);
  });
}
