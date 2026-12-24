import { averageSpeed, freshLink, localMsOf, MIN_BLOCK_MS, type Clip, type EditModel, type Op, type TimelineBlock } from '@openfilm/film/page';
import { splitOnFrame } from './timeline-split.ts';

/** Source seconds to timeline frames. Keep the whole trim and collapse duplicate cuts and tiny fragments. */
export function sceneFrames(block: TimelineBlock, seconds: readonly number[], fps: number): number[] {
  const start = block.startMs / 1000;
  const end = block.endMs / 1000;
  const frames = seconds.map(t => Math.round((start + localMsOf(block, t * 1000) / 1000) * fps) / fps).sort((a, b) => a - b);
  const cuts: number[] = [];
  for (const t of frames) {
    if (t - (cuts.at(-1) ?? start) >= MIN_BLOCK_MS / 1000 - 1e-8 && end - t >= MIN_BLOCK_MS / 1000 - 1e-8) cuts.push(t);
  }
  return cuts;
}

/** Cut from the tail back towards the head. The original ID always refers to the remaining left part.
 * Keep the shortened source boundary on each new right part, including when playing backwards. */
export function sceneSplitOps(model: EditModel, group: { block: TimelineBlock; clip: Clip }[], cuts: readonly number[], fps: number): Op[] {
  const ops: Op[] = [];
  const bounds = new Map<string, { source: number; film: number }>();
  const taken = new Set<string>();
  for (let i = cuts.length - 1; i >= 0; i--) {
    const t = cuts[i]!;
    const parts = group.flatMap(({ block, clip }) => {
      if (t * 1000 <= block.startMs || t * 1000 >= block.endMs) return [];
      const split = splitOnFrame(clip, t - (block.anchor?.parentStartMs ?? 0) / 1000, block.sourceDurMs);
      return split ? [{ clip, split }] : [];
    });
    if (!parts.some(({ clip }) => clip.id === group[0]?.clip.id)) continue;
    const link = parts.length > 1 ? freshLink(model, 'scene-' + (i + 1), taken) : null;
    if (link) taken.add(link);
    for (const { clip, split } of parts) {
      const edge = bounds.get(clip.id);
      const right = { ...split.right, link };
      if (edge != null) {
        if (clip.reverse) right.start = edge.source;
        else right.end = edge.source;
        /* a piece of a shot whose speed changes says how fast that piece is on average */
        if (right.speed != null) right.speed = averageSpeed((right.end! - right.start) * 1000, (edge.film - right.at) * 1000);
      }
      bounds.set(clip.id, { source: 'start' in split.left ? split.left.start : split.left.end, film: split.right.at });
      ops.push({ op: 'split', clip: clip.id, left: split.left, right, frameCut: fps });
    }
  }
  return ops;
}
