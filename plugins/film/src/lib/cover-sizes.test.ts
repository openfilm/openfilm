import test from 'node:test';
import assert from 'node:assert/strict';
import { coverRatio, coverSizeFits, coverSizeOf, COVER_SIZES, restagedBoxes } from './cover-sizes.ts';

test('a size says its ratio, an odd one as about a common one', () => {
  assert.equal(coverRatio({ w: 1920, h: 1080 }), '16:9');
  assert.equal(coverRatio({ w: 1080, h: 1350 }), '4:5');
  assert.equal(coverRatio({ w: 1242, h: 1660 }), '≈3:4');
  assert.equal(coverRatio({ w: 1000, h: 523 }), '1.91:1');
});

test('the offered sizes are each one a cover can be, none twice', () => {
  for (const s of COVER_SIZES) assert.ok(coverSizeFits(s), `${s.w}x${s.h}`);
  assert.equal(new Set(COVER_SIZES.map((s) => `${s.w}x${s.h}`)).size, COVER_SIZES.length);
  assert.equal(coverSizeOf({ w: 1280, h: 720 })?.hint, 'thumb');
  assert.equal(coverSizeOf({ w: 1281, h: 720 }), null);
  assert.ok(!coverSizeFits({ w: 5000, h: 1080 }));
  assert.ok(!coverSizeFits({ w: 63, h: 1080 }));
});

test('a cover made another size: a picture filling it fills the new one, a thing on it keeps its place and grows with the short side', () => {
  const film = {
    stage: { w: 1920, h: 1080 },
    tracks: [
      { clips: [{ id: 'title', box: { x: 860, y: 440, w: 200, h: 200 } }] },
      { clips: [{ id: 'frame', box: { x: 0, y: -180, w: 1920, h: 1440 } }] },
    ],
  };
  const boxes = Object.fromEntries(restagedBoxes(film, { w: 1080, h: 1920 }).map((b) => [b.id, b.box]));
  assert.deepEqual(boxes.frame, { x: -740, y: 0, w: 2560, h: 1920 });
  assert.deepEqual(boxes.title, { x: 440, y: 860, w: 200, h: 200 });
});

test("a film's first cover is the film's own size", async () => {
  const { filmCoverSize } = await import('./cover-sizes.ts');
  assert.deepEqual(filmCoverSize({ w: 1440, h: 1080 }), { w: 1440, h: 1080 });
  assert.deepEqual(filmCoverSize({ w: 8192, h: 4320 }), { w: 4096, h: 2160 });
  assert.deepEqual(filmCoverSize(null), { w: 1920, h: 1080 });
});
