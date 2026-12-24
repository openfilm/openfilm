/**
 * A filter of the library as a clip wears it: a color grade, written into the clip's CSS `filter` as one SVG filter in
 * a data URL (`url("data:image/svg+xml,…#openfilm-look")`), first in the list so the inspector's adjustments go after
 * it and a mask's stroke stays last. The grade mixes the channels, sets the saturation and bends a tone curve per
 * channel; how strongly is how far each of those goes from leaving the picture as it is. The SVG says which filter it
 * is and how strong (`data-look='filters/teal-orange 0.8'`), so the inspector reads it back.
 *
 * Pure: no React, no DOM, so `node --test` runs it.
 */
import { LOOK_FILTER_ID, gradeFilter } from '../../lib/look-filter.mjs';
import { filterParts } from '../../lib/clip-mask.mjs';

/** A grade, as the library writes it (the Library's data: the editor's `Grade`). */
import type { Grade } from 'openfilm/studio';
export type { Grade };

export { LOOK_FILTER_ID, gradeFilter };

/** Whether a filter function is a library filter's grade. */
export const isLookPart = (p: { name: string; args: string }) => p.name === 'url'
  && /^["']?data:image\/svg\+xml,/.test(p.args) && new RegExp(`#${LOOK_FILTER_ID}["']?$`).test(p.args);

const LOOK_RE = /data-look='([^' ]+) (\d*\.?\d+)'/;

/** Which library filter a clip's `filter` has, and how strong; null: none. */
export function gradeOf(filter: string | undefined): { id: string; amount: number } | null {
  const part = (filterParts(filter) ?? []).find(isLookPart);
  if (!part) return null;
  let svg: string;
  try { svg = decodeURIComponent(part.args.replace(/^["']?data:image\/svg\+xml,/, '')); } catch { return null; }
  const m = LOOK_RE.exec(svg);
  return m ? { id: m[1]!, amount: Number(m[2]) } : null;
}

/**
 * A clip's `filter` with `look` (a grade's filter function) in place of the one it has, first; null `look`: taken off.
 * The adjustments, shadow and stroke are kept as they are. Null: no filter left.
 */
export function withGrade(filter: string | undefined, look: string | null): string | null {
  const parts = filterParts(filter);
  /* a filter written by hand the panel cannot read: the look in its place */
  const kept = parts ? parts.filter((p) => !isLookPart(p)).map((p) => `${p.name}(${p.args})`) : [];
  const out = [...(look ? [look] : []), ...kept].join(' ');
  return out || null;
}
