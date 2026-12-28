// Several layers of color on a clip, and the color board, from the inspector to the files and the picture: one layer put
// over another, each with controls of its own, put out and on again, taken away, each one step to undo; the board's pucks
// dragged, moved by the keys and typed, saying the same as the sliders and the wheels.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { adjustOf, chainOf, isOff, keyOf, wheelsOf, zoneSaturationOf } from 'openfilm/color';
import { declared } from '@openfilm/film/page';
import { hasFfmpeg, editor, near } from './patches-editor.mjs';

const spread = (c) => Math.max(...c) - Math.min(...c);

test('one layer of color over another: each has its own controls, is put out, taken away and undone alone', { timeout: 300_000, skip: !hasFfmpeg && 'no ffmpeg' }, async (t) => {
  const e = await editor(t, [{ id: 'one', src: 'shot.mp4', time: [0, 4] }]);
  const { page, inspector, until, row, layer, says } = e;
  const layers = async () => chainOf(await e.style()).filter((p) => p.includes('/shot-'));
  const chips = inspector.locator('[data-color-layers] [role="radio"]');
  const at = async (n, count) => { await until(async () => (await chips.count()) === count && (await chips.nth(n - 1).getAttribute('aria-checked')) === 'true', `layer ${n} of ${count} in hand`); };
  const act = (name) => inspector.locator('[data-color-layers]').getByRole('button', { name, exact: true });
  await e.pick(0);
  await e.open('Color', 'Basic');
  const plain = await e.shows((p) => near(p[0], [116, 116, 116], 10) && p[1][0] > p[1][1] + 60, 'the shot');
  await at(1, 1);
  assert.equal(await act('Delete this layer').count(), 0, 'one alone has nothing to be taken away from');
  await e.type('color-exposure', 1);
  await until(async () => adjustOf(await layer('one')).exposure === 1, 'the first');
  const first = await e.shows((p) => p[0][0] > plain[0][0] + 30, 'brighter');

  /* one more: in hand, plain, on what the first makes */
  await act('Add a layer on top').click();
  await at(2, 2);
  await until(async () => (await layers()).join() === 'looks/shot-one.ctf,looks/shot-one~2.ctf', 'both in the film');
  await says('color-exposure-2', '0', 'its own number');
  await e.shows((p) => near(p.flat(), first.flat(), 3), 'nothing changed by it yet');
  assert.equal(await inspector.locator('[data-color-match]').count(), 1, 'it can be matched as the first can');
  await e.type('color-saturation-2', -100);
  await until(async () => adjustOf(await layer('one~2')).saturation === -100, 'the second');
  assert.deepEqual([adjustOf(await layer('one')).saturation, adjustOf(await layer('one')).exposure], [0, 1]);
  const both = await e.shows((p) => p.every((c) => spread(c) < 12) && p[0][0] > plain[0][0] + 30, 'bright, and without color');

  /* the first again, under it */
  await chips.nth(0).click();
  await at(1, 2);
  await says('color-exposure', '1', 'as it was');
  await e.type('color-exposure', 0);
  await e.shows((p) => p.every((c) => spread(c) < 12) && p[0][0] < both[0][0] - 25, 'the first off, the second stays');
  await says('color-saturation', '0', 'its own saturation');
  await e.undo();
  await e.shows((p) => near(p.flat(), both.flat(), 3), 'one step back');

  /* the second put out: the picture is the first’s, its controls wait; on again as it was */
  await chips.nth(1).click();
  await at(2, 2);
  await act('Turn this layer off').click();
  await until(async () => isOff(await layer('one~2')), 'put out');
  await e.shows((p) => near(p.flat(), first.flat(), 3), 'the first alone');
  await says('color-saturation-2', '-100', 'what it was set to');
  assert.ok(await row('color-saturation-2').getByRole('textbox').isDisabled());
  await act('Turn this layer on').click();
  await e.shows((p) => near(p.flat(), both.flat(), 3), 'on again');
  assert.equal(adjustOf(await layer('one~2')).saturation, -100);

  /* taken away, and back */
  await act('Delete this layer').click();
  await at(1, 1);
  await until(async () => (await layers()).join() === 'looks/shot-one.ctf', 'the first alone in the film');
  await e.shows((p) => near(p.flat(), first.flat(), 3), 'and in the picture');
  await e.undo();
  await until(async () => (await chips.count()) === 2, 'back');
  await e.shows((p) => near(p.flat(), both.flat(), 3), 'with what it did');

  /* the first taken away: the one over it takes its place */
  await chips.nth(0).click();
  await act('Delete this layer').click();
  await at(1, 1);
  await until(async () => adjustOf(await layer('one')).saturation === -100, 'the second is the first now');
  await e.shows((p) => p.every((c) => spread(c) < 12) && p[0][0] < both[0][0] - 25, 'no longer bright');
  await e.undo();
  await until(async () => (await chips.count()) === 2 && adjustOf(await layer('one')).exposure === 1, 'one step back');

  /* the page put back is that of the layer in hand */
  await chips.nth(1).click();
  await inspector.getByRole('button', { name: /^Reset/ }).first().click();
  await until(async () => adjustOf(await layer('one~2')).saturation === 0 && adjustOf(await layer('one')).exposure === 1, 'the second plain, the first as it was');
  await at(2, 2);
  assert.deepEqual(e.errors, []);
  assert.ok(await page.evaluate(() => { const el = document.querySelector('[data-color-layers]'); return el.scrollWidth <= el.clientWidth; }));
});

test('the color board: its pucks dragged, moved by the keys and typed say the same as the sliders and the wheels', { timeout: 300_000, skip: !hasFfmpeg && 'no ffmpeg' }, async (t) => {
  const e = await editor(t, [{ id: 'one', src: 'shot.mp4', time: [0, 4] }]);
  const { page, inspector, until, row, layer, says, keys } = e;
  const board = inspector.locator('[data-color-board]');
  const puck = (zone) => board.locator(`[data-puck="${zone}"]`);
  const pane = async (name, kind) => { await inspector.getByRole('radio', { name, exact: true }).or(inspector.getByRole('button', { name, exact: true })).or(inspector.getByRole('tab', { name, exact: true })).last().click(); await inspector.locator(`[data-color-board="${kind}"]`).waitFor(); };
  const drag = async (zone, dx, dy, { hold = false } = {}) => {
    const b = await puck(zone).boundingBox(), x = b.x + b.width / 2, y = b.y + b.height / 2;
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + dx / 2, y + dy / 2, { steps: 3 });
    await page.mouse.move(x + dx, y + dy, { steps: 3 });
    if (!hold) await page.mouse.up();
  };
  await e.pick(0);
  await e.open('Color', 'Board');
  const plain = await e.shows((p) => near(p[0], [116, 116, 116], 10) && p[1][0] > p[1][1] + 60, 'the shot');

  /* the color: four pucks at rest on the line, apart */
  await pane('Color', 'color');
  const field = await board.boundingBox();
  const places = await Promise.all(['overall', 'shadows', 'midtones', 'highlights'].map(async (z) => { const b = await puck(z).boundingBox(); return [b.x + b.width / 2, b.y + b.height / 2]; }));
  assert.ok(places.every(([, y]) => Math.abs(y - (field.y + field.height / 2)) < 2), `on the line: ${places}`);
  for (const [i, [x]] of places.entries()) if (i) assert.ok(x - places[i - 1][0] > 12, `apart: ${places}`);

  /* the midtones toward a blue: seen while it is dragged, one step once let go */
  await drag('midtones', 0, -50, { hold: true });
  await e.shows((p) => p[0][2] > p[0][0] + 12, 'while it is dragged');
  assert.equal(await layer('one'), null, 'nothing written yet');
  await page.mouse.up();
  const mid = await until(async () => { const w = wheelsOf(await layer('one')).midtones; return w.b > w.r + 0.1 && w; }, 'the wheel of the midtones');
  await e.shows((p) => p[0][2] > p[0][0] + 12, 'and after');
  const fields = (zone) => inspector.locator(`[data-board-row="${zone}"]`).getByRole('textbox');
  const amount = Number.parseFloat(await fields('midtones').nth(1).inputValue());
  assert.ok(amount > 40 && amount < 75, `as much as it was dragged: ${amount}`);
  assert.equal(Number.parseFloat(await fields('midtones').nth(0).inputValue()), 215, 'straight up: the same color');

  /* typed: away from it by as much; the puck goes below the line and keeps its angle */
  await fields('midtones').nth(1).fill('-30');
  await fields('midtones').nth(1).press('Enter');
  await until(async () => { const w = wheelsOf(await layer('one')).midtones; return w.r > w.b; }, 'warmer');
  assert.equal(Number.parseFloat(await fields('midtones').nth(0).inputValue()), 215);
  await until(async () => { const b = await puck('midtones').boundingBox(); return b.y + b.height / 2 > field.y + field.height / 2 + 15; }, 'below the line');
  await e.undo();
  await until(async () => JSON.stringify(wheelsOf(await layer('one')).midtones) === JSON.stringify(mid) && Number.parseFloat(await fields('midtones').nth(1).inputValue()) === amount, 'one step back, on the board too');

  /* by the keys, and back to nothing by a double-click */
  await puck('shadows').focus();
  await page.keyboard.press('Shift+ArrowUp');
  await until(async () => { const w = wheelsOf(await layer('one')).shadows; return w.b > 1.005 && w.r < 0.99; }, 'a step of ten');
  await puck('shadows').dblclick();
  await until(async () => { const w = wheelsOf(await layer('one')).shadows; return w.r === 1 && w.g === 1 && w.b === 1; }, 'put back');

  /* the whole picture: the white balance of the Basic page */
  await fields('overall').nth(0).fill('30');
  await fields('overall').nth(0).press('Enter');
  await fields('overall').nth(1).fill('40');
  await fields('overall').nth(1).press('Enter');
  const warm = await until(async () => { const a = adjustOf(await layer('one')); return a.temperature > 20 && a; }, 'warm');
  await e.open('Color', 'Basic');
  await says('color-temperature', String(warm.temperature), 'the same number');

  /* the saturation: of the whole, and of the bright parts alone */
  await e.open('Color', 'Board');
  await inspector.getByRole('button', { name: /^Reset/ }).first().click();
  await e.shows((p) => near(p.flat(), plain.flat(), 4), 'the board put back');
  await pane('Saturation', 'saturation');
  await drag('overall', 0, 200);
  await until(async () => adjustOf(await layer('one')).saturation === -100, 'all the way down');
  await e.shows((p) => p.every((c) => spread(c) < 12), 'no color');
  await e.undo();
  await e.type('color-saturation-midtones', 60);
  await until(async () => zoneSaturationOf(await layer('one')).midtones === 60, 'the midtones alone');
  await e.shows((p) => spread(p[1]) > spread(plain[1]) + 15, 'more color');

  /* it moves by keyframes as the others do */
  await e.at(0);
  await e.mark('color-saturation-midtones').click();
  await e.at(2);
  await e.type('color-saturation-midtones', -80);
  await until(async () => JSON.stringify(await keys()) === '{"color-saturation-midtones":[[0,60],[2,-80]]}', 'two keyframes');
  const pale = await e.shows((p) => spread(p[1]) < spread(plain[1]) - 15, 'paler at two seconds');
  await e.at(0);
  await e.shows((p) => spread(p[1]) > spread(pale[1]) + 40, 'as it was at the start');

  /* the brightness: the sliders of the light */
  await pane('Exposure', 'exposure');
  await puck('overall').focus();
  await page.keyboard.press('Shift+ArrowUp');
  await until(async () => adjustOf(await layer('one')).exposure > 0, 'brighter');
  await e.type('color-highlights', -40);
  await until(async () => adjustOf(await layer('one')).highlights === -40, 'the highlights slider');
  assert.ok(await row('color-brilliance').last().isVisible(), 'the midtones are the brilliance');
  assert.deepEqual(e.errors, []);
});

test('layers in another order, and one over the first with keyframes and a finish of its own', { timeout: 300_000, skip: !hasFfmpeg && 'no ffmpeg' }, async (t) => {
  const e = await editor(t, [{ id: 'one', src: 'shot.mp4', time: [0, 4] }]);
  const { page, inspector, until, layer, says, keys } = e;
  const layers = async () => chainOf(await e.style()).filter((p) => p.includes('/shot-')).join();
  const chips = inspector.locator('[data-color-layers] [role="radio"]');
  await e.pick(0);
  await e.open('Color', 'Basic');
  const plain = await e.shows((p) => near(p[0], [116, 116, 116], 10) && p[1][0] > p[1][1] + 60, 'the shot');
  await inspector.locator('[data-color-layers]').getByRole('button', { name: 'Add a layer on top', exact: true }).click();
  await until(async () => (await layers()) === 'looks/shot-one~2.ctf' && (await chips.count()) === 2, 'one over the first, which has nothing in it yet');

  /* the second moves, the first stands */
  await e.at(0);
  await e.mark('color-exposure-2').click();
  await e.at(2);
  await e.type('color-exposure-2', 1.5);
  await until(async () => JSON.stringify(await keys()) === '{"color-exposure-2":[[0,0],[2,1.5]]}', 'two keyframes of the second');
  const bright = await e.shows((p) => p[0][0] > plain[0][0] + 40, 'bright at two seconds');
  await e.at(1);
  await e.shows((p) => p[0][0] > plain[0][0] + 12 && p[0][0] < bright[0][0] - 12, 'half way at one');
  await e.at(0);
  await e.shows((p) => near(p.flat(), plain.flat(), 4), 'as it was at the start');
  await chips.nth(0).click();
  await says('color-exposure', '0', 'the first has none of it');
  await e.type('color-saturation', -100);
  await until(async () => adjustOf(await layer('one')).saturation === -100, 'the first');

  /* a finish of its own */
  await chips.nth(1).click();
  await says('color-exposure-2', '0', 'the second in hand');
  await e.type('of-vignette-2', 100);
  await until(async () => declared(await e.style(), '--of-vignette-2') === '1' && !declared(await e.style(), '--of-vignette'), 'the second’s');
  const [middle, corner] = await until(async () => { const c = await e.colors([[0.4, 0.5], [0.01, 0.02]]); return c[1][0] < 90 && c; }, 'dark in the corners');
  assert.ok(middle[0] > corner[0], `${middle} ${corner}`);

  /* the second under the first, by the keys; what is said of each stays with it */
  await chips.nth(1).focus();
  await page.keyboard.press('Alt+ArrowLeft');
  await until(async () => (await layers()) === 'looks/shot-one~2.ctf,looks/shot-one.ctf', 'moved');
  await until(async () => (await chips.nth(0).getAttribute('aria-checked')) === 'true', 'still in hand');
  assert.deepEqual(await keys(), { 'color-exposure-2': [[0, 0], [2, 1.5]] });
  /* and back, dragged */
  const [from, to] = [await chips.nth(0).boundingBox(), await chips.nth(1).boundingBox()];
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(to.x + to.width / 2, to.y + to.height / 2, { steps: 5 });
  await page.mouse.up();
  await until(async () => (await layers()) === 'looks/shot-one.ctf,looks/shot-one~2.ctf', 'dragged back');
  await e.undo();
  await until(async () => (await layers()) === 'looks/shot-one~2.ctf,looks/shot-one.ctf', 'one step');
  assert.deepEqual(e.errors, []);
});

test('a layer works on a shape of the picture, or on one color picked on it, and shows where', { timeout: 300_000, skip: !hasFfmpeg && 'no ffmpeg' }, async (t) => {
  const e = await editor(t, [{ id: 'one', src: 'shot.mp4', time: [0, 4] }]);
  const { page, inspector, until, layer, keys } = e;
  const place = async (n = 1) => declared(await e.style(), n > 1 ? `--of-place-${n}` : '--of-place') ?? '';
  /* the middle of the picture, in the red, and its corner, in the gray */
  const spots = () => e.colors([[0.44, 0.5], [0.03, 0.06]]);
  const seen = (is, why) => until(async () => { const p = await spots(); if (!is(p)) throw new Error(JSON.stringify(p)); return p; }, why);
  const fold = inspector.locator('[data-fold="color-place"]');
  const kind = (name) => fold.getByRole('radio', { name, exact: true }).click();
  const toggle = (name) => fold.getByRole('switch', { name, exact: true }).or(fold.getByRole('checkbox', { name, exact: true })).click();
  await e.pick(0);
  await e.open('Color', 'Basic');
  const plain = await seen(([m, c]) => m[0] > m[1] + 60 && near(c, [116, 116, 116], 10), 'the shot');
  await e.type('color-exposure', 1);
  const whole = await seen(([m, c]) => m[0] > plain[0][0] + 20 && c[0] > plain[1][0] + 30, 'all of it');
  assert.match(await fold.locator('button').first().innerText(), /Whole picture/);

  /* in a shape: there alone, its handles on the picture */
  await fold.locator('button').first().click();
  await kind('Shape');
  await until(async () => /^ellipse x 50 y 50 /.test(await place()), 'an ellipse in the middle');
  await seen(([m, c]) => near(m, whole[0], 5) && near(c, plain[1], 5), 'bright in it alone');
  assert.match(await fold.locator('button').first().innerText(), /Circle/);
  const frame = await page.locator('iframe[title="film"]:not([data-loading]):not([data-leaving])').first().boundingBox();
  const on = (x, y) => [frame.x + (frame.width * x) / 100, frame.y + (frame.height * y) / 100];
  await page.mouse.move(...on(50, 50));
  await page.mouse.down();
  await page.mouse.move(...on(30, 40), { steps: 4 });
  await page.mouse.move(...on(10, 15), { steps: 4 });
  await seen(([m, c]) => near(m, plain[0], 6) && c[0] > plain[1][0] + 20, 'under the hand');
  assert.match(await place(), /^ellipse x 50 y 50 /, 'nothing written yet');
  await page.mouse.up();
  await until(async () => { const [, x, y] = /x ([\d.-]+) y ([\d.-]+)/.exec(await place()); return Math.abs(x - 10) < 1.5 && Math.abs(y - 15) < 1.5; }, 'written');
  await e.undo();
  await until(async () => /^ellipse x 50 y 50 /.test(await place()), 'one step back');

  /* it moves by keyframes */
  await until(async () => fold.locator('[data-key-row="color-place-place"]').first().getByRole('textbox').first().isEnabled(), 'ready');
  await e.at(0);
  await fold.locator('[data-key-row="color-place-place"]').first().getByRole('button', { name: /keyframe/ }).first().click();
  await until(async () => JSON.stringify(await keys()) === '{"color-place-x":[[0,50]],"color-place-y":[[0,50]]}', 'where it is');
  await e.undo();
  await until(async () => JSON.stringify(await keys()) === '{}', 'one step back');

  /* shown in place of the picture; and the other way round */
  await toggle('Show what it works on');
  await seen(([m, c]) => m.every((v) => v > 240) && c.every((v) => v < 12), 'white where it works');
  await toggle('Everywhere outside it instead');
  await seen(([m, c]) => m.every((v) => v < 12) && c.every((v) => v > 240), 'the other way round');
  assert.match(await place(), / invert$/);
  await toggle('Show what it works on');
  await seen(([m, c]) => near(m, plain[0], 5) && near(c, whole[1], 5), 'the picture again');
  await kind('Whole picture');
  await until(async () => (await place()) === '', 'everywhere again');
  await seen(([m, c]) => near(m, whole[0], 5) && near(c, whole[1], 5), 'all of it');

  /* one color, picked on the picture as it comes to the layer */
  await page.evaluate(() => { window.EyeDropper = class { open() { return new Promise((done) => { window.picked = (sRGBHex) => done({ sRGBHex }); }); } }; });
  await e.type('color-exposure', 0);
  await e.type('color-saturation', -100);
  await e.shows((p) => p.every((c) => spread(c) < 12), 'no color');
  await e.at(1);
  const key = fold.locator('[data-color-key]');
  await key.click();
  const own = await e.shows((p) => p[3][2] > p[3][0] + 60, 'the picture without it, to pick from');
  await page.evaluate((hex) => window.picked(hex), `#${own[3].map((v) => v.toString(16).padStart(2, '0')).join('')}`);
  await until(async () => keyOf(await layer('one')), 'the key');
  await e.shows((p) => spread(p[3]) < 14 && near(p[1], own[1], 8) && near(p[2], own[2], 8), 'the blue alone without color');
  assert.match(await fold.locator('button').first().innerText(), /One color/);
  await toggle('Every other color instead');
  await e.shows((p) => near(p[3], own[3], 8) && spread(p[1]) < 14 && spread(p[2]) < 14, 'all but the blue');
  await fold.getByRole('button', { name: 'Back to all colors' }).click();
  await until(async () => !keyOf(await layer('one')), 'none');
  await e.shows((p) => p.every((c) => spread(c) < 12), 'all of them');
  assert.deepEqual(e.errors, []);
});
