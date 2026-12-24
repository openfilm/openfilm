export type BeautyKey =
  | 'smooth'
  | 'light'
  | 'warm'
  | 'rosy'
  | 'detail'
  | 'even'
  | 'darkCircles'
  | 'eyeBright'
  | 'teeth'
  | 'slim'
  | 'jaw'
  | 'chin'
  | 'eyes'
  | 'nose'
  | 'lip'
  | 'blush'
  | 'shadow'
  | 'blemish'
  | 'highlights'
  | 'smileLines'
  | 'smallFace'
  | 'cheekbones'
  | 'forehead'
  | 'eyeDistance'
  | 'eyeHeight'
  | 'browHeight'
  | 'noseWing'
  | 'noseLength'
  | 'mouthSize'
  | 'mouthHeight'
  | 'smile';
export type BodyKey = 'bodyLegs' | 'bodySlim' | 'bodyZoom';
export type OutlineStyle = 'solid' | 'dashed' | 'glow';
/** `…Area`: where a body control works, null where the clip does not say (`bodyArea` then). */
export type VideoEffects = Record<BeautyKey | BodyKey, number> & Record<`${BodyKey}Area`, number[] | null> & {
  cutout: boolean;
  mode: number;
  track?: string;
  edge: number;
  shrink: number;
  despill: number;
  keyTolerance: number;
  keySoftness: number;
  keyColor: string;
  outline: number;
  outlineOffset: number;
  outlineStyle: OutlineStyle;
  outlineColor: string;
  lipColor: string;
  blushColor: string;
  shadowColor: string;
  quality: number;
  texture: number;
  protectGlasses: number;
  bypass: boolean;
};
export const BEAUTY_KEYS: readonly BeautyKey[];
export const BODY_KEYS: readonly BodyKey[];
export function bodyArea(key: BodyKey, ratio?: number): number[];
export const OUTLINE_STYLES: readonly OutlineStyle[];
export const SIGNED_KEYS: readonly (keyof VideoEffects)[];
type NumberKey = Exclude<keyof VideoEffects, 'track' | 'keyColor' | 'outlineStyle' | 'outlineColor' | 'lipColor' | 'blushColor' | 'shadowColor' | `${BodyKey}Area`>;
export const VISION_DEFAULTS: Readonly<Record<NumberKey, number>>;
export const VISION_PROPERTIES: Readonly<Record<NumberKey, string>>;
export function videoEffects(read: (property: string) => string | undefined): VideoEffects;
export function hasBeauty(value: VideoEffects): boolean;
export function hasBody(value: VideoEffects): boolean;
export function faceMaskKey(value: VideoEffects): string;
export function hasVideoEffects(value: VideoEffects): boolean;
export function reuseAnalysis(before: number, time: number, playing: boolean, mode?: number): boolean;
export function analysisKey(src: string, time: number, beauty: boolean): string;
export class AnalysisCache<T = unknown> {
  constructor(maxBytes?: number);
  bytes: number;
  get(key: string): T | null;
  set(key: string, value: T, bytes: number): void;
}
