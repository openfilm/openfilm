import { clipVolumeKeys, VOLUME_KEYS_MAX, type SoundDraft, type TimelineTrack } from '@openfilm/film/page';
import type { CutAudioClip, CutChange } from './index.ts';

/** Use the placed blocks, including media probes and the editor's source trims. Pending drops and nested films have no editable sound here. */
export function audioClips(tracks: readonly TimelineTrack[]): CutAudioClip[] {
  const clips: CutAudioClip[] = [];
  for (const track of tracks) {
    for (const b of track.blocks) {
      if (!b.clipId || !b.src || !b.loc) continue;
      if (b.kind !== 'voice' && b.kind !== 'music' && b.kind !== 'sfx' && !(b.kind === 'video' && b.ownAudio)) continue;
      const volume = b.volume ?? 1;
      clips.push({
        id: b.clipId, src: b.src, title: b.title, kind: b.kind === 'video' ? 'video' : 'sound',
        role: b.kind === 'video' ? 'footage' : b.kind,
        startMs: b.startMs, endMs: b.endMs, inMs: b.inMs ?? 0, speed: b.speed ?? 1,
        reverse: Boolean(b.reverse), stream: b.stream ?? 1, volume,
        muted: Boolean(volume <= 0 || b.silent || b.off || b.disabled || track.muted || track.hidden),
        locked: Boolean(track.locked),
      });
    }
  }
  return clips;
}

/** Only audio edits reach the player. Keep file seconds here, so a seek, trim or reverse uses the player's actual sound span. */
export function audioDraftOf(changes: readonly CutChange[] | null): Map<string, SoundDraft> | null {
  if (!changes?.length) return null;
  const draft = new Map<string, SoundDraft>();
  for (const change of changes) {
    if (!change || typeof change.clip !== 'string') continue;
    const { clip, prop, value } = change;
    const part = draft.get(clip) ?? {};
    if (prop === 'volume' || prop === 'voiceClean') {
      if (value !== null && !(typeof value === 'number' && Number.isFinite(value) && value >= 0 && (prop !== 'voiceClean' || value <= 1))) continue;
      part[prop] = value ?? (prop === 'volume' ? 1 : 0);
    } else if (prop === 'volumeKeys') {
      if (value !== null && (!Array.isArray(value) || value.length > VOLUME_KEYS_MAX)) continue;
      const keys = clipVolumeKeys({ overrides: [{ volume: value }] });
      if (!keys && value?.length) continue;
      part.volumeKeys = keys?.sort((a, b) => a[0] - b[0]) ?? null;
    } else continue;
    draft.set(clip, part);
  }
  return draft.size ? draft : null;
}
