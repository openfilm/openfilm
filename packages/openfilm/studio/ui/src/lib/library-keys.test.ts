import assert from 'node:assert/strict';
import { test } from 'node:test';
import { towards, type Box } from './library-keys.ts';

const box = (left: number, top: number, width: number, height: number): Box => ({ left, top, width, height });
/* a wall: a line of three, a line of two wider ones, then songs under each other */
const WALL = [box(0, 0, 200, 150), box(210, 0, 120, 150), box(340, 0, 260, 150), box(0, 160, 330, 180), box(340, 160, 260, 180), box(0, 380, 600, 56), box(0, 436, 600, 56)];
const from = (i: number, key: string) => towards(WALL[i]!, WALL, key);

test('left and right go along the line, and on to the next one', () => {
  assert.equal(from(0, 'ArrowRight'), 1);
  assert.equal(from(1, 'ArrowRight'), 2);
  assert.equal(from(2, 'ArrowRight'), 3, 'past the end of a line');
  assert.equal(from(4, 'ArrowLeft'), 3);
  assert.equal(from(3, 'ArrowLeft'), 2, 'back past its beginning');
  assert.equal(from(0, 'ArrowLeft'), -1);
  assert.equal(from(6, 'ArrowRight'), -1);
});

test('up and down go to the next line, to the one nearest above or below', () => {
  assert.equal(from(0, 'ArrowDown'), 3);
  assert.equal(from(2, 'ArrowDown'), 4);
  assert.equal(from(1, 'ArrowDown'), 3, 'nearer the left one than the right one');
  assert.equal(from(4, 'ArrowUp'), 2);
  assert.equal(from(3, 'ArrowDown'), 5);
  assert.equal(from(5, 'ArrowDown'), 6);
  assert.equal(from(6, 'ArrowUp'), 5);
  assert.equal(from(6, 'ArrowDown'), -1);
  assert.equal(from(0, 'ArrowUp'), -1);
});
