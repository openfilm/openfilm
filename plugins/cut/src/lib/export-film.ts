/**
 * What the export's window is told of a film's tracks as the timeline lays them out: the footage and sounds that can be
 * exported as files of their own, the motion graphics that can go alone on a transparent ground, the faces its text
 * asks for, and the clips whose files are gone. Cut's own window and the one lent to another workbench the film is
 * played in (components/export/FilmExport) are told the same.
 */
import { filmClipKind, isLibraryText, soundOnly, textVars, type Film, type MediaFacts, type TimelineTrack } from '@openfilm/film/page';
import type { ExportTextFace } from './font-menu.ts';
import type { MissingMediaClip } from './export-range.ts';
import { mediaExportClip, type MediaExportClip } from './export-media.ts';

type Probed = NonNullable<Parameters<typeof soundOnly>[1]> & { audio?: boolean; durationMs?: number | null; sounds?: number };

/** What the timeline needs of each file, from what probing it found (the project's frame `facts`). */
export function mediaFactsOf(facts: ReadonlyMap<string, Probed>): MediaFacts {
  return new Map([...facts].map(([path, f]) => [path, {
    audio: f.audio, ...(f.durationMs ? { duration: f.durationMs / 1000 } : {}), ...(soundOnly(path, f) ? { soundOnly: true } : {}),
    ...(f.sounds && f.sounds > 1 ? { sounds: f.sounds } : {}),
  }]));
}

export const exportMediaBlocks = (tracks: readonly TimelineTrack[]): MediaExportClip[] => tracks.flatMap((track) => track.blocks)
  .sort((a, b) => a.startMs - b.startMs)
  .flatMap((block) => {
    const clip = mediaExportClip(block);
    return clip ? [clip] : [];
  });

export const exportMgBlocks = (tracks: readonly TimelineTrack[]) => tracks
  .filter((track) => !track.hidden)
  .flatMap((track) => track.blocks)
  .filter((b) => b.kind === 'mg' && b.clipId && b.endMs > b.startMs)
  .sort((a, b) => a.startMs - b.startMs)
  .map((b) => ({ clipId: b.clipId!, label: b.title || b.clipId!, startMs: b.startMs, durMs: b.endMs - b.startMs }));

export function exportTextFaces(film: Film, tracks: readonly TimelineTrack[]): ExportTextFace[] {
  const clips = new Map(film.tracks.flatMap((track) => track.clips.map((clip) => [clip.id, clip] as const)));
  return tracks.flatMap((track) => track.blocks.flatMap((block) => {
    if (track.hidden || block.off || !block.clipId || !isLibraryText(block.src) || !block.src) return [];
    const family = textVars(clips.get(block.clipId)?.overrides)['--font'];
    return family ? [{ family, page: block.src.split('#')[0]!, startMs: block.startMs, endMs: block.endMs }] : [];
  }));
}

/** `gone`: whether a clip's file is no longer there. */
export function exportMissingClips(film: Film | null, tracks: readonly TimelineTrack[], gone: (src: string) => boolean): MissingMediaClip[] {
  const timedAudio = new Set(film?.tracks.flatMap((track) => track.clips
    .filter((clip) => clip.time?.length === 2 && filmClipKind(clip) === 'audio').map((clip) => clip.id)));
  return tracks.flatMap((track) => track.blocks.flatMap((block) => (
    !block.off && block.src && gone(block.src)
      ? [{ src: block.src, startMs: block.startMs, endMs: block.endMs, skipAudio: !!block.clipId && timedAudio.has(block.clipId) }] : []
  )));
}
