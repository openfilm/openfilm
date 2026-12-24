/**
 * Copy and paste on the timeline.
 *
 * The clipboard holds clips by their id in film.html, not by their place: a split, a delete or an undo renumbers the
 * places (`film.html#t.c`), and a place copied before then would paste whichever clip sits there now. A paste copies
 * the clip as film.html has it then; a clip that is gone by then is reported, not swapped for another.
 *
 * Start times are kept so several clips keep their spacing; tracks are kept so clips copied from several tracks keep
 * their rows: back onto their own tracks, or moved together to an explicitly chosen track.
 */
import type { Op } from './records.ts';
import { newTrackSide } from './timeline-drag.ts';
import {
  TOUCH_MS, freshLink, insertPointOn, mainTrackOf, magnetOn, planRoom,
  type EditModel, type EditPlan, type Placed, type Switches, type TrackDest,
} from './timeline-edit.ts';
import type { TimelineBlock, TimelineTrack } from './timeline-layout';

export type TimelineClipboardItem = {
  /** The clip's id in film.html. */
  clipId: string;
  startMs: number;
  /** The clip's length: a paste checks whether the spot is free. */
  durMs: number;
  lane: string;
};

export function laneOfBlock(tracks: readonly TimelineTrack[], id: string): string | null {
  for (const track of tracks) {
    if (track.blocks.some((b) => b.id === id)) return track.lane;
  }
  return null;
}

/** A menu names a destination. A shortcut only knows what the pointer and selection happen to be over. */
export type PasteTarget =
  | { lane: string | null; pointed?: boolean }
  | { hovered: string | null; selected: string | null };

export type ClipboardTracks = readonly (readonly { id: string; src?: string }[])[];

/** Same-timeline clips go back to their tracks on ⌘V. Layers and clips from another film still need a target. */
export function pasteLane(
  tracks: readonly TimelineTrack[],
  target: PasteTarget,
  sourceTracks?: ClipboardTracks,
): { lane: string | null; pointed: boolean; sourceTracks?: ClipboardTracks } {
  if ('lane' in target) return { lane: target.lane, pointed: Boolean(target.pointed) };
  if (sourceTracks) return { lane: null, pointed: false, sourceTracks };
  const { hovered, selected } = target;
  if (tracks.find((tr) => tr.lane === hovered)?.docIndex != null) return { lane: hovered, pointed: true };
  return { lane: selected ? laneOfBlock(tracks, selected) : null, pointed: false };
}

/** Tracks have no persistent id. Remember their clips across spread rows, and caption files even without cues. */
export function clipboardTracksOf(tracks: readonly TimelineTrack[]): ClipboardTracks {
  const rows: { id: string; src?: string }[][] = [];
  for (const row of tracks) {
    if (row.docIndex == null) continue;
    const clips = rows[row.docIndex] ??= [];
    if (row.captions) clips.push({ id: `captions:${row.captions.src}` });
    for (const block of row.blocks) if (block.clipId) clips.push({ id: block.clipId, src: block.src });
  }
  return rows;
}

/**
 * Cutting the last clip drops its track and renumbers the ones below it. Match each row once, preferring clips
 * that stayed behind over the ones being pasted. Work upwards so consecutive missing tracks reopen together just
 * above the next surviving track. A previous paste may have restored the same media there with fresh clip ids.
 */
function originalTracks(before: ClipboardTracks, tracks: readonly TimelineTrack[], clipboard: readonly TimelineClipboardItem[]) {
  const now = clipboardTracksOf(tracks);
  const current = new Map<string, number>();
  now.forEach((clips, i) => clips.forEach(({ id }) => current.set(id, i)));
  const copied = new Set(clipboard.map((item) => item.clipId));
  const found = new Map<number, number>();
  const taken = new Set<number>();
  const match = (accept: (id: string, from: number, to: number) => boolean) => {
    before.forEach((clips, from) => {
      if (found.has(from)) return;
      for (const { id } of clips) {
        const to = current.get(id);
        if (to == null || taken.has(to) || !accept(id, from, to)) continue;
        found.set(from, to);
        taken.add(to);
        break;
      }
    });
  };
  match((id, from, to) => from === to && !copied.has(id));
  match((id) => !copied.has(id));
  match(() => true);

  const destinations = new Map<string, { source: number; dest: TrackDest }>();
  let next = now.length;
  for (let source = before.length - 1; source >= 0; source--) {
    const clips = before[source]?.filter(({ id }) => copied.has(id)) ?? [];
    let index = found.get(source);
    if (index == null && !taken.has(next - 1) && clips.length) {
      const media = new Set(clips.map((c) => c.src).filter(Boolean));
      if (now[next - 1]?.some((c) => c.src && media.has(c.src))) index = next - 1;
    }
    if (index != null) next = index;
    for (const { id } of clips) destinations.set(id, { source, dest: index ?? { insert: next } });
  }
  return destinations;
}

/** The row by name; when a spread row is gone, the same film.html track. */
export function trackByLane(
  tracks: readonly TimelineTrack[],
  lane: string,
): TimelineTrack | undefined {
  const exact = tracks.find((tr) => tr.lane === lane);
  if (exact) return exact;
  const doc = /^doc-(\d+)/.exec(lane)?.[1];
  if (doc == null) return undefined;
  return tracks.find((tr) => tr.docIndex === Number(doc));
}

/** Match a large selection in one pass. A clip can appear in several
 * layout rows. Keep the same first match as laneOfBlock and clipboardNow.
 * The map lives only for this edit and is bounded by the selection. */
function selectedBlocks(tracks: readonly TimelineTrack[], key: 'id' | 'clipId', ids: string[]) {
  const wanted = new Set(ids);
  const found = new Map<string, { block: TimelineBlock; lane: string }>();
  for (const track of tracks) {
    for (const block of track.blocks) {
      const id = block[key];
      if (id == null || !wanted.delete(id)) continue;
      found.set(id, { block, lane: track.lane });
      if (!wanted.size) return found;
    }
  }
  return found;
}

export function clipboardItemsOf(
  blocks: readonly TimelineBlock[],
  tracks: readonly TimelineTrack[],
): TimelineClipboardItem[] {
  const clips = blocks.filter((b) => b.clipId);
  const index = clips.length >= 8 ? selectedBlocks(tracks, 'id', clips.map((b) => b.id)) : null;
  return clips
    .map((b) => ({
      clipId: b.clipId!,
      startMs: b.startMs,
      durMs: Math.max(1, b.endMs - b.startMs),
      lane: (index ? index.get(b.id)?.lane : laneOfBlock(tracks, b.id)) ?? '',
    }))
    .sort((a, b) => a.startMs - b.startMs);
}

/**
 * The copied clips as the timeline has them now, and how many are gone (deleted, or undone since the copy). Length and
 * track are taken afresh, since the paste copies the clip as it is now; the start times stay as copied, for spacing.
 */
export function clipboardNow(
  clipboard: readonly TimelineClipboardItem[],
  tracks: readonly TimelineTrack[],
): { items: TimelineClipboardItem[]; missing: number } {
  const items: TimelineClipboardItem[] = [];
  const index = clipboard.length >= 8 ? selectedBlocks(tracks, 'clipId', clipboard.map((c) => c.clipId)) : null;
  for (const item of clipboard) {
    const match = index?.get(item.clipId);
    const track = index ? undefined : tracks.find((tr) => tr.blocks.some((b) => b.clipId === item.clipId));
    const block = match?.block ?? track?.blocks.find((b) => b.clipId === item.clipId);
    const lane = match?.lane ?? track?.lane;
    if (!block || lane == null) continue;
    items.push({ ...item, durMs: Math.max(1, block.endMs - block.startMs), lane });
  }
  return { items, missing: clipboard.length - items.length };
}

/** The film.html track a row belongs to (`doc-3#2` is a spread row of track 3). */
function docIndexOfLane(lane: string): number | null {
  const doc = /^doc-(\d+)/.exec(lane)?.[1];
  return doc == null ? null : Number(doc);
}

/**
 * The links copies get: copies of clips linked together and pasted together are linked to each other, with a link
 * of their own (not the originals', or moving a copy would move the original); a copy pasted without the clips its
 * original is linked to is linked to nothing. Clip id → the link for its copy (null: none); unlinked clips are left
 * out.
 */
export function copyLinks(clipIds: readonly string[], model: EditModel): Map<string, string | null> {
  const linkOf = new Map(model.flatMap((t) => t.clips.flatMap((c) => (c.link ? [[c.id, c.link] as const] : []))));
  const count = new Map<string, number>();
  for (const id of clipIds) {
    const link = linkOf.get(id);
    if (link) count.set(link, (count.get(link) ?? 0) + 1);
  }
  const fresh = new Map<string, string>();
  const taken = new Set<string>();
  const out = new Map<string, string | null>();
  for (const id of clipIds) {
    const link = linkOf.get(id);
    if (!link) continue;
    if ((count.get(link) ?? 0) < 2) { out.set(id, null); continue; }
    if (!fresh.has(link)) {
      const made = freshLink(model, `${id}-copy`, taken);
      taken.add(made);
      fresh.set(link, made);
    }
    out.set(id, fresh.get(link)!);
  }
  return out;
}

/** A copy to put down: of clip `from`, at this time, onto this track; `source` is the track it was copied from. */
type CopySpan = { from: string; startMs: number; endMs: number; dest: TrackDest; source: number };

const overlap = (a: { startMs: number; endMs: number }, b: { startMs: number; endMs: number }): boolean => (
  a.startMs < b.endMs - TOUCH_MS && a.endMs > b.startMs + TOUCH_MS
);

function occupied(group: CopySpan[], clips: EditModel[number]['clips']): boolean {
  // Small selections need no index. Keep the exact pairwise comparison
  // for one-tick spans, which have no interior after applying TOUCH_MS.
  if (group.length < 8 || group.some((s) => s.endMs <= s.startMs + TOUCH_MS)) {
    return group.some((s, i) => {
      if (clips.some((c) => overlap(s, c))) return true;
      for (let j = 0; j < i; j++) if (overlap(s, group[j]!)) return true;
      return false;
    });
  }
  const ordered = [...group].sort((a, b) => a.startMs - b.startMs);
  for (let i = 1; i < ordered.length; i++) {
    if (overlap(ordered[i]!, ordered[i - 1]!)) return true;
  }
  // Disjoint copies end in start order. Only the first one ending far
  // enough after a clip starts can be its earliest collision.
  return clips.some((c) => {
    let lo = 0, hi = ordered.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (ordered[mid]!.endMs <= c.startMs + TOUCH_MS) lo = mid + 1;
      else hi = mid;
    }
    return lo < ordered.length && overlap(ordered[lo]!, c);
  });
}

/**
 * Copies put down, never cutting or moving what is there. Onto their track where that time is free; where it is taken
 * (by a clip there, or by another copy) the copies headed there all go to a new track beside it instead (newTrackSide),
 * and one more for each that would still overlap another. `keepOff` (the main track with the magnet) is
 * always taken: copies headed there go to a new track right above it. Copies headed for a new track (`{ insert }`)
 * open one per track they came from, so a group keeps its rows. The inserts onto tracks that are there go first, then
 * the new tracks from the last place up, so every place written holds. `placed`: where each copy lands, by the id it
 * was copied from.
 */
function placeCopies(
  model: EditModel,
  spans: readonly CopySpan[],
  links: ReadonlyMap<string, string | null>,
  { keepOff, sourceOrder }: { keepOff?: number | null; sourceOrder?: boolean } = {},
): { ops: Op[]; placed: Map<string, Placed> } {
  const there: CopySpan[] = [];
  /* a new track: where it opens, and how low it ends among those opened at that place (higher = lower down) */
  const opened: { at: number; low: number; key: string; spans: CopySpan[] }[] = [];
  const openAt = (at: number, low: number, key: string, span: CopySpan) => {
    const found = opened.find((o) => o.at === at && o.key === key);
    if (found) found.spans.push(span);
    else opened.push({ at, low, key, spans: [span] });
  };
  const byTrack = new Map<number, CopySpan[]>();
  for (const s of spans) {
    if (typeof s.dest === 'object') openAt(s.dest.insert, s.source, `from-${s.source}`, s);
    else {
      const group = byTrack.get(s.dest);
      if (group) group.push(s);
      else byTrack.set(s.dest, [s]);
    }
  }
  for (const [index, group] of byTrack) {
    const track = model.find((t) => t.index === index);
    const clips = track?.clips ?? [];
    /* a caption track takes its cues' copies where they land: one over another cuts it short (lib/caption-blocks) */
    const taken = !track?.captions && (index === keepOff || occupied(group, clips));
    if (!taken) {
      there.push(...group);
      continue;
    }
    const side = newTrackSide(index, track?.role);
    const rows: CopySpan[][] = [];
    for (const s of [...group].sort((a, b) => a.startMs - b.startMs)) {
      const row = rows.find((r) => !r.some((o) => overlap(s, o)));
      if (row) row.push(s);
      else rows.push([s]);
    }
    /* the first row next to the track, the others further away: above a picture track, below a sound one */
    rows.forEach((row, n) => {
      for (const s of row) openAt(side, side === index ? -n : n, `beside-${index}-${n}`, s);
    });
  }
  const insertOf = (s: CopySpan, track: TrackDest): Op => ({
    op: 'insert',
    from: s.from,
    at: Math.round(s.startMs) / 1000,
    track,
    ...(links.has(s.from) ? { link: links.get(s.from)! } : {}),
  });
  const ops: Op[] = there.map((s) => insertOf(s, s.dest));
  const placed = new Map<string, Placed>(there.map((s) => [s.from, { startMs: s.startMs, endMs: s.endMs, track: s.dest }]));
  /* Open the lowest row first. A restored track and a neighbor opened for a busy track can share the
     same insertion point, so order those by their original rows before resolving overlaps within one row. */
  const order = (row: (typeof opened)[number]) => sourceOrder ? row.spans[0]!.source : 0;
  for (const o of [...opened].sort((a, b) => b.at - a.at || order(b) - order(a) || b.low - a.low)) {
    [...o.spans].sort((a, b) => a.startMs - b.startMs).forEach((s, i) => {
      ops.push(insertOf(s, i === 0 ? { insert: o.at } : o.at));
      placed.set(s.from, { startMs: s.startMs, endMs: s.endMs, track: { insert: o.at } });
    });
  }
  return { ops, placed };
}

/**
 * A paste: copied from one track, the copies go onto the track given (`forceLane`) if any. From several, each goes
 * back onto its own; when that track was pointed at (`pointed`), the group's top track goes onto it instead and the
 * others keep their distance below it, past the last track on new tracks. The group's earliest clip lands at `atMs`,
 * the rest keep their spacing. Put down (`place`), they
 * never cut or move what is there: a taken spot opens a track beside it (placeCopies); but with the magnet, copies
 * headed for the main track go in there at the insert point nearest `atMs`, what follows moving on (putCopies).
 * A shortcut pasting several original tracks keeps the whole group at the playhead to preserve sync. An
 * insert makes room there instead,
 * pushing what follows on, on the tracks they go in on (with linkage, what rides on the main track along). Null when a
 * track it goes onto is locked or gone. Copied in another film (`elsewhere`: another of the project's timelines), a
 * track they name that this film has not (a new timeline has none) is opened past its last, in the order they were
 * copied from.
 */
export function pasteEdit(
  clipboard: readonly TimelineClipboardItem[],
  tracks: readonly TimelineTrack[],
  model: EditModel,
  atMs: number,
  forceLane: string | null,
  opts: { mode: 'place' | 'insert'; pointed?: boolean; elsewhere?: boolean; sourceTracks?: ClipboardTracks } & Partial<Switches>,
): Op[] | null {
  if (!clipboard.length) return [];
  const base = Math.min(...clipboard.map((item) => item.startMs));
  const copiedTracks = new Set(clipboard.map((item) => docIndexOfLane(item.lane) ?? item.lane));
  const force = forceLane && copiedTracks.size === 1 ? forceLane : null;
  /* several tracks moved together onto the track pointed at: by how many tracks */
  const to = forceLane && !force && opts.pointed ? trackByLane(tracks, forceLane)?.docIndex : undefined;
  const top = to == null ? Infinity : Math.min(...clipboard.map((item) => trackByLane(tracks, item.lane)?.docIndex ?? Infinity));
  const shift = to != null && Number.isFinite(top) ? to - top : 0;
  const count = Math.max(-1, ...model.map((t) => t.index)) + 1;
  const originals = opts.sourceTracks && !forceLane && !opts.elsewhere && opts.mode === 'place'
    ? originalTracks(opts.sourceTracks, tracks, clipboard) : null;
  const spans = clipboard.map((item) => {
    const startMs = Math.round(Math.max(0, atMs) + (item.startMs - base));
    const original = originals?.get(item.clipId);
    if (original) {
      const { dest: track, source } = original;
      const locked = typeof track === 'number' && model.some((tr) => tr.index === track && tr.locked);
      return { item, track, source, locked, startMs, endMs: startMs + item.durMs };
    }
    const own = trackByLane(tracks, force || item.lane);
    const doc = own?.docIndex == null ? undefined : own.docIndex + shift;
    const row = shift ? tracks.find((tr) => tr.docIndex === doc) : own;
    if (!own && opts.elsewhere && opts.mode === 'place') {
      /* a track of the film copied in: opened here, its place there kept among the others opened */
      return { item, track: { insert: count } as TrackDest, source: docIndexOfLane(item.lane) ?? 0, locked: false, startMs, endMs: startMs + item.durMs };
    }
    const track: TrackDest | undefined = doc != null && doc >= count ? { insert: count } : row?.docIndex;
    return { item, track, source: own?.docIndex, locked: Boolean(row?.locked), startMs, endMs: startMs + item.durMs };
  });
  if (spans.some((s) => s.track == null || s.locked)) return null;
  const links = copyLinks(clipboard.map((item) => item.clipId), model);
  if (opts.mode === 'place') {
    const copies = spans.map((s) => ({
      from: s.item.clipId, startMs: s.startMs, endMs: s.endMs, dest: s.track!, source: s.source!,
    }));
    /* A selection spanning tracks is one timed group. Snapping only its main-track part would break sync. */
    if (originals && copies.some((s) => s.source !== copies[0]!.source)) return placeCopies(model, copies, links, { sourceOrder: true }).ops;
    return putCopies(model, copies, links, opts).ops;
  }
  /* insert mode opens no track: copies that would go past the last one are refused */
  if (spans.some((s) => typeof s.track !== 'number')) return null;
  const insertOf = (s: (typeof spans)[number]): Op => ({
    op: 'insert',
    from: s.item.clipId,
    at: s.startMs / 1000,
    track: s.track!,
    ...(links.has(s.item.clipId) ? { link: links.get(s.item.clipId)! } : {}),
  });
  /* the copies go in first, so a clip pasted inside itself is copied whole before the insert cuts it */
  const room = planRoom(model, spans.map((s) => ({ track: s.track as number, startMs: s.startMs, endMs: s.endMs })), { ...opts, mode: 'insert' });
  return [...spans.map(insertOf), ...room.ops];
}

/**
 * Copies of clips put down where a drag lets them go (⌥-drag): the clips stay, a copy of each lands
 * `deltaMs` later (earlier when negative) on its track or the one in `to`, never cutting what is there (placeCopies).
 * With the magnet, when the grabbed one's copy goes onto the main track, the copies headed there go in end to end at
 * the insert point under the hand (`pointerMs`), what follows moving on. Copies of clips linked together are linked to
 * each other. `placed`: where each copy lands, by the clip it copies. Null when a track it goes onto is locked.
 */
export function planCopies(
  model: EditModel,
  spec: { ids: readonly string[]; deltaMs: number; to?: ReadonlyMap<string, TrackDest>; pointerMs?: number } & Partial<Switches>,
): EditPlan | null {
  const clips = model.flatMap((t) => t.clips.map((c) => ({ c, track: t.index })));
  const picked = spec.ids.flatMap((id) => clips.filter((x) => x.c.id === id));
  if (!picked.length) return null;
  /* the group keeps its shape; none goes before 0 */
  const shift = Math.max(spec.deltaMs, -Math.min(...picked.map((x) => x.c.startMs)));
  const spans = picked.map(({ c, track }): CopySpan => {
    const startMs = Math.max(0, c.startMs + shift);
    return { from: c.id, startMs, endMs: startMs + c.endMs - c.startMs, dest: spec.to?.get(c.id) ?? track, source: track };
  });
  if (spans.some((s) => typeof s.dest === 'number' && model.find((t) => t.index === s.dest)?.locked)) return null;
  return putCopies(model, spans, copyLinks(spec.ids, model), spec, spec.pointerMs);
}

/**
 * Copies put down (placeCopies); with the magnet, when the first one's goes onto the main track, the copies headed
 * there go in end to end at the insert point under `pointerMs` (else where the first one starts), what follows moving
 * on (and what rides on it, with linkage).
 */
function putCopies(
  model: EditModel,
  spans: readonly CopySpan[],
  links: ReadonlyMap<string, string | null>,
  sw: Partial<Switches>,
  pointerMs?: number,
): EditPlan {
  const main = mainTrackOf(model);
  const lead = spans[0]!;
  if (!(sw.magnet && main != null && lead.dest === main && magnetOn(model, main, true))) {
    const { ops, placed } = placeCopies(model, spans, links, { keepOff: sw.magnet ? main : null });
    return { ops, placed, shortMs: 0 };
  }
  const going = spans.filter((s) => s.dest === main).sort((a, b) => a.startMs - b.startMs);
  let at = insertPointOn(model, main, pointerMs ?? lead.startMs, lead.startMs);
  const inserts: Op[] = [];
  const placed = new Map<string, Placed>();
  const startAt = at;
  for (const s of going) {
    const len = s.endMs - s.startMs;
    inserts.push({ op: 'insert', from: s.from, at: Math.round(at) / 1000, track: main, ...(links.has(s.from) ? { link: links.get(s.from)! } : {}) });
    placed.set(s.from, { startMs: at, endMs: at + len, track: main });
    at += len;
  }
  const room = planRoom(model, [{ track: main, startMs: startAt, endMs: at }], { mode: 'insert', magnet: sw.magnet, linkage: sw.linkage });
  const rest = placeCopies(model, spans.filter((s) => s.dest !== main), links, { keepOff: main });
  for (const [id, p] of rest.placed) placed.set(id, p);
  return { ops: [...inserts, ...room.ops, ...rest.ops], placed, shortMs: room.shortMs };
}
