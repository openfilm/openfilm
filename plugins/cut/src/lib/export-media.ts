import { filmSrcKind, type TimelineBlock } from '@openfilm/film/page';

export interface MediaExportClip {
  id: string;
  label: string;
  format: 'MP4' | 'WAV';
  fromMs: number;
  toMs: number;
}

export function mediaExportClip(block: TimelineBlock): MediaExportClip | null {
  if (!block.clipId || !block.src || /^([a-z][a-z0-9+.-]*:|\/\/)/i.test(block.src) || block.endMs <= block.startMs) return null;
  const kind = filmSrcKind(block.src);
  if (kind !== 'video' && kind !== 'sound') return null;
  const fromMs = block.inMs ?? 0;
  return {
    id: block.clipId,
    label: block.title || block.clipId,
    format: block.kind === 'video' ? 'MP4' : 'WAV',
    fromMs,
    toMs: fromMs + (block.endMs - block.startMs) * (block.speed ?? 1),
  };
}
