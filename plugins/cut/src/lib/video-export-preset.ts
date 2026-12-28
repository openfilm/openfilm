/** Platform choices fill the same editable settings as the default video preset. */
import { DISPLAY_FPS, exportPreset, presetFps, type ExportQuality, type ExportVideoCodec, type FilmFrameFill, type FilmFrameId } from '@openfilm/film/page';
import { DELIVERY_LOUDNESS, keptLoudness } from './delivery-loudness.ts';

export interface VideoExportSettings {
  /** 'default', 'custom', or a platform id. */
  preset: string;
  codec: ExportVideoCodec;
  shortEdge: number;
  fps: number | 'source';
  /** The project a numeric FPS belongs to. Older unmarked numbers follow the current project instead. */
  fpsProject?: string;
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
      heard at too (lib/delivery-loudness). */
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

const LOCAL_PROJECT = '';

/** Keep the editor's existing fallback when a project has no usable rate. */
function validProjectFps(fps: number): number {
  return Number.isFinite(fps) && fps > 0 ? fps : DISPLAY_FPS;
}

export function videoExportPreset(id: string, projectFps: number, projectId = LOCAL_PROJECT): VideoExportSettings {
  const platform = exportPreset(id);
  const fps = validProjectFps(projectFps);
  return platform
    ? {
        ...DEFAULT_VIDEO_EXPORT,
        preset: platform.id,
        frame: platform.frame,
        shortEdge: platform.shortEdge,
        fps: presetFps(platform, fps),
        fpsProject: projectId,
        burn: platform.burnSubtitles,
      }
    : { ...DEFAULT_VIDEO_EXPORT };
}

/** A numeric FPS is used only in the project it was chosen for; platform presets still follow that project. */
export function videoExportFps(settings: VideoExportSettings, projectFps: number, projectId = LOCAL_PROJECT): number {
  const fps = validProjectFps(projectFps);
  const platform = exportPreset(settings.preset);
  if (platform) return presetFps(platform, fps);
  if (settings.fps === 'source') return fps;
  return settings.fpsProject === projectId ? settings.fps : fps;
}

/** Editing a preset makes a custom configuration; picking a preset explicitly replaces that label as well. */
export function patchVideoExport(
  current: VideoExportSettings,
  patch: Partial<VideoExportSettings>,
  projectFps?: number,
  projectId = LOCAL_PROJECT,
): VideoExportSettings {
  const fps = projectFps !== undefined && exportPreset(current.preset) ? videoExportFps(current, projectFps, projectId) : current.fps;
  const same = Object.entries(patch).every(([key, value]) => (key === 'fps' ? fps : current[key as keyof VideoExportSettings]) === value);
  if (same && (typeof patch.fps !== 'number' || current.fpsProject === projectId)) return current;
  const next = { ...current, fps, ...patch, preset: patch.preset ?? 'custom' };
  if (next.fps === 'source') delete next.fpsProject;
  else if (typeof patch.fps === 'number' || (projectFps !== undefined && exportPreset(current.preset))) next.fpsProject = projectId;
  return next;
}

/** Keep older video settings. As before, opening Export starts with sound enabled. */
export function readVideoExport(raw?: Partial<VideoExportSettings>): VideoExportSettings {
  const video = { ...DEFAULT_VIDEO_EXPORT, ...raw, audio: true };
  video.loudness = keptLoudness(raw ? raw.loudness : DEFAULT_VIDEO_EXPORT.loudness, raw?.loudnessChosen === true);
  if (raw?.preset === 'default' || raw?.preset === 'custom' || exportPreset(raw?.preset)) return video;
  const standard = Object.entries(DEFAULT_VIDEO_EXPORT).every(
    ([key, value]) => key === 'preset' || video[key as keyof VideoExportSettings] === value
  );
  return { ...video, preset: standard ? 'default' : 'custom' };
}

/** The old separate social page becomes one video preset, preserving its quality and subtitle choices. */
export function legacySocialVideo(
  id: string,
  quality: ExportQuality | undefined,
  subtitles: 'auto' | 'on' | 'off' | undefined,
  projectFps: number,
  projectId = LOCAL_PROJECT
): VideoExportSettings {
  const video = videoExportPreset(id, projectFps, projectId);
  return patchVideoExport(video, {
    quality: quality ?? video.quality,
    burn: subtitles === 'on' ? true : subtitles === 'off' ? false : video.burn,
  }, projectFps, projectId);
}
