/** Platform choices fill the same editable settings as the default video preset. */
import { DELIVERY_LOUDNESS, exportPreset, keptLoudness, presetFps, type ExportQuality, type ExportVideoCodec, type FilmFrameFill, type FilmFrameId } from '@openfilm/film/page';

export interface VideoExportSettings {
  /** 'default', 'custom', or a platform id. */
  preset: string;
  codec: ExportVideoCodec;
  shortEdge: number;
  fps: number | 'source';
  quality: ExportQuality;
  /** A delivery's target in place of the quality (export-spec TARGET_CODECS): the picture's bitrate, or the whole
      file's size; null: the quality. */
  target: 'bitrate' | 'size' | null;
  /** The picture's bitrate asked, in Mb/s. */
  targetMbps: number;
  /** The file's size asked, in MB of a million bytes: under the limit however it is counted. */
  targetMB: number;
  frame: FilmFrameId | 'current';
  fill: FilmFrameFill;
  audio: boolean;
  burn: boolean;
  sidecar: 'none' | 'srt' | 'vtt' | 'txt';
  timecodes?: boolean;
  /** The whole film's loudness in LUFS, true peaks under -1 dBTP; null: as mixed, the default. What the preview is
      heard at too (the film library's lib/delivery-loudness). */
  loudness: number | null;
  /** The person picked the loudness (a number kept without it was the default before 0.5.0, not a choice). */
  loudnessChosen?: boolean;
}

export const DEFAULT_VIDEO_EXPORT: VideoExportSettings = {
  preset: 'default',
  codec: 'h264',
  shortEdge: 1080,
  fps: 'source',
  quality: 'high',
  target: null,
  targetMbps: 8,
  targetMB: 50,
  frame: 'current',
  fill: 'contain',
  audio: true,
  burn: true,
  sidecar: 'none',
  loudness: DELIVERY_LOUDNESS,
};

export function videoExportPreset(id: string, projectFps: number): VideoExportSettings {
  const platform = exportPreset(id);
  return platform
    ? {
        ...DEFAULT_VIDEO_EXPORT,
        preset: platform.id,
        frame: platform.frame,
        shortEdge: platform.shortEdge,
        fps: presetFps(platform, projectFps),
        burn: platform.burnSubtitles,
      }
    : { ...DEFAULT_VIDEO_EXPORT };
}

/** The rate a file is made at: a platform's for this film, the project's own, or the one picked. */
export function videoExportFps(settings: VideoExportSettings, projectFps: number): number {
  const platform = exportPreset(settings.preset);
  if (platform) return presetFps(platform, projectFps);
  return settings.fps === 'source' ? projectFps : settings.fps;
}

/**
 * Editing a preset makes a custom configuration; picking a preset explicitly replaces that label as well. A platform's
 * rate goes along as a number only where it is not the project's: one that is follows the project.
 */
export function patchVideoExport(
  current: VideoExportSettings,
  patch: Partial<VideoExportSettings>,
  projectFps?: number,
): VideoExportSettings {
  let fps = current.fps;
  if (projectFps !== undefined && exportPreset(current.preset)) {
    const platform = videoExportFps(current, projectFps);
    fps = platform === projectFps ? 'source' : platform;
  }
  if (Object.entries(patch).every(([key, value]) => (key === 'fps' ? fps : current[key as keyof VideoExportSettings]) === value))
    return current;
  return { ...current, fps, ...patch, preset: patch.preset ?? 'custom' };
}

const isDefault = (video: VideoExportSettings): boolean => Object.entries(DEFAULT_VIDEO_EXPORT).every(
  ([key, value]) => key === 'preset' || video[key as keyof VideoExportSettings] === value
);

/**
 * Settings kept from another project: a rate picked there was for that film, and this one starts at its own (one kept
 * at 30 made every 25 fps project's file 30). With nothing else changed they are the default again.
 */
export function videoExportElsewhere(video: VideoExportSettings): VideoExportSettings {
  if (video.fps === 'source' || exportPreset(video.preset)) return video;
  const own: VideoExportSettings = { ...video, fps: 'source' };
  return isDefault(own) ? { ...own, preset: 'default' } : own;
}

/** Keep older video settings. As before, opening Export starts with sound enabled. */
export function readVideoExport(raw?: Partial<VideoExportSettings>): VideoExportSettings {
  const video = { ...DEFAULT_VIDEO_EXPORT, ...raw, audio: true };
  video.loudness = keptLoudness(raw ? raw.loudness : DEFAULT_VIDEO_EXPORT.loudness, raw?.loudnessChosen === true);
  if (raw?.preset === 'default' || raw?.preset === 'custom' || exportPreset(raw?.preset)) return video;
  return { ...video, preset: isDefault(video) ? 'default' : 'custom' };
}

export const NLE_FPS = [23.976, 24, 25, 29.97, 30, 50, 59.94, 60];

/** Nearest editor frame rate within 0.05 fps (so 30 matches 30 rather than 29.97, and 24 matches 24 rather than 23.976). */
export function nleSourceFpsOf(fps: number | null | undefined): number | null {
  if (fps == null || !Number.isFinite(fps) || fps <= 0) return null;
  const nearest = NLE_FPS.reduce((best, f) => (Math.abs(f - fps) < Math.abs(best - fps) ? f : best));
  return Math.abs(nearest - fps) < 0.05 ? nearest : null;
}

/** The old separate social page becomes one video preset, preserving its quality and subtitle choices. */
export function legacySocialVideo(
  id: string,
  quality: ExportQuality | undefined,
  subtitles: 'auto' | 'on' | 'off' | undefined,
  projectFps: number
): VideoExportSettings {
  const video = videoExportPreset(id, projectFps);
  return patchVideoExport(video, {
    quality: quality ?? video.quality,
    burn: subtitles === 'on' ? true : subtitles === 'off' ? false : video.burn,
  });
}
