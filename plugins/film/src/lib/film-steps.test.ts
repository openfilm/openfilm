import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readVtt } from '../../lib/captions.mjs';
import { applyOps } from '../../server/ops.mjs';
import { withIds, type Vtt } from './caption-edits.ts';
import { filmSteps } from './film-steps.ts';
import type { Film, Op } from './records.ts';

const VTT = 'WEBVTT\n\n00:01.000 --> 00:02.000\none\n\n00:05.000 --> 00:06.000\ntwo\n';
function bench(value: Film) {
  const it = { film: value, rev: 1, cues: withIds(readVtt(VTT)) as Vtt, fail: '' };
  const steps = filmSteps({
    film: () => ({ value: it.film, rev: String(it.rev) }),
    write: async (ops: Op[]) => {
      if (it.fail) throw new Error(it.fail);
      it.rev += 1;
      return { value: applyOps(structuredClone(it.film), ops) as Film, rev: String(it.rev) };
    },
    took: (film) => { it.film = film; },
    cuesOf: () => it.cues,
    writeCues: async ([file]) => {
      const before = it.cues, after = file!.next;
      it.cues = after;
      return { undo: async () => { it.cues = before; return null; }, redo: async () => { it.cues = after; return null; } };
    },
  });
  return { it, steps, ids: () => it.film.tracks.flatMap((t) => t.clips.map((c) => `${c.id}@${c.at ?? 0}`)), at: () => it.cues.cues.map((c) => c.start) };
}
const plain = (): Film => ({ stage: { w: 1920, h: 1080 }, tracks: [{ clips: [{ id: 'a', src: 'assets/a.mp4', time: [0, 4] }, { id: 'b', src: 'assets/b.mp4', at: 4, time: [0, 4] }] }] }) as unknown as Film;
const captioned = (): Film => ({ ...plain(), tracks: [{ captions: { src: 'captions/zh.vtt', kind: 'captions', srclang: 'zh', label: '' }, clips: [] }, ...plain().tracks] }) as unknown as Film;

test('a step is taken back and made again; what another wrote meanwhile stays', async () => {
  const b = bench(plain());
  assert.equal(await b.steps.undo(), false);
  assert.equal(await b.steps.edit([{ op: 'insert', clip: { src: 'saved/snow.html', time: [0, 4] }, at: 0, track: { insert: 0 } } as never]), null);
  assert.deepEqual(b.ids(), ['snow@0', 'a@0', 'b@4']);
  const mine = b.steps.last();
  assert.ok(mine);
  b.it.film = applyOps(structuredClone(b.it.film), [{ op: 'move', clip: 'b', at: 6 } as never]) as Film;
  assert.equal(await b.steps.undo(), null);
  assert.deepEqual(b.ids(), ['a@0', 'b@6']);
  assert.equal(await b.steps.redo(), null);
  assert.deepEqual(b.ids().sort(), ['a@0', 'b@6', 'snow@0']);
  assert.equal(b.steps.last(), mine, 'the same step, taken back and made again');
  assert.equal(await b.steps.redo(), false);
  assert.equal(await b.steps.edit([{ op: 'move', clip: 'b', at: 7 }] as never), null);
  assert.notEqual(b.steps.last(), mine);
});

test('captions carried by an edit are one step with it', async () => {
  const b = bench(captioned());
  const cue = `cue:captions/zh.vtt#${b.it.cues.cues[1]!.id}`;
  assert.equal(await b.steps.edit([
    { op: 'insert', clip: { src: 'assets/c.mp4', time: [0, 3] }, at: 4, track: 1 }, { op: 'move', clip: 'b', at: 7 }, { op: 'move', clip: cue, at: 8 },
  ] as never), null);
  assert.deepEqual(b.ids(), ['a@0', 'c@4', 'b@7']);
  assert.deepEqual(b.at(), [1, 8]);
  assert.equal(await b.steps.undo(), null);
  assert.deepEqual(b.ids(), ['a@0', 'b@4']);
  assert.deepEqual(b.at(), [1, 5]);
});

test('a look on the captions alone is a step too', async () => {
  const b = bench(captioned());
  const next = { ...b.it.cues, cues: b.it.cues.cues.map((c) => ({ ...c, start: c.start + 1 })) };
  assert.equal(await b.steps.edit([], [{ src: 'captions/zh.vtt', next }]), null);
  assert.deepEqual(b.at(), [2, 6]);
  assert.equal(await b.steps.undo(), null);
  assert.deepEqual(b.at(), [1, 5]);
});

test('an edit refused leaves everything as it was, its captions too', async () => {
  const b = bench(captioned());
  const cue = `cue:captions/zh.vtt#${b.it.cues.cues[1]!.id}`;
  b.it.fail = 'locked';
  assert.equal(await b.steps.edit([{ op: 'move', clip: 'b', at: 7 }, { op: 'move', clip: cue, at: 8 }] as never), 'locked');
  assert.deepEqual(b.at(), [1, 5]);
  assert.equal(await b.steps.undo(), false);
});
