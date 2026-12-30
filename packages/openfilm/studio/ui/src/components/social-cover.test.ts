import { test } from 'node:test';
import assert from 'node:assert/strict';
import { keptCrop, largestCrop } from 'openfilm/kernel/cover-crop';
import { allRatios, coverRatios, editCover, outputSize, previewRatios, savedCovers, verifiedFrame, zoomCrop } from './library/social/coverImage.ts';
import { changeCopy, followCommon } from './library/social/compose.ts';
import { samePlan } from './library/social/flow.ts';
import { prepareKit } from './library/social/kit.ts';
import { changeStatus, copyFor, createDraft, platforms, type Draft, type Platform } from './library/social/model.ts';
import { unzipSync, strFromU8 } from 'fflate';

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

function draft(...sites: Platform[]) {
  const d = createDraft({ path: '/tmp/a.mp4', name: 'a.mp4', bytes: 2, duration: 2, modified: 1 },
    sites.map(platform => ({ id: platform, platform, label: '' })));
  d.targets.forEach(t => { t.selected = true; });
  return d;
}
const jpeg = (data: string) => 'data:image/jpeg;base64,' + btoa(data);
const forSite = (d: Draft, i = 0) => copyFor(d, d.targets[i]);

test('four crops coexist with the original, pick the right destination and retain all the other versions', () => {
  let d = draft('douyin', 'weixin', 'xiaohongshu', 'youtube', 'tiktok');
  const ratios = ['4:3', '3:4', '16:9', '9:16'] as const;
  for (const slot of ratios) d = changeCopy(d, undefined, editCover(d.common, slot, jpeg(slot), jpeg('original')));
  assert.deepEqual(d.targets.map(t => copyFor(d, t).coverRatio), ['4:3', '4:3', '3:4', '16:9', '9:16']);
  const common = savedCovers(d.common);
  assert.equal(common.original, jpeg('original'));
  for (const t of d.targets) assert.deepEqual(savedCovers(copyFor(d, t)), common);
  const changed = changeCopy(d, 'douyin', editCover(forSite(d), '3:4', jpeg('replaced')));
  assert.equal(forSite(changed).cover, jpeg('4:3'));
  assert.equal(forSite(changed).covers?.['3:4'], jpeg('replaced'));
  assert.equal(samePlan(d, changed, 'douyin'), false);
  assert.equal(samePlan(d, changed, 'weixin'), true);
  const files = unzipSync(prepareKit(changed));
  assert.equal(strFromU8(files['1-douyin/cover.jpg']), '4:3');
  assert.equal(strFromU8(files['1-douyin/cover-3x4.jpg']), 'replaced');
  assert.equal(strFromU8(files['1-douyin/cover-original.jpg']), 'original');
  assert.equal(strFromU8(files['2-weixin/cover-3x4.jpg']), '3:4');
});

test('old account covers stay separate, resets follow common and handoffs freeze every ratio', () => {
  let d = draft('douyin', 'weixin');
  d.targets[0].overrides.cover = jpeg('old account');
  d = changeCopy(d, undefined, editCover(d.common, '4:3', jpeg('A'), jpeg('original')));
  d = changeCopy(d, undefined, editCover(d.common, '3:4', jpeg('B')));
  assert.deepEqual(savedCovers(forSite(d)), { original: jpeg('old account') });
  d = followCommon(d, 'douyin', 'cover');
  const frozen = forSite(d);
  d = changeStatus(d, 'douyin', 'checking');
  d = changeCopy(d, undefined, editCover(d.common, '3:4', jpeg('new')));
  assert.deepEqual(forSite(d), frozen);
  assert.equal(forSite(changeStatus(d, 'douyin', 'draft')).covers?.['3:4'], jpeg('new'));
});

test('removing one shape leaves the others untouched, even across an account reset and reload', () => {
  let d = draft('weixin');
  d = changeCopy(d, undefined, editCover(d.common, '4:3', jpeg('A'), jpeg('original')));
  d = changeCopy(d, 'weixin', editCover(forSite(d), '4:3', ''));
  assert.deepEqual(savedCovers(forSite(d)), { original: jpeg('original') });
  d = changeCopy(d, 'weixin', editCover(forSite(d), 'original', ''));
  assert.deepEqual(savedCovers(forSite(JSON.parse(JSON.stringify(d)))), {});
  d = followCommon(d, 'weixin', 'cover');
  assert.deepEqual(d.targets[0].overrides, {});
  assert.equal(forSite(d).cover, jpeg('A'));
});
