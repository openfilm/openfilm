import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applyOps } from '@openfilm/film';
import type { EditTrack, Op, TimelineBlock } from '@openfilm/film/page';
import { placeWindow, planReselect, reselectable, reselectBounds, reselectIds, reselectWindow } from './clip-reselect.ts';

/* a clip as the timeline has it: on the film from `at` for `len` s, playing its file from `from` s (time=[from, …]) */
const block = (over: Partial<TimelineBlock> & { from?: number } = {}): TimelineBlock => {
  const { from = 3, ...rest } = over;
  return {
    id: 'b-shot', clipId: 'shot', loc: 'film.html#0.0', title: 'shot', kind: 'video', src: 'assets/shot.mp4',
    startMs: 2000, endMs: 4000, sourceDurMs: 10_000,
    anchor: { move: 'at', resize: 'end', trimFrom: from, parentStartMs: 0 },
    ...rest,
  } as TimelineBlock;
};

type Clip = { id: string; src: string; at: number; time: [number, number]; speed?: number; reverse?: boolean; link?: string; sourceMs?: number; still?: boolean };
/* the model the edit plans on and film.html's clips, from one list per track */
const setup = (tracks: Clip[][], locked: number[] = []) => {
  const model: EditTrack[] = tracks.map((clips, index) => ({
    index, role: clips.some((c) => /\.(mp3|wav)$/.test(c.src)) ? 'audio' : 'video', ...(locked.includes(index) ? { locked: true } : {}),
    clips: clips.map((c) => {
      const speed = c.speed ?? 1;
      return {
        id: c.id, startMs: c.at * 1000, endMs: (c.at + (c.time[1] - c.time[0]) / speed) * 1000, inMs: c.time[0] * 1000, speed,
        sourceMs: c.sourceMs ?? 10_000, ...(c.reverse ? { reverse: true } : {}), ...(c.link ? { link: c.link } : {}), ...(c.still ? { still: true } : {}),
      };
    }),
  }));
  const film = { tracks: tracks.map((clips) => ({ clips: clips.map(({ sourceMs: _s, still: _p, ...c }) => c) })) };
  const srcOf = (id: string) => tracks.flat().find((c) => c.id === id)?.src;
  return { model, film, srcOf };
};
/* film.html after the edit, read back by the server's own code (ops.mjs): each clip's id@at#time */
type Out = { tracks: { clips: { id: string; at?: number; time?: number[]; reverse?: boolean }[] }[] };
const run = (film: unknown, ops: readonly Op[]) => (applyOps(structuredClone(film) as never, ops as never) as Out).tracks
  .map((t) => t.clips.map((c) => `${c.id}@${c.at ?? 0}#${c.time?.join(',')}${c.reverse ? ' reversed' : ''}`));

test('the part a clip plays, on its file\'s own time: as long as the clip × its speed', () => {
  assert.deepEqual(reselectWindow(block()), { inMs: 3000, spanMs: 2000, totalMs: 10_000, speed: 1, reverse: false });
  assert.deepEqual(reselectWindow(block({ speed: 2 })), { inMs: 3000, spanMs: 4000, totalMs: 10_000, speed: 2, reverse: false });
  /* reversed: still earliest first; it plays from the window's end back to its start */
  assert.deepEqual(reselectWindow(block({ reverse: true })), { inMs: 3000, spanMs: 2000, totalMs: 10_000, speed: 1, reverse: true });
});

test('offered for videos and sounds; not for pictures, pages, words or a file not measured yet; a clip playing the whole file has nothing else', () => {
  assert.equal(reselectable(block()), 'ok');
  assert.equal(reselectable(block({ kind: 'music', src: 'assets/song.mp3' })), 'ok');
  assert.equal(reselectable(block({ src: 'assets/photo.jpg' })), null);
  assert.equal(reselectable(block({ kind: 'mg', src: 'titles/intro.html' })), null);
  assert.equal(reselectable(block({ src: 'parts/scene/film.html' })), null);
  assert.equal(reselectable(block({ kind: 'caption', cue: { src: 'captions.vtt', id: '1' } })), null);
  assert.equal(reselectable(block({ sourceDurMs: undefined })), null);
  assert.equal(reselectable(block({ anchor: { move: 'at', resize: 'end', still: true, trimFrom: 0, parentStartMs: 0 } })), null);
  assert.equal(reselectable(block({ from: 0, sourceDurMs: 2000 })), 'whole');
});

test('a new part: the clip keeps its place and its length, only time= changes, one edit', () => {
  const { model, film, srcOf } = setup([[{ id: 'shot', src: 'assets/shot.mp4', at: 2, time: [3, 5] }, { id: 'next', src: 'assets/next.mp4', at: 4, time: [0, 2] }]]);
  const w = reselectWindow(block())!;
  const ids = reselectIds(model, 'shot', srcOf);
  assert.deepEqual(reselectBounds(model, ids, w), { minMs: 0, maxMs: 8000 });
  const plan = planReselect(model, ids, w, 6500)!;
  assert.deepEqual(run(film, plan.ops), [['shot@2#6.5,8.5', 'next@4#0,2']]);
  assert.equal(planReselect(model, ids, w, 3000), null, 'the same part: nothing to write');
});

test('at 2× the window is twice the clip\'s length on the film; a reversed clip moves the same way and still plays backward', () => {
  const fast = setup([[{ id: 'shot', src: 'assets/shot.mp4', at: 2, time: [3, 7], speed: 2 }]]);
  const wf = reselectWindow(block({ speed: 2 }))!;
  assert.deepEqual(reselectBounds(fast.model, ['shot'], wf), { minMs: 0, maxMs: 6000 });
  assert.deepEqual(run(fast.film, planReselect(fast.model, ['shot'], wf, 6000)!.ops), [['shot@2#6,10']]);

  const back = setup([[{ id: 'shot', src: 'assets/shot.mp4', at: 2, time: [3, 5], reverse: true }]]);
  const wb = reselectWindow(block({ reverse: true }))!;
  assert.deepEqual(reselectBounds(back.model, ['shot'], wb), { minMs: 0, maxMs: 8000 });
  assert.deepEqual(run(back.film, planReselect(back.model, ['shot'], wb, 1000)!.ops), [['shot@2#1,3 reversed']]);
});

test('its sound taken off it slips along; a linked title and what rides on it stay', () => {
  const { model, film, srcOf } = setup([
    [{ id: 'title', src: 'titles/name.html', at: 2.5, time: [0, 1], link: 'l', still: true }],
    [{ id: 'shot', src: 'assets/shot.mp4', at: 2, time: [3, 5], link: 'l' }],
    [{ id: 'sound', src: 'assets/shot.mp4', at: 2, time: [3, 5], link: 'l' }, { id: 'vo', src: 'assets/vo.wav', at: 2, time: [0, 2] }],
  ]);
  const ids = reselectIds(model, 'shot', srcOf);
  assert.deepEqual(ids.sort(), ['shot', 'sound']);
  const plan = planReselect(model, ids, reselectWindow(block())!, 1000)!;
  assert.deepEqual(run(film, plan.ops), [['title@2.5#0,1'], ['shot@2#1,3'], ['sound@2#1,3', 'vo@2#0,2']]);
});

test('the window goes as far as every clip moving with it allows; on a locked track it does not move', () => {
  /* the sound's file is shorter (its own sourceMs): the picture cannot pick a part past it */
  const short = setup([
    [{ id: 'shot', src: 'assets/shot.mp4', at: 2, time: [3, 5], link: 'l' }],
    [{ id: 'sound', src: 'assets/shot.mp4', at: 2, time: [3, 5], link: 'l', sourceMs: 6000 }],
  ]);
  assert.deepEqual(reselectBounds(short.model, ['shot', 'sound'], reselectWindow(block())!), { minMs: 0, maxMs: 4000 });
  const locked = setup([[{ id: 'shot', src: 'assets/shot.mp4', at: 2, time: [3, 5] }]], [0]);
  const w = reselectWindow(block())!;
  assert.deepEqual(reselectBounds(locked.model, ['shot'], w), { minMs: 3000, maxMs: 3000 });
  assert.equal(planReselect(locked.model, ['shot'], w, 5000), null);
});

test('the window moves by whole frames of the film (speed frames of the file), inside its bounds', () => {
  const w = reselectWindow(block({ speed: 2 }))!;
  const bounds = { minMs: 0, maxMs: 6000 };
  /* 25 fps: 40 ms a frame, 80 ms of the file at 2× */
  assert.equal(placeWindow(w, bounds, 3130, 40), 3160);
  assert.equal(placeWindow(w, bounds, 3110, 40), 3080);
  assert.equal(placeWindow(w, bounds, -500, 40), 0);
  assert.equal(placeWindow(w, bounds, 9000, 40), 6000);
});
