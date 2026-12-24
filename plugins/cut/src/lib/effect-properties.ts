/**
 * What the cutout page and the retouching page write into a clip's style: every property of each, so all of a page can
 * be put on another clip (inspector-effects' "Apply to all", lib/clip-attrs' paste) or taken off. Pure.
 */
import { BODY_KEYS, VISION_PROPERTIES, type BodyKey } from '@openfilm/film/page';

/** Where on the picture a body control works. */
export const areaProperty = (tool: BodyKey) => `${VISION_PROPERTIES[tool]}-area`;

const numbers = (of: (property: string) => boolean) => Object.values(VISION_PROPERTIES).filter(of);
export const CUTOUT_PROPERTIES: readonly string[] = [
  ...numbers((p) => p.startsWith('--of-cutout')), '--of-cutout-color', '--of-cutout-track', '--of-cutout-outline-color', '--of-cutout-outline-style',
];
export const BEAUTY_PROPERTIES: readonly string[] = [
  ...numbers((p) => p.startsWith('--of-beauty') || p.startsWith('--of-body')),
  '--of-beauty-lip-color', '--of-beauty-blush-color', '--of-beauty-shadow-color', ...BODY_KEYS.map(areaProperty),
];
