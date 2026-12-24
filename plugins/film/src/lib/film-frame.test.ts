import { test } from 'node:test';
import assert from 'node:assert/strict';
import { FILM_FRAME_IDS, customFilmFrame, filmFrameBox, frameRatioOf, parseFilmFrame, stageRatioName } from './film-frame.ts';

test('every preset is a ratio W:H, cinema ones included', () => {
  for (const id of FILM_FRAME_IDS) if (id !== 'native') assert.ok(frameRatioOf(id), id);
  assert.ok(Math.abs(frameRatioOf('2.39:1')! - 2.39) < 1e-9);
});

test('a custom ratio is kept between 1:10 and 10:1; anything else is not a frame', () => {
  assert.equal(customFilmFrame(2.39, 1), '2.39:1');
  assert.equal(customFilmFrame(5, 4), '5:4');
  /* a wall of screens, lying and standing (#723) */
  assert.equal(customFilmFrame(8000, 1000), '8000:1000');
  assert.equal(customFilmFrame(10, 1), '10:1');
  assert.equal(customFilmFrame(1, 10), '1:10');
  assert.equal(customFilmFrame(11, 1), null);
  assert.equal(customFilmFrame(1, 10.5), null);
  assert.equal(customFilmFrame(0, 1), null);
  assert.equal(parseFilmFrame('7:5'), '7:5');
  assert.equal(parseFilmFrame('1:9'), '1:9');
  assert.equal(parseFilmFrame('1:12'), 'native');
  assert.equal(parseFilmFrame('wide'), 'native');
});

test('a 16:9 film framed 2.39:1 keeps its height, the frame wider for bars at its sides', () => {
  const box = filmFrameBox({ w: 1920, h: 1080 }, '2.39:1');
  assert.equal(box.h, 1080);
  assert.equal(box.w, 2582);
});

test('a stage is said by its own ratio: 1440 × 1080 is 4:3, not the nearest cover shape', () => {
  assert.equal(stageRatioName({ w: 1440, h: 1080 }), '4:3');
  assert.equal(stageRatioName({ w: 1920, h: 1080 }), '16:9');
  assert.equal(stageRatioName({ w: 1080, h: 1920 }), '9:16');
  assert.equal(stageRatioName({ w: 1080, h: 1440 }), '3:4');
  assert.equal(stageRatioName({ w: 1280, h: 1024 }), '5:4');
  assert.equal(stageRatioName({ w: 1997, h: 919 }), '2.17:1');
});
