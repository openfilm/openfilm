import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applyDrag, dragLifted, editsForMoves, flushShiftMs, groupLaneShift, MOVE_SNAP_PX, moveDestFor, moveEditMode, snapTargetsFor, textTrimCompanions, trimCompanions, trimFence, videoCutIds, type DropLane } from './timeline-drag.ts';
import { filmNow } from './film-now.ts';
import { planMove } from './timeline-edit.ts';
import { frameMs, setTimecodeFps, timecodeFps } from './timecode.ts';
import type { TimelineBlock } from './timeline-layout.ts';

/* Clips on one track do not overlap (SPEC): every gesture that writes a time keeps it that way. */

const open = { id: 'open', startMs: 0, endMs: 4000 };
const slow = { id: 'slow', startMs: 5000, endMs: 8000 };

test('dropping at the playhead beside an off-grid video cut stays flush on one track at every zoom', () => {
  for (const cut of [4.39, 4.41]) {
    const { rows, model } = filmNow({ film: { tracks: [{ clips: [
      { id: 'a', src: 'a.mp4', time: [0, cut] }, { id: 'b', src: 'b.mp4', time: [2, 6.4], at: 9 },
    ] }] }, spans: [] });
    const [a, b] = rows[0]!.blocks;
    assert.ok(a && b);
    for (const scale of [0.3, 1, 2, 4]) {
      const out = applyDrag(b, 'move', -4600, snapTargetsFor([a, b], b.id, 4400), scale);
      const flush = flushShiftMs({ ...out, clipId: b.clipId }, [a], MOVE_SNAP_PX / scale, videoCutIds(model));
      assert.equal(flush?.edgeMs, a.endMs);
      const plan = planMove(model, { ids: ['b'], deltaMs: out.startMs + flush!.shiftMs - b.startMs, mode: 'place', magnet: false, pointerMs: 5000 });
      assert.deepEqual(plan?.ops, [{ op: 'props', edits: [{ clip: 'b', prop: 'at', value: cut }] }]);
    }
  }
});

test('video seam reach follows the project rate and preserves whole-frame spacing, larger overlaps and other cuts', () => {
  const saved = timecodeFps();
  const videos = new Set(['a', 'b']);
  const shot = { clipId: 'a', startMs: 2000, endMs: 4000 };
  const next = (delta: number) => ({ clipId: 'b', startMs: 4000 + delta, endMs: 6000 + delta });
  try {
    for (const fps of [23.976, 29.97, 30, 59.94, 120]) {
      setTimecodeFps(fps);
      const frame = Math.floor(frameMs(1));
      for (const sign of [-1, 1]) {
        const delta = sign * (frame - 1);
        assert.deepEqual(flushShiftMs(shot, [next(delta)], 2, videos), { edgeMs: 4000 + delta, shiftMs: delta });
        assert.equal(flushShiftMs(shot, [next(sign * frame)], 2, videos), null);
      }
    }
  } finally { setTimecodeFps(saved); }
  assert.equal(flushShiftMs(shot, [next(-200)], 2, videos), null, 'a deliberate overlap opens another track');
  assert.equal(flushShiftMs(shot, [next(10), open], 2, videos), null, 'no room to land');
  assert.equal(flushShiftMs(shot, [next(10), { clipId: 'music', startMs: 0, endMs: 2005 }], 2, videos), null, 'mixed-track sound');
  assert.equal(flushShiftMs(shot, [next(10), { startMs: 0, endMs: 2000 }], 2, videos), null, 'already flush');
  assert.equal(flushShiftMs(shot, [next(-10)], 2), null, 'without video cuts the pixel reach is unchanged');
});

test('a linked transition, a still and a sound do not acquire extra video snap reach', () => {
  const { model } = filmNow({ spans: [], film: { tracks: [
    { clips: [{ id: 'head', src: 'b.mp4', time: [0, 0.5], at: 1.5, attrs: { 'data-link': 'dissolve' } }] },
    { clips: [{ id: 'a', src: 'a.mp4', time: [0, 2] }, { id: 'b', src: 'b.mp4', time: [0.5, 2], at: 2, attrs: { 'data-link': 'dissolve' } }] },
    { clips: [{ id: 'still', src: 'c.png', time: [0, 2] }, { id: 'mixed', src: 'c.wav', time: [0, 2], at: 2 }] },
    { clips: [{ id: 'music', src: 'd.wav', time: [0, 2] }] },
    { locked: true, clips: [{ id: 'locked', src: 'e.mp4', time: [0, 2] }] },
  ] } });
  assert.deepEqual([...videoCutIds(model)], ['a']);
});

test('group landing checks unsorted ranges but keeps the requested order across tracks', () => {
  const lanes = [0, 1, 2].map((docIndex) => ({ docIndex, occupied: [] }));
  const members = [
    { ...slow, laneIndex: 0 }, { ...open, laneIndex: 0 },
    { id: 'under', startMs: 0, endMs: 9000, laneIndex: 1 },
    { id: 'gap', startMs: 4000, endMs: 5000, laneIndex: 0 },
  ];
  assert.deepEqual(groupLaneShift(members, lanes, 1).moves, members.map((m) => ({ id: m.id, trackIndex: m.laneIndex + 1 })));
  members[3]!.endMs++;
  assert.equal(groupLaneShift(members, lanes, 1).ok, false);
});

test('a trimmed edge stops at the neighbor on its track', () => {
  const fence = trimFence(open, [slow]);
  assert.deepEqual(fence, { endMs: 5000 });
  const out = applyDrag(open, 'trim-end', 3000, [], 0.1, undefined, undefined, fence);
  assert.equal(out.endMs, 5000);
  assert.deepEqual(out.snappedTo, { ms: 5000, kind: 'edge' });
  /* shortening still works */
  assert.equal(applyDrag(open, 'trim-end', -1000, [], 0.1, undefined, undefined, fence).endMs, 3000);

  const left = trimFence(slow, [open]);
  assert.deepEqual(left, { startMs: 4000 });
  assert.equal(applyDrag(slow, 'trim-start', -3000, [], 0.1, undefined, undefined, left).startMs, 4000);
});

test('a neighbor already overlapping holds the edge where it is', () => {
  const fence = trimFence({ startMs: 0, endMs: 6000 }, [slow]);
  assert.deepEqual(fence, { endMs: 6000 });
  assert.equal(applyDrag({ id: 'a', startMs: 0, endMs: 6000 }, 'trim-end', 2000, [], 0.1, undefined, undefined, fence).endMs, 6000);
  assert.equal(applyDrag({ id: 'a', startMs: 0, endMs: 6000 }, 'trim-end', -2000, [], 0.1, undefined, undefined, fence).endMs, 4000);
});

const lanes: DropLane[] = [
  { docIndex: 0, occupied: [{ startMs: 0, endMs: 10_000 }] },
  { docIndex: 1, occupied: [{ startMs: 1000, endMs: 5000 }] },
  { docIndex: 2, occupied: [{ startMs: 0, endMs: 10_000 }] },
];

test('a clip goes onto the row it is dropped on, whatever is there; only outside the rows opens a track', () => {
  /* a page (on track 1) onto a video track, taken there or not: the edit mode settles what is under it */
  assert.deepEqual(moveDestFor(1, lanes, 2), { action: 'move', trackIndex: 2 });
  assert.deepEqual(moveDestFor(2, lanes, 1), { action: 'move', trackIndex: 1 });
  assert.deepEqual(moveDestFor(1, lanes, 1), { action: 'stay' });
  /* locked: refused */
  const locked = lanes.map((l, i) => (i === 2 ? { ...l, locked: true } : l));
  assert.deepEqual(moveDestFor(1, locked, 2), { action: 'refuse' });
  /* a sound track takes sounds alone, and a sound goes on nothing else */
  const withSound = lanes.map((l, i) => (i === 2 ? { ...l, sound: true } : l));
  assert.deepEqual(moveDestFor(1, withSound, 2), { action: 'refuse' });
  assert.deepEqual(moveDestFor(2, withSound, 1), { action: 'refuse' });
  /* a sound left on a picture track (an older film) can be moved to a sound track, a page not */
  assert.deepEqual(moveDestFor(1, withSound, 2, true), { action: 'move', trackIndex: 2 });
  assert.deepEqual(moveDestFor(1, withSound, 2, false), { action: 'refuse' });
  /* above every row: a new top track; below: a new bottom one */
  assert.deepEqual(moveDestFor(2, lanes, -1), { action: 'insert', at: 0 });
  assert.deepEqual(moveDestFor(0, lanes, 3), { action: 'insert', at: 3 });
  /* a clip alone on the top track dragged above it: the same track again, nothing to open */
  const alone: DropLane[] = [{ docIndex: 0, occupied: [] }, ...lanes.slice(1)];
  assert.deepEqual(moveDestFor(0, alone, -1), { action: 'stay' });
});

test('a group moves rows together; its landings may not overlap each other', () => {
  const rows: DropLane[] = [
    { docIndex: 0, occupied: [{ startMs: 6000, endMs: 8000 }] },
    { docIndex: 1, occupied: [] },
  ];
  const members = [
    { id: 'a', laneIndex: 0, startMs: 5000, endMs: 7000 },
    { id: 'b', laneIndex: 1, startMs: 5000, endMs: 7000 },
  ];
  /* along their own rows: fine, whatever is there (the edit mode settles it) */
  assert.deepEqual(groupLaneShift(members, rows, 0), { ok: true, delta: 0, moves: [] });
  /* one row down: both land on rows of track 1 (a track spread over two rows), and would overlap there */
  const spread: DropLane[] = [...rows, { docIndex: 1, occupied: [] }];
  assert.equal(groupLaneShift(members, spread, 1).ok, false);
  /* a locked row takes nothing */
  assert.equal(groupLaneShift([members[1]!], [{ ...rows[0]!, locked: true }, rows[1]!], -1).ok, false);
});

test('horizontal group movement preserves existing overlaps on rows spread from the same film track', () => {
  const rows: DropLane[] = [{ docIndex: 7, sound: true }, { docIndex: 7, sound: true }, { docIndex: 8, sound: true }];
  const clips = [
    { id: 'voice-a', laneIndex: 0, startMs: 27000, endMs: 29193, sound: true },
    { id: 'voice-b', laneIndex: 1, startMs: 28900, endMs: 30967, sound: true },
  ];
  const moved = clips.map((c) => ({ ...c, startMs: c.startMs - 767, endMs: c.endMs - 767 }));
  assert.deepEqual(groupLaneShift(moved, rows, 0), { ok: true, delta: 0, moves: [] });
  assert.equal(groupLaneShift(clips, [{ docIndex: 6, sound: true }, ...rows], 1).ok, false, 'new conflicting landings remain refused');
});

test('single captions and groups land on unlocked caption tracks only', () => {
  const rows: DropLane[] = [{ docIndex: 0, captions: true }, { docIndex: 1, captions: true }, { docIndex: 2 }];
  assert.deepEqual(moveDestFor(0, rows, 1), { action: 'move', trackIndex: 1 });
  assert.deepEqual(moveDestFor(0, rows, 2), { action: 'refuse' });
  assert.deepEqual(moveDestFor(2, rows, 0), { action: 'refuse' });
  assert.deepEqual(moveDestFor(0, [rows[0]!, { ...rows[1]!, locked: true }], 1), { action: 'refuse' });
  const cues = [{ id: 'a', laneIndex: 0, startMs: 0, endMs: 1000 }, { id: 'b', laneIndex: 0, startMs: 1000, endMs: 2000 }];
  assert.deepEqual(groupLaneShift(cues, rows, 1), { ok: true, delta: 1, moves: [{ id: 'a', trackIndex: 1 }, { id: 'b', trackIndex: 1 }] });
  assert.equal(groupLaneShift(cues, rows, 2).ok, false);
});

test('a move writes only `at`, whatever float noise its end carries', () => {
  const start = 1000 + 1234.5678901;
  const edits = editsForMoves([{
    loc: 'film.html#1.0',
    anchor: { move: 'at', resize: 'end', trimFrom: 0, parentStartMs: 0 },
    before: { startMs: 1000, endMs: 5000 },
    after: { startMs: start, endMs: start + 4000.0000000001 },
  }]);
  assert.deepEqual(edits.map((e) => e.prop), ['at']);
});

test('a move and a trim land on the frame grid, not where the pointer let go', () => {
  const anchor = { move: 'at' as const, resize: 'end' as const, trimFrom: 0, parentStartMs: 0 };
  /* dragged by what looked like a second: 998 ms of travel */
  const moved = applyDrag({ id: 'a', startMs: 1000, endMs: 4000 }, 'move', 998, [], 0.1);
  assert.deepEqual([moved.startMs, moved.endMs], [2000, 5000]);
  assert.deepEqual(editsForMoves([{ loc: 'film.html#0.0', anchor, before: { startMs: 1000, endMs: 4000 }, after: moved }])
    .map((e) => [e.prop, e.value]), [['at', 2]]);
  /* the end pulled to 3002 ms: written as 3 s of source */
  const trimmed = applyDrag({ id: 'a', startMs: 0, endMs: 4000 }, 'trim-end', -998, [], 0.1);
  assert.deepEqual(editsForMoves([{ loc: 'film.html#0.0', anchor, before: { startMs: 0, endMs: 4000 }, after: trimmed }])
    .map((e) => [e.prop, e.value]), [['end', 3]]);
  /* the head pulled in: the new start and in point land on a frame (4.5 s, not 4.499) */
  const head = applyDrag({ id: 'a', startMs: 4000, endMs: 8000 }, 'trim-start', 499, [], 0.1);
  assert.deepEqual(editsForMoves([{ loc: 'film.html#0.0', anchor: { ...anchor, trimFrom: 2 }, before: { startMs: 4000, endMs: 8000 }, after: head }])
    .map((e) => [e.prop, e.value]), [['at', 4.5], ['start', 2.5]]);
});

test('a still pulled out at its left edge gets longer, it does not slide', () => {
  /* photo.png#t=0,4 at 5 s, left edge pulled to 3 s: 6 s long, `at` 3 — not 4 s long at 3 s (its in point is 0) */
  const edits = editsForMoves([{
    loc: 'film.html#0.0',
    anchor: { move: 'at', resize: 'end', trimFrom: 0, still: true, parentStartMs: 0 },
    before: { startMs: 5000, endMs: 9000 },
    after: { startMs: 3000, endMs: 9000 },
  }]);
  assert.deepEqual(edits.map((e) => [e.prop, e.value]), [['at', 3], ['end', 6]]);
  /* pulled in: shorter, the same way */
  const shorter = editsForMoves([{
    loc: 'film.html#0.0',
    anchor: { move: 'at', resize: 'end', trimFrom: 0, still: true, parentStartMs: 0 },
    before: { startMs: 5000, endMs: 9000 },
    after: { startMs: 6000, endMs: 9000 },
  }]);
  assert.deepEqual(shorter.map((e) => [e.prop, e.value]), [['at', 6], ['end', 3]]);
});

test('a sped-up clip pulled to the end of its source writes no more than the source', () => {
  /* 16.5 s of source at 1.08 ends 15.278 s into the film; the edge lands on the next frame, 16.503 s of source */
  const edits = editsForMoves([{
    loc: 'film.html#1.0',
    anchor: { move: 'at', resize: 'end', trimFrom: 0, parentStartMs: 0 },
    before: { startMs: 75_019, endMs: 85_019 },
    after: { startMs: 75_019, endMs: 75_019 + 16_500 / 1.08 },
    speed: 1.08,
    sourceDurMs: 16_500,
  }]);
  assert.deepEqual(edits.map((e) => [e.prop, e.value]), [['end', 16.5]]);
});

test('clips that touch and move together still touch where they land', () => {
  /* two videos end to end, 2.01 s and 1.99 s long (off the frame grid, as uploaded footage is); moved 0.5 s right.
     Each rounded to its own frame put the second at 2.5 s, 10 ms inside the first, and it went to another track */
  const out = applyDrag({ id: 'a', startMs: 0, endMs: 2010 }, 'move', 497, [], 0.1, undefined, [{ id: 'b', startMs: 2010, endMs: 4000 }]);
  assert.equal(out.startMs, 500);
  assert.deepEqual(out.moves, [{ id: 'b', startMs: 2510, endMs: 4500 }]);
});

test('a whole clip snaps from either edge within 12 screen pixels at any zoom, while trims keep their finer reach', () => {
  const clip = { id: 'a', startMs: 2000, endMs: 4000 };
  const target = { kind: 'edge' as const, ms: 6010 };
  for (const scale of [0.025, 0.1, 0.5]) {
    const gap = 12 / scale;
    const head = applyDrag(clip, 'move', target.ms - clip.startMs + gap, [target], scale);
    assert.equal(head.startMs, target.ms);
    const tail = applyDrag(clip, 'move', target.ms - clip.endMs - gap, [target], scale);
    assert.equal(tail.endMs, target.ms);
    assert.equal(tail.startMs, target.ms - 2000);
    assert.equal(applyDrag(clip, 'move', target.ms - clip.endMs - gap - 1, [target], scale).snappedTo, null);
    assert.equal(applyDrag(clip, 'trim-end', target.ms - clip.endMs - 9 / scale, [target], scale).snappedTo, null);
    assert.equal(applyDrag(clip, 'trim-end', target.ms - clip.endMs - 8 / scale, [target], scale).snappedTo, target);
    assert.equal(applyDrag(clip, 'move', target.ms - clip.endMs - gap, [], scale).snappedTo, null);
  }
});

test('an edge snapped onto a neighbor off the frame grid lands on it', () => {
  /* the tail onto a clip starting at 5010; the playhead sits there too (after a split) and wins the tie */
  const targets = snapTargetsFor([{ id: 'n', startMs: 5010, endMs: 9000 }], 'a', 5010);
  const out = applyDrag({ id: 'a', startMs: 0, endMs: 3510 }, 'move', 1497, targets, 0.1);
  assert.deepEqual([out.startMs, out.endMs], [1500, 5010]);
  const trim = applyDrag({ id: 'a', startMs: 0, endMs: 3510 }, 'trim-end', 1497, targets, 0.1);
  assert.equal(trim.endMs, 5010);
});

test('a group dragged to zero stops with its first clip at zero, not before it', () => {
  const out = applyDrag({ id: 'b', startMs: 1020, endMs: 2000 }, 'move', -5000, [], 0.1, undefined, [{ id: 'a', startMs: 10, endMs: 500 }]);
  assert.equal(out.moves[0]!.startMs, 0);
  assert.equal(out.startMs, 1010);
});

test('a clip shorter than the shortest a trim makes does not slide when its left edge is pulled in', () => {
  const fence = trimFence({ startMs: 1000, endMs: 1050 }, [{ startMs: 0, endMs: 1000 }]);
  const out = applyDrag({ id: 's', startMs: 1000, endMs: 1050 }, 'trim-start', 10, [], 0.1, { headMs: 0 }, undefined, fence);
  assert.deepEqual([out.startMs, out.endMs], [1000, 1050]);
});

test('a left edge pulled all the way out reaches the start of the source exactly', () => {
  /* in point 2.26 s (not on a frame): the edge stops 2260 ms back, not at the nearest frame 7 ms off */
  const out = applyDrag({ id: 'v', startMs: 5000, endMs: 9000 }, 'trim-start', -4000, [], 0.1, { headMs: 2260 });
  assert.equal(out.startMs, 2740);
  const edits = editsForMoves([{
    loc: 'film.html#0.0',
    anchor: { move: 'at', resize: 'end', trimFrom: 2.26, parentStartMs: 0 },
    before: { startMs: 5000, endMs: 9000 },
    after: out,
  }]);
  assert.deepEqual(edits.map((e) => [e.prop, e.value]), [['at', 2.74], ['start', 0]]);
});

test('a press becomes a drag past the threshold: a click (a few px of jitter) is not a move', () => {
  assert.equal(dragLifted('move', 0, 5), true, 'a move lifts up to another row');
  assert.equal(dragLifted('move', 4, 4), false);
  assert.equal(dragLifted('move', -5, 0), true);
  assert.equal(dragLifted('trim-end', 1, 0), true, 'an edge follows at once');
});

test('a move is put down without cutting what is there; with ⌥ it goes in between', () => {
  assert.equal(moveEditMode(false), 'place');
  assert.equal(moveEditMode(true), 'insert');
});

test('a selected text\'s edge takes the other selected texts along, captions and library texts, and nothing else (#674)', () => {
  const block = (id: string, kind: TimelineBlock['kind'], words?: string) => ({ id, clipId: id, kind, startMs: 0, endMs: 1000, title: id, ...(words != null ? { words } : {}) }) as TimelineBlock;
  const blocks = [block('title', 'mg', 'Hello'), block('cue', 'caption', 'Hi'), block('page', 'mg'), block('shot', 'video'), block('other', 'mg', 'Not selected')];
  const ids = (list: TimelineBlock[]) => list.map((b) => b.id);
  assert.deepEqual(ids(textTrimCompanions('title', ['title', 'cue', 'page', 'shot'], blocks)), ['cue'], 'the selected cue; not the page, not the footage');
  assert.deepEqual(ids(textTrimCompanions('cue', ['title', 'cue'], blocks)), ['title']);
  assert.deepEqual(textTrimCompanions('title', ['cue'], blocks), [], 'the clip held is not in the selection: it is trimmed alone');
  assert.deepEqual(textTrimCompanions('page', ['title', 'cue', 'page'], blocks), [], 'a page held takes no text along');
});

test('a selected media edge takes media across tracks but leaves text alone', () => {
  const blocks = [
    { id: 'v', kind: 'video' }, { id: 's', kind: 'music' }, { id: 'bg', kind: 'mg' },
    { id: 'title', kind: 'mg', words: 'Title' }, { id: 'cue', kind: 'caption' }, { id: 'other', kind: 'video' },
  ] as TimelineBlock[];
  const picked = ['v', 's', 'bg', 'title', 'cue'];
  assert.deepEqual(trimCompanions('v', picked, blocks).map(b => b.id), ['s', 'bg']);
  assert.deepEqual(trimCompanions('s', picked, blocks).map(b => b.id), ['v', 'bg']);
  assert.deepEqual(trimCompanions('cue', picked, blocks).map(b => b.id), ['title']);
  assert.deepEqual(trimCompanions('other', picked, blocks), []);
});
