/**
 * Where a thing being made (the editor's generation, lib/asset-generation) goes on the film while it is made: the first
 * stretch of a fitting track long enough to hold it (`generationSlot`), and the placeholder the timeline shows there
 * meanwhile (`generationPlaceholder`).
 */
import type { ResourceDragItem } from 'openfilm/studio';
import { assetClipKindOf, pendingDropOf, type AssetDropTarget, type PendingDrop } from './asset-timeline.ts';
import type { TimelineTrack } from './timeline-layout.ts';

/** Reserve the first interval on the target track large enough to hold the requested clip. */
export function generationSlot(tracks: readonly TimelineTrack[], file: ResourceDragItem, target: number | null, atMs: number): {
  atMs: number;
  target: AssetDropTarget;
  anchors: string[];
  count: number;
} | null {
  const current = target == null ? null : tracks.find((row) => row.docIndex === target);
  if (current?.locked) return null;
  const sound = assetClipKindOf(file) === 'audio';
  const all = tracks.filter((row) => row.docIndex != null);
  const compatible = (row: TimelineTrack) => !row.captions && !row.hidden && !row.locked && (row.role === 'audio') === sound;
  const into = current && compatible(current) ? current : current ? null
    : [...all].reverse().find((row) => compatible(row)) ?? null;
  const rows = all.filter((row) => row.docIndex === (into ?? current)?.docIndex);
  const anchors = rows.flatMap((row) => row.blocks.flatMap((block) => block.clipId && !block.cue ? [block.clipId] : []));
  const count = all.reduce((end, row) => Math.max(end, row.docIndex! + 1), 0);
  if (!into) {
    // An incompatible target gets an adjacent track, on the side where that media plays.
    const at = current?.docIndex != null ? current.docIndex + (sound ? 1 : 0) : sound ? count : 0;
    return { atMs, anchors, count, target: { lane: null, insertTrackAt: at } };
  }
  const ordered = rows.flatMap((row) => row.blocks).sort((a, b) => a.startMs - b.startMs);
  for (const block of ordered) {
    if (block.endMs > atMs && block.startMs < atMs + (file.durationMs ?? 4000) - 0.5) atMs = block.endMs;
  }
  return { atMs, anchors, count, target: { lane: into.lane, insertTrackAt: null } };
}

export type GenerationSlot = NonNullable<ReturnType<typeof generationSlot>>;

export function generationPlaceholder(file: ResourceDragItem, id: string, slot: GenerationSlot, failed = false): PendingDrop | null {
  const drop = pendingDropOf(file, slot.target, slot.atMs);
  return drop ? { ...drop, title: file.name, id, generation: failed ? 'failed' : 'running', ...(slot.target.lane ? { trackClips: slot.anchors } : {}) } : null;
}
