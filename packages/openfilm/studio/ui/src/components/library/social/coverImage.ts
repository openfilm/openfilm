import { keptCrop, largestCrop } from 'openfilm/kernel/cover-crop';
import type { StudioHost } from '../../../lib/host';
import { sameFile, type Platform, type Source } from './model.ts';

export interface Size { w: number; h: number }
export type Crop = Size & { x: number; y: number };
export const coverRatios = {
  '16:9': { w: 16, h: 9 }, '9:16': { w: 9, h: 16 },
  '3:4': { w: 3, h: 4 }, '4:3': { w: 4, h: 3 },
  '4:5': { w: 4, h: 5 }, '1:1': { w: 1, h: 1 },
};
export type Ratio = keyof typeof coverRatios;
export const allRatios = Object.keys(coverRatios) as Ratio[];

/** Preferred previews only. Account type and the website still govern the actual cover accepted. */
export function previewRatios(platform?: Platform): Ratio[] {
  switch (platform) {
    case 'xiaohongshu': return ['3:4', '4:3', '1:1'];
    case 'douyin': return ['4:3', '3:4'];
    case 'bilibili': return ['4:3', '16:9'];
    case 'instagram': return ['9:16', '4:5', '1:1'];
    case 'tiktok':
    case 'weixin':
    case 'kuaishou': return ['9:16', '3:4'];
    case 'youtube': return ['16:9', '9:16'];
    default: return ['3:4', '16:9', '9:16'];
  }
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
