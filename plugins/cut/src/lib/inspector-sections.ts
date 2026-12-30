/**
 * Where each section of the inspector is: its tab, and for a tab with several pages (the picture's, the sound's, the
 * color's) the page. A tab or a page shows only when what is in hand has a section on it.
 */
export type InspectorTab = 'text' | 'wordart' | 'picture' | 'sound' | 'speed' | 'motion' | 'color' | 'more' | 'transition';
export type InspectorPage = 'basic' | 'cutout' | 'mask' | 'beauty' | 'color' | 'voice' | 'scene' | 'filter' | 'hsl' | 'curves' | 'wheels' | 'board';
export type InspectorKind = 'video' | 'image' | 'audio' | 'page' | 'text' | 'caption' | 'layer' | 'multiple' | 'transition';
export interface InspectorPlace { tab: InspectorTab; page?: InspectorPage }

const CLIP_TABS: readonly InspectorTab[] = ['picture', 'sound', 'speed', 'motion', 'color', 'more', 'transition'];
/* words open on the words: what they say, their looks and their motion, then what any picture has */
const WORDS_TABS: readonly InspectorTab[] = ['text', 'wordart', 'motion', 'picture', 'color', 'sound', 'speed', 'more', 'transition'];

/** The pages of the tabs that have them, in order. */
const PAGES: Partial<Record<InspectorTab, readonly InspectorPage[]>> = {
  picture: ['basic', 'cutout', 'mask', 'beauty', 'color'],
  sound: ['basic', 'voice', 'scene'],
  color: ['filter', 'basic', 'hsl', 'curves', 'wheels', 'board'],
};

const PLACES: Readonly<Record<string, InspectorPlace>> = {
  text: { tab: 'text' },
  'text-looks': { tab: 'text' },
  typography: { tab: 'text' },
  'text-edge': { tab: 'text' },
  'wordart-mine': { tab: 'wordart' },
  'wordart-basic': { tab: 'wordart' },
  wordart: { tab: 'wordart' },
  motion: { tab: 'motion' },
  cutout: { tab: 'picture', page: 'cutout' },
  'cutout-edge': { tab: 'picture', page: 'cutout' },
  'cutout-outline': { tab: 'picture', page: 'cutout' },
  'cutout-all': { tab: 'picture', page: 'cutout' },
  mask: { tab: 'picture', page: 'mask' },
  'mask-shape': { tab: 'picture', page: 'mask' },
  'mask-follow': { tab: 'picture', page: 'mask' },
  /* the color of words: with their picture, where nobody looks for it first */
  tone: { tab: 'picture', page: 'color' },
  'tone-filter': { tab: 'picture', page: 'color' },
  beauty: { tab: 'picture', page: 'beauty' },
  'beauty-adjust': { tab: 'picture', page: 'beauty' },
  'beauty-all': { tab: 'picture', page: 'beauty' },
  sound: { tab: 'sound', page: 'basic' },
  duck: { tab: 'sound', page: 'basic' },
  loudness: { tab: 'sound', page: 'basic' },
  speech: { tab: 'sound', page: 'basic' },
  equalizer: { tab: 'sound', page: 'basic' },
  sides: { tab: 'sound', page: 'basic' },
  voice: { tab: 'sound', page: 'voice' },
  voices: { tab: 'sound', page: 'voice' },
  scene: { tab: 'sound', page: 'scene' },
  timing: { tab: 'speed' },
  speed: { tab: 'speed' },
  'source-part': { tab: 'speed' },
  'color-mine': { tab: 'color', page: 'filter' },
  filter: { tab: 'color', page: 'filter' },
  'color-extra': { tab: 'color', page: 'basic' },
  'color-extra-curves': { tab: 'color', page: 'curves' },
  'color-measured': { tab: 'color', page: 'basic' },
  adjust: { tab: 'color', page: 'basic' },
  'adjust-light': { tab: 'color', page: 'basic' },
  'adjust-effects': { tab: 'color', page: 'basic' },
  hsl: { tab: 'color', page: 'hsl' },
  curves: { tab: 'color', page: 'curves' },
  wheels: { tab: 'color', page: 'wheels' },
  board: { tab: 'color', page: 'board' },
  /* on every page of the color (the layers: but the filter's, which is over all of them) */
  'color-layers': { tab: 'color' },
  'color-all': { tab: 'color' },
  /* when a picture is on, and for how long: it has no speed */
  time: { tab: 'more' },
  source: { tab: 'more' },
  'effects-preview': { tab: 'more' },
  'advanced-properties': { tab: 'more' },
  advanced: { tab: 'more' },
  transition: { tab: 'transition' },
};

/** Where a section is; one not named here (a page's own properties, its place, its edges) is with the picture. */
export function inspectorPlace(id: string): InspectorPlace {
  return PLACES[id] ?? { tab: 'picture', page: 'basic' };
}

export function inspectorTabs(ids: readonly string[]): InspectorTab[] {
  const available = new Set(ids.map((id) => inspectorPlace(id).tab));
  return (available.has('text') ? WORDS_TABS : CLIP_TABS).filter((tab) => available.has(tab));
}

/** A tab's pages that have something on them, in order; none for a tab that is one page. */
export function inspectorPages(ids: readonly string[], tab: string): InspectorPage[] {
  const available = new Set(ids.map(inspectorPlace).filter((place) => place.tab === tab).map((place) => place.page));
  return (PAGES[tab as InspectorTab] ?? []).filter((page) => available.has(page));
}

/** What was looked at last, where what is in hand has it too (a silent still after a video has no sound), else the first. */
export function inspectorChoice<T extends string>(preferred: string | undefined, available: readonly T[]): T | undefined {
  return available.find((one) => one === preferred) ?? available[0];
}

/** Fields on another tab or page, and in folded groups, are passed over by Tab from one number to the next. */
export function inspectorFieldVisible(element: { closest: (selector: string) => unknown }): boolean {
  return !element.closest('[hidden], [data-inspector-folded="true"]');
}
