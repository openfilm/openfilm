import assert from 'node:assert/strict';
import test from 'node:test';
import { keyOf, momentOf, rowOf, stripShotsAt, type Block } from './strip-shots.ts';

const stage = { w: 1920, h: 1080 };
const block = (id: string, src: string, at: number, end: number, track: number, more: object = {}): Block => ({
  clip: { id, src, ...more } as Block['clip'], track, at, end, kind: 'picture',
});

test('a page over a page: the lower on its own ground, the one over it on nothing', () => {
  const shots = stripShotsAt([block('a', 'scene.html', 0, 10, 1), block('b', 'title.html', 2, 6, 0)], 4, 1, stage);
  assert.deepEqual(shots.map((s) => [s.path, s.kind, s.clear, s.ms]), [['scene.html', 'page', false, 4000], ['title.html', 'page', true, 2000]]);
});

test('footage over the whole picture hides what is under it, footage in a corner does not', () => {
  const page = block('a', 'scene.html', 0, 10, 2);
  const whole = block('b', 'assets/b.mp4', 0, 10, 1);
  const corner = block('c', 'assets/c.mp4', 0, 10, 0, { box: { x: 1200, y: 600, w: 480, h: 270 } });
  assert.deepEqual(stripShotsAt([page, whole, corner], 1, 1, stage).map((s) => s.path), ['assets/b.mp4', 'assets/c.mp4']);
  assert.deepEqual(stripShotsAt([page, corner], 1, 1, stage).map((s) => [s.path, s.box && Math.round(s.box.left)]), [['scene.html', null], ['assets/c.mp4', 63]]);
});

test('no more than four clips are laid: the ground and those on top', () => {
  const many = Array.from({ length: 7 }, (_, i) => block(`p${i}`, `p${i}.html`, 0, 10, 6 - i));
  assert.deepEqual(stripShotsAt(many, 1, 1, stage).map((s) => s.path), ['p0.html', 'p4.html', 'p5.html', 'p6.html']);
});

test('the moment of the file: its trim, its speed, played backwards, never past the clip', () => {
  assert.equal(momentOf(block('a', 'a.mp4', 10, 20, 0, { time: [5, 25], speed: 2 }), 12).ms, 9000);
  assert.equal(momentOf(block('a', 'a.mp4', 10, 20, 0, { time: [5, 15], reverse: true }), 12).ms, 13_000);
  assert.equal(momentOf(block('a', 'a.mp4', 0, 1.02, 0, { time: [0, 1.02] }), 1.019).ms, 1000);
  assert.equal(momentOf(block('a', 'a.mp4', 0, 0.98, 0, { time: [0, 0.98] }), 0.979).ms, 979);
});

test('a film written again with other clip ids keeps the pictures it has', () => {
  const [one] = stripShotsAt([block('a', 'scene.html', 0, 10, 0)], 4, 1, stage);
  const [again] = stripShotsAt([block('other', 'scene.html', 0, 10, 0)], 4, 1, stage);
  assert.equal(keyOf(one!, 7), keyOf(again!, 7));
  assert.notEqual(keyOf(one!, 7), keyOf(one!, 8));
  const [changed] = stripShotsAt([block('a', 'scene.html', 0, 10, 0, { overrides: [{ at: '#x', style: { color: 'red' } }] })], 4, 1, stage);
  assert.notEqual(rowOf(one!), rowOf(changed!));
});
