// node plugins/film/test/bench-edit.mjs [clip count]
// Pure editor operations, excluding React, media I/O and painting.
import assert from 'node:assert/strict';
import { layoutTracks } from '../src/lib/timeline-layout.ts';
import { editModelOf, linkedIds, planLink, planMove, planUnlink } from '../src/lib/timeline-edit.ts';
import { groupLaneShift } from '../src/lib/timeline-drag.ts';

const count = Number(process.argv[2] ?? 2000);
assert.ok(Number.isInteger(count) && count >= 2);
const track = { index: 0, name: 'video', kind: 'video' };
const clips = Array.from({ length: count }, (_, i) => ({ id: 'clip' + i, src: `roll${i % 10}.mp4`, at: i, time: [0, 1] }));
const videos = clips.map(({ id, src }, i) => ({
  key: `video#0.${i}`, clipId: id, src, loc: `film.html#0.${i}`, track, startMs: i * 1000, durMs: 1000, sourceDurMs: 10000,
}));
const film = {
  doc: { tracks: [{ clips }] }, videos, captions: [],
  scenes: videos.map((v) => ({ ...v, label: v.clipId })),
  sounds: videos.map((v) => ({ ...v, kind: 'sfx' })),
};
const ids = clips.map((c) => c.id);
const pairs = new Map(ids.map((id, i) => [id, 'pair' + Math.floor(i / 2)]));
const rows = layoutTracks(film);
assert.equal(rows.length, 1);
assert.equal(rows[0].blocks.length, count);
const model = editModelOf(rows, pairs);
const half = ids.filter((_, i) => !(i % 2));
const plain = editModelOf(rows);
const members = plain[0].clips.map((c) => ({ ...c, laneIndex: 0 }));
const lanes = [0, 1].map((docIndex) => ({ docIndex, occupied: [] }));
const results = [];
for (const [operation, run] of [
  ['layout', () => layoutTracks(film)[0].blocks.length],
  ['select linked', () => linkedIds(model, half).length],
  ['link all', () => planLink(plain, ids)[0].edits.length],
  ['unlink pairs', () => planUnlink(model, half)[0].edits.length],
  ['move all', () => planMove(plain, { ids, mode: 'place', deltaMs: 2000, pointerMs: 2000 }).placed.size],
  ['check new lane', () => groupLaneShift(members, lanes, 1).moves.length],
]) {
  const samples = [];
  for (let i = -3; i < 15; i++) {
    const start = performance.now();
    const size = run();
    const elapsed = performance.now() - start;
    assert.equal(size, count);
    if (i >= 0) samples.push(elapsed);
  }
  samples.sort((a, b) => a - b);
  results.push({ operation, clips: count, medianMs: +samples[7].toFixed(3), maxMs: +samples.at(-1).toFixed(3) });
}
console.table(results);
