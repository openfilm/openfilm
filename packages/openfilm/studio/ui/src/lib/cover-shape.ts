/**
 * A post's cover in its own shape (River, 2026-12-05: covers are not all of one shape, as the cards are not, so no two
 * posts look alike), between the tallest and the widest a cover is shown: 4:5 (the tallest a feed shows a picture
 * whole) to 5:2 (an article's banner on X). A picture past them is framed to one of them as it is put on
 * (library/ArticleCoverCrop); one already published past them is shown whole over itself blurred.
 */
import * as React from 'react';

export const COVER_TALLEST = 4 / 5;
export const COVER_WIDEST = 5 / 2;

/** A shape held in the range. */
export const coverShapeOf = (shape: number) => Math.min(COVER_WIDEST, Math.max(COVER_TALLEST, shape));
/** Whether a picture of this shape is shown as it is (a hair past the range counts in). */
export const inCoverRange = (shape: number) => shape >= COVER_TALLEST * 0.99 && shape <= COVER_WIDEST * 1.01;

/* each picture's shape once seen */
const seen = new Map<string, number>();

/** A picture's own shape, once it is here. */
export function shapeOfPicture(src: string): Promise<number> {
  const known = seen.get(src);
  if (known) return Promise.resolve(known);
  return new Promise((done, fail) => {
    const img = new Image();
    img.onload = () => { if (!img.naturalWidth || !img.naturalHeight) { fail(new Error('no picture')); return; } const r = img.naturalWidth / img.naturalHeight; seen.set(src, r); done(r); };
    img.onerror = () => fail(new Error('no picture'));
    img.src = src;
  });
}

/**
 * The shape a cover is shown in: its own (as Studio said it with its look, else once the picture is here), held in the
 * range; 16:9 until it is known.
 */
export function useCoverShape(src: string | null, said?: number): number {
  const [shape, setShape] = React.useState<number | null>(() => said ?? (src ? seen.get(src) ?? null : null));
  React.useEffect(() => {
    if (said) { setShape(said); return undefined; }
    if (!src) { setShape(null); return undefined; }
    let gone = false;
    void shapeOfPicture(src).then((r) => { if (!gone) setShape(r); }, () => {});
    return () => { gone = true; };
  }, [src, said]);
  return coverShapeOf(shape ?? 16 / 9);
}
