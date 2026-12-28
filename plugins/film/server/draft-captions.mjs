// @ts-check
import { allocateLanes } from './nle.mjs';
import { captionBlockHeight, captionPosition } from './jianying-captions.mjs';
import { cueSettings } from '../lib/captions.mjs';

/** @typedef {{index:number, label?:string, language?:string}} CaptionTrack
 * @typedef {{text:string, startMs:number, durMs:number, captionTrack?:CaptionTrack,
 *   draftLook?:import('./jianying-captions.mjs').CaptionLook}} DraftCue
 * @typedef {import('./nle.mjs').NleRate} Rate
 * @typedef {{cue:DraftCue, start:number, end:number, position:{x:number,y:number}}} TimedCue */

/** Whether two blocks are beside one another: their words' widths where the film's are known, else another middle.
 * @param {{x:number, w:number}} a @param {{x:number, w:number}} b */
const beside = (a, b) => Math.abs(a.x - b.x) >= Math.max(0.001, a.w + b.w);

/**
 * Track VTT is already on the film clock. A cue is visible at start <= frame/fps < end.
 * Use integer milliseconds on both edges, including at 30000/1001. Keep a short
 * positive cue editable for one frame, without extending a film that has footage.
 * @param {{startMs:number, durMs:number}} cue @param {Rate} rate @param {number} [frames]
 */
export function draftCaptionSpan({ startMs, durMs }, rate, frames = Infinity) {
  const denominator = rate.ntsc ? 1001 : 1000;
  const endMs = startMs + durMs;
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || durMs <= 0 || endMs <= 0
    || frames <= 0 || startMs * rate.timebase >= frames * denominator) return null;
  const start = Math.min(frames - 1, Math.max(0, Math.ceil(startMs * rate.timebase / denominator)));
  const end = Math.min(frames, Math.max(start + 1, Math.ceil(endMs * rate.timebase / denominator)));
  return { start, end };
}

/**
 * Each source stays independently editable, even for simultaneous translations.
 * A single track with overlapping cues needs more than one editor lane.
 * @param {readonly DraftCue[]} cues @param {{rate:Rate, durationFrames:number,width:number,height:number}} timeline
 */
export function draftCaptionTracks(cues, timeline) {
  /** @type {Map<number, TimedCue[]>} */
  const sources = new Map();
  for (const cue of cues) {
    const span = draftCaptionSpan(cue, timeline.rate, timeline.durationFrames);
    if (!span || !cue.text.trim()) continue;
    const key = cue.captionTrack?.index ?? -1;
    const list = sources.get(key) ?? [];
    list.push({ cue, ...span, position: captionPosition(cue.draftLook, timeline, cue.text.trim()) });
    sources.set(key, list);
  }
  // Native subtitle blocks do not stack automatically across tracks. Leave
  // explicit line positions alone, and move overlapping auto blocks upwards.
  /** @type {{end:number, bottom:number, top:number, x:number, w:number}[]} */
  let active = [];
  const items = [...sources.values()].flat().sort((a, b) =>
    a.start - b.start || (b.cue.captionTrack?.index ?? 0) - (a.cue.captionTrack?.index ?? 0));
  for (const { start, end, position, cue } of items) {
    const line = cueSettings(cue.draftLook?.settings ?? '').line;
    if (line && line !== 'auto') continue;
    const half = Math.min(1, captionBlockHeight(cue.draftLook, timeline, cue.text.trim()) / timeline.height);
    const w = cue.draftLook?.drawn?.w ?? 0;
    active = active.filter(block => block.end > start);
    for (const block of active) {
      if (beside(block, { x: position.x, w }) || position.y + half <= block.bottom || position.y - half >= block.top) continue;
      position.y = Math.min(1 - half, block.top + half + 0.02);
    }
    active.push({ end, x: position.x, w, bottom: position.y - half, top: position.y + half });
    if (active.length > 1) active.sort((a, b) => a.bottom - b.bottom);
  }
  return [...sources.values()].flatMap(list => {
    list.sort((a, b) => a.start - b.start);
    const lanes = allocateLanes(list);
    /** @type {TimedCue[][]} */
    const tracks = [];
    list.forEach((item, i) => (tracks[lanes[i]] ??= []).push(item));
    return tracks.map((items, lane) => ({ source: list[0].cue.captionTrack, items, lane }));
  });
}
