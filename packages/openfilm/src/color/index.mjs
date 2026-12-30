// @ts-check
/**
 * `openfilm/color`: how a film's pictures are graded, as the edit's color adjustments and the Color workbench change
 * them and the film plays and renders them: the adjustments (exposure, curves, wheels, HSL…, adjust.mjs), a clip's
 * grade as a chain of transforms (chain.mjs), ASC CTF files read and written (ctf.mjs), a chain edited (edit.mjs),
 * compiled and baked into a LUT (ops.mjs), one whose numbers move (moving.mjs), a page's grade (page-grade.mjs), the
 * curves' splines (bspline.mjs). The
 * page, a worker and Node load it by this name alike (the page's import map; the package's ./color).
 */
export * from './adjust.mjs';
export * from './bspline.mjs';
export * from './chain.mjs';
export { declarations } from '../css-declarations.mjs';
export * from './ctf.mjs';
export * from './edit.mjs';
export * from './key.mjs';
export * from './moving.mjs';
export * from './ops.mjs';
export * from './page-grade.mjs';
export * from './placed.mjs';
export * from './preset.mjs';
export * from './official-looks.mjs';
export * from './measure.mjs';
export * from './scopes.mjs';
export * from './color-match.mjs';
/* the hue curves a person adjusts (adjust.mjs); every hue curve a CTF file may hold is CTF_HUE_CURVES */
export { HUE_CURVES } from './adjust.mjs';
export { HUE_CURVES as CTF_HUE_CURVES } from './ctf.mjs';

/**
 * Types several of them name alike, as this module gives them: a curve as a file holds it (bspline.mjs), an op of a
 * chain (ctf.mjs, which the others name), a compiled op (ops.mjs).
 * @typedef {import('./bspline.mjs').Curve} Curve
 * @typedef {import('./ctf.mjs').ColorOp} ColorOp
 * @typedef {import('./ops.mjs').Step} Step
 */

export * from './extra.mjs';
export * from './extra-diagnostics.mjs';
export * from './assist.mjs';
