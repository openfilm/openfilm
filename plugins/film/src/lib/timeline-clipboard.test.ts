import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applyOps } from '../../server/ops.mjs';
import { clipboardItemsOf, clipboardNow, clipboardTracksOf, copyLinks, pasteEdit, pasteLane, planCopies, type PasteTarget } from './timeline-clipboard.ts';
import { editModelOf } from './timeline-edit.ts';
import type { TimelineBlock, TimelineTrack } from './timeline-layout';

/* Clips on one track do not overlap (SPEC), and a paste never cuts what is there: a taken spot opens a track. */

const block = (clipId: string, track: number, clip: number, startMs: number, endMs: number): TimelineBlock => (
  { id: `b-${clipId}`, clipId, loc: `film.html#${track}.${clip}`, startMs, endMs } as unknown as TimelineBlock
);
const track = (docIndex: number, blocks: TimelineBlock[], extra: Partial<TimelineTrack> = {}): TimelineTrack => (
  { lane: `doc-${docIndex}`, docIndex, blocks, ...extra } as unknown as TimelineTrack
);

type Film = { tracks: { locked?: boolean; clips: { id: string; src: string; at?: number; time?: number[]; attrs?: Record<string, string> }[] }[] };
const filmClip = (id: string, at: number, len: number, link?: string) => ({ id, src: `${id}.mp4`, ...(at ? { at } : {}), time: [0, len], ...(link ? { attrs: { 'data-link': link } } : {}) });
const blockOf = (id: string, track: number, clip: number, startMs: number, endMs: number) => ({
  ...block(id, track, clip, startMs, endMs), src: `${id}.mp4`, anchor: { move: 'at', resize: 'end', trimFrom: 0, parentStartMs: 0 }, sourceDurMs: 60_000,
} as unknown as TimelineBlock);
const spans = (film: Film) => film.tracks.map((t) => t.clips.map((c) => [c.id, c.at ?? 0, c.attrs?.['data-link'] ?? null] as const)
  .sort((x, y) => x[1] - y[1]));
/** The film of these rows: each clip as long as its block, starting where it does. */
const filmOfRows = (rows: readonly TimelineTrack[]): Film => {
  const out: Film = { tracks: [] };
  for (const row of rows) {
    const t = out.tracks[row.docIndex!] ??= { clips: [] };
    for (const b of row.blocks) t.clips.push(filmClip(b.clipId!, b.startMs / 1000, (b.endMs - b.startMs) / 1000));
  }
  return out;
};
/** The film after the copied clips are pasted (put down) at `atMs`, onto `lane` or their own tracks: [id, at] by track. */
const pasted = (rows: TimelineTrack[], copied: TimelineBlock[], atMs: number, lane: string | null = null, pointed = false) => {
  const ops = pasteEdit(clipboardItemsOf(copied, rows), rows, editModelOf(rows), atMs, lane, { mode: 'place', pointed })!;
  return spans(applyOps(filmOfRows(rows) as never, ops as never) as unknown as Film).map((t) => t.map(([id, at]) => [id, at]));
};

test('the clipboard keeps clips by id, so a paste after the track is renumbered copies the same clip', () => {
  const tracks = [track(0, [block('a', 0, 0, 0, 2000), block('c', 0, 2, 4000, 6000)])];
  const copied = clipboardItemsOf([tracks[0]!.blocks[1]!], tracks);
  assert.deepEqual(copied, [{ clipId: 'c', startMs: 4000, durMs: 2000, lane: 'doc-0' }]);

  /* an earlier clip deleted: `c` is now at #0.1, and still the clip pasted */
  const after = [track(0, [blockOf('c', 0, 1, 4000, 6000)])];
  const now = clipboardNow(copied, after);
  assert.equal(now.missing, 0);
  assert.deepEqual(pasteEdit(now.items, after, editModelOf(after), 8000, null, { mode: 'place' })!.map((op) => op.op === 'insert' && op.from), ['c']);
});

test('a copied clip that is gone is counted, not swapped for whatever sits at its old place', () => {
  const tracks = [track(0, [block('a', 0, 0, 0, 2000), block('c', 0, 1, 4000, 6000)])];
  const copied = clipboardItemsOf(tracks[0]!.blocks, tracks);
  const undone = [track(0, [block('a', 0, 0, 0, 2000), block('x', 0, 1, 4000, 6000)])];
  const now = clipboardNow(copied, undone);
  assert.equal(now.missing, 1);
  assert.deepEqual(now.items.map((i) => i.clipId), ['a']);
});

test('bulk clipboard lookup agrees with independent edits across duplicate, missing and moved blocks', () => {
  const clips = Array.from({ length: 40 }, (_, i) => block(String(i), 0, i, 200 * i, 200 * i + 100));
  const before = [track(0, clips.slice(0, 24)), track(1, clips.slice(22))];
  const selection = [...clips.toReversed(), clips[3]!, block('absent', 3, 1, 1100, 1101)];
  const copied = clipboardItemsOf(selection, before);
  const individually = selection.flatMap((clip) => clipboardItemsOf([clip], before)).sort((a, b) => a.startMs - b.startMs);
  assert.deepEqual(copied, individually);
  const after = [
    track(1, [block('3', 1, 0, 200, 333), ...clips.slice(32)]),
    track(2, clips.slice(2, 34)),
  ];
  const current = clipboardNow(copied, after);
  const expected = individually.flatMap((item) => clipboardNow([item], after).items);
  assert.deepEqual(current, { items: expected, missing: 3 });
  assert.equal(current.items.find((item) => item.clipId === '3')?.durMs, 133);
});

test('large placements respect the one millisecond tolerance, even for unsorted selections', () => {
  const clips = Array.from({ length: 32 }, (_, i) => blockOf(String(i), 0, i, i * 200, i * 200 + 100));
  const before = [track(0, clips)];
  const copied = clipboardItemsOf(clips, before).reverse();
  const plan = (start: number, selection = copied) => {
    const target = [track(0, [blockOf('there', 0, 0, start, start + 40), ...clips])];
    return pasteEdit(selection, target, editModelOf(target), 10000, null, { mode: 'place', magnet: false })!;
  };
  const moved = (ops: ReturnType<typeof plan>) => ops.some((op) => op.op === 'insert' && typeof op.track === 'object');
  assert.equal(moved(plan(16099)), false);
  assert.equal(moved(plan(16098)), true);
  assert.equal(moved(plan(16099, [...copied, { ...copied[0]!, startMs: 6198 }])), true);
  assert.equal(moved(plan(16099, copied.map((item) => ({ ...item, durMs: 1 })))), false);
});

test('the length pasted is the clip as it is now, not as copied', () => {
  const tracks = [track(0, [block('a', 0, 0, 0, 2000)])];
  const copied = clipboardItemsOf(tracks[0]!.blocks, tracks);
  const trimmed = [track(0, [block('a', 0, 0, 0, 5000)])];
  assert.equal(clipboardNow(copied, trimmed).items[0]!.durMs, 5000);
});

test('clips copied from several tracks go back to their own tracks, even onto a selected clip\'s track', () => {
  const tracks = [track(0, [blockOf('v', 0, 0, 0, 3000)]), track(1, [blockOf('s', 1, 0, 0, 3000)])];
  for (const lane of [null, 'doc-0', 'doc-1']) {
    assert.deepEqual(pasted(tracks, [tracks[0]!.blocks[0]!, tracks[1]!.blocks[0]!], 6000, lane), [
      [['v', 0], ['v-2', 6]],
      [['s', 0], ['s-2', 6]],
    ], `selected on ${lane}`);
  }
});

/* As in ProjectView: refresh the live clips, keep the cut clips, and plan both at the playhead. */
function pasteLocal(before: TimelineTrack[], rows: TimelineTrack[], blocks: TimelineBlock[], atMs: number, target: PasteTarget, magnet = false) {
  const copied = clipboardItemsOf(blocks, before);
  const { items } = clipboardNow(copied, rows);
  const all = copied.map((item) => items.find((i) => i.clipId === item.clipId) ?? item);
  const { lane, pointed, sourceTracks } = pasteLane(rows, target, clipboardTracksOf(before));
  return pasteEdit(all, rows, editModelOf(rows), atMs, lane, { mode: 'place', pointed, sourceTracks, magnet });
}

test('⌘V in the timeline or preview ignores other hovered and selected tracks, including locked ones', () => {
  const a = blockOf('a', 0, 0, 0, 2000);
  const rows = [track(0, [a]), track(1, [blockOf('b', 1, 0, 0, 1000)]), track(2, [], { locked: true })];
  for (const hovered of ['doc-1', 'doc-2', null]) {
    assert.deepEqual(pasteLocal(rows, rows, [a], 6000, { hovered, selected: 'b-b' }),
      [{ op: 'insert', from: 'a', at: 6, track: 0 }]);
  }
  assert.equal(pasteLocal(rows, [{ ...rows[0]!, locked: true }, ...rows.slice(1)], [a], 6000, { hovered: 'doc-1', selected: null }), null);
  /* A deliberate menu choice still wins. */
  assert.deepEqual(pasteLocal(rows, rows, [a], 6000, { lane: 'doc-1', pointed: true }),
    [{ op: 'insert', from: 'a', at: 6, track: 1 }]);
});

test('⌘V checks the entire gap on the original track and opens a neighbor only if it cannot fit', () => {
  const a = blockOf('a', 0, 0, 0, 2000);
  const rows = [track(0, [a, blockOf('b', 0, 1, 8000, 9000)]), track(1, [blockOf('c', 1, 0, 0, 1000)])];
  const key = { hovered: 'doc-1', selected: null };
  for (const at of [6000, 6500, 8100]) {
    const ops = pasteLocal(rows, rows, [a], at, key)!;
    const film = applyOps(filmOfRows(rows) as never, ops as never) as unknown as Film;
    const result = spans(film).map((t) => t.map(([id, start]) => [id, start]));
    assert.deepEqual(result, at === 6000
      ? [[['a', 0], ['a-2', 6], ['b', 8]], [['c', 0]]]
      : [[['a-2', at / 1000]], [['a', 0], ['b', 8]], [['c', 0]]]);
  }
});

test('⌘V keeps the original row after a copied clip moves and checks its current length', () => {
  const a = blockOf('a', 0, 0, 0, 1000);
  const b = blockOf('b', 0, 1, 8000, 9000);
  const before = [track(0, [a, b]), track(1, [blockOf('c', 1, 0, 0, 1000)])];
  const rows = [track(0, [b]), track(1, [...before[1]!.blocks, blockOf('a', 1, 1, 1000, 3000)])];
  const key = { hovered: null, selected: 'b-a' };
  assert.deepEqual(pasteLocal(before, rows, [a], 6000, key), [{ op: 'insert', from: 'a', at: 6, track: 0 }]);
  assert.deepEqual(pasteLocal(before, rows, [a], 6500, key), [{ op: 'insert', from: 'a', at: 6.5, track: { insert: 0 } }]);
});

test('moving a neighbor onto a locked track does not redirect the copied clip there', () => {
  const a = blockOf('a', 0, 0, 0, 1000);
  const b = blockOf('b', 0, 1, 1000, 2000);
  const c = blockOf('c', 1, 0, 2000, 3000);
  const before = [track(0, [a, b]), track(1, [c])];
  const rows = [track(0, [a]), track(1, [b, c], { locked: true })];
  assert.deepEqual(pasteLocal(before, rows, [a], 3000, { hovered: 'doc-1', selected: 'b-b' }),
    [{ op: 'insert', from: 'a', at: 3, track: 0 }]);
});

test('the main track still snaps a single-track paste, but a multi-track paste keeps its timing together', () => {
  const main = blockOf('v', 1, 0, 0, 2000);
  for (const start of [0, 500]) {
    const title = blockOf('t', 0, 0, start, start + 1000);
    const rows = [track(0, [title], { role: 'mg' }), track(1, [main], { role: 'video' })];
    const key = { hovered: 'doc-0', selected: null };
    assert.deepEqual(pasteLocal(rows, rows, [main], 5000, key, true), [{ op: 'insert', from: 'v', at: 2, track: 1 }]);
    const ops = pasteLocal(rows, rows, [title, main], 5000, key, true)!;
    const result = applyOps(filmOfRows(rows) as never, ops as never) as unknown as Film;
    assert.deepEqual(spans(result), [
      [['t', start / 1000, null], ['t-2', 5 + start / 1000, null]],
      [['v', 0, null], ['v-2', 5, null]],
    ]);
  }
});

test('⌘X then ⌘V restores a removed middle track above a locked neighbor, and reuses it on the next paste', () => {
  const a = blockOf('a', 1, 0, 0, 2000);
  const top = track(0, [blockOf('top', 0, 0, 0, 1000)]);
  const bottom = track(2, [blockOf('bottom', 2, 0, 0, 1000)], { locked: true });
  const before = [top, track(1, [a]), bottom];
  const rows = [top, track(1, [blockOf('bottom', 1, 0, 0, 1000)], { locked: true })];
  const key = { hovered: 'doc-1', selected: 'b-top' };
  assert.deepEqual(pasteLocal(before, rows, [a], 5000, key), [{ op: 'insert', from: 'a', at: 5, track: { insert: 1 } }]);
  const after = [top, track(1, [{ ...blockOf('restored', 1, 0, 5000, 7000), src: 'a.mp4' }]), bottom];
  assert.deepEqual(pasteLocal(before, after, [a], 8000, key), [{ op: 'insert', from: 'a', at: 8, track: 1 }]);
});

test('a cut from the final row can be pasted back even beside a newly added track', () => {
  const a = blockOf('a', 1, 0, 0, 2000);
  const top = track(0, [blockOf('top', 0, 0, 0, 1000)]);
  const before = [top, track(1, [a])];
  const key = { hovered: 'doc-0', selected: null };
  assert.deepEqual(pasteLocal(before, [top], [a], 5000, key), [{ op: 'insert', from: 'a', at: 5, track: { insert: 1 } }]);
  const caption = track(1, [], { captions: { src: 'captions.vtt' } });
  assert.deepEqual(pasteLocal(before, [top, caption], [a], 5000, key), [{ op: 'insert', from: 'a', at: 5, track: { insert: 2 } }]);
});

test('multi-track ⌘V keeps spacing and row order after a partial cut or a cut leaving no tracks', () => {
  const a = blockOf('a', 0, 0, 0, 1000);
  const b = blockOf('b', 1, 0, 500, 1500);
  const key = { hovered: 'doc-1', selected: null };
  const before = [track(0, [a]), track(1, [b])];
  const ops = pasteLocal(before, [], [a, b], 5000, key)!;
  const restored = applyOps({ tracks: [] } as never, ops.map((op) => op.op === 'insert'
    ? { ...op, from: undefined, clip: filmClip(op.from!, 0, 1) } : op) as never) as unknown as Film;
  assert.deepEqual(spans(restored), [[['a', 5, null]], [['b', 5.5, null]]]);
  const partial = [track(0, [a]), track(1, [b, blockOf('c', 1, 1, 2000, 3000)])];
  const rows = [track(0, [blockOf('c', 0, 0, 2000, 3000)])];
  assert.deepEqual(pasteLocal(partial, rows, [a, b], 5000, key), [
    { op: 'insert', from: 'b', at: 5.5, track: 0 },
    { op: 'insert', from: 'a', at: 5, track: { insert: 0 } },
  ]);
});

test('a restored row and a busy neighbor opening at the same index keep their original stacking order', () => {
  const a = blockOf('a', 0, 0, 0, 1000);
  const b = blockOf('b', 1, 0, 0, 1000);
  const before = [track(0, [a]), track(1, [b, blockOf('c', 1, 1, 5000, 6000)])];
  const rows = [track(0, [blockOf('c', 0, 0, 5000, 6000)])];
  const ops = pasteLocal(before, rows, [a, b], 5000, { hovered: null, selected: null })!;
  const restored = applyOps(filmOfRows(rows) as never, ops.map((op) => op.op === 'insert'
    ? { ...op, from: undefined, clip: filmClip(op.from!, 0, 1) } : op) as never) as unknown as Film;
  assert.deepEqual(spans(restored), [[['a', 5, null]], [['b', 5, null]], [['c', 5, null]]]);
});

test('⌘V for layers and clips from another timeline still uses the hovered row or selection', () => {
  const tracks = [
    track(0, [block('a', 0, 0, 0, 2000)]),
    track(1, [block('b', 1, 0, 0, 2000)]),
    track(1, [block('c', 1, 1, 1000, 3000)], { lane: 'doc-1#2' }),
  ];
  assert.deepEqual(pasteLane(tracks, { hovered: 'doc-1#2', selected: 'b-a' }), { lane: 'doc-1#2', pointed: true });
  assert.deepEqual(pasteLane(tracks, { hovered: null, selected: 'b-b' }), { lane: 'doc-1', pointed: false });
  assert.deepEqual(pasteLane(tracks, { hovered: 'doc-7', selected: 'b-a' }), { lane: 'doc-0', pointed: false });
  assert.deepEqual(pasteLane(tracks, { hovered: null, selected: null }), { lane: null, pointed: false });
});

test('a clip explicitly pasted onto the third track lands there at the chosen time', () => {
  const tracks = [
    track(0, [blockOf('a', 0, 0, 0, 2000)]),
    track(1, [blockOf('b', 1, 0, 0, 6000)]),
    track(2, [blockOf('c', 2, 0, 0, 1000), blockOf('d', 2, 1, 5000, 6000)]),
  ];
  assert.deepEqual(pasted(tracks, [tracks[0]!.blocks[0]!], 1500, 'doc-2', true), [
    [['a', 0]],
    [['b', 0]],
    [['c', 0], ['a-2', 1.5], ['d', 5]],
  ]);
  /* taken at the playhead: the time stays, a new track opens beside the one pointed at (above a picture track) */
  assert.deepEqual(pasted(tracks, [tracks[0]!.blocks[0]!], 500, 'doc-2', true), [
    [['a', 0]],
    [['b', 0]],
    [['a-2', 0.5]],
    [['c', 0], ['d', 5]],
  ]);
});

test('clips copied from several tracks and pasted where pointed keep their rows from the track pointed at down', () => {
  const tracks = [
    track(0, [blockOf('v', 0, 0, 0, 3000)]),
    track(1, [blockOf('s', 1, 0, 0, 3000)]),
    track(2, [blockOf('x', 2, 0, 0, 500)]),
    track(3, []),
  ];
  const copied = [tracks[0]!.blocks[0]!, tracks[1]!.blocks[0]!];
  assert.deepEqual(pasted(tracks, copied, 6000, 'doc-2', true), [
    [['v', 0]],
    [['s', 0]],
    [['x', 0], ['v-2', 6]],
    [['s-2', 6]],
  ]);
  /* pointed at the last track: the rows past it are new tracks, in order */
  assert.deepEqual(pasted(tracks.slice(0, 3), copied, 6000, 'doc-2', true), [
    [['v', 0]],
    [['s', 0]],
    [['x', 0], ['v-2', 6]],
    [['s-2', 6]],
  ]);
  const three = [...tracks.slice(0, 2), track(2, [blockOf('w', 2, 0, 0, 3000)])];
  const copiedThree = three.map((t) => t.blocks[0]!);
  assert.deepEqual(pasted(three, copiedThree, 6000, 'doc-1', true), [
    [['v', 0]],
    [['s', 0], ['v-2', 6]],
    [['w', 0], ['s-2', 6]],
    [['w-2', 6]],
  ]);
});

test('clips copied from one track follow the track pointed at', () => {
  const tracks = [track(0, [blockOf('a', 0, 0, 0, 1000), blockOf('b', 0, 1, 2000, 3000)]), track(1, [blockOf('z', 1, 0, 0, 500)])];
  assert.deepEqual(pasted(tracks, tracks[0]!.blocks, 6000, 'doc-1'), [
    [['a', 0], ['b', 2]],
    [['z', 0], ['a-2', 6], ['b-2', 8]],
  ]);
});

test('a paste never cuts: a taken spot opens a track above a picture track, below a sound track', () => {
  const pictures = [track(0, [blockOf('a', 0, 0, 0, 2000), blockOf('b', 0, 1, 2000, 6000)], { role: 'video' })];
  assert.deepEqual(pasted(pictures, [pictures[0]!.blocks[0]!], 3000), [[['a-2', 3]], [['a', 0], ['b', 2]]]);
  const sound = [track(0, [blockOf('v', 0, 0, 0, 6000)], { role: 'video' }), track(1, [blockOf('m', 1, 0, 0, 6000)], { role: 'audio' })];
  assert.deepEqual(pasted(sound, [sound[1]!.blocks[0]!], 2000), [[['v', 0]], [['m', 0]], [['m-2', 2]]]);
});

test('clips that meet end to end are not an overlap, a millisecond of rounding included', () => {
  const tracks = [track(0, [blockOf('a', 0, 0, 0, 1000.4), blockOf('b', 0, 1, 1000.4, 2000)])];
  assert.deepEqual(pasted(tracks, tracks[0]!.blocks, 5000), [[['a', 0], ['b', 1.0004], ['a-2', 5], ['b-2', 6]]]);
});

test('clips that overlap each other, put onto one track, open a track each so none overlap', () => {
  /* one film.html track spread over two rows: its clips overlap */
  const tracks = [
    track(0, [blockOf('a', 0, 0, 0, 3000)], { lane: 'doc-0' }),
    track(0, [blockOf('b', 0, 1, 1000, 4000)], { lane: 'doc-0#2' }),
    track(1, [blockOf('z', 1, 0, 0, 500)]),
  ];
  assert.deepEqual(pasted(tracks, [tracks[0]!.blocks[0]!, tracks[1]!.blocks[0]!], 10000, 'doc-1'), [
    [['a', 0], ['b', 1]],
    [['b-2', 11]],
    [['a-2', 10]],
    [['z', 0]],
  ]);
});

test('copies opening tracks in several places each open beside their own track', () => {
  const tracks = [
    track(0, [blockOf('v', 0, 0, 0, 3000)], { role: 'video' }),
    track(1, [blockOf('free', 1, 0, 9000, 9500)], { role: 'video' }),
    track(2, [blockOf('s', 2, 0, 0, 3000)], { role: 'audio' }),
  ];
  assert.deepEqual(pasted(tracks, [tracks[0]!.blocks[0]!, tracks[2]!.blocks[0]!], 1000), [
    [['v-2', 1]],
    [['v', 0]],
    [['free', 9]],
    [['s', 0]],
    [['s-2', 1]],
  ]);
});

/* ── a paste that makes room, and ⌥-drag copies ── */

test('a paste in insert mode makes room at the playhead on the track pointed at alone, and opens no track', () => {
  const film: Film = { tracks: [{ clips: [filmClip('a', 0, 2), filmClip('b', 2, 2)] }, { clips: [filmClip('vo', 3, 1)] }] };
  const tracks = [track(0, [blockOf('a', 0, 0, 0, 2000), blockOf('b', 0, 1, 2000, 4000)]), track(1, [blockOf('vo', 1, 0, 3000, 4000)])];
  const model = editModelOf(tracks);
  const copied = clipboardItemsOf([tracks[0]!.blocks[0]!], tracks);
  const ops = pasteEdit(copied, tracks, model, 2000, 'doc-0', { mode: 'insert' })!;
  const out = applyOps(structuredClone(film) as never, ops as never) as unknown as Film;
  assert.deepEqual(spans(out), [[['a', 0, null], ['a-2', 2, null], ['b', 4, null]], [['vo', 3, null]]]);
});

test('a locked track refuses a paste', () => {
  const tracks = [track(0, [blockOf('a', 0, 0, 0, 2000)], { locked: true })];
  const copied = clipboardItemsOf([tracks[0]!.blocks[0]!], tracks);
  assert.equal(pasteEdit(copied, tracks, editModelOf(tracks), 3000, 'doc-0', { mode: 'place' }), null);
  /* pointed at a locked track: refused, not moved to another */
  const two = [track(0, [blockOf('a', 0, 0, 0, 2000)]), track(1, [], { locked: true })];
  assert.equal(pasteEdit(clipboardItemsOf([two[0]!.blocks[0]!], two), two, editModelOf(two), 3000, 'doc-1', { mode: 'place', pointed: true }), null);
});

test('⌥-drag copies: the clips stay and a copy lands where it is let go, or beside the track when that is taken', () => {
  const film: Film = { tracks: [{ clips: [filmClip('t1', 0, 2)] }, { clips: [filmClip('a', 0, 2), filmClip('b', 2, 2)] }] };
  const tracks = [
    track(0, [blockOf('t1', 0, 0, 0, 2000)], { role: 'mg' }),
    track(1, [blockOf('a', 1, 0, 0, 2000), blockOf('b', 1, 1, 2000, 4000)], { role: 'video' }),
  ];
  const model = editModelOf(tracks);
  const run = (plan: { ops: unknown[] } | null) => spans(applyOps(structuredClone(film) as never, plan!.ops as never) as unknown as Film);
  /* the title copied onto itself 1 s later: the copy goes to a new track above it */
  const onItself = planCopies(model, { ids: ['t1'], deltaMs: 1000 })!;
  assert.deepEqual(run(onItself), [[['t1-2', 1, null]], [['t1', 0, null]], [['a', 0, null], ['b', 2, null]]]);
  assert.deepEqual(onItself.placed.get('t1'), { startMs: 1000, endMs: 3000, track: { insert: 0 } });
  /* b copied onto a at 0.5 s: a and b stay whole, the copy goes above them */
  assert.deepEqual(run(planCopies(model, { ids: ['b'], deltaMs: -1500 })), [[['t1', 0, null]], [['b-2', 0.5, null]], [['a', 0, null], ['b', 2, null]]]);
  /* b copied past the end: free there, on its own track */
  assert.deepEqual(run(planCopies(model, { ids: ['b'], deltaMs: 3000 }))[1], [['a', 0, null], ['b', 2, null], ['b-2', 5, null]]);
});

test('a caption\'s copy stays on its caption track where it lands, over another or not: no track opens', () => {
  const model = editModelOf([{ ...track(0, [{ ...blockOf('cue:c.vtt#c1', 0, 0, 0, 2000), cue: { src: 'c.vtt', id: 'c1' } }], { role: 'mg' }), captions: { src: 'c.vtt' } }]);
  const plan = planCopies(model, { ids: ['cue:c.vtt#c1'], deltaMs: 1000 })!;
  assert.deepEqual(plan.ops, [{ op: 'insert', from: 'cue:c.vtt#c1', at: 1, track: 0 }]);
});

test('⌥-drag copies of several clips keep their spacing, together on one track', () => {
  const film: Film = { tracks: [{ clips: [filmClip('a', 0, 2), filmClip('b', 2, 2), filmClip('c', 5, 1)] }] };
  const tracks = [track(0, [blockOf('a', 0, 0, 0, 2000), blockOf('b', 0, 1, 2000, 4000), blockOf('c', 0, 2, 5000, 6000)], { role: 'video' })];
  const model = editModelOf(tracks);
  const run = (plan: { ops: unknown[] } | null) => spans(applyOps(structuredClone(film) as never, plan!.ops as never) as unknown as Film);
  /* b and c copied 2 s later: b's copy would cover c, so both copies go to a new track above, the gap between them kept */
  assert.deepEqual(run(planCopies(model, { ids: ['c', 'b'], deltaMs: 2000 })),
    [[['b-2', 4, null], ['c-2', 7, null]], [['a', 0, null], ['b', 2, null], ['c', 5, null]]]);
});

test('with the magnet a copy of a main-track clip pastes into the main track: at the cut nearest the playhead, what follows moving on', () => {
  const tracks = [
    track(0, [blockOf('t', 0, 0, 0, 1000)], { role: 'mg' }),
    track(1, [blockOf('a', 1, 0, 0, 2000), blockOf('b', 1, 1, 2000, 4000)], { role: 'video' }),
  ];
  const paste = (atMs: number) => {
    const ops = pasteEdit(clipboardItemsOf([tracks[1]!.blocks[0]!], tracks), tracks, editModelOf(tracks), atMs, null, { mode: 'place', magnet: true, linkage: true })!;
    return spans(applyOps(filmOfRows(tracks) as never, ops as never) as unknown as Film).map((t) => t.map(([id, at]) => [id, at]));
  };
  /* past the main track's end: right after its last clip */
  assert.deepEqual(paste(9000), [[['t', 0]], [['a', 0], ['b', 2], ['a-2', 4]]]);
  /* over the second half of a: after it, b moving on (and the title riding on a staying with it) */
  assert.deepEqual(paste(1500), [[['t', 0]], [['a', 0], ['a-2', 2], ['b', 4]]]);
  /* onto a track pointed at that is not the main one: put down there, as before */
  const ops = pasteEdit(clipboardItemsOf([tracks[1]!.blocks[0]!], tracks), tracks, editModelOf(tracks), 1000, 'doc-0', { mode: 'place', pointed: true, magnet: true, linkage: true })!;
  assert.deepEqual(spans(applyOps(filmOfRows(tracks) as never, ops as never) as unknown as Film).map((t) => t.map(([id, at]) => [id, at])),
    [[['t', 0], ['a-2', 1]], [['a', 0], ['b', 2]]]);
});

test('with the magnet ⌥-drag copies onto the main track go in between, what follows moving on', () => {
  const film: Film = { tracks: [{ clips: [filmClip('t', 0, 1)] }, { clips: [filmClip('a', 0, 2), filmClip('b', 2, 2)] }] };
  const tracks = [
    track(0, [blockOf('t', 0, 0, 0, 1000)], { role: 'mg' }),
    track(1, [blockOf('a', 1, 0, 0, 2000), blockOf('b', 1, 1, 2000, 4000)], { role: 'video' }),
  ];
  const model = editModelOf(tracks);
  /* b copied and let go over the first half of a: the copy goes in before a */
  const plan = planCopies(model, { ids: ['b'], deltaMs: -2000, pointerMs: 500, magnet: true, linkage: true })!;
  const out = spans(applyOps(structuredClone(film) as never, plan.ops as never) as unknown as Film);
  assert.deepEqual(out, [[['t', 2, null]], [['b-2', 0, null], ['a', 2, null], ['b', 4, null]]]);
  assert.deepEqual(plan.placed.get('b'), { startMs: 0, endMs: 2000, track: 1 });
});

test('copies of linked clips pasted together are linked to each other, not to the originals', () => {
  const tracks = [track(0, [blockOf('v', 0, 0, 0, 2000)]), track(1, [blockOf('s', 1, 0, 0, 2000), blockOf('t', 1, 1, 3000, 4000)])];
  const model = editModelOf(tracks, new Map([['v', 'v'], ['s', 'v'], ['t', 'x']]));
  assert.deepEqual([...copyLinks(['v', 's', 't'], model)], [['v', 'v-copy'], ['s', 'v-copy'], ['t', null]]);
  assert.deepEqual([...copyLinks(['v'], model)], [['v', null]]);
});

test('copied in another of the project\'s timelines, a paste into one with none of their tracks opens them, in order', () => {
  const source = [track(0, [block('v', 0, 0, 0, 2000)]), track(1, [block('s', 1, 0, 0, 3000)])];
  const copied = clipboardItemsOf([source[0]!.blocks[0]!, source[1]!.blocks[0]!], source);
  assert.equal(pasteEdit(copied, [], [], 1000, null, { mode: 'place' }), null, 'from this film: the tracks are gone');
  const ops = pasteEdit(copied, [], [], 1000, null, { mode: 'place', elsewhere: true })!;
  assert.deepEqual(ops.map((op) => op.op === 'insert' && [op.from, op.at, op.track]).sort(), [['s', 1, { insert: 0 }], ['v', 1, { insert: 0 }]]);
  /* each a track of its own, the copied film's first on top: as a paste puts down a clip that is gone (ProjectView) */
  const film = applyOps({ tracks: [] } as never, ops.map((op) => (op.op === 'insert' ? { ...op, from: undefined, clip: filmClip(op.from!, 0, 1) } : op)) as never) as unknown as Film;
  assert.deepEqual(film.tracks.map((t) => t.clips.map((c) => c.id)), [['v'], ['s']]);
});
