// @ts-check
/**
 * A mask that moves (SPEC.md §1). A clip's mask is its `mask-image` (clip-mask.mjs), and CSS eases none of what is in
 * it: a keyframe of one switches to the next. So each of its numbers can also be said by a custom property (`--mask-x`,
 * `--mask-feather`…: film-doc.mjs MASK_NUMBERS), registered as a number, which keyframes do ease. While a clip has one
 * the mask is written again for each picture, its shape as its `mask-image` has it, with the numbers as they are then:
 * the same CSS as a mask that stands still, its stroke and its faded edges with it, so a preview and an export show
 * the same.
 */
import { declarations, MASK_NUMBERS } from './film-doc.mjs';
import { maskCss, maskOf } from './clip-mask.mjs';

/** Whether some CSS (a style, a film's keyframes) says one of a mask's numbers. */
export const MASK_MOVES = /--mask-(?:x|y|w|h|rotate|feather|radius)\b/;

/** @typedef {{ el: HTMLElement, css?: string, placed?: { w: number, h: number } | null }} Clip */

/** What is drawn of each clip's: for what it was made, and its filters when its mask has a stroke. */
/** @type {WeakMap<object, { key: string, filter: string | null }>} */
const states = new WeakMap();

/** A mask's numbers a clip's keyframes (or its own style) say now, none: null. */
function numbersOf(/** @type {CSSStyleDeclaration} */ css) {
  /** @type {Partial<Record<typeof MASK_NUMBERS[number], number>>} */
  const now = {};
  for (const name of MASK_NUMBERS) {
    const v = Number.parseFloat(css.getPropertyValue(`--mask-${name}`));
    if (Number.isFinite(v)) now[name] = v;
  }
  return Object.keys(now).length ? now : null;
}

const put = (/** @type {HTMLElement} */ el, /** @type {string} */ prop, /** @type {string | null | undefined} */ value) => {
  if (value) el.style.setProperty(prop, value); else el.style.removeProperty(prop);
};
const own = (/** @type {Clip} */ c) => new Map(declarations(c.css ?? '').map(([prop, value]) => [prop, value.replace(/\s*!important\s*$/i, '')]));

/**
 * Clip `c`'s mask as its numbers have it now, on its element. Whether its filters are other ones than before (its
 * mask's stroke is one: maskFilter), for the caller to put on.
 * @param {Clip} c @param {{ w: number, h: number }} stage
 */
export function drawMask(c, stage) {
  const now = numbersOf(getComputedStyle(c.el));
  if (!now) return clearMask(c);
  const box = c.placed && c.placed.w > 0 && c.placed.h > 0 ? c.placed : stage;
  const state = states.get(c);
  const key = JSON.stringify([c.css, box.w, box.h, now]);
  if (state?.key === key) return false;
  const css = own(c);
  const mask = maskOf(css.get('mask-image'), css.get('mask-composite'), box);
  /* an ellipse that turns is drawn the same way all the way round (upright, it would be a gradient for one picture) */
  if (mask?.shape === 'ellipse' && now.rotate === 0) now.rotate = 0.01;
  const next = mask ? maskCss((prop) => css.get(prop), { ...mask, ...now }, box) : null;
  /* no mask, or one written by hand: nothing here to move */
  if (!next) return clearMask(c);
  put(c.el, 'mask-image', next['mask-image']);
  put(c.el, 'mask-composite', next['mask-composite']);
  const filter = next.filter ?? null;
  states.set(c, { key, filter });
  return filter !== (state?.filter ?? null);
}

/** Clip `c`'s own filters with its mask's stroke as it is now; null when its mask does not move, or has none. */
export const maskFilter = (/** @type {object} */ c) => states.get(c)?.filter ?? null;

/** Clip `c`'s mask as its style has it again (nothing moves it now). Whether its filters are other ones. @param {Clip} c */
export function clearMask(c) {
  const state = states.get(c);
  if (!state) return false;
  states.delete(c);
  const css = own(c);
  put(c.el, 'mask-image', css.get('mask-image'));
  put(c.el, 'mask-composite', css.get('mask-composite'));
  return state.filter != null;
}
