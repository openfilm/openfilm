import { test } from 'node:test';
import assert from 'node:assert/strict';
import { keptCrop, largestCrop } from 'openfilm/kernel/cover-crop';
import { allRatios, coverRatios, outputSize, previewRatios, verifiedFrame, zoomCrop } from './library/social/coverImage.ts';
import { platforms } from './library/social/model.ts';

test('each advertised cover crop fits the original pixels and keeps the exact requested aspect at export', () => {
  for (const platform of platforms) {
    for (const ratio of previewRatios(platform)) assert.ok(allRatios.includes(ratio));
  }
  for (const ratio of allRatios) {
    const stage = coverRatios[ratio];
    for (const img of [{ w: 3840, h: 2160 }, { w: 719, h: 1281 }, { w: 1001, h: 1001 }]) {
      const crop = largestCrop(img, stage);
      assert.ok(Math.abs(crop.x * 2 + crop.w - img.w) < 1e-6);
      assert.ok(Math.abs(crop.y * 2 + crop.h - img.h) < 1e-6);
      for (const side of [1600, 1280, 960, 720]) {
        const size = outputSize(crop, side, ratio);
        assert.ok(size);
        assert.equal(size.w * stage.h, size.h * stage.w);
        assert.ok(size.w <= crop.w + 1e-6 && size.h <= crop.h + 1e-6);
        assert.ok(size.w <= side && size.h <= side);
      }
    }
  }
  assert.deepEqual(outputSize({ w: 3840, h: 2160 }, 1600), { w: 1600, h: 900 });
  assert.equal(outputSize({ w: 8, h: 4 }, 1600, '16:9'), null);
  assert.equal(outputSize({ w: 0, h: 0 }, 1600), null);
});

test('pan and zoom keep the crop inside the image using the Cut editor’s bounds', () => {
  const img = { w: 1280, h: 720 };
  const stage = coverRatios['3:4'];
  const full = largestCrop(img, stage);
  assert.deepEqual(full, { x: 370, y: 0, w: 540, h: 720 });
  const zoom = zoomCrop(full, 2, img, stage);
  assert.deepEqual(zoom, { x: 505, y: 180, w: 270, h: 360 });
  const panned = keptCrop({ ...zoom, x: -100, y: 800 }, img, stage);
  assert.deepEqual(panned, { x: 0, y: 360, w: 270, h: 360 });
  assert.deepEqual(zoomCrop(panned, 1, img, stage), { ...full, x: 0 });
  assert.equal(zoomCrop(full, 20, img, stage).w, full.w / 8);
});

test('frame selection checks the exact video version before and after decoding and ignores stale seeks', async () => {
  const source = { name: 'vertical.mp4', path: '/draft/vertical.mp4', duration: 2, bytes: 888, modified: 42, stamp: 'a' };
  let stamp = 'a', decodes = 0;
  const media = {
    inspect: async (path: string) => { assert.equal(path, source.path); return { ...source, stamp }; },
    frame: async (path: string, at: number) => {
      assert.equal(path, source.path);
      assert.equal(at, 0.7);
      if (++decodes === 2) stamp = 'b';
      return 'frame';
    },
  };
  const select = (active = true) => verifiedFrame(source, 0.7, media, () => active);
  assert.equal(await select(false), null);
  assert.equal(await select(), 'frame');
  assert.equal(await select(), null);
  assert.equal(await select(), null);
  assert.equal(decodes, 2);
});
