// A clip whose size is keyframed, only moved on the picture: it keeps its size, also when the press comes before its
// frame has followed the playhead (a busy computer), and when the film was playing until the press or the arrow key.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { hasFfmpeg, editor } from './patches-editor.mjs';

test('a clip moved on the picture keeps the size its keyframes give it, however soon after the playhead it is pressed', { timeout: 200_000, skip: !hasFfmpeg && 'no ffmpeg' }, async (t) => {
  const e = await editor(t, [{ id: 'one', src: 'shot.mp4', time: [0, 4] }]);
  const { page, until, text } = e;
  /* the page's frames are let go of by hand: what is measured a frame later has not been, at the press */
  await page.evaluate(() => {
    const own = window.requestAnimationFrame.bind(window);
    let held = null;
    window.requestAnimationFrame = (f) => (held ? held.push(f) && 0 : own(f));
    window.holdFrames = () => { held = []; };
    window.letFrames = () => { const waiting = held; held = null; for (const f of waiting) own(f); };
  });
  await e.pick(0);
  await e.open('Picture', 'Basic');
  await e.at(1);
  await e.mark('scale').click();
  await until(async () => (await e.keys()).scale?.length === 1, 'its size keyed');
  await e.mark('translate').click();
  await until(async () => (await e.keys()).translate?.length === 1, 'its place keyed');
  await e.at(3);
  await e.type('scale', 50);
  const size = [[1, 1], [3, 0.5]];
  await until(async () => JSON.stringify((await e.keys()).scale) === JSON.stringify(size), 'half as large at three');
  const before = await text();
  const stage = await page.locator('iframe[title="film"]:not([data-loading]):not([data-leaving])').first().boundingBox();
  const mid = { x: stage.x + stage.width / 2, y: stage.y + stage.height / 2 };
  const drag = async (pressed) => {
    await page.mouse.move(mid.x, mid.y);
    await page.mouse.down();
    await pressed?.();
    await page.mouse.move(mid.x + stage.width / 16, mid.y, { steps: 6 });
    await page.mouse.move(mid.x + stage.width / 8, mid.y, { steps: 6 });
    await page.mouse.up();
    await until(async () => (await e.keys()).translate.length === 2, 'moved');
    const { scale, translate } = await e.keys();
    await e.undo();
    await until(async () => (await text()) === before, 'one step back');
    await e.pick(0);
    return { scale, at: translate[1][0], to: translate[1][1].map((v) => Math.round(v) + 0) };
  };

  await e.at(2.4);
  await page.waitForTimeout(500);
  await page.evaluate(() => window.holdFrames());
  await page.keyboard.press('Shift+ArrowRight');
  for (let i = 0; i < 5; i++) await page.keyboard.press('ArrowRight');
  const soon = await drag(() => page.evaluate(() => window.letFrames()));
  assert.deepEqual(soon, { scale: size, at: 3, to: [80, 0] }, 'pressed before its frame followed');

  await e.at(1.2);
  await page.keyboard.press('Space');
  await page.waitForTimeout(700);
  const playing = await drag();
  assert.ok(playing.at > 1.2 && playing.at < 3, `pressed while it played: ${playing.at}`);
  assert.deepEqual([playing.scale, playing.to], [size, [80, 0]], 'pressed while it played');
  /* ⌘ and the arrow keys, the hand on the picture: as the film stops, before the frame has followed */
  await e.at(1.2);
  await page.mouse.click(mid.x, mid.y);
  await page.keyboard.press('Space');
  await page.waitForTimeout(700);
  await page.evaluate(() => window.holdFrames());
  await page.keyboard.press('Space');
  await page.keyboard.press('ControlOrMeta+Shift+ArrowRight');
  await page.evaluate(() => window.letFrames());
  await until(async () => (await e.keys()).translate.length === 2, 'moved by the keys');
  const { scale, translate } = await e.keys();
  assert.deepEqual([scale, translate[1][1].map((v) => Math.round(v) + 0)], [size, [10, 0]], 'moved by the keys as it stopped');
  assert.deepEqual(e.errors, []);
});
