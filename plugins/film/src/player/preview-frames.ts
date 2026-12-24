/**
 * The preview's frames (plugins/film/src/player/Preview.tsx), each a load of the film: the one shown, and at most one loading behind
 * it, which replaces it once its first picture is drawn. The one replaced stays over it (`leaving`) until the new one
 * has been put on screen: a frame all but transparent until then is blank for a moment as it comes up. Pure, so the
 * order of things is tested apart from React.
 */
import type { ClipSpan } from '../lib/film-shape.ts';

export type Frame = { key: number; ready: boolean; error?: string; leaving?: true };

/** A page opened on demand, or a batch after playback. Copy the editor's snapshot at most once,
    sharing unchanged clips and ignoring pages removed, replaced or moved during an edit. */
export function learnedSpans(spans: ClipSpan[], changes?: ClipSpan | ClipSpan[]): ClipSpan[] {
  if (!changes) return spans;
  const updates = Array.isArray(changes) ? changes : [changes];
  const byId = new Map(updates.map((span) => [span.id, span]));
  let next = spans;
  for (let i = 0; i < spans.length; i++) {
    const current = spans[i];
    const span = byId.get(current.id);
    if (!span || span.src !== current.src || span.at !== current.at || span.end !== current.end) continue;
    if (next === spans) next = spans.slice();
    next[i] = span;
    if (byId.size === 1) break;
  }
  return next;
}

/** The frame shown: drawn, and not one going. */
export const shownOf = (list: readonly Frame[]): Frame | null => list.find((f) => f.ready && !f.leaving) ?? null;

/**
 * A new load behind the picture: the frame shown stays until it is drawn (and one going, over it, until it goes); one
 * loading already is let go for it. The frames keep their order: an iframe moved in the page loads again.
 */
export function reloaded(list: readonly Frame[]): Frame[] {
  const key = Math.max(0, ...list.map((f) => f.key)) + 1;
  const shown = list.filter((f) => f.ready && !f.leaving).slice(-1)[0];
  return [...list.filter((f) => f.leaving || f === shown), { key, ready: false }];
}

/**
 * Frame `key` drew its picture: it is the one shown, and the one it replaces stays over it, going (`left` takes it
 * away once the new one is on screen); one going already goes now. Unchanged when it was shown already.
 */
export function shownAfter(list: readonly Frame[], key: number): Frame[] {
  const i = list.findIndex((f) => f.key === key);
  if (i < 0 || list[i].ready) return list as Frame[];
  const was = shownOf(list);
  return list.flatMap((f): Frame[] => (f === list[i] ? [{ ...f, ready: true }] : f === was ? [{ ...f, leaving: true }] : []));
}

/**
 * Whether frame `key`, a load behind the picture that failed, goes without a word: it was of the version shown (`rev`,
 * the film loaded again for a larger viewer, or read again with nothing changed), so nothing is lost, the picture shown
 * being that very version. Said, the preview told of a change that could not be drawn where there was none (River,
 * 2026-12-06: it said so though nothing was done). A load of another version that fails is said: that change is not
 * in the picture.
 */
export function failsQuietly(list: readonly (Frame & { rev?: string })[], key: number): boolean {
  const frame = list.find((f) => f.key === key);
  const shown = shownOf(list) as (Frame & { rev?: string }) | null;
  return Boolean(frame && shown && frame !== shown && !frame.ready && frame.rev != null && frame.rev === shown.rev);
}

/** The frame shown is on screen: the one it replaced goes. */
export function left(list: readonly Frame[]): Frame[] {
  return list.some((f) => f.leaving) ? list.filter((f) => !f.leaving) : list as Frame[];
}

/**
 * Who is told of an edit: the frame shown, and each one whose film is up (said it is ready) though not shown yet. A
 * frame not up yet gets the latest film when it is (Preview's `born`).
 */
export function updateKeys(shown: number, up: ReadonlySet<number>): number[] {
  return [shown, ...[...up].filter((key) => key !== shown)];
}

/**
 * The device pixels a page draws per CSS px in the viewer (its devicePixelRatio there): what the viewer shows of the
 * film (`k`, viewer px per stage px, times the screen's `dpr`), in quarter steps rounded up, so a small resize does not
 * load the film again; never more than the screen's own, nor under a quarter.
 */
export function pageScaleFor(k: number, dpr: number, most = dpr): number {
  const shown = Math.max(0.25, k * dpr);
  return Math.min(most, Math.ceil(shown * 4 - 1e-9) / 4);
}

/**
 * Whether a load of the film made at page scale `loaded` serves a viewer that needs `needed` (null: the screen's own):
 * its pages drawn as sharp as they are seen or sharper, but not more than twice as many px a side (each picture drawn
 * four times over). A viewer made smaller (another workbench's arrangement, a pane dragged, the layout settling as the
 * project opens) keeps the film it has instead of loading it again; one made larger loads it again, sharper.
 */
export function scaleServes(loaded: number | null | undefined, needed: number | null): boolean {
  if (loaded === needed) return true;
  if (loaded == null || needed == null) return false;
  return loaded >= needed && loaded <= needed * 2;
}

/** How long a load held behind the picture waits, nothing under way, to say it drew the latest film, ms: then shown. */
export const HELD_DRAWN_MAX_MS = 3000;

/**
 * What becomes of a load held behind the picture (plugins/film/src/player/Preview): it waits while something is under way on the stage
 * (`busy`), while it has not drawn the latest film sent to it (`sent` and `drawn`: those updates' seqs; for at most
 * HELD_DRAWN_MAX_MS of `waited`, the time since nothing was under way, should it never say) or a zoom is not drawn for
 * yet (`zoomPending`); then it is shown, or, made at a scale that does not serve the one needed now (`scaleServes`), another load is made
 * instead of showing it first. Let go when another load already took its place (`there` false).
 */
export function heldNext(h: { there: boolean; busy: boolean; sent: number; drawn: number; waited: number; zoomPending: boolean; scale: number | null | undefined; needed: number | null }): 'wait' | 'show' | 'load' | 'drop' {
  if (!h.there) return 'drop';
  if (h.busy || h.zoomPending || (h.sent > h.drawn && h.waited < HELD_DRAWN_MAX_MS)) return 'wait';
  return scaleServes(h.scale, h.needed) ? 'show' : 'load';
}

/** A page zoomed in draws at most this many device px a side and in all: a larger canvas costs more than it shows. */
export const ZOOMED_SIDE_MAX = 16384;
export const ZOOMED_AREA_MAX = 64e6;

/**
 * The page scale of a picture zoomed `zoom` times its fitted size (`k`: what the viewer shows now) whose pages are drawn
 * for `drawn` times it, the zoom it last settled at (components/ViewerZoom): a zoom on the move never loads the film
 * again, and once it settles the film is drawn as sharp as it is seen. Zoomed in, that may be more than the screen's
 * pixels per film px, up to ZOOMED_SIDE_MAX and ZOOMED_AREA_MAX for the film's `stage`.
 */
export function zoomedPageScale(k: number, zoom: number, drawn: number, dpr: number, stage: { w: number; h: number }): number {
  const shown = (k / zoom) * drawn;
  if (drawn <= 1) return pageScaleFor(shown, dpr);
  const fits = Math.min(ZOOMED_SIDE_MAX / Math.max(stage.w, stage.h), Math.sqrt(ZOOMED_AREA_MAX / (stage.w * stage.h)));
  return pageScaleFor(shown, dpr, Math.max(dpr, Math.floor(fits * 4) / 4));
}

/** How far the film's frame reaches past the picture's box on each side, at least, in px (see the `stage-frames` clip). */
export const BLEED = 1;

/**
 * The film's frame over a picture's box `fit` (whole px): one scale for both sides, as small as reaches BLEED px past
 * every edge, its middle on the box's. Not a scale a side: a frame of another site is drawn by its own process at one
 * scale (Chromium gives it the larger), and the other side was squeezed into place after, a second resampling that
 * left a picture drawn pixel for pixel soft (Cut's cover, a moment taken from the screen: River, 2026-12-11, "it feels blurrier").
 */
export function frameTransform(fit: { w: number; h: number }, stage: { w: number; h: number }, snapDpr?: number): string {
  const k = Math.max((fit.w + 2 * BLEED) / stage.w, (fit.h + 2 * BLEED) / stage.h);
  /* The cover draws a screenshot pixel for pixel. Align the frame inside its clip to a device pixel.
     Moving the clip with it would change the rows or columns captured from the player. */
  const offset = (n: number) => snapDpr ? Math.round(n * snapDpr) / snapDpr : n;
  return `translate(${offset((fit.w - stage.w * k) / 2)}px, ${offset((fit.h - stage.h * k) / 2)}px) scale(${k})`;
}
