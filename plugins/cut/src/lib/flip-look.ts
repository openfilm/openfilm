/**
 * A picture turned over (SPEC.md `--of-flip`) is mirrored whole about its box's middle, and with it all that its CSS
 * says of the box: which edges are cropped, where the picture sits, its corners, which edges fade, its mask, the way
 * its shadow falls. The inspector and the stage show and set these as they are seen; each function here turns one from
 * what is written to what is seen, and back, the same way.
 */
import { flipWays, mirroredPath, type Fade, type Flip, type Place, type Shadow } from '@openfilm/film/page';
import type { LookRead } from './look.ts';

export { flippedCrop as seenCrop, flippedFraming as seenFraming } from '@openfilm/film/page';

/** Which ways a thing's picture is turned over; null: neither. */
export const flipIn = (read: LookRead): Flip | null => flipWays(read('--of-flip'));

type Corners = [number, number, number, number];

/** Its corners (top left, top right, bottom right, bottom left). */
export function seenCorners(corners: Corners, flip: Flip | null): Corners {
  const [tl, tr, br, bl] = flip?.x ? [corners[1], corners[0], corners[3], corners[2]] as Corners : corners;
  return flip?.y ? [bl, br, tr, tl] : [tl, tr, br, bl];
}

export function seenFade(fade: Fade, flip: Flip | null): Fade {
  const { top, right, bottom, left } = fade.sides;
  return flip ? { ...fade, sides: { top: flip.y ? bottom : top, right: flip.x ? left : right, bottom: flip.y ? top : bottom, left: flip.x ? right : left } } : fade;
}

export function seenShadow<S extends Pick<Shadow, 'x' | 'y'>>(shadow: S, flip: Flip | null): S {
  /* no −0: it would be written so */
  return flip ? { ...shadow, x: flip.x ? 0 - shadow.x : shadow.x, y: flip.y ? 0 - shadow.y : shadow.y } : shadow;
}

/**
 * Each of a mask's shapes is the same left and right of its own upright: turned over, it is that shape turned the other
 * way. One drawn by hand is not: it is mirrored too. (The people in a picture are found wherever they are.)
 */
export function seenMask<M extends Place>(mask: M, flip: Flip | null): M {
  if (!flip || mask.shape === 'person') return mask;
  const turned = flip.x === flip.y ? mask.rotate + 180 : flip.x ? -mask.rotate : 180 - mask.rotate;
  return {
    ...mask, x: flip.x ? 100 - mask.x : mask.x, y: flip.y ? 100 - mask.y : mask.y, rotate: ((((turned + 180) % 360) + 360) % 360) - 180 || 0,
    ...(mask.path && flip.x !== flip.y ? { path: mirroredPath(mask.path) } : {}),
  };
}
