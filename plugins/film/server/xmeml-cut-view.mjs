// @ts-check
import { xmemlDocument } from './nle.mjs';

/**
 * A cut-only view for XML readers that ignore a clip's nested sequence. Keep the full
 * project alongside it. A flat copy is exact only for straight cuts on a matching
 * picture/clock, with no sound mix, track compositing, or rate change to reproduce.
 * @param {import('./nle.mjs').NleTimeline[]} timelines
 */
export function cutOnlyXml(timelines) {
  if (timelines.length !== 2 || timelines.some(t => t.audio.some(track => track.clips.length)
      || t.video.length !== 1 || !t.video[0].enabled)) return null;
  const main = timelines.find(t => t.video[0].clips.some(c => c.sequence));
  const child = timelines.find(t => t !== main);
  if (!main || !child?.key || main.rate.fps !== child.rate.fps
      || main.width !== child.width || main.height !== child.height) return null;
  const { width, height, rate } = main;
  const files = [...new Set([...main.files, ...child.files])];
  const sources = new Map(files.map(f => [f.id, f]));
  /** @param {import('./nle.mjs').NleClip} clip */
  function direct(clip) {
    const file = sources.get(clip.fileId);
    return file?.job.kind === 'copy' && file.video && !file.video.still && !file.video.alpha && !file.audio
      && file.video.w === width && file.video.h === height && clip.out <= file.durationFrames
      && file.nativeRate?.fps === rate.fps && !clip.sequence;
  }
  const track = main.video[0], inner = child.video[0].clips;
  const allCuts = [...track.clips, ...inner];
  if (allCuts.some(c => !c.enabled || c.motion || c.linkGroup || (c.speed ?? 1) !== 1
      || c.in < 0 || c.out - c.in !== c.end - c.start) || inner.some(c => !direct(c))
      || track.clips.some(c => c.sequence ? c.sequence !== child.key || c.out > child.durationFrames : !direct(c))) return null;

  // A transparent interval inside a compound can reveal its own stage background. Only lift cuts that fill the entire window.
  for (const outer of track.clips.filter(c => c.sequence)) {
    let cursor = outer.in;
    for (const c of inner) {
      const start = Math.max(outer.in, c.start), end = Math.min(outer.out, c.end);
      if (start >= end) continue;
      if (start !== cursor) return null;
      cursor = end;
    }
    if (cursor !== outer.out) return null;
  }

  const markers = [...(main.sequenceMarkers ?? [])];
  const clips = track.clips.flatMap(outer => {
    if (!outer.sequence) return [outer];
    const offset = outer.start - outer.in;
    for (const m of child.sequenceMarkers ?? []) {
      if (m.frame >= outer.in && m.frame < outer.out) markers.push({ ...m, id: outer.id + '-' + m.id, frame: m.frame + offset });
    }
    return inner.flatMap(c => {
      const a = Math.max(outer.in, c.start), b = Math.min(outer.out, c.end);
      if (b <= a) return [];
      return [{ ...c, id: outer.id + '-' + c.id, start: a + offset, end: b + offset,
        in: c.in + a - c.start, out: c.in + b - c.start }];
    });
  });
  // Readers derive duration from the last clip. Keep a trailing gap in the full project.
  if (clips.at(-1)?.end !== main.durationFrames) return null;
  return xmemlDocument({ ...main, files, video: [{ ...track, clips }], sequenceMarkers: markers });
}
