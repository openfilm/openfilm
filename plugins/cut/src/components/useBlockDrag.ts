/**
 * Dragging on the timeline: a clip moved (or copied, ⌥), an edge trimmed, a speed changed by an edge. Press, follow the
 * pointer, write the result to film.html on release.
 *
 * Clips are a projection of the evaluated film, not data to change freely: release sends an edit and the timeline
 * redraws from the film that comes back. Two consequences:
 *   · while dragging only the local preview changes — a drag is hundreds of pointer moves;
 *   · after release the clips stay where they were let go until the new layout arrives, instead of jumping back
 *     first (which looks like a failed drag).
 *
 * What a gesture does to the other clips is planned by lib/timeline-edit (the main track's magnet, linkage, linked
 * clips), every frame, so the clips it pushes or carries are drawn where they will be before release; release sends
 * that plan, one write and one undo step.
 *
 * The idle / pending / dragging gesture with a 5 px threshold follows mature editors: without it, clicking a clip
 * would be a zero-length drag that writes the same value back.
 */
import * as React from 'react';

import { applyDrag, dragCompanions, dragLifted, trimCompanions, flushShiftMs, videoCutIds, groupLaneShift, linkedIds, magnetOn, mainTrackOf, MIN_BLOCK_MS, moveDestFor, moveEditMode, planCopies, planEdges, planMove, planRippleTrim, planSpeed, ridesOf, MOVE_SNAP_PX, snapTargetsFor, sourceLeftMs, trimFence, type Block, type BlockMove, type DragMode, type DropBand, type DropLane, type EditModel, type EditPlan, type MoveMode, type SnapTarget, type TimelineBlock, type TimelineTrack, type TrackDest, type TrackDrop } from '@openfilm/film/page';
import { type Op } from '@openfilm/film/page';
import { edgeHeld, speedDragEdge, speedForLength, speedRoomMs } from '../lib/clip-speed';
import { switchesOf, type TimelinePrefs } from '../lib/timeline-prefs';
import { trackDropBand, type ClipDropTarget } from './replace-drop';

/**
 * What a press on the timeline does: move a clip, trim one of its edges, or change its speed by one of its edges (the
 * clip toolbar's Speed: the clip keeps its source, its length follows the edge; lib/clip-speed).
 */
export type GestureMode = DragMode | 'speed-start' | 'speed-end';

/**
 * The tracks as places to drop. `except` are the clips in hand (the dragged one and the selection moving with it):
 * they are not obstacles — the group is leaving.
 */
/** A sound's clip (a voice, an effect, music): it goes on sound tracks alone. */
const isSound = (b: { kind: string }) => b.kind === 'voice' || b.kind === 'sfx' || b.kind === 'music';

function dropLanesOf(lanes: readonly TimelineTrack[], except: readonly string[]): DropLane[] {
  const skip = new Set(except);
  const occupied = new Map<number, TimelineBlock[]>();
  for (const lane of lanes) {
    if (lane.docIndex == null) continue;
    const ranges = occupied.get(lane.docIndex) ?? [];
    for (const b of lane.blocks) if (!skip.has(b.id)) ranges.push(b);
    occupied.set(lane.docIndex, ranges);
  }
  return lanes.map((lane) => ({
    ...(lane.docIndex != null ? { docIndex: lane.docIndex } : {}),
    ...(lane.locked ? { locked: true } : {}),
    ...(lane.role === 'audio' ? { sound: true } : {}),
    ...(lane.captions ? { captions: true } : {}),
    occupied: lane.docIndex == null ? [] : occupied.get(lane.docIndex) ?? [],
  }));
}

/** What the label beside the pointer says while trimming or changing a speed. */
export interface GestureTip {
  kind: 'trim' | 'ripple' | 'speed';
  /** The clip's speed now, for a speed. */
  speed?: number;
  /** How far the edge, the cut, the content or the clip moved (film ms). */
  deltaMs: number;
  /** The clip's length now, for a trim. */
  lengthMs?: number;
  /** A trim that reached the end of the clip's source on that side: it can go no further. */
  sourceEnd?: boolean;
  /** Where to show it: this film time, on this row. */
  atMs: number;
  lane: number;
}

/** A drag in progress: the timeline draws the clips here, and the snap guide. */
export interface DragPreview {
  id: string;
  /**
   * Where the clip follows the pointer (a move: not clamped, not snapped). The landing is separate (`landStartMs`):
   * the clip follows the hand, the landing mark shows where release puts it.
   */
  startMs: number;
  endMs: number;
  snappedTo: SnapTarget | null;
  /** The selection moving along, by the same offset. */
  moves: BlockMove[];
  /** Linked overlays follow the held clip horizontally. After release, their places come from the edit plan. */
  following?: ReadonlyMap<string, { startMs: number; endMs: number }>;
  /** Where release puts it. Meaningful only when `droppable`. */
  landStartMs: number;
  landEndMs: number;
  landMoves: readonly BlockMove[];
  /** Vertical offset following the pointer: a lifted clip really leaves its row. 0 for the rest. */
  offsetY: number;
  /** The row under the pointer; out of range is -1 / lanes.length. */
  hoverLane: number;
  band: DropBand;
  /** Where release puts a single clip (a group: `laneDelta`). */
  drop: TrackDrop;
  /** Rows the whole group moves (negative = up); 0 = no track change. Only for groups. */
  laneDelta: number;
  /** The clips that change track → film.html index. */
  trackMoves: readonly { id: string; trackIndex: number }[];
  /** Whether it can go here. Only then is a landing drawn and release written; otherwise the clip goes back. */
  droppable: boolean;
  /** Released: this only holds the clips' places until the write lands (and only while the old layout is shown). */
  landed: boolean;
  mode: GestureMode;
  /** A move: put down (a taken spot opens a track) or inserted (pushing what follows on). */
  editMode: MoveMode;
  /** Clips in hand the move puts on a new track because their spot is taken: block id → the track's film.html place. */
  opens: ReadonlyMap<string, number>;
  /** An insert onto a track: where it goes in (a line is drawn there). */
  insertAtMs: number | null;
  /** Explicit landing on another clip, with its own drop marker. */
  dropTarget?: ClipDropTarget;
  /** Where the clips the edit pushes, trims or cuts are drawn meanwhile, by block id; null: it goes. */
  ghosts: ReadonlyMap<string, { startMs: number; endMs: number } | null>;
  tip: GestureTip | null;
}

export interface BlockDrag {
  preview: DragPreview | null;
  /** Where to draw a clip while a gesture changes it; null when it does not. `gone`: the edit takes it out. */
  placedOf: (id: string) => { startMs: number; endMs: number; gone?: boolean } | null;
  /** Writing the edit (film.html changing, the film evaluating again). */
  saving: boolean;
  error: string | null;
  /**
   * Attached to the clip body and its edges. `selected`: the clips moving along (a move). ⌥ at the press (`e.altKey`)
   * trims this clip alone; for a move it copies (`copy`).
   */
  start: (e: React.PointerEvent, block: TimelineBlock, mode: GestureMode, selected?: readonly string[], copy?: boolean) => void;
  /** Whether a clip can move / be trimmed: decides handles and cursors. */
  can: (block: TimelineBlock) => { move: boolean; resize: boolean };
  dismissError: () => void;
  /** Drops the gesture in hand, pressed or dragging: nothing is written. */
  cancel: () => void;
}

/** Whether the pointer is over the panel of the app around Studio (lib/host.ts `panel`). */
function overHostPanel(ev: PointerEvent): boolean {
  return Boolean(document.elementFromPoint(ev.clientX, ev.clientY)?.closest('[data-studio-host-panel]'));
}

/** The clips in hand a plan puts on a new track: block id → the track's film.html place. */
function opensOf(
  plan: EditPlan | null,
  blockOfClip: ReadonlyMap<string, TimelineBlock>,
  inHand: ReadonlySet<string>,
): Map<string, number> {
  const out = new Map<string, number>();
  for (const [clipId, at] of plan?.placed ?? []) {
    const b = blockOfClip.get(clipId);
    if (b && inHand.has(b.id) && at && typeof at.track === 'object') out.set(b.id, at.track.insert);
  }
  return out;
}

/** The history label of a gesture, naming the clip (see OperationHistory's stepText); several trimmed together, up to
 * two named, more said as a move or trim (as ProjectView's editStepLabel does). */
function stepOf(mode: GestureMode, ripple: boolean, clipId: string, along: readonly string[] = []): string {
  if (along.length > 1) return 'plugin.cut.history.stepMove';
  const key = mode === 'move' ? 'plugin.cut.history.stepMoved'
    : mode === 'speed-start' || mode === 'speed-end' ? 'plugin.cut.history.stepSpeed'
      : ripple ? 'plugin.cut.history.stepRippleTrimmed' : 'plugin.cut.history.stepTrimmed';
  return `${key}|${[clipId, ...along].join(', ')}`;
}

export function useBlockDrag(opts: {
  /** Every clip on the timeline (snapping uses their edges). */
  allBlocks: readonly TimelineBlock[];
  /** The same clips, by row. */
  lanes: readonly TimelineTrack[];
  /** The same clips as an edit sees them (lib/timeline-edit). */
  model: EditModel;
  playheadMs: number;
  /** More times to snap to: the markers (ms). */
  snapPointsMs?: readonly number[];
  pxPerMs: number;
  /** The timeline's switch: snapping. */
  prefs: TimelinePrefs;
  /** The timeline's scroller: it scrolls by itself when a drag reaches its left or right edge. */
  scrollEl?: React.RefObject<HTMLElement | null>;
  /** The row and band under the pointer. Without it a clip can only slide along its own row. */
  laneHitAtY?: (clientY: number) => { lane: number; band: DropBand };
  clipDropAt?: (clientX: number, clientY: number, skip: ReadonlySet<string>, laneIndex: number) => ClipDropTarget | null;
  /** The selection: dragging one of it moves all of it (see dragCompanions). Read at press time. */
  selectedIds?: readonly string[];
  /** Write the plan's operations, as one edit. Null = done; a sentence = it did not go through. */
  onCommit?: (ops: Op[], label: string) => Promise<string | null>;
  /** Ask before replacing an existing clip. The timeline plans the edit again after confirmation. */
  onReplaceDrop?: (source: TimelineBlock, target: TimelineBlock) => void;
  /**
   * Clips moved out of the timeline and let go over the panel of the app around Studio (its chat,
   * `[data-studio-host-panel]`): the move is dropped and these clips are handed to it instead.
   */
  onDropOut?: (blocks: TimelineBlock[]) => void;
}): BlockDrag {
  const [storedPreview, setPreview] = React.useState<(DragPreview & { pendingProjection?: string }) | null>(null);
  // Evaluated keys include mutable track/clip indexes. A new projection can
  // reuse the dragged key for a different clip, even before the save resolves.
  const projection = React.useMemo(() => JSON.stringify(opts.lanes.map(lane => [
    lane.docIndex, lane.blocks.map(block => [block.id, block.clipId, block.loc]),
  ])), [opts.lanes]);
  const preview = storedPreview?.landed && storedPreview.pendingProjection !== projection
    ? null : storedPreview;
  // Retire before paint, and permanently: rollback must not revive an old drag.
  React.useLayoutEffect(() => {
    if (storedPreview && !preview) setPreview(p => p === storedPreview ? null : p);
  }, [storedPreview, preview]);
  const [saving, setSaving] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const cancelGesture = React.useRef<(() => void) | null>(null);
  const pendingSaves = React.useRef(0);
  React.useEffect(() => () => cancelGesture.current?.(), []);

  /* read on every frame of a drag but new on every render: kept in a ref so the listeners are not re-attached (which
     would drop the drag in progress) */
  const latest = React.useRef({ ...opts, projection });
  latest.current = { ...opts, projection };

  const can = React.useCallback((block: TimelineBlock) => {
    const locked = latest.current.lanes.some(
      (lane) => lane.locked && lane.blocks.some((b) => b.id === block.id),
    );
    const writable = Boolean(latest.current.onCommit) && !locked && Boolean(block.clipId);
    return {
      move: writable && Boolean((block.loc || block.cue) && block.anchor?.move),
      resize: writable && Boolean((block.loc || block.cue) && block.anchor?.resize),
    };
  }, []);

  const start = React.useCallback((
    e: React.PointerEvent,
    block: TimelineBlock,
    mode: GestureMode,
    selected?: readonly string[],
    /** A move that copies (⌥ at the press): the clips stay, copies land where they are let go. */
    copy = false,
  ) => {
    if (e.button !== 0) return;
    const able = can(block);
    if (mode === 'move' ? !able.move : !able.resize) return;

    cancelGesture.current?.();
    setError(null);

    e.preventDefault();
    e.stopPropagation();

    const startX = e.clientX;
    const startY = e.clientY;
    let lastHandX = startX;
    const pointerId = e.pointerId;
    const pointerTarget = e.currentTarget;
    const { pxPerMs, lanes, allBlocks, model, prefs } = latest.current;
    if (!(pxPerMs > 0)) return;
    // Keep receiving move/up when the pointer crosses a preview iframe.
    try { pointerTarget.setPointerCapture(pointerId); } catch { /* Detached target. */ }
    const startScrollLeft = latest.current.scrollEl?.current?.scrollLeft ?? 0;
    const startScrollTop = latest.current.scrollEl?.current?.scrollTop ?? 0;
    /* the film time under the hand at the press: an insert goes before or after the clip under it */
    const grabMs = block.startMs + (startX - pointerTarget.getBoundingClientRect().left) / pxPerMs;
    /* a speed's edge goes where a trim's would; then the clip keeps its source instead of its speed */
    const speedEdge: 'start' | 'end' | null = mode === 'speed-start' ? 'start' : mode === 'speed-end' ? 'end' : null;
    const edgeMode: DragMode = mode === 'speed-start' ? 'trim-start' : mode === 'speed-end' ? 'trim-end' : mode;
    /* ⌥ at the press: this clip alone, not the clips linked to it (a trim; for a move ⌥ copies) */
    const alone = e.altKey && (edgeMode === 'trim-start' || edgeMode === 'trim-end');

    const geom: Block = { id: block.id, startMs: block.startMs, endMs: block.endMs };
    /* a trim also leaves out where the dragged edge is now: with clips end to end the neighbor's edge sits right
       there and would hold the edge in place (see snapTargetsFor) */
    const edgeMs = edgeMode === 'trim-end' ? block.endMs
      : edgeMode === 'trim-start' ? block.startMs
        : undefined;
    const locked = new Set(lanes.filter((lane) => lane.locked).flatMap((lane) => lane.blocks.map((b) => b.id)));
    const blockOfClip = new Map<string, TimelineBlock>();
    const blockById = new Map<string, TimelineBlock>();
    for (const b of allBlocks) {
      if (b.clipId) blockOfClip.set(b.clipId, b);
      if (!blockById.has(b.id)) blockById.set(b.id, b);
    }
    const writable = (b: TimelineBlock | undefined): b is TimelineBlock => Boolean(b?.loc && b.clipId && b.anchor?.move && !locked.has(b.id));
    /* the clips linked to this one, unless ⌥ says alone */
    const partnersOf = (b: TimelineBlock): TimelineBlock[] => (!alone && b.clipId
      ? linkedIds(model, [b.clipId]).filter((id) => id !== b.clipId).map((id) => blockOfClip.get(id)).filter(writable)
      : []);
    /* a move takes the rest of the selection (and the clips linked to it, when the selection did not already) */
    const crowd = mode === 'move'
      ? [...new Set([
        ...dragCompanions(block.id, selected ?? latest.current.selectedIds ?? []),
        ...partnersOf(block).map((b) => b.id),
      ])].filter((id) => id !== block.id).map((id) => blockById.get(id)).filter(writable)
      : [];
    const inHand = new Set([block.id, ...crowd.map((b) => b.id)]);
    /* Leave a linked group on its normal ripple path unless the selection includes other clips too.
       An explicit group trim keeps each clip in place. Alt trims the held clip alone. */
    const linked = mode === 'move' ? [] : partnersOf(block);
    const linkedSet = new Set(linked.map((b) => b.id));
    const trimAlong = mode !== 'move' && !speedEdge && !alone
      ? trimCompanions(block.id, selected ?? latest.current.selectedIds ?? [], allBlocks).filter((b) => Boolean(
        !linkedSet.has(b.id) && (b.loc || b.cue) && b.clipId && b.anchor?.resize && (edgeMode === 'trim-end' || b.anchor.move) && !locked.has(b.id)))
      : [];
    const partners = [...linked, ...trimAlong];
    const ids = [block.clipId!, ...(mode === 'move' ? crowd : partners).map((b) => b.clipId!)];
    const movedClips = new Set(ids);
    const main = mainTrackOf(model);
    const riders = mode === 'move' && !copy && model.some((track) => track.index === main && track.clips.some((clip) => movedClips.has(clip.id)))
      ? [...ridesOf(model, main, movedClips)].flatMap(([id, ride]) => {
        const rider = blockOfClip.get(id);
        return rider && movedClips.has(ride.host) ? [rider] : [];
      })
      : [];
    const together = new Set([...inHand, ...riders.map((rider) => rider.id)]);
    const movingIds = [...inHand, ...partners.map((b) => b.id)];
    const followingIds = [...together];
    const earliestStartMs = Math.min(geom.startMs, ...crowd.map((b) => b.startMs));

    const homeLaneIndex = lanes.findIndex((lane) => lane.blocks.some((b) => b.id === block.id));
    const homeLane = homeLaneIndex >= 0 ? lanes[homeLaneIndex] : undefined;
    const singleLanes = dropLanesOf(lanes, [block.id]);
    const videos = mode === 'move' && !copy && !crowd.length && block.kind === 'video' ? videoCutIds(model) : undefined;
    const groupLanes = crowd.length ? dropLanesOf(lanes, [block.id, ...crowd.map((b) => b.id)]) : singleLanes;
    let indexedLanes: readonly TimelineTrack[] | undefined;
    const laneById = new Map<string, number>();
    const snapCache = new Map<string, SnapTarget[]>();
    /* a trim stops at the neighbors on the clip's own track (every row of it) */
    const fence = edgeMode === 'trim-start' || edgeMode === 'trim-end' ? trimFence(geom, singleLanes[homeLaneIndex]?.occupied ?? []) : undefined;
    /* on the main track with the magnet a trim ripples: what follows moves with the edge */
    const ripple = !trimAlong.length && magnetOn(model, homeLane?.docIndex, prefs.magnet) && (edgeMode === 'trim-start' || edgeMode === 'trim-end');

    let dragging = false;
    let last: DragPreview | null = null;
    let lastPlan: EditPlan | null = null;
    let lastEv: PointerEvent | null = null;
    /* ⌥ while moving: the other edit mode (insert ↔ overwrite) */
    let altNow = false;
    let edgeRaf = 0;
    /* Last non-zero horizontal hand movement: auto-scroll must not push on while the hand pulls back. */
    let handDx = 0;
    /* A trimmed end edge has no room left on its side (source end or neighbor fence): stop pushing the view right. */
    let endLimitStop = false;

    /** A plan's places by block id (the halves an edit cuts off are not blocks yet: not drawn until written). */
    const ghostsOf = (plan: EditPlan, except: ReadonlySet<string>): Map<string, { startMs: number; endMs: number } | null> => {
      const out = new Map<string, { startMs: number; endMs: number } | null>();
      for (const [clipId, placed] of plan.placed) {
        const b = blockOfClip.get(clipId);
        if (!b || except.has(b.id)) continue;
        out.set(b.id, placed ? { startMs: placed.startMs, endMs: placed.endMs } : null);
      }
      return out;
    };

    const apply = (): void => {
      const ev = lastEv;
      if (!ev || !dragging) return;
      endLimitStop = false;
      const { model: m, prefs: p } = latest.current;
      /* while auto-scrolling the pointer stands still: add what was scrolled, or the clip stops at the window edge */
      const scrolled = (latest.current.scrollEl?.current?.scrollLeft ?? startScrollLeft) - startScrollLeft;
      const scrolledY = (latest.current.scrollEl?.current?.scrollTop ?? startScrollTop) - startScrollTop;
      const deltaMs = (ev.clientX - startX + scrolled) / pxPerMs;
      const snapping = p.snap;
      const follows = p.linkage && riders.length > 0;
      const snapKey = `${latest.current.playheadMs}:${follows}`;
      if (snapping && !snapCache.has(snapKey)) {
        snapCache.clear();
        snapCache.set(snapKey, snapTargetsFor(latest.current.allBlocks, follows ? followingIds : movingIds, latest.current.playheadMs, edgeMs, latest.current.snapPointsMs));
      }
      const targets: SnapTarget[] = snapping ? snapCache.get(snapKey)! : [];
      const base = {
        id: block.id, moves: [] as BlockMove[], landMoves: [] as BlockMove[], offsetY: 0, hoverLane: homeLaneIndex,
        band: 'body' as DropBand, drop: { action: 'stay' } as TrackDrop, laneDelta: 0, trackMoves: [], droppable: true,
        landed: false, mode, editMode: 'place' as MoveMode, opens: new Map<string, number>(), insertAtMs: null,
      };

      if (speedEdge) {
        /* a speed: the edge goes where the hand puts it as a trim's does (snapped, stopped by the neighbors unless it
           ripples), no further than the slowest speed; the speed is the clip's source over its new length, and it and
           the clips linked to it take it as the inspector's speed does (planSpeed). Rippling, the start knob is
           measured at the end (speedDragEdge): the start stays, so the film's start is no limit */
        const room = speedRoomMs({ ...geom, speed: block.speed ?? 1 });
        const at = speedDragEdge(speedEdge, ripple, deltaMs);
        const was = at.edge === 'end' ? geom.endMs : geom.startMs;
        const out = applyDrag(geom, at.edge === 'end' ? 'trim-end' : 'trim-start', at.deltaMs,
          at.edge === speedEdge ? targets : targets.filter((tg) => Math.abs(tg.ms - was) >= 1),
          pxPerMs, at.edge === 'end' ? { tailMs: room } : { headMs: room }, undefined, ripple ? undefined : fence);
        const opts = { ripple, edge: speedEdge, ...switchesOf(p) };
        const outEdge = at.edge === 'end' ? out.endMs : out.startMs;
        /* a trim stops at the shortest clip (MIN_BLOCK_MS); a speed goes on with the hand, to the fastest there is (8 s
           of source at 100× is 80 ms) */
        const handLength = at.edge === 'end' ? geom.endMs + at.deltaMs - geom.startMs : geom.endMs - geom.startMs - at.deltaMs;
        const shortest = out.endMs - out.startMs <= MIN_BLOCK_MS + 0.5 && handLength < out.endMs - out.startMs;
        /* snapped, or held where it stops (the film's start, a neighbor): the speed that lands it exactly there */
        let speed = speedForLength({ ...geom, speed: block.speed ?? 1 }, shortest ? handLength : out.endMs - out.startMs,
          !shortest && (Boolean(out.snappedTo) || edgeHeld(outEdge, was + at.deltaMs)));
        let plan = planSpeed(m, ids, speed, opts);
        /* a linked clip with less room than this one: as slow as they all fit */
        if (plan.slowest != null) {
          speed = plan.slowest;
          plan = planSpeed(m, ids, speed, opts);
        }
        const own = plan.placed.get(block.clipId!);
        const startMs = own?.startMs ?? geom.startMs;
        const endMs = own?.endMs ?? geom.endMs;
        const landed = (at.edge === 'end' ? endMs : startMs) - outEdge;
        lastPlan = plan;
        document.body.style.cursor = 'ew-resize';
        last = {
          ...base,
          startMs,
          endMs,
          landStartMs: startMs,
          landEndMs: endMs,
          /* the speed it took may land the edge short of what it snapped to: then no guide */
          snappedTo: Math.abs(landed) < 1 ? out.snappedTo : null,
          ghosts: ghostsOf(plan, new Set([block.id])),
          tip: {
            kind: 'speed', speed, deltaMs: endMs - startMs - (geom.endMs - geom.startMs), lengthMs: endMs - startMs,
            atMs: speedEdge === 'end' || ripple ? endMs : startMs, lane: homeLaneIndex,
          },
        };
        setPreview(last);
        return;
      }

      if (mode !== 'move') {
        /* a trim: the clips stay on their rows; the plan says where every edge lands. Rippling (the main track with the
           magnet), the neighbor is no fence: it moves along */
        const edge = mode === 'trim-end' ? 'end' : 'start';
        /* Pulling out a magnetic head keeps its start fixed, even at zero. Measure the growing tail for
           frame rounding and snapping, but take the extra footage from the head. Skip the old cut. */
        const extendHead = ripple && edge === 'start' && deltaMs < 0;
        const out = extendHead
          ? applyDrag(geom, 'trim-end', -deltaMs, targets.filter((t) => t.ms - geom.endMs >= 1), pxPerMs, { tailMs: block.room?.headMs })
          : applyDrag(geom, edgeMode, deltaMs, targets, pxPerMs, block.room, undefined, ripple ? undefined : fence);
        const want = extendHead ? Math.min(0, geom.endMs - out.endMs)
          : edge === 'end' ? out.endMs - geom.endMs : out.startMs - geom.startMs;
        const plan = ripple
          ? planRippleTrim(m, ids, edge, want, switchesOf(p))
          : planEdges(m, ids.map((id) => ({ id, kind: edge })), want, switchesOf(p));
        const snappedTo = plan.deltaMs === want ? out.snappedTo : null;
        const own = plan.placed.get(block.clipId!);
        /* When shortening, keep the head under the hand until release closes the gap. When extending,
           preview the ripple immediately so the extra footage and following clips stay visible. */
        const deferHeadRipple = ripple && edge === 'start' && plan.deltaMs > 0;
        const startMs = deferHeadRipple ? geom.startMs + plan.deltaMs : own?.startMs ?? geom.startMs;
        const endMs = deferHeadRipple ? geom.endMs : own?.endMs ?? geom.endMs;
        /* how much source is left past that edge once it moved (pulled out, the edge moves away from the clip) */
        const left = (sourceLeftMs(m, block.clipId!, edge) ?? Infinity) - (edge === 'end' ? plan.deltaMs : -plan.deltaMs);
        const fenceEnd = ripple ? undefined : fence?.endMs;
        /* Raw target still at/past the limit while the edge already sits on it: more scrolling cannot extend the cut. */
        endLimitStop = edge === 'end' && (left < 1 || (fenceEnd != null && endMs >= fenceEnd - 1)) && geom.endMs + deltaMs >= endMs - 1;
        const tip: GestureTip = {
          kind: ripple ? 'ripple' : 'trim', deltaMs: plan.deltaMs, lengthMs: own ? own.endMs - own.startMs : geom.endMs - geom.startMs,
          atMs: edge === 'end' ? endMs : startMs, lane: homeLaneIndex,
          ...(left < 1 ? { sourceEnd: true } : {}),
        };
        lastPlan = plan;
        document.body.style.cursor = 'ew-resize';
        last = {
          ...base,
          startMs,
          endMs,
          landStartMs: own?.startMs ?? geom.startMs,
          landEndMs: own?.endMs ?? geom.endMs,
          snappedTo,
          ghosts: deferHeadRipple
            ? new Map(partners.map((b) => [b.id, { startMs: b.startMs + plan.deltaMs, endMs: b.endMs }]))
            : ghostsOf(plan, new Set([block.id])),
          tip,
        };
        setPreview(last);
        return;
      }

      /* a move: the clip follows the hand; where it lands, and what it does to what is there, is the plan's */
      const offsetY = ev.clientY - startY + scrolledY;
      const hit = latest.current.laneHitAtY?.(ev.clientY) ?? { lane: homeLaneIndex, band: 'body' as const };
      const beforeStart = deltaMs < -earliestStartMs;
      const out = applyDrag(geom, 'move', deltaMs, targets, pxPerMs, block.room, crowd);
      const grouped = crowd.length > 0 && homeLaneIndex >= 0;
      const hovered = !copy && !beforeStart && !homeLane?.captions
        ? latest.current.clipDropAt?.(ev.clientX, ev.clientY, follows ? together : inHand, hit.lane) : null;
      const hoverRow = latest.current.lanes[hovered?.laneIndex ?? hit.lane];
      const band = trackDropBand(hovered, hit.band);
      const doc = hoverRow?.docIndex;
      const opensAt = band !== 'body' && doc != null && !copy && !beforeStart && !homeLane?.captions && !crowd.some((b) => b.cue)
        ? doc + (band === 'below' ? 1 : 0) : null;
      /*
       * A clip snapped to the playhead keeps that moment: a plain drop (⌥ not held) over a neighbor must not become an
       * insert beside it or a replace, unless the main track's magnet arranges it. Overlap still follows the rules.
       */
      const onTrack = hovered && band === 'body' && !grouped && doc != null && !hoverRow?.captions
        && (hoverRow?.role === 'audio') === isSound(block)
        && !(out.snappedTo?.kind === 'playhead' && !magnetOn(m, doc, p.magnet) && !altNow);
      const insertAtMs = onTrack && hovered.zone !== 'replace'
        ? hovered.zone === 'before' ? hovered.block.startMs : hovered.block.endMs : undefined;
      const replaceId = onTrack && hovered.zone === 'replace' ? hovered.block.clipId : undefined;
      const explicit = opensAt != null || onTrack;
      /* a group above every row or below every row: new tracks there, one per track it came from (as one clip does) */
      const onFilm = groupLanes.filter((lane) => lane.docIndex != null);
      const groupOpens = grouped && onFilm.length ? opensAt ?? (
        hit.lane < 0 ? onFilm[0]!.docIndex! : hit.lane >= latest.current.lanes.length ? onFilm.at(-1)!.docIndex! + 1 : null
      ) : null;
      if (grouped && indexedLanes !== latest.current.lanes) {
        indexedLanes = latest.current.lanes;
        laneById.clear();
        indexedLanes.forEach((lane, i) => {
          for (const b of lane.blocks) if (inHand.has(b.id) && !laneById.has(b.id)) laneById.set(b.id, i);
        });
      }
      const shift = groupOpens != null
        ? { ok: true, delta: 0, moves: [] as { id: string; trackIndex: number }[] }
        : grouped
        ? groupLaneShift([
          { id: block.id, laneIndex: homeLaneIndex, startMs: out.startMs, endMs: out.endMs, sound: isSound(block) },
          ...crowd.map((b, i) => {
            const mv = out.moves[i]!; // applyDrag translates the companions in order.
            return {
              id: b.id,
              laneIndex: laneById.get(b.id) ?? -1,
              startMs: mv.startMs,
              endMs: mv.endMs,
              sound: isSound(b),
            };
          }),
        ], groupLanes, hit.lane - homeLaneIndex)
        : { ok: true, delta: 0, moves: [] as { id: string; trackIndex: number }[] };
      let drop: TrackDrop = grouped ? { action: 'stay' } : moveDestFor(homeLane?.docIndex, singleLanes, hit.lane, isSound(block));
      if (!grouped && opensAt != null) drop = { action: 'insert', at: opensAt };
      if (onTrack && doc != null) drop = hoverRow?.locked ? { action: 'refuse' } : { action: 'move', trackIndex: doc };
      /*
       * Looks flush: make it flush. The nearest snap target is often the playhead a few ms off a neighbor's edge —
       * under a pixel on screen, but those ms would put it on a new track (flushShiftMs). Only with snapping on, for
       * one clip, put down.
       */
      const destLane = drop.action === 'move' ? singleLanes.find((l) => l.docIndex === drop.trackIndex) : singleLanes[homeLaneIndex];
      const flush = !beforeStart && !grouped && snapping && drop.action !== 'insert'
        ? flushShiftMs({ startMs: out.startMs, endMs: out.endMs, clipId: block.clipId! }, destLane?.occupied ?? [], MOVE_SNAP_PX / pxPerMs,
          out.snappedTo?.kind === 'marker' || out.snappedTo?.kind === 'zero' ? undefined : videos)
        : null;
      /* a copy (⌥ at the press, often still held) is always put down: ⌥ inserts only a move */
      const editMode: MoveMode = insertAtMs != null ? 'insert' : copy || explicit ? 'place' : moveEditMode(altNow);
      /* onto the main track with the magnet it goes in between: the insert point decides, not a snap */
      const landsOn = groupOpens != null ? null : drop.action === 'move' ? drop.trackIndex : drop.action === 'stay' ? homeLane?.docIndex : null;
      const mainInsert = !grouped && magnetOn(m, landsOn, p.magnet);
      const settle = editMode === 'place' && !mainInsert && !explicit ? flush : null;
      const to = new Map<string, TrackDest>();
      if (drop.action === 'move') to.set(block.clipId!, drop.trackIndex);
      if (drop.action === 'insert') to.set(block.clipId!, { insert: drop.at });
      for (const mv of shift.ok ? shift.moves : []) {
        const b = mv.id === block.id ? block : blockById.get(mv.id);
        if (b?.clipId) to.set(b.clipId, mv.trackIndex);
      }
      if (groupOpens != null) for (const b of [block, ...crowd]) if (b.clipId) to.set(b.clipId, { insert: groupOpens });
      const outside = overHostPanel(ev);
      const moveBy = out.startMs + (settle?.shiftMs ?? 0) - geom.startMs;
      const pointerMs = beforeStart ? 0 : grabMs + deltaMs;
      /* ⌥ at the press: copies land there, the clips stay (planCopies) */
      const plan = outside || drop.action === 'refuse' || !shift.ok ? null : copy
        ? planCopies(m, { ids, deltaMs: moveBy, to, pointerMs, ...switchesOf(p) })
        : planMove(m, {
          ids, deltaMs: moveBy, pointerMs, to, mode: editMode, ...switchesOf(p),
          ...(insertAtMs != null ? { insertAtMs } : {}),
          ...(replaceId ? { replaceId } : {}),
        });
      lastPlan = plan;
      document.body.style.cursor = outside || copy ? 'copy' : 'grabbing';
      const landed = plan?.placed.get(block.clipId!);
      const landStartMs = landed?.startMs ?? (plan && 'landMs' in plan && typeof plan.landMs === 'number' ? plan.landMs : out.startMs);
      last = {
        ...base,
        startMs: geom.startMs + deltaMs,
        endMs: geom.endMs + deltaMs,
        /* a push into contact counts as a snap too: the guide shows it landed against the neighbor */
        snappedTo: plan && editMode === 'place' && !mainInsert && !explicit ? (settle ? { ms: settle.edgeMs, kind: 'edge' as const } : out.snappedTo) : null,
        moves: crowd.map((b) => ({ id: b.id, startMs: b.startMs + deltaMs, endMs: b.endMs + deltaMs })),
        ...(follows ? { following: new Map(riders.map((b) => [b.id, { startMs: b.startMs + deltaMs, endMs: b.endMs + deltaMs }])) } : {}),
        landStartMs,
        landEndMs: landStartMs + (geom.endMs - geom.startMs),
        landMoves: crowd.map((b) => {
          const at = plan?.placed.get(b.clipId!);
          const startMs = at?.startMs ?? b.startMs + (landStartMs - geom.startMs);
          return { id: b.id, startMs, endMs: startMs + (b.endMs - b.startMs) };
        }),
        offsetY,
        hoverLane: hit.lane,
        band: hit.band,
        drop,
        laneDelta: shift.ok ? shift.delta : 0,
        trackMoves: shift.ok ? shift.moves : [],
        droppable: Boolean(plan),
        editMode,
        opens: opensOf(plan, blockOfClip, inHand),
        insertAtMs: plan && (editMode === 'insert' || mainInsert) && drop.action !== 'insert' ? landStartMs : null,
        ...(plan && explicit && hovered ? { dropTarget: hovered } : {}),
        ghosts: plan ? ghostsOf(plan, inHand) : new Map(),
        tip: null,
      };
      setPreview(last);
    };

    /* at most one plan per frame: the pointer sends hundreds of moves a second, the screen draws one frame */
    let applyRaf = 0;
    const scheduleApply = (): void => {
      if (applyRaf) return;
      applyRaf = window.requestAnimationFrame(() => {
        applyRaf = 0;
        apply();
      });
    };
    const cancelApply = (): void => {
      if (!applyRaf) return;
      window.cancelAnimationFrame(applyRaf);
      applyRaf = 0;
    };
    /* at the scroller's left or right edge the timeline scrolls by itself, faster the further out, and keeps going
       while the pointer rests there */
    const EDGE_PX = 48;
    const nudgeScroll = (): void => {
      const el = latest.current.scrollEl?.current;
      if (!el || !lastEv || !dragging) {
        edgeRaf = 0;
        return;
      }
      const rect = el.getBoundingClientRect();
      const x = lastEv.clientX;
      let step = 0;
      if (x < rect.left + EDGE_PX) {
        const t = Math.min(1, (rect.left + EDGE_PX - x) / EDGE_PX);
        step = -Math.ceil(6 + 18 * t);
      } else if (x > rect.right - EDGE_PX) {
        const t = Math.min(1, (x - (rect.right - EDGE_PX)) / EDGE_PX);
        step = Math.ceil(6 + 18 * t);
      }
      if (!step) {
        edgeRaf = 0;
        return;
      }
      /* Pulling the hand back against the scroll, or pushing past a hard limit, must not keep scrolling the view
         (and with it the cut point) away from the clip; release then lands where the hand let go without a jump. */
      if ((step > 0 && handDx < 0) || (step < 0 && handDx > 0) || (step > 0 && endLimitStop)) {
        edgeRaf = 0;
        return;
      }
      const next = Math.max(0, Math.min(el.scrollWidth - el.clientWidth, el.scrollLeft + step));
      if (next === el.scrollLeft) {
        edgeRaf = 0;
        return;
      }
      el.scrollLeft = next;
      /* already inside a frame: calculate now and drop the scheduled one */
      cancelApply();
      apply();
      edgeRaf = window.requestAnimationFrame(nudgeScroll);
    };

    const move = (ev: PointerEvent): void => {
      if (ev.pointerId !== pointerId) return;
      const handMoveX = ev.clientX - lastHandX;
      lastHandX = ev.clientX;
      if (handMoveX !== 0) handDx = handMoveX;
      const dx = ev.clientX - startX;
      const dy = ev.clientY - startY;
      if (!dragging) {
        if (!dragLifted(edgeMode, dx, dy)) return;
        dragging = true;
        document.body.style.userSelect = 'none';
      }
      lastEv = ev;
      if (mode === 'move') altNow = ev.altKey;
      scheduleApply();
      if (!edgeRaf) edgeRaf = window.requestAnimationFrame(nudgeScroll);
    };

    /* pressing or releasing ⌥ sends no pointer move, yet people press it to see the result at once */
    const key = (ev: KeyboardEvent): void => {
      if (ev.key === 'Escape') { ev.preventDefault(); cancel(); return; }
      if (ev.key !== 'Alt' || !dragging || mode !== 'move') return;
      altNow = ev.type === 'keydown';
      scheduleApply();
    };

    const oldCursor = document.body.style.cursor;
    const oldSelect = document.body.style.userSelect;
    const cleanup = (): void => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', pointerCancel);
      window.removeEventListener('blur', cancel);
      window.removeEventListener('keydown', key);
      window.removeEventListener('keyup', key);
      if (edgeRaf) window.cancelAnimationFrame(edgeRaf);
      cancelApply();
      try { if (pointerTarget.hasPointerCapture(pointerId)) pointerTarget.releasePointerCapture(pointerId); } catch { /* Unmounted target. */ }
      document.body.style.cursor = oldCursor;
      document.body.style.userSelect = oldSelect;
      if (cancelGesture.current === cancel) cancelGesture.current = null;
    };
    const cancel = (): void => { cleanup(); setPreview(null); };
    const pointerCancel = (ev: PointerEvent): void => { if (ev.pointerId === pointerId) cancel(); };
    const up = (ev: PointerEvent): void => {
      if (ev.pointerId !== pointerId) return;
      if (dragging) {
        lastEv = ev;
        if (mode === 'move') altNow = ev.altKey;
        cancelApply();
        apply();
      }
      cleanup();
      if (!dragging || !last) {
        setPreview(null);
        return;
      }
      const dropOut = latest.current.onDropOut;
      if (mode === 'move' && dropOut && overHostPanel(ev)) {
        setPreview(null);
        dropOut([block, ...crowd]);
        return;
      }
      const commit = latest.current.onCommit;
      /* it cannot go here, or it changes nothing: nothing is written, the clip goes back */
      if (!last.droppable || !lastPlan?.ops.length || !commit) {
        setPreview(null);
        return;
      }
      if (last.dropTarget?.zone === 'replace') {
        setPreview(null);
        latest.current.onReplaceDrop?.(block, last.dropTarget.block);
        return;
      }
      const ops = lastPlan.ops;
      /* the clips stay where they were let go until the new layout is drawn */
      const held = {
        ...last,
        startMs: last.landStartMs,
        endMs: last.landEndMs,
        moves: [...last.landMoves],
        ghosts: ripple && mode === 'trim-start' ? ghostsOf(lastPlan, new Set([block.id])) : last.ghosts,
        tip: null,
        landed: true,
        pendingProjection: latest.current.projection,
      };
      pendingSaves.current += 1;
      setSaving(true);
      setPreview(held);
      const label = copy ? `history.stepDuplicated|${block.clipId}` : stepOf(mode, ripple, block.clipId!, trimAlong.map((b) => b.clipId!));
      void Promise.resolve().then(() => commit(ops, label)).catch((err: unknown) => (
        err instanceof Error ? err.message : String(err)
      )).then((err) => {
        pendingSaves.current -= 1;
        setSaving(pendingSaves.current > 0);
        setError(err);
        /* clear only this drag's placeholder: the next clip may already be in hand */
        setPreview((p) => (p === held ? null : p));
      });
    };

    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', pointerCancel);
    window.addEventListener('blur', cancel);
    window.addEventListener('keydown', key);
    window.addEventListener('keyup', key);
    cancelGesture.current = cancel;
  }, [can]);

  const dismissError = React.useCallback(() => setError(null), []);
  const cancel = React.useCallback(() => cancelGesture.current?.(), []);

  const moved = React.useMemo(() => preview?.moves.length
    ? new Map(preview.moves.map((m) => [m.id, m])) : null, [preview?.moves]);
  const placedOf = React.useCallback((id: string) => {
    if (!preview) return null;
    if (preview.id === id) return { startMs: preview.startMs, endMs: preview.endMs };
    const m = moved?.get(id);
    if (m) return { startMs: m.startMs, endMs: m.endMs };
    const following = !preview.landed && preview.following?.get(id);
    if (following) return following;
    if (preview.dropTarget && !preview.landed) return null;
    if (!preview.ghosts.has(id)) return null;
    const ghost = preview.ghosts.get(id);
    return ghost ? { startMs: ghost.startMs, endMs: ghost.endMs } : { startMs: 0, endMs: 0, gone: true };
  }, [preview, moved]);

  /* memoized: the timeline lists this object among what decides whether its clips redraw (see Timeline rows); a
     new literal every render would redraw every clip on every render */
  return React.useMemo(
    () => ({ preview, placedOf, saving, error, start, can, dismissError, cancel }),
    [preview, placedOf, saving, error, start, can, dismissError, cancel],
  );
}
