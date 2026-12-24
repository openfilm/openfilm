// A mask's shape drawn by hand, from the picture to the film and back: drawn point by point, a bend with it, given up,
// drawn; then its points dragged, bent, put on its line and taken off, one step to undo each; its feather, its place and
// its keyframes as any mask's; and what the picture shows of each.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { maskOf } from '@openfilm/film/page';
import { editor, hasFfmpeg } from './patches-editor.mjs';

const black = (p) => p.every((v) => v < 14);
const STAGE = { w: 640, h: 360 };

async function open(t, clips) {
  const e = await editor(t, clips);
  const { page, inspector } = e;
  const frame = () => page.locator('iframe[title="film"]:not([data-loading]):not([data-leaving])').first().boundingBox();
  /** The mask as film.html has it. */
  const mask = async (n = 0) => {
    const css = new Map((await e.style(n)).split(/;\s*(?=[a-z-]+\s*:)/).map((d) => [d.slice(0, d.indexOf(':')).trim(), d.slice(d.indexOf(':') + 1).trim()]));
    return maskOf(css.get('mask-image'), css.get('mask-composite'), STAGE);
  };
  return {
    ...e, mask,
    shape: (name) => inspector.locator(`[data-mask-shape="${name}"] button`),
    drawing: page.locator('[data-mask-draw]'),
    points: page.locator('[data-mask-kind="point"]'),
    on: async (x, y) => { const f = await frame(); return [f.x + f.width * x, f.y + f.height * y]; },
    async press(x, y, to) {
      const f = await frame(), at = (p) => [f.x + f.width * p[0], f.y + f.height * p[1]];
      await page.mouse.move(...at([x, y]));
      await page.mouse.down();
      if (to) { await page.mouse.move(...at([(x + to[0]) / 2, (y + to[1]) / 2])); await page.mouse.move(...at(to), { steps: 3 }); }
      await page.mouse.up();
    },
    /** What the places of the picture show, once each is as `seen` says: its color, or black. */
    sees: (places, seen, why) => e.until(async () => { const p = await e.colors(places); if (!p.every((c, i) => black(c) !== seen[i])) throw new Error(JSON.stringify(p)); return true; }, why),
  };
}

test('a shape is drawn on the picture, written once it is closed, and its points are changed on it', { timeout: 300_000, skip: !hasFfmpeg && 'no ffmpeg' }, async (t) => {
  const e = await open(t, [{ id: 'one', src: 'shot.mp4', time: [0, 4] }]);
  const { page, inspector, until, text, mask } = e;
  await e.pick(0);
  await e.open('Picture', 'Mask');
  const plain = await text();
  const places = [[0.3, 0.3], [0.5, 0.5], [0.7, 0.3], [0.3, 0.7], [0.7, 0.7]];

  /* begun and given up: nothing is written, whatever keys were pressed */
  await e.shape('pen').click();
  await e.drawing.waitFor();
  await e.press(0.2, 0.2); await e.press(0.8, 0.2);
  assert.equal(await page.locator('[data-drawn-point]').count(), 2);
  await page.keyboard.press('Backspace');
  await page.waitForFunction(() => document.querySelectorAll('[data-drawn-point]').length === 1);
  await page.keyboard.press('Escape');
  await e.drawing.waitFor({ state: 'detached' });
  assert.equal(await text(), plain);
  assert.equal(await page.locator('[data-timeline] [data-block-kind="video"]').count(), 1, 'the clip is still there');

  /* three corners, closed on the first: a triangle, its point down */
  await e.shape('pen').click();
  await e.drawing.waitFor();
  await e.press(0.2, 0.2); await e.press(0.8, 0.2); await e.press(0.5, 0.8);
  assert.equal(await text(), plain, 'nothing written before it is closed');
  await e.press(0.202, 0.203);
  const drawn = await until(async () => { const m = await mask(); return m?.shape === 'pen' && m; }, 'drawn');
  assert.ok(['x', 'y', 'w', 'h'].every((k, i) => Math.abs(drawn[k] - [50, 50, 60, 60][i]) < 0.6), JSON.stringify(drawn));
  await e.sees(places, [true, true, true, false, false], 'only what is in it shows');
  assert.equal(await e.shape('pen').getAttribute('aria-pressed') ?? await e.shape('pen').getAttribute('aria-checked'), 'true');
  await e.points.nth(2).waitFor();
  assert.equal(await e.points.count(), 3);

  /* its lower point dragged to the left corner: the picture goes with it, one step to undo */
  const triangle = await text();
  await e.press(0.5, 0.8, [0.2, 0.8]);
  await until(async () => (await text()) !== triangle, 'a point dragged');
  await e.sees(places, [true, true, true, true, false], 'the point is where it was let go');
  const fitted = await mask();
  assert.ok(Math.abs(fitted.x - 50) < 0.6 && Math.abs(fitted.h - 60) < 0.8, `as wide and high as its line reaches: ${JSON.stringify(fitted)}`);

  /* a press on the line, dragged: a point more. The new one is in hand; Delete takes it off, not the clip */
  const three = await text();
  await e.press(0.5, 0.5, [0.8, 0.8]);
  await until(async () => (await e.points.count()) === 4 && (await text()) !== three, 'a point put on the line');
  await e.sees(places, [true, true, true, true, true], 'four corners');
  await page.keyboard.press('Delete');
  await until(async () => (await e.points.count()) === 3, 'taken off again');
  await e.sees(places, [true, true, true, true, false], 'three corners again');
  assert.equal(await page.locator('[data-timeline] [data-block-kind="video"]').count(), 1, 'the clip stays');
  await e.undo();
  await until(async () => (await e.points.count()) === 4, 'one step back: the point');
  await e.undo();
  await until(async () => (await text()) === three, 'and before it was put');

  /* a corner made round, bent further by the end of its bar */
  await page.mouse.dblclick(...await e.on(0.2, 0.8));
  await until(async () => /C/.test((await mask())?.path ?? ''), 'round');
  const round = await text();
  const way = page.locator('[data-mask-way="out"]');
  await way.waitFor();
  const at = await way.boundingBox();
  await page.mouse.move(at.x + at.width / 2, at.y + at.height / 2);
  await page.mouse.down();
  await page.mouse.move(at.x - 20, at.y - 20, { steps: 3 });
  await page.mouse.up();
  await until(async () => (await text()) !== round, 'bent');
  await e.undo();
  await until(async () => (await text()) === round, 'one step');
  await e.undo();
  await until(async () => (await text()) === three, 'a corner again');
  await e.undo(); await e.undo();
  await until(async () => (await text()) === plain, 'every step back');
  await e.sees(places, [true, true, true, true, true], 'the whole picture');
  assert.deepEqual(e.errors, []);
});

test('a drawn shape is placed, turned, feathered, inverted and keyed as any other; drawn again it keeps those', { timeout: 300_000, skip: !hasFfmpeg && 'no ffmpeg' }, async (t) => {
  const e = await open(t, [{ id: 'one', src: 'shot.mp4', time: [0, 4] }]);
  const { page, inspector, until, text, mask } = e;
  await e.pick(0);
  await e.open('Picture', 'Mask');
  /* a bend goes through a point pressed and dragged; Enter closes it */
  await e.shape('pen').click();
  await e.drawing.waitFor();
  await e.press(0.4, 0.3); await e.press(0.6, 0.3); await e.press(0.5, 0.7, [0.4, 0.7]);
  await page.keyboard.press('Enter');
  const drawn = await until(async () => { const m = await mask(); return m?.shape === 'pen' && m; }, 'drawn');
  assert.match(drawn.path, /C/);

  const type = async (name, value) => { const f = inspector.getByRole('textbox', { name, exact: true }); await f.click(); await f.fill(String(value)); await f.press('Enter'); };
  await type('Mask center X', 25);
  await until(async () => (await mask())?.x === 25, 'placed');
  await e.sees([[0.25, 0.5], [0.5, 0.5]], [true, false], 'the picture shows there');
  await type('Rotate', 90);
  await until(async () => (await mask())?.rotate === 90, 'turned');
  const feather = inspector.getByRole('slider', { name: 'Feather', exact: true });
  await feather.focus();
  for (let i = 0; i < 5; i++) await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Tab');
  await until(async () => (await mask())?.feather > 0, 'feathered');
  await inspector.getByRole('switch', { name: 'Invert' }).click();
  await until(async () => (await mask())?.invert === true, 'inverted');
  await e.sees([[0.25, 0.5], [0.5, 0.5]], [false, true], 'and the other way round');
  const kept = await mask();
  assert.equal(kept.path, drawn.path, 'its line is as it was drawn');

  /* keyed, and moved at another moment: the line is the same all along (from the timeline, the arrows are the playhead's) */
  await e.pick(0);
  await e.at(0);
  await e.mark('mask-place').click();
  await until(async () => (await e.keys())['mask-x']?.length === 1, 'keyed');
  await e.at(2);
  await type('Mask center X', 75);
  await until(async () => (await e.keys())['mask-x']?.length === 2, 'moved');
  await e.sees([[0.25, 0.5], [0.75, 0.5]], [true, false], 'where it is then');
  await e.at(0);
  await e.sees([[0.25, 0.5], [0.75, 0.5]], [false, true], 'and at the start');
  await e.undo(); await e.undo();
  await until(async () => !(await e.keys())['mask-x'], 'not keyed');

  /* drawn again: given up it is the one there was; done it has its feather and its other side */
  const before = await text();
  await inspector.locator('[data-mask-redraw]').click();
  await e.drawing.waitFor();
  await e.sees([[0.25, 0.5], [0.5, 0.5]], [true, true], 'the whole picture to draw on');
  await page.keyboard.press('Escape');
  await e.sees([[0.25, 0.5], [0.5, 0.5]], [false, true], 'the mask is back');
  assert.equal(await text(), before);
  await inspector.locator('[data-mask-redraw]').click();
  await e.drawing.waitFor();
  await e.press(0.6, 0.2); await e.press(0.9, 0.2); await e.press(0.9, 0.8); await e.press(0.6, 0.8);
  await page.keyboard.press('Enter');
  const again = await until(async () => { const m = await mask(); return m?.path !== kept.path && m; }, 'drawn again');
  assert.deepEqual([again.feather, again.invert, again.rotate], [kept.feather, true, 0]);
  await e.sees([[0.25, 0.5], [0.75, 0.5]], [true, false], 'hidden where it was drawn');
  await e.undo();
  await until(async () => (await text()) === before, 'one step');
  assert.deepEqual(e.errors, []);
});
