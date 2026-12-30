import { keptCrop, largestCrop } from 'openfilm/kernel/cover-crop';
import { socialCoverRatios } from 'openfilm/kernel/social-profiles';
import type { StudioHost } from '../../../lib/host';
import { sameFile, type CoverSet, type CoverSlot, type Platform, type Source } from './model.ts';

export interface Size { w: number; h: number }
export type Crop = Size & { x: number; y: number };
export const coverRatios = {
  '16:9': { w: 16, h: 9 }, '9:16': { w: 9, h: 16 },
  '3:4': { w: 3, h: 4 }, '4:3': { w: 4, h: 3 },
  '4:5': { w: 4, h: 5 }, '1:1': { w: 1, h: 1 },
};
export type Ratio = keyof typeof coverRatios;
export const allRatios = Object.keys(coverRatios) as Ratio[];

export function previewRatios(platform?: Platform): Ratio[] {
  return socialCoverRatios(platform) as Ratio[];
}

export const coverSlots: CoverSlot[] = ['original', ...allRatios];

export function savedCovers(copy: CoverSet): Partial<Record<CoverSlot, string>> {
  return copy.cover ? { ...copy.covers, [copy.coverRatio ?? 'original']: copy.cover } : {};
}

/** A crop never overwrites another ratio. Keep the original too when cropping a new image for the first time. */
export function editCover(copy: CoverSet, slot: CoverSlot, image: string, original?: string): CoverSet {
  const versions = savedCovers(copy);
  if (original && !versions.original) versions.original = original;
  if (image) versions[slot] = image;
  else delete versions[slot];
  const previous = copy.coverRatio ?? 'original';
  const primary = image ? slot : versions[previous] ? previous : coverSlots.find(key => versions[key]);
  if (!primary) return { cover: '' };
  const cover = versions[primary]!;
  delete versions[primary];
  if (primary === 'original' && !Object.keys(versions).length) return { cover };
  return { cover, coverRatio: primary, covers: versions };
}

export function zoomCrop(crop: Crop, zoom: number, img: Size, stage: Size): Crop {
  const full = largestCrop(img, stage);
  const w = full.w / zoom, h = full.h / zoom;
  return keptCrop({ w, h, x: crop.x + (crop.w - w) / 2, y: crop.y + (crop.h - h) / 2 }, img, stage);
}

/** Preserve an exact target ratio in integer pixels. No upscaling or partial pixels at the edges. */
export function outputSize(area: Size, side: number, ratio?: Ratio): Size | null {
  if (![area.w, area.h, side].every(n => Number.isFinite(n) && n > 0)) return null;
  const scale = Math.min(1, side / Math.max(area.w, area.h));
  if (!ratio) return { w: Math.max(1, Math.round(area.w * scale)), h: Math.max(1, Math.round(area.h * scale)) };
  const { w, h } = coverRatios[ratio];
  const units = Math.floor(Math.min(area.w * scale / w, area.h * scale / h) + 1e-8);
  return units ? { w: w * units, h: h * units } : null;
}

/** Keep the same limits as the native drag and handoff validators. Re-encode so no file metadata is carried across. */
export function coverJPEG(image: HTMLImageElement, purpose: 'cover' | 'writing', selection?: { crop: Crop; ratio: Ratio }): string {
  const area = selection?.crop ?? { x: 0, y: 0, w: image.naturalWidth, h: image.naturalHeight };
  const canvas = document.createElement('canvas');
  const context = canvas.getContext('2d', { alpha: false });
  if (!context) throw new Error('Canvas unavailable');
  const writing = purpose === 'writing';
  for (const side of writing ? [640, 480] : [1600, 1280, 960, 720]) {
    const size = outputSize(area, side, selection?.ratio);
    if (!size) break;
    canvas.width = size.w;
    canvas.height = size.h;
    context.drawImage(image, area.x, area.y, area.w, area.h, 0, 0, size.w, size.h);
    const jpeg = canvas.toDataURL('image/jpeg', side === 1600 ? 0.9 : 0.8);
    if (jpeg.startsWith('data:image/jpeg;base64,') && jpeg.length <= (writing ? 340_000 : 440_000)) return jpeg;
  }
  throw new Error('Invalid cover image');
}

/** Re-encode local pictures and decoded frames. Keep drafts bounded and drop file metadata. */
export async function localJPEG(input: string | Blob, purpose: 'cover' | 'writing' = 'cover'): Promise<string> {
  const image = new Image();
  const url = typeof input === 'string' ? input : URL.createObjectURL(input);
  try {
    image.src = url;
    await image.decode();
    return coverJPEG(image, purpose);
  } finally {
    if (typeof input !== 'string') URL.revokeObjectURL(url);
  }
}

/** A variant must still point to the exact local file from which its frame was taken. */
export async function verifiedFrame(
  source: Source, seconds: number, media: Pick<NonNullable<StudioHost['social']>, 'inspect' | 'frame'>,
  active: () => boolean,
): Promise<string | null> {
  const unchanged = async () => {
    const info = await media.inspect(source.path);
    return active() && !!info && sameFile(source, info);
  };
  if (!active() || !await unchanged()) return null;
  const frame = await media.frame(source.path, seconds);
  return frame && active() && await unchanged() ? frame : null;
}
