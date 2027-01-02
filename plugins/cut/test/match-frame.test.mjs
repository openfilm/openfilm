import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { chainOf } from 'openfilm/color';
import { editor, hasFfmpeg } from './patches-editor.mjs';

test('pin a moving frame, compare it across shots and preview a match without rewriting the reference', {
  timeout: 150_000, skip: !hasFfmpeg && 'no ffmpeg',
}, async (t) => {
  const e = await editor(t, [
    { id: 'source', src: 'moving.mp4', time: [0, 4] },
    { id: 'target', src: 'photo.png', at: 4, time: [0, 4] },
  ], 25, { moving: { x: '120*t', y: '112' } });
  const { page, until } = e;
  const card = page.locator('[data-color-match-card]');
  const action = (name) => card.locator(`[data-match-action="${name}"]`);
  const thumb = card.locator('[data-match-thumb]');
  await e.pick(0);
  await e.open('Color', 'Basic');
  await e.at(1);
  // A bright square spans x = 120..232 at 1 s and 360..472 at 3 s. Verify actual pixels, not just the label.
  const places = [[176 / 640, 168 / 360], [416 / 640, 168 / 360]];
  await until(async () => {
    const [first, second] = await e.colors(places);
    return first.every((v) => v > 130) && second.every((v) => v < 130);
  }, 'the square has reached the first mark');
  await action('pin').click();
  const original = await thumb.getAttribute('src', { timeout: 5000 });
  const pixels = await thumb.evaluate(async (image, points) => {
    await image.decode();
    const ctx = new OffscreenCanvas(640, 360).getContext('2d');
    ctx.drawImage(image, 0, 0, 640, 360);
    return points.map(([x, y]) => ctx.getImageData(x * 640, y * 360, 1, 1).data[0]);
  }, places);
  assert.ok(pixels[0] > 130 && pixels[1] < 130, `wrong frame: ${pixels}`);
  await action('pair').click();
  const fixed = page.locator('[data-match-reference] img');
  await e.at(3);
  await until(async () => {
    const actual = await e.colors(places);
    if (actual[1][0] > 130 && actual[0][0] < 130) return true;
    const at = await page.frameLocator('iframe[title="film"]:not([data-loading]):not([data-leaving])').locator('video').first().evaluate((v) => v.currentTime);
    throw new Error(`source at ${at}s, observed ${JSON.stringify(actual)}`);
  }, 'the live picture moved to the second mark');
  assert.equal(await fixed.getAttribute('src'), original);
  await e.pick(1);
  await e.at(5);
  await e.open('Color', 'Basic');
  assert.equal(await thumb.getAttribute('src'), original);
  await action('apply').click();
  await card.locator('[data-match-status]').waitFor({ timeout: 15000 });
  const layer = () => readFile(join(e.root, 'looks/match-target.ctf'), 'utf8');
  const before = await layer();
  assert.deepEqual(chainOf(await e.style(0)), []);
  assert.deepEqual(chainOf(await e.style(1)).filter((p) => p.startsWith('looks/match-')), ['looks/match-target.ctf']);
  const slider = card.getByRole('slider');
  await slider.scrollIntoViewIfNeeded();
  const box = await slider.boundingBox();
  const live = await e.shows((p) => p[1][0] - p[1][1] > 25, 'matched target');
  await page.mouse.move(box.x + box.width * 0.8, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + 1, box.y + box.height / 2, { steps: 6 });
  await e.shows((p) => p.some((rgb, i) => rgb.some((v, j) => Math.abs(v - live[i][j]) > 5)), 'drag changes the live image');
  assert.equal(await layer(), before, 'a draft is not on disk');
  assert.equal(await fixed.getAttribute('src'), original);
  await page.mouse.up();
  await until(async () => (await layer()).includes('OpenFilm match v1 0 '), 'zero strength on release');
  await e.undo();
  await until(async () => (await layer()) === before, 'undo restores the exact fit');
  await page.keyboard.press('ControlOrMeta+Shift+z');
  await until(async () => (await layer()).includes('OpenFilm match v1 0 '), 'redo restores zero strength');

  await page.reload();
  await page.locator('[data-timeline] [data-block-id]').nth(1).waitFor();
  await e.pick(1);
  await e.open('Color', 'Basic');
  await until(async () => await slider.isEnabled() && await slider.inputValue() === '0', 'reopen at zero strength');
  const field = card.getByRole('textbox');
  await field.fill('80');
  await field.press('Enter');
  await until(async () => (await layer()) === before, 'reopening preserves the original fit');
  await page.locator('[data-color-match]').click();
  await page.locator('[data-match="source"]').click();
  await until(async () => (await e.layer('target'))?.includes('name="match"'), 'three-moment match written');
  await until(async () => chainOf(await e.style(1)).includes('looks/shot-target.ctf'), 'timeline references the new match layer');
  assert.ok(!chainOf(await e.style(1)).includes('looks/match-target.ctf'), 'the two match modes must never stack');
  await e.undo();
  await until(async () => chainOf(await e.style(1)).includes('looks/match-target.ctf'), 'one undo restores the pinned match');
  assert.equal(await layer(), before);
  assert.deepEqual(e.errors, []);
});

for (const [still, video, stillKey, videoKey] of [
  ['still', 'video', 'still', 'video'],
  ['a:b', 'a-b', 'x-613a62', 'x-612d62'],
]) test(`matching two targets preserves each strength on reapply and reopen, skipping the selected reference (${still}, ${video})`, {
  timeout: 120_000, skip: !hasFfmpeg && 'no ffmpeg',
}, async t => {
  const e = await editor(t, [
    { id: 'source', src: 'shot.mp4', time: [0, 4] },
    { id: still, src: 'photo.png', time: [0, 4], at: 4 },
    { id: video, src: 'other.mp4', time: [0, 4], at: 8 },
  ]);
  const { page, until } = e;
  const card = page.locator('[data-color-match-card]');
  const file = id => readFile(join(e.root, `looks/match-${id}.ctf`), 'utf8');
  const select = async (...indexes) => { await e.pick(...indexes); await e.open('Color', 'Basic'); };
  await select(0);
  await e.at(1);
  const source = page.frameLocator('iframe[title="film"]:not([data-loading]):not([data-leaving])').locator('video').first();
  await until(() => source.evaluate(v => !v.seeking && v.readyState >= 2 && Math.abs(v.currentTime - 1) < 0.04), 'source frame at 1s');
  await card.locator('[data-match-action="pin"]').click();
  await card.locator('[data-match-thumb]').waitFor();
  const apply = async () => {
    await select(0, 1, 2);
    await card.locator('[data-match-action="apply"]').click();
    await card.locator('[data-match-status]').waitFor();
    assert.deepEqual(chainOf(await e.style(0)), []);
    for (const [i, id] of [[1, stillKey], [2, videoKey]]) {
      assert.deepEqual(chainOf(await e.style(i)).filter(p => p.startsWith('looks/match-')), [`looks/match-${id}.ctf`]);
    }
  };
  await apply();
  const expected = [[1, stillKey, '36'], [2, videoKey, '73']];
  const saved = new Map();
  for (const [i, id, strength] of expected) {
    await select(i);
    const field = card.getByRole('textbox');
    await field.fill(strength);
    await field.press('Enter');
    await until(async () => (await file(id)).includes(`OpenFilm match v1 ${strength} `), `save ${id}`);
    saved.set(id, await file(id));
  }
  await apply();
  await page.reload();
  await page.locator('[data-timeline] [data-block-id]').nth(2).waitFor();
  for (const [i, id, strength] of expected) {
    await select(i);
    await until(async () => await card.getByRole('slider').inputValue() === strength, `reopen ${id}`);
    assert.equal(await file(id), saved.get(id));
  }
  assert.deepEqual(e.errors, []);
});
