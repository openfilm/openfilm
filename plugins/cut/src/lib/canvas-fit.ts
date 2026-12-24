/**
 * A film's canvas changing shape: the canvas takes the new shape with its short side kept (a
 * 1920×1080 film made 3:4 is 1080×1440), and each picture is fitted to it on its own. A picture's place is read as
 * two shares: its size as a share of the size that fits it whole in the canvas (1: it meets the canvas's edges
 * one way), and its center as a share of the canvas from the canvas's center. Both are kept, so a full-frame video
 * stays full-frame in any shape, a portrait photo on another clip fits by its own height, a title halfway up stays
 * halfway up, and shapes picked one after another never shrink anything.
 *
 * A video or still without a box is the canvas (its picture fitted inside by CSS). Fitted whole (`contain`), it is
 * given a box of its picture's shape once the canvas is another, as it would be if dropped on that canvas: else its
 * box would be the whole canvas, bars and all, and what is done in % of the box (faded edges, a crop, a mask, round
 * corners) would land on the bars. Filling the canvas (`cover`, `fill`), it is left without one. A page is written its
 * box. A page that sets no size of its own is laid out at the canvas's: it is given the old canvas as its `size`, so
 * it is scaled as a video is rather than laid out again in the new shape.
 */
import { filmSrcKind, pictureRect, type FilmBox, type FilmSrcKind } from '@openfilm/film/page';

/* what a canvas may be, and the one a film's first picture gives it: the film library's, whose Library beside a film goes by it too */
export { CANVAS_AREA_MAX, CANVAS_SIDE, canvasFor, canvasOfFirst, canvasPicked, canvasSide, originalShape, shaped } from '@openfilm/film/page';

type Size = { w: number; h: number };

/**
 * A picture clip as the fit needs it: its kind, its picture's own size (unknown: the old canvas), its box if any, for
 * a page, whether it sets no size of its own (`reflows`) and the `size` its clip gives it, and for a video or still,
 * its `object-fit` and `object-position` as the film's CSS makes them.
 */
export interface CanvasClip {
  id: string; kind: FilmSrcKind | null; own?: Size | null; box?: FilmBox | null; reflows?: boolean; size?: Size | null;
  fit?: string | null; position?: readonly [number, number] | null;
}

/** A clip on the new canvas: its box, and for a page laid out at the old canvas, that size. */
export interface CanvasFit { id: string; box: FilmBox; size?: Size }

/** The size of a picture shaped `ratio` (width / height) that fits whole in `canvas`, meeting its edges one way. */
const fitted = (ratio: number, canvas: Size): Size => (
  canvas.w / canvas.h > ratio ? { w: canvas.h * ratio, h: canvas.h } : { w: canvas.w, h: canvas.w / ratio }
);

/** Where `contain` puts a picture `own` in size on the whole `canvas`, `position` its `object-position` in %. */
const contained = (own: Size, canvas: Size, [px, py]: readonly [number, number] = [50, 50]) => {
  const { w, h } = fitted(own.w / own.h, canvas);
  return { x: ((canvas.w - w) * px) / 100, y: ((canvas.h - h) * py) / 100, w, h, r: 0 };
};

/**
 * Each picture clip's box on the new canvas `to` (the old one is `from`), each clip fitted on its own: the same
 * share of its fitted size, its center the same share of the canvas from the canvas's center. Sounds are left out,
 * and so are videos and stills without a box that fill the canvas whatever its shape (cover, fill) or whose picture
 * is the new canvas's shape: they stay the canvas.
 */
export function fitToCanvas(clips: readonly CanvasClip[], from: Size, to: Size): CanvasFit[] {
  const out: CanvasFit[] = [];
  for (const clip of clips) {
    if (!clip.kind || clip.kind === 'sound') continue;
    /* a video or still that is the canvas: its picture where contain puts it, if its own size is known */
    const free = clip.kind !== 'page' && !clip.box;
    if (free && (!(clip.own && clip.own.w > 0 && clip.own.h > 0) || (clip.fit ?? 'contain') !== 'contain')) continue;
    const own = clip.own && clip.own.w > 0 && clip.own.h > 0 ? clip.own : from;
    const at = free ? contained(own, from, clip.position ?? undefined) : pictureRect(clip.kind, own, from, clip.box ?? undefined);
    if (!(at.w > 0 && at.h > 0)) continue;
    /* the box's shape; its picture's own when they differ only by rounding (a box written in whole px), so shapes
       picked one after another do not drift */
    const ownRatio = own.w / own.h;
    const ratio = Math.abs(at.w / at.h / ownRatio - 1) < 0.01 ? ownRatio : at.w / at.h;
    const share = at.w / fitted(ratio, from).w;
    const fit = fitted(ratio, to);
    const w = fit.w * share, h = fit.h * share;
    const cx = to.w / 2 + ((at.x + at.w / 2 - from.w / 2) / from.w) * to.w;
    const cy = to.h / 2 + ((at.y + at.h / 2 - from.h / 2) / from.h) * to.h;
    /* whole px; an edge within 2 px of the canvas's meets it, so rounding never leaves a hairline of black */
    const near = (v: number, edge: number) => (Math.abs(v - edge) <= 2 ? edge : Math.round(v));
    const left = near(cx - w / 2, 0), top = near(cy - h / 2, 0);
    const box: FilmBox = { x: left, y: top, w: near(cx + w / 2, to.w) - left, h: near(cy + h / 2, to.h) - top };
    if (free && box.x === 0 && box.y === 0 && box.w === to.w && box.h === to.h) continue;
    if (at.r) box.r = at.r;
    out.push(clip.kind === 'page' && clip.reflows && !clip.size ? { id: clip.id, box, size: { w: from.w, h: from.h } } : { id: clip.id, box });
  }
  return out;
}

/**
 * The film's first picture's own size, which "Fit (original)" fits the canvas to: the earliest clip on the film with a
 * picture whose size the preview knows (`spans`). A page that sets no size of its own is laid out at the canvas's, so it
 * is passed over for a picture that has one. A film of such pages alone was made for its canvas: the `stage` it has, or
 * once that is another, the one its pages kept as their `size` (a line of words keeps its box's, far smaller).
 */
export function firstPictureSize(
  clips: readonly { id: string; src: string; at?: number | null; sound?: unknown; size?: Size | null }[],
  spans: readonly { id: string; w?: number; h?: number; reflows?: true }[],
  stage: Size | null = null,
): Size | null {
  const sized = new Map(spans.filter((span) => span.w && span.h && !span.reflows).map((span) => [span.id, { w: span.w!, h: span.h! }]));
  const pictures = clips.filter((clip) => !clip.sound && filmSrcKind(clip.src) !== 'sound');
  const first = pictures.filter((clip) => sized.has(clip.id)).sort((a, b) => (a.at ?? 0) - (b.at ?? 0))[0];
  if (first) return sized.get(first.id) ?? null;
  const reflows = new Set(spans.filter((span) => span.reflows).map((span) => span.id));
  const pages = pictures.filter((clip) => reflows.has(clip.id));
  if (pages.some((clip) => !clip.size)) return stage;
  return pages.map((clip) => clip.size!).filter((size) => Math.min(size.w, size.h) >= 480).sort((a, b) => b.w * b.h - a.w * a.h)[0] ?? null;
}
