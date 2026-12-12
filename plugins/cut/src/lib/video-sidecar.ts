import type { ExportRequest, ExportVideoCodec } from '@openfilm/film/page';
import type { VideoExportSettings } from './video-export-preset.ts';

type SidecarRequest = Pick<Extract<ExportRequest, { kind: 'video' }>, 'sidecar' | 'sidecarTracks'>;

type CaptionOptions = {
  desktop: boolean;
  platform: string;
  visibleTracks: number;
  captionCount: number | null;
  merge: boolean;
};

function canMerge({ desktop, platform, visibleTracks }: CaptionOptions): boolean {
  return desktop && /^Mac/i.test(platform) && visibleTracks > 1;
}

/** The default caption count describes only the first visible track. Later tracks may have cues even if it is empty. */
export function videoSidecar(options: CaptionOptions & { codec: ExportVideoCodec; format: VideoExportSettings['sidecar'] }) {
  const { captionCount, codec, format, merge } = options;
  const multiple = canMerge(options);
  const showFormat = codec !== 'png' && (multiple || (captionCount ?? 0) > 0);
  const selected = codec !== 'png' && (format === 'srt' || format === 'vtt');
  const showMerge = multiple && selected;
  const request: SidecarRequest = {};
  if (selected && (captionCount == null || captionCount > 0 || (showMerge && merge))) {
    request.sidecar = format;
    if (showMerge && merge) request.sidecarTracks = 'visible';
  }
  return { showFormat, showMerge, request };
}

/** A standalone subtitle file has its own opt-in. The first track's cue count cannot describe the merged file. */
export function subtitleFile(options: CaptionOptions & { format: 'srt' | 'vtt' | 'txt' }) {
  const { format } = options;
  const showMerge = canMerge(options) && (format === 'srt' || format === 'vtt');
  const merged = showMerge && options.merge;
  const request: Extract<ExportRequest, { kind: 'subtitles' }> = format === 'txt'
    ? { kind: 'subtitles', format }
    : { kind: 'subtitles', format, ...(merged ? { sidecarTracks: 'visible' as const } : {}) };
  return { showMerge, request, count: merged ? null : options.captionCount };
}
