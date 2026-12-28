// A clip cut in two, both halves in hand (as a transition leaves the shot it brings in), moves by keyframes as the one
// clip it is: its size, its place dragged on the picture, its opacity, its mask, its color and its volume are read where
// the playhead is in the whole of it and written to each half for its part, one step to undo each.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { clipVolumeKeys } from '@openfilm/film';
import { adjustOf } from 'openfilm/color';
import { hasFfmpeg, editor, near } from './patches-editor.mjs';

const round = (motion, prop) => (motion[prop] ?? []).map(([s, v]) => [s, Array.isArray(v) ? v.map(Math.round) : Math.round(v * 1000) / 1000]);

/** Where a handle on the picture is once it stays there. */
async function still(handle) {
  let was = null;
  for (let same = 0; same < 4;) { const now = await handle.boundingBox(); same = now && JSON.stringify(now) === was ? same + 1 : 0; was = JSON.stringify(now); await handle.page().waitForTimeout(60); }
  return JSON.parse(was);
}

test('a shot in two pieces moves by keyframes as the one clip it is', { timeout: 300_000, skip: !hasFfmpeg && 'no ffmpeg' }, async (t) => {
  const e = await editor(t, [{ id: 'one', src: 'shot.mp4', time: [0, 2] }, { id: 'two', src: 'shot.mp4', time: [2, 4], at: 2 }]);
  const { page, inspector, rows, until, mark, text, row } = e;
  const both = async (prop) => [round(await e.keys(0), prop), round(await e.keys(1), prop)];
  const says = async (prop, want, why) => { let now; await until(async () => { now = await both(prop); return JSON.stringify(now) === JSON.stringify(want); }, why).catch((err) => assert.fail(`${why}: ${JSON.stringify(now)}\n${err.message}`)); };
  /** One change: as it was after one undo, and made again. */
  const oneStep = async (before) => {
    const after = await text();
    assert.notEqual(after, before);
    await e.undo();
    await until(async () => (await text()) === before, 'one step back');
    await page.keyboard.press('ControlOrMeta+Shift+z');
    await until(async () => (await text()) === after, 'and on again');
  };
  await e.pick(0, 1);
  await e.open('Picture', 'Basic');

  /* its size: a keyframe in its first half, another in its second */
  await e.at(1);
  await mark('scale').click();
  await says('scale', [[[1, 1]], [[0, 1]]], 'keyed at one second');
  await e.at(3);
  let before = await text();
  await e.type('scale', 50);
  await says('scale', [[[1, 1], [3, 0.5]], [[0, 0.75], [1, 0.5]]], 'half as large at three');
  await oneStep(before);
  await e.shows((p) => near(p[0], [0, 0, 0], 8) && p[1][0] > 120, 'drawn half as large');
  await e.at(2);
  await e.says('scale', '75', 'on its way between them, over the cut');

  /* its place dragged on the picture while it moves: one keyframe of the shot's, neither half moved apart */
  await e.at(1);
  await mark('translate').click();
  await says('translate', [[[1, [0, 0]]], [[0, [0, 0]]]], 'its place keyed');
  await e.at(3);
  const stage = await page.locator('iframe[title="film"]:not([data-loading]):not([data-leaving])').first().boundingBox();
  const mid = { x: stage.x + stage.width / 2, y: stage.y + stage.height / 2 };
  before = await text();
  await page.mouse.move(mid.x, mid.y);
  await page.mouse.down();
  await page.mouse.move(mid.x + stage.width / 16, mid.y, { steps: 6 });
  await page.mouse.move(mid.x + stage.width / 8, mid.y, { steps: 6 });
  await page.mouse.up();
  await until(async () => (await both('translate')).every((k) => k.length === 2), 'keyed where it was dragged');
  const [first, second] = await both('translate');
  assert.ok(first[1][0] === 3 && Math.abs(first[1][1][0] - 80) <= 6 && Math.abs(first[1][1][1]) <= 4, JSON.stringify(first));
  assert.deepEqual(second, [[0, first[1][1].map((v) => Math.round(v / 2))], [1, first[1][1]]]);
  assert.deepEqual((await rows()).map((r) => r.clip.box ?? null), [null, null], 'their own places as they were');
  await oneStep(before);

  /* a corner pulled in on the picture: smaller, a keyframe of the shot's too */
  before = await text();
  const grip = await still(page.locator('[data-mg-kind="scale"][data-mg-handle="se"]'));
  await page.mouse.move(grip.x + grip.width / 2, grip.y + grip.height / 2);
  await page.mouse.down();
  await page.mouse.move(grip.x - 40, grip.y - 22, { steps: 5 });
  await page.mouse.move(grip.x - 80, grip.y - 45, { steps: 5 });
  await page.mouse.up();
  await until(async () => { const [a, b] = await both('scale'); return a[1][1] < 0.45 && a[1][1] === b[1][1] && b[0][1] < 0.75; }, 'scaled where it was pulled');
  await oneStep(before);
  await e.undo();
  await until(async () => (await text()) === before, 'and back');

  /* put back where it lands by default: its keyframes with it */
  before = await text();
  await inspector.getByRole('button', { name: 'Reset transform' }).click();
  await until(async () => (await rows()).every((r) => !r.motion.translate && !r.motion.scale), 'put back');
  await oneStep(before);
  await e.undo();
  await until(async () => (await text()) === before, 'as it was');

  /* how much of it shows (the hand was on the picture, whose arrow keys move the clip: the timeline takes them again) */
  await e.pick(0, 1);
  await e.at(1);
  await mark('opacity').click();
  await e.at(3);
  await e.type('opacity', 0);
  await says('opacity', [[[1, 1], [3, 0]], [[0, 0.5], [1, 0]]], 'gone at three seconds');
  await e.shows((p) => p.every((c) => near(c, [0, 0, 0], 8)), 'nothing drawn');
  await e.at(2);
  await e.says('opacity', '50', 'half way at the cut');
  await inspector.locator('section[data-section="appearance"]').getByRole('button', { name: 'Previous keyframe' }).click();
  await e.says('opacity', '100', 'and back to the one before');

  /* a mask */
  await e.open('Picture', 'Mask');
  await inspector.getByRole('button', { name: 'Circle' }).click();
  await mark('mask-feather').click();
  await e.at(3);
  await e.type('mask-feather', 40);
  await until(async () => { const [a, b] = await both('mask-feather'); return a.length === 2 && b.length === 2 && a[1][1] === b[1][1] && a[1][0] === 3 && b[1][0] === 1; }, 'its edge moves over the cut');

  /* its color, in a file of each half's own */
  await e.at(1);
  await e.open('Color', 'Basic');
  before = await text();
  await mark('color-exposure').click();
  await says('color-exposure', [[[1, 0]], [[0, 0]]], 'keyed');
  await oneStep(before);
  await e.at(3);
  await e.type('color-exposure', 1);
  await says('color-exposure', [[[1, 0], [3, 1]], [[0, 0.5], [1, 1]]], 'brighter at three');
  await e.at(2);
  await e.says('color-exposure', '0.5', 'half as bright at the cut');
  await e.type('color-saturation', -100);
  await until(async () => (await Promise.all(['one', 'two'].map(e.layer))).every((l) => adjustOf(l).saturation === -100), 'what stands is of both');
  await e.at(3);
  await mark('color-exposure').click();
  await e.at(1);
  await mark('color-exposure').click();
  await until(async () => (await rows()).every((r) => !r.motion['color-exposure']), 'its keyframes away');

  /* its volume, by the seconds of its file */
  await e.open('Sound', 'Basic');
  const points = async () => (await rows()).map((r) => (clipVolumeKeys(r.clip) ?? []).map(([s, v]) => [Math.round(s * 100) / 100, Math.round(v * 100) / 100]));
  before = await text();
  await mark('volume').click();
  await until(async () => (await points())[0].length === 1, 'a point at one second');
  assert.deepEqual((await points())[0], [[1, 1]]);
  await oneStep(before);
  await e.at(3);
  await row('volume').getByRole('textbox').click();
  await row('volume').getByRole('textbox').fill('-12');
  await row('volume').getByRole('textbox').press('Enter');
  await until(async () => (await points())[1].at(-1)?.[0] === 3, 'another at three');
  const [a, b] = await points();
  assert.deepEqual([a[0], b.at(-1)], [[1, 1], [3, 0.25]]);
  assert.deepEqual(a.at(-1), b[0], 'as loud on both sides of the cut');
  assert.ok(a.at(-1)[0] === 2 && a.at(-1)[1] < 0.75 && a.at(-1)[1] > 0.4, JSON.stringify(a));
  assert.equal(await inspector.locator('[data-volume-keys-field]').getAttribute('data-volume-keys-field'), '2', 'two points, not one more for the cut');
  assert.deepEqual(e.errors, []);
});

test('a shot a dissolve brings in is taken in hand whole on the picture, and what is done to it there is done to both its pieces', { timeout: 300_000, skip: !hasFfmpeg && 'no ffmpeg' }, async (t) => {
  const e = await editor(t, [
    [{ id: 'head', src: 'shot.mp4', time: [0, 0.6], at: 1.4, attrs: { 'data-link': 'shot' }, overrides: [{ fade: [0.6, 0] }] }],
    [{ id: 'out', src: 'other.mp4', time: [0, 2] }, { id: 'rest', src: 'shot.mp4', time: [0.6, 3], at: 2, attrs: { 'data-link': 'shot' } }],
  ]);
  const { page, inspector, until, text } = e;
  const clips = async () => Object.fromEntries((await e.rows()).map((r) => [r.clip.id, r.clip]));
  const stage = await page.locator('iframe[title="film"]:not([data-loading]):not([data-leaving])').first().boundingBox();
  const mid = { x: stage.x + stage.width / 2, y: stage.y + stage.height / 2 };
  const pull = async (from, dx, dy) => {
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move(from.x + dx / 2, from.y + dy / 2, { steps: 5 });
    await page.mouse.move(from.x + dx, from.y + dy, { steps: 5 });
    await page.mouse.up();
  };
  const oneStep = async (before) => { await e.undo(); await until(async () => (await text()) === before, 'one step back'); };

  /* clicked on the picture, in its rest: its two pieces are in hand, its frame with handles over it */
  await e.at(3);
  await e.shows((p) => p[1][0] > 120, 'the shot is on the picture');
  await page.mouse.click(mid.x, mid.y);
  await until(async () => (await page.locator('[data-mg-kind="scale"]').count()) === 4, 'its handles');
  await until(async () => (await inspector.locator('[data-key-row="scale"]').count()) === 1, 'one clip in the inspector');

  /* moved there: both pieces, one step */
  let before = await text();
  await pull(mid, stage.width / 8, 0);
  await until(async () => { const c = await clips(); return c.rest.box?.x > 60 && c.head.box?.x === c.rest.box.x; }, 'both are where it was let go');
  assert.equal((await clips()).out.box, undefined, 'the shot before it stays');
  await oneStep(before);
  /* its handles are over it while it comes in too: the pieces picked on the timeline, the playhead over the first */
  await e.pick(1);
  await e.at(1.8);
  await until(async () => (await page.locator('[data-mg-kind="scale"]').count()) === 4, 'its handles while it comes in');
  before = await text();
  await pull(mid, 0, stage.height / 8);
  await until(async () => { const c = await clips(); return c.head.box?.y > 30 && c.rest.box?.y === c.head.box.y; }, 'moved from its first piece, both are');
  await oneStep(before);
  await e.pick(1);
  await e.at(3);

  /* scaled by a corner */
  before = await text();
  const grip = await still(page.locator('[data-mg-kind="scale"][data-mg-handle="se"]'));
  await pull({ x: grip.x + grip.width / 2, y: grip.y + grip.height / 2 }, -200, -112);
  await until(async () => { const c = await clips(); return c.rest.box?.w < 600 && JSON.stringify(c.head.box) === JSON.stringify(c.rest.box); }, 'both are smaller');
  await oneStep(before);

  /* cropped on the picture: each piece keeps the rest of its own look */
  await e.open('Picture', 'Basic');
  before = await text();
  await inspector.getByRole('button', { name: 'Crop' }).click();
  const edge = await still(page.locator('[data-crop-kind][data-crop-handle="w"]').first());
  await pull({ x: edge.x + edge.width / 2, y: edge.y + edge.height / 2 }, 160, 0);
  await page.keyboard.press('Enter');
  await until(async () => { const c = await clips(); const cut = /clip-path: inset\([^)]*\)/.exec(c.rest.style ?? '')?.[0]; return cut && c.head.style?.includes(cut); }, 'both are cropped');
  assert.deepEqual((await clips()).head.overrides, [{ fade: [0.6, 0] }], 'its dissolve as it was');
  await oneStep(before);

  /* moved with ⌘ and the arrow keys on the picture */
  before = await text();
  await page.mouse.click(mid.x, mid.y);
  for (let i = 0; i < 5; i++) await page.keyboard.press('ControlOrMeta+Shift+ArrowRight');
  await until(async () => { const c = await clips(); return c.rest.box?.x === 50 && c.head.box?.x === 50; }, 'both moved');

  /* and home again from the picture's menu */
  const moved = await text();
  await page.mouse.click(mid.x, mid.y, { button: 'right' });
  await page.getByRole('menuitem', { name: 'Reset transform' }).click();
  await until(async () => { const c = await clips(); return !c.rest.box && !c.head.box; }, 'both are where they were');
  await oneStep(moved);
  await oneStep(before);

  /* its keyframes' marks on the bar: pressed, dragged and given a menu as one clip's */
  await e.pick(1);
  await e.open('Picture', 'Basic');
  await e.at(3);
  await e.mark('scale').click();
  await e.at(3.4);
  await e.type('scale', 50);
  const keys = async () => { const [head, rest] = [await e.keys(0), await e.keys(2)]; return [head.scale ?? [], rest.scale ?? []].map((list) => list.map(([at]) => Math.round(at * 100) / 100)); };
  await until(async () => JSON.stringify(await keys()) === JSON.stringify([[1.6, 2], [1, 1.4]]), 'two moments, each piece by its own time');
  before = await text();
  const moment = page.locator('[data-timeline] [data-keyframe="motion@1400"]');
  const at = await still(moment);
  const bar = await page.locator('[data-timeline] [data-block-id]').last().boundingBox();
  await pull({ x: at.x + at.width / 2, y: at.y + at.height / 2 }, (bar.width / 2.4) * 0.4, 0);
  await until(async () => { const [head, rest] = await keys(); return rest[1] > 1.6 && Math.abs(head[1] - rest[1] - 0.6) < 0.002 && head[0] === 1.6 && rest[0] === 1; }, 'the second moment later, of both');
  await oneStep(before);
  await page.locator('[data-timeline] [data-keyframe="motion@1000"]').click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Ease in', exact: true }).click();
  await until(async () => (await e.rows()).filter((r) => r.clip.id !== 'out').every((r) => /ease-in/.test(JSON.stringify(r.motion.scale?.[0]?.ease ?? ''))), 'a curve from the first, of both');
  await oneStep(before);
  await moment.click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Delete' }).click();
  await until(async () => JSON.stringify(await keys()) === JSON.stringify([[1.6], [1]]), 'the second gone, of both');
  await oneStep(before);
  assert.deepEqual(e.errors, []);
});
