/**
 * Where a layer of a clip's color works (`--of-place`, plugins/film/lib/layer-place.mjs), as the inspector and the
 * handles on the picture change it: in a shape, or on the people in it. Its numbers are a mask's, and its keyframes are
 * changed as a mask's are (lib/mask-keys): so both are given to those functions by a mask's names, and taken back.
 *
 * Pure: no React, no DOM, so `node --test` runs it.
 */
import { MASK_NUMBERS, PERSON_FEATHER, declared, flipWays, inLayer, maskDefault, placeOf, placeProp, type Flip, type KeyedProp, type Mask, type MaskBox, type MaskProp, type Motion, type Place } from '@openfilm/film/page';
import { seenMask } from './flip-look.ts';
import { maskAt } from './mask-keys.ts';

/** A new shape's edge on a color: soft, so that where the layer ends is not a line. */
const SOFT = 20;
const propOf = (n: (typeof MASK_NUMBERS)[number], layer: number) => `color-${inLayer(`place-${n}`, layer)}` as KeyedProp;

/** The keyframes of layer `layer`'s place among a clip's, by a mask's names. */
export const placeMotion = (motion: Motion, layer: number): Motion =>
  Object.fromEntries(MASK_NUMBERS.flatMap((n) => { const keys = motion[propOf(n, layer)]; return keys?.length ? [[`mask-${n}`, keys]] : []; })) as Motion;
/** A clip's keyframes with those of layer `layer`'s place `its`. */
export function withPlaceMotion(motion: Motion, layer: number, its: Motion): Motion {
  const next = { ...motion };
  for (const n of MASK_NUMBERS) {
    const keys = its[`mask-${n}` as MaskProp];
    if (keys?.length) next[propOf(n, layer)] = keys; else delete next[propOf(n, layer)];
  }
  return next;
}

/** Where layer `layer` of a clip works, as its style says; null: everywhere. */
export const placeIn = (style: string | undefined, layer: number): Place | null => placeOf(declared(style ?? '', placeProp(layer)));
/** Which ways a clip's picture is turned over. */
export const flipOf = (style: string | undefined): Flip | null => flipWays(declared(style ?? '', '--of-flip'));
/** The place as it is seen `at` seconds into the clip. */
export const placeSeen = (place: Place, its: Motion, at: number, flip: Flip | null): Place => seenMask(maskAt(place, its, at), flip);

/** What a layer is given when it is to work in `shape` (null: everywhere), from the place it had: the same spot, size and side of the edge where the shape has them. `picture`: the size of the clip's own. */
export function placeDefault(shape: Place['shape'] | null, picture: MaskBox | null, was: Place | null): Place | null {
  if (!shape) return null;
  const invert = was?.invert ?? false;
  if (shape === 'person') return { shape, x: 50, y: 50, w: 50, h: 50, rotate: 0, radius: 0, feather: PERSON_FEATHER, invert };
  const from = was && was.shape !== 'person' ? was as Mask : null, next = maskDefault(shape, picture, from);
  return from ? next : { ...next, feather: SOFT, invert };
}
