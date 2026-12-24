import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Fade, Flip, Mask } from '@openfilm/film/page';
import { flipIn, seenCorners, seenCrop, seenFade, seenFraming, seenMask, seenShadow } from './flip-look.ts';

const ACROSS: Flip = { x: true, y: false }, DOWN: Flip = { x: false, y: true }, BOTH: Flip = { x: true, y: true };
const MASK: Mask = { shape: 'rect', x: 30, y: 40, w: 50, h: 20, rotate: 25, feather: 4, radius: 10, invert: false };
const FADE: Fade = { size: 12, sides: { top: true, right: false, bottom: false, left: true } };

test('a picture turned over changes sides with everything its CSS says of its box', () => {
  assert.deepEqual(seenCrop([1, 2, 3, 4], ACROSS), [1, 4, 3, 2]);
  assert.deepEqual(seenCrop([1, 2, 3, 4], DOWN), [3, 2, 1, 4]);
  assert.deepEqual(seenFraming([20, 70], ACROSS), [80, 70]);
  assert.deepEqual(seenFraming([20, 70], BOTH), [80, 30]);
  assert.deepEqual(seenCorners([1, 2, 3, 4], ACROSS), [2, 1, 4, 3]);
  assert.deepEqual(seenCorners([1, 2, 3, 4], DOWN), [4, 3, 2, 1]);
  assert.deepEqual(seenCorners([1, 2, 3, 4], BOTH), [3, 4, 1, 2]);
  assert.deepEqual(seenFade(FADE, ACROSS).sides, { top: true, right: true, bottom: false, left: false });
  assert.deepEqual(seenFade(FADE, DOWN).sides, { top: false, right: false, bottom: true, left: true });
  assert.deepEqual(seenShadow({ x: 6, y: 8, blur: 24, color: '#000' }, ACROSS), { x: -6, y: 8, blur: 24, color: '#000' });
  assert.ok(Object.is(seenShadow({ x: 0, y: 8 }, ACROSS).x, 0), 'no −0');
});

test('a mask turned over: its middle on the other side, its turn the other way', () => {
  const at = (flip: Flip) => { const { x, y, rotate } = seenMask(MASK, flip); return [x, y, rotate]; };
  assert.deepEqual(at(ACROSS), [70, 40, -25]);
  assert.deepEqual(at(DOWN), [30, 60, 155]);
  assert.deepEqual(at(BOTH), [70, 60, -155]);
  /* a line (what is over it shows) at 0°: across it is the same line, down it shows what is under it */
  assert.equal(seenMask({ ...MASK, shape: 'linear', rotate: 0 }, ACROSS).rotate, 0);
  assert.equal(Math.abs(seenMask({ ...MASK, shape: 'linear', rotate: 0 }, DOWN).rotate), 180);
});

test('what is seen written back is what was written', () => {
  for (const flip of [null, ACROSS, DOWN, BOTH]) {
    assert.deepEqual(seenCrop(seenCrop([1, 2, 3, 4], flip), flip), [1, 2, 3, 4]);
    assert.deepEqual(seenFraming(seenFraming([20, 70], flip), flip), [20, 70]);
    assert.deepEqual(seenCorners(seenCorners([1, 2, 3, 4], flip), flip), [1, 2, 3, 4]);
    assert.deepEqual(seenFade(seenFade(FADE, flip), flip), FADE);
    assert.deepEqual(seenShadow(seenShadow({ x: 6, y: -3 }, flip), flip), { x: 6, y: -3 });
    for (const rotate of [0, 25, -90, 135, 180]) {
      const back = seenMask(seenMask({ ...MASK, rotate }, flip), flip);
      assert.deepEqual([back.x, back.y, ((back.rotate % 360) + 360) % 360], [MASK.x, MASK.y, ((rotate % 360) + 360) % 360], `${JSON.stringify(flip)} ${rotate}°`);
    }
  }
});

test('which ways a picture is turned over, as its style says it', () => {
  const said = (v?: string) => flipIn((p) => (p === '--of-flip' ? v : undefined));
  assert.deepEqual(said('x'), ACROSS);
  assert.deepEqual(said('y x'), BOTH);
  assert.equal(said('none'), null);
  assert.equal(said(), null);
});

test('a shape drawn by hand is mirrored with its picture, and turned the other way; upside down as well, it is only turned', () => {
  const pen: Mask = { ...MASK, shape: 'pen', path: 'M-1 -1L1 -1C1 0 0.5 1 0 1Z' };
  const over = seenMask(pen, ACROSS);
  assert.deepEqual([over.x, over.rotate, over.path], [70, -25, 'M1 -1L-1 -1C-1 0 -0.5 1 0 1Z']);
  assert.deepEqual([seenMask(pen, BOTH).rotate, seenMask(pen, BOTH).path], [-155, pen.path]);
  for (const flip of [ACROSS, DOWN, BOTH]) assert.deepEqual(seenMask(seenMask(pen, flip), flip), pen);
});
