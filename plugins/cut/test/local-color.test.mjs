import { test } from 'node:test';
import assert from 'node:assert/strict';
import { editor, hasFfmpeg, near } from './patches-editor.mjs';

test('local color picks a hue, previews before release and undoes one gesture at a time', {
  timeout: 120_000, skip: !hasFfmpeg && 'no ffmpeg',
}, async (t) => {
  const e = await editor(t, [{ id: 'one', src: 'shot.mp4', time: [0, 4] }]);
  const { page, until } = e;
  const local = page.locator('[data-local-color]');
  const button = name => local.getByRole('button', { name, exact: true });
  await e.pick(0);
  await e.open('Color', 'HSL');
  const plain = await e.shows(p => p[1][0] > p[1][1] + 60, 'red patch');
  await button('Pick color').click();
  const surface = local.locator('svg[viewBox]').first();
  await surface.scrollIntoViewIfNeeded();
  const box = await surface.boundingBox();
  const point = x => page.mouse.click(box.x + x * box.width, box.y + box.height / 2);
  await point(0.125);
  await local.getByText(/more colourful/).waitFor();
  assert.doesNotMatch(await e.style(), /--of-local/);
  await point(0.375);
  await local.getByRole('checkbox').check();
  await until(async () => /--of-local:[^;]+ 1(?:;|$)/.test(await e.style()), 'window saved');
  const saved = await e.style();
  const slider = e.row('local-lightness').getByRole('slider');
  await slider.scrollIntoViewIfNeeded();
  const b = await slider.boundingBox();
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
  await page.mouse.down();
  await page.mouse.move(b.x + b.width * 0.1, b.y + b.height / 2, { steps: 8 });
  const dark = p => p[1][0] < plain[1][0] / 2 && near(p[2], plain[2]);
  const original = p => near(p[1], plain[1]);
  await e.shows(dark, 'while dragging the local lightness');
  assert.equal(await e.style(), saved);
  await page.mouse.up();
  await until(async () => await e.style() !== saved, 'release writes once');
  const changed = await e.style();
  await button('Hold before').hover();
  await page.mouse.down();
  await e.shows(original, 'temporarily bypassed');
  await page.mouse.up();
  await e.shows(dark, 'restored after comparison');
  await e.undo();
  await until(async () => await e.style() === saved, 'undo keeps selection');
  await e.shows(original, 'undo');
  await page.keyboard.press('ControlOrMeta+Shift+z');
  await until(async () => await e.style() === changed, 'redo');
  await e.shows(dark, 'redo');
  await e.open('Color', 'Basic');
  await page.locator('[data-match-action="pin"]').click();
  const ref = await page.locator('[data-match-thumb]').evaluate(async img => {
    await img.decode();
    const ctx = new OffscreenCanvas(640, 360).getContext('2d');
    ctx.drawImage(img, 0, 0, 640, 360);
    return [...ctx.getImageData(240, 180, 1, 1).data];
  });
  assert.ok(ref[0] < plain[1][0] / 2, `the pinned frame includes the local correction: ${ref}`);
  await e.open('Color', 'HSL');
  await button('Highlight').click();
  await local.locator('ellipse').waitFor();
  assert.equal(await e.style(), changed);
  assert.deepEqual(e.errors, []);
});

test('pinned local color stays on the picked patch in a letterboxed clip', {
  timeout: 90_000, skip: !hasFfmpeg && 'no ffmpeg',
}, async t => {
  const e = await editor(t, [{ id: 'one', src: 'photo.png', time: [0, 4],
    style: 'width: 320px; height: 360px; object-fit: contain; --of-local: 0 30 37.5 25 7 8 10 0 0 -100 1' }]);
  await e.pick(0);
  await e.open('Color', 'Basic');
  await e.page.locator('[data-match-action="pin"]').click();
  const red = await e.page.locator('[data-match-thumb]').evaluate(async img => {
    await img.decode();
    const ctx = new OffscreenCanvas(640, 360).getContext('2d');
    ctx.drawImage(img, 0, 0, 640, 360);
    return [90, 135].map(y => ctx.getImageData(240, y, 1, 1).data[0]);
  });
  assert.ok(red[0] < 10 && red[1] > 120, `selected patch at 25%, outside at 37.5%: ${red}`);
});
