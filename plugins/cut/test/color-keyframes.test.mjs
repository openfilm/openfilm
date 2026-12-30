// A color that moves, from the inspector to the film and the picture: a slider, a color of its own, a curve, a wheel, a
// filter's strength, a LUT's and the finish, each keyed where the playhead is and changed at another moment; what the
// picture shows at the moments and between them, and while it is dragged; each change one step to undo. Then what
// happens to its keyframes as the page is put back, the last one taken away, a preset saved and put on, the color put on
// every clip, copied, and with several clips in hand.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { adjustOf, chainOf, hslOf } from 'openfilm/color';
import { hasFfmpeg, editor, near, OWN } from './patches-editor.mjs';

test('a slider is keyed where the playhead is and moves to what it is made at another moment; the picture follows, also while it is dragged', { timeout: 300_000, skip: !hasFfmpeg && 'no ffmpeg' }, async (t) => {
  const e = await editor(t, [{ id: 'one', src: 'shot.mp4', time: [0, 4] }]);
  const { page, inspector, keys, until, row, mark, text, layer } = e;
  await e.pick(0);
  await e.open('Color', 'Basic');
  const plain = await e.shows((p) => near(p[0], [116, 116, 116], 10) && p[1][0] > p[1][1] + 60, 'the shot');

  /* a keyframe at the start, as it is there; another where it is made something else */
  await e.at(0);
  await mark('color-exposure').click();
  await until(async () => JSON.stringify(await keys()) === '{"color-exposure":[[0,0]]}', 'keyed at the start');
  await e.at(2);
  await e.type('color-exposure', 1.5);
  await until(async () => JSON.stringify(await keys()) === '{"color-exposure":[[0,0],[2,1.5]]}', 'and where it was changed');
  assert.equal(await layer('one'), null, 'no file is needed for it');
  assert.doesNotMatch(await e.style(), /--of-lut/);
  const end = await e.shows((p) => p[0][0] > plain[0][0] + 30, 'brighter at two seconds');
  await e.at(1);
  await e.says('color-exposure', '0.75', 'the slider says what it is there');
  const mid = await e.shows((p) => p[0][0] > plain[0][0] + 10 && p[0][0] < end[0][0] - 10, 'half way, half as bright');
  await e.at(0);
  await e.shows((p) => near(p.flat(), plain.flat(), 4), 'as it was at the start, no darker than the footage');

  /* dragged at another moment: the picture shows it as it is there, with nothing written until it is let go */
  await e.at(3);
  await e.shows((p) => near(p.flat(), end.flat(), 3), 'it stays as its last keyframe has it');
  const before = await text();
  const slide = await row('color-exposure').locator('input[type="range"]').boundingBox();
  await page.mouse.move(slide.x + slide.width * 0.75, slide.y + slide.height / 2);
  await page.mouse.down();
  await page.mouse.move(slide.x + slide.width * 0.4, slide.y + slide.height / 2, { steps: 5 });
  await e.shows((p) => p[0][0] < plain[0][0] - 10, 'darker while it is dragged');
  assert.equal(await text(), before, 'nothing written yet');
  await page.mouse.up();
  const list = await until(async () => { const k = (await keys())['color-exposure']; return k?.length === 3 && k; }, 'a keyframe there');
  assert.ok(list[2][0] === 3 && list[2][1] < 0, JSON.stringify(list));
  await e.shows((p) => p[0][0] < plain[0][0] - 10, 'and stays so once written');
  await e.undo();
  await until(async () => (await text()) === before, 'one step back');
  await e.shows((p) => near(p.flat(), end.flat(), 3), 'and the picture with it');

  /* what does not move is the clip's own, for all of it; what moves stays as it is */
  await e.at(1);
  await e.type('color-saturation', -100);
  await until(async () => adjustOf(await layer('one')).saturation === -100, 'in the file');
  assert.deepEqual(await keys(), { 'color-exposure': [[0, 0], [2, 1.5]] });
  assert.equal(adjustOf(await layer('one')).exposure, 0, 'the file has none of what moves');
  const gray = await e.shows((p) => p.every(([r, g, b]) => Math.max(r, g, b) - Math.min(r, g, b) <= 4), 'gray');
  assert.ok(Math.abs(gray[0][0] - mid[0][0]) <= 6, 'as bright as the move has it there');
  await e.undo();
  await until(async () => adjustOf(await layer('one')).saturation === 0, 'back');

  /* the head: all of its rows at once, and all of them away again */
  const light = inspector.locator('section[data-section="adjust-light"]');
  await light.getByRole('button', { name: 'Keyframe everything in this group' }).click();
  const lightRows = ['exposure', 'contrast', 'soft-contrast', 'highlights', 'shadows', 'whites', 'blacks', 'brilliance'].map((k) => `color-${k}`);
  await until(async () => { const k = await keys(); return lightRows.every((p) => k[p]?.some(([s]) => s === 1)); }, 'each has one');
  assert.deepEqual((await keys())['color-exposure'], [[0, 0], [1, 0.75], [2, 1.5]]);
  await light.getByRole('button', { name: 'Remove this keyframe' }).first().click();
  await until(async () => JSON.stringify(await keys()) === '{"color-exposure":[[0,0],[2,1.5]]}', 'and none');
  await light.getByRole('button', { name: /next keyframe/i }).click();
  await e.says('color-exposure', '1.5', 'on to the next');

  /* the last one taken away leaves the color as it was there */
  await mark('color-exposure').click();
  await until(async () => JSON.stringify(await keys()) === '{"color-exposure":[[0,0]]}', 'one left');
  await e.at(0);
  await e.type('color-exposure', 0.5);
  await until(async () => JSON.stringify(await keys()) === '{"color-exposure":[[0,0.5]]}', 'changed on it');
  await mark('color-exposure').click();
  await until(async () => !Object.keys(await keys()).length && adjustOf(await layer('one')).exposure === 0.5 && /shot-one\.ctf/.test(await e.style()), 'its value is the clip\'s own');
  assert.deepEqual(e.errors, []);
});

test('a color, a curve, a wheel, a filter, a LUT and the finish each move by keyframes; a page put back takes its own away', { timeout: 420_000, skip: !hasFfmpeg && 'no ffmpeg' }, async (t) => {
  const e = await editor(t, [{ id: 'one', src: 'photo.png', time: [0, 4] }], 30);
  const { page, inspector, keys, until, mark, layer } = e;
  await e.pick(0);
  await e.open('Color', 'HSL');
  const plain = await e.shows((p) => near(p[0], [110, 110, 110], 3), 'the photo');
  const pageOf = (name) => inspector.getByRole('tab', { name, exact: true }).click();

  /* the red's hue */
  await e.at(0);
  await mark('color-red-hue').click();
  await e.at(2);
  await e.type('color-red-hue', 100);
  await until(async () => JSON.stringify(await keys()) === '{"color-red-hue":[[0,0],[2,100]]}', 'the red turns');
  await e.shows((p) => p[1][0] < plain[1][0] - 12 && [0, 2, 3].every((n) => near(p[n], plain[n], 3)), 'the red patch alone');
  assert.equal(hslOf(await layer('one'))?.red.hue ?? 0, 0);

  /* a curve: keyed as it is, then a point put in at two seconds: at the start it has that point too, still straight */
  await pageOf('Curves');
  await e.at(0);
  const nav = inspector.locator('section[data-section="curves"] [data-key-nav]');
  await nav.getByRole('button', { name: 'Add a keyframe at the playhead' }).click();
  await until(async () => (await keys())['color-curve']?.length === 1, 'the curve keyed');
  await e.at(2);
  const canvas = inspector.locator('[data-key-row="color-curve"] canvas');
  await canvas.scrollIntoViewIfNeeded();
  const box = await canvas.boundingBox();
  await page.mouse.move(box.x + box.width * 0.35, box.y + box.height * 0.65);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * 0.35, box.y + box.height * 0.35, { steps: 4 });
  await e.shows((p) => p[0][0] > plain[0][0] + 30, 'brighter while it is dragged');
  await page.mouse.up();
  const curve = await until(async () => { const k = (await keys())['color-curve']; return k?.length === 2 && k; }, 'two of them');
  assert.deepEqual(curve.map(([s, v]) => [s, v.length]), [[0, 6], [2, 6]], JSON.stringify(curve));
  assert.ok(Math.abs(curve[0][1][2] - curve[0][1][3]) < 0.01, 'straight at the start');
  const bright = await e.shows((p) => p[0][0] > plain[0][0] + 30, 'the gray brighter');
  await e.at(1);
  await e.shows((p) => p[0][0] > plain[0][0] + 10 && p[0][0] < bright[0][0] - 10, 'half way between');

  /* a wheel, at the moment between: its color and its line are one keyframe */
  await pageOf('Wheels');
  await e.at(0);
  await inspector.locator('[data-wheel]').nth(2).getByRole('button', { name: /keyframe/ }).click();
  await until(async () => JSON.stringify((await keys())['color-gain']) === '[[0,[1,1,1,1]]]', 'the gain keyed');
  await e.at(2);
  const disc = await inspector.locator('div[title="Gain"]').boundingBox();
  await page.mouse.move(disc.x + disc.width / 2, disc.y + disc.height / 2);
  await page.mouse.down();
  await page.mouse.move(disc.x + disc.width / 2 + 40, disc.y + disc.height / 2 + 10, { steps: 4 });
  await page.mouse.up();
  await until(async () => (await keys())['color-gain']?.length === 2, 'and pushed at two seconds');
  assert.equal(await layer('one'), null, 'still nothing in a file');

  /* its page put back: the wheels' own keyframes gone, the rest as they were */
  await inspector.getByRole('button', { name: 'Reset this page' }).click();
  await until(async () => { const k = await keys(); return !k['color-gain'] && k['color-curve'] && k['color-red-hue']; }, 'only its own');
  await e.undo();
  await until(async () => (await keys())['color-gain']?.length === 2, 'back');
  for (const name of ['Wheels', 'Curves', 'HSL']) {
    await pageOf(name);
    await inspector.getByRole('button', { name: 'Reset this page' }).click();
    const part = { Wheels: 'color-gain', Curves: 'color-curve', HSL: 'color-red-hue' }[name];
    await until(async () => !(await keys())[part], `${name} put back`);
  }
  await e.shows((p) => near(p.flat(), plain.flat(), 3), 'the photo again');

  /* a LUT: how strong it is moves over the whole of it, its file the one that was imported */
  await pageOf('Filter');
  await inspector.locator('input[type="file"][accept=".cube"]').setInputFiles(join(e.scratch, 'Over.cube'));
  await until(async () => /Over-[0-9a-f]+\.cube/.test(await e.style()), 'the LUT is on');
  await e.type('color-lut', 40);
  await until(async () => /~40-0\.cube/.test(await e.style()), 'at less');
  await e.at(0);
  await mark('color-lut').click();
  await until(async () => JSON.stringify((await keys())['color-lut']) === '[[0,40]]' && !/~/.test(chainOf(await e.style()).join()), 'its strength keyed, the file the whole of it');
  await e.shows((p) => Math.abs(p[0][0] - (110 * 0.6 + 145 * 0.4)) < 8, 'as strong as it was');
  await e.at(2);
  await e.type('color-lut', 100);
  await e.shows((p) => near(p[1], plain[1].map((v) => 255 - v), 10), 'all turned over at two seconds');
  await e.at(1);
  const half = await e.shows((p) => near(p[1], plain[1].map((v) => v * 0.3 + (255 - v) * 0.7), 10), 'between the two');
  assert.ok(half);
  await inspector.getByRole('button', { name: 'Remove LUT' }).click();
  await until(async () => !(await keys())['color-lut'] && !/cube/.test(await e.style()), 'taken off, its keyframes with it');

  /* the finish */
  await pageOf('Basic');
  await e.at(0);
  await mark('of-vignette').click();
  await until(async () => JSON.stringify((await keys())['of-vignette']) === '[[0,0]]', 'the vignette keyed at nothing');
  await e.at(2);
  await e.type('of-vignette', 100);
  await until(async () => JSON.stringify((await keys())['of-vignette']) === '[[0,0],[2,1]]', 'and full at two seconds');
  await e.shows((p) => p[0][0] < plain[0][0] - 10, 'darker at the side');
  await e.at(1);
  await e.says('of-vignette', '50', 'half of it');
  await mark('of-vignette').click();
  await until(async () => (await keys())['of-vignette']?.length === 3, 'one between');
  await inspector.getByRole('button', { name: 'Reset this page' }).click();
  await until(async () => !Object.keys(await keys()).length, 'put back');
  assert.deepEqual(e.errors, []);
});

test('a color that moves is saved as it is, put on every clip, copied with it, and changed all along with several in hand', { timeout: 420_000, skip: !hasFfmpeg && 'no ffmpeg' }, async (t) => {
  const e = await editor(t, [{ id: 'one', src: 'shot.mp4', at: 0, time: [0, 2] }, { id: 'two', src: 'other.mp4', at: 2, time: [0, 2] }, { id: 'three', src: 'photo.png', at: 4, time: [0, 2] }]);
  const { page, inspector, keys, until, mark, layer } = e;
  const move = '{"color-exposure":[[0,0],[1,1.5]]}';
  await e.pick(0);
  await e.open('Color', 'Basic');
  const plain = await e.shows((p) => near(p[0], [116, 116, 116], 10) && p[1][0] > p[1][1] + 60, 'the shot');
  await e.at(0);
  await mark('color-exposure').click();
  await until(async () => (await keys())['color-exposure']?.length === 1, 'keyed');
  await e.at(1);
  await e.type('color-exposure', 1.5);
  await until(async () => JSON.stringify(await keys()) === move, 'it moves');

  /* put on every clip: each moves the same way, from its own start */
  await inspector.getByRole('button', { name: 'Apply to all' }).click();
  await until(async () => JSON.stringify([await keys(1), await keys(2)]) === `[${move},${move}]`, 'the others too');
  await e.at(4);
  await e.shows((p) => near(p.flat(), OWN, 3), 'the photo as it is at its start');
  await e.at(5);
  await e.shows((p) => p[0][0] > 110 + 30, 'and bright a second on');
  await e.undo();
  await until(async () => !Object.keys(await keys(1)).length && !Object.keys(await keys(2)).length, 'one step back');

  /* saved: a preset is a color that stands, as the clip shows it where the playhead is; put on, nothing moves any more */
  await e.at(1);
  await inspector.locator('[data-color-save]').click();
  await inspector.getByText('Saved as “My preset 1”').waitFor();
  await e.pick(1);
  await e.open('Color', 'Filter');
  await inspector.locator('[data-color-preset] button').first().click();
  await until(async () => adjustOf(await layer('two')).exposure === 1.5, 'the other clip wears it, still');
  assert.deepEqual(await keys(1), {});
  await e.pick(0);
  await inspector.locator('[data-color-preset] button').first().click();
  await until(async () => !Object.keys(await keys(0)).length && adjustOf(await layer('one')).exposure === 1.5, 'and the one it is of stands still');
  await e.undo();
  await until(async () => JSON.stringify(await keys(0)) === move, 'back');

  /* copied with the clip's color, and only with it */
  await page.keyboard.press('ControlOrMeta+Shift+c');
  await e.pick(2);
  await page.keyboard.press('ControlOrMeta+Shift+v');
  const dialog = page.getByRole('dialog');
  await dialog.waitFor();
  assert.equal(await dialog.getByRole('checkbox', { name: 'Keyframes' }).count(), 0, 'no others to copy');
  await dialog.getByRole('button', { name: 'Paste', exact: true }).click();
  await until(async () => JSON.stringify(await keys(2)) === move, 'the photo moves so too');

  /* two in hand: a change is for all of the move of the one that moves, and for the file of the one that does not */
  await e.pick(1, 2);
  await e.open('Color', 'Basic');
  await e.type('color-exposure', 0.5);
  await until(async () => JSON.stringify(await keys(2)) === '{"color-exposure":[[0,0.5],[1,0.5]]}' && adjustOf(await layer('two')).exposure === 0.5, 'both changed');
  assert.deepEqual(await keys(0), JSON.parse(move));
  await e.undo();
  await until(async () => JSON.stringify(await keys(2)) === move && adjustOf(await layer('two')).exposure === 1.5, 'one step back');
  assert.deepEqual(e.errors, []);
});

test('a clip cut in two: each half goes on with the color it had, and is changed alone', { timeout: 300_000, skip: !hasFfmpeg && 'no ffmpeg' }, async (t) => {
  const e = await editor(t, [{ id: 'one', src: 'photo.png', time: [0, 4] }], 30);
  const { page, until, layer, rows, style } = e;
  await e.pick(0);
  await e.open('Color', 'Basic');
  await e.type('color-exposure', 1);
  await until(async () => adjustOf(await layer('one')).exposure === 1, 'graded');
  await e.at(0);
  await e.mark('color-contrast').click();
  await e.at(3);
  await e.type('color-contrast', 60);
  await until(async () => (await e.keys())['color-contrast']?.length === 2, 'its contrast moves');
  await e.at(1);
  await e.says('color-contrast', '20', 'a third of the way');
  const whole = await e.shows((p) => p[0][0] > 130, 'graded, at one second');
  await e.at(2);
  const later = await e.patches();

  /* cut at one second: both look as they did, and say so */
  await e.at(1);
  await page.keyboard.press('ControlOrMeta+b');
  await until(async () => (await rows()).length === 2, 'two clips');
  const other = (await rows())[1].clip.id;
  const exposure = async (id) => {
    const path = chainOf(await style(id === 'one' ? 0 : 1)).find(p => p.startsWith('looks/shot-'));
    return adjustOf(path ? await layer(path.slice('looks/shot-'.length, -4)) : null).exposure;
  };
  assert.deepEqual(chainOf(await style(1)), chainOf(await style(0)), 'the same files yet');
  await e.pick(1);
  await e.at(1);
  await e.says('color-exposure', '1', 'the later half says what it wears');
  await e.says('color-contrast', '20', 'and goes on from where it was');
  await e.shows((p) => near(p.flat(), whole.flat(), 2), 'as before the cut');
  await e.at(2);
  await e.shows((p) => near(p.flat(), later.flat(), 2), 'and a second on');

  /* the later half changed: the first stays */
  const before = await e.text();
  await e.type('color-exposure', -0.5);
  await until(async () => (await exposure(other)) === -0.5 && chainOf(await style(1)).some((p) => p.endsWith(`shot-${other}.ctf`)), 'a file of its own');
  assert.equal(await exposure('one'), 1);
  assert.deepEqual((await e.keys(1))['color-contrast'].map(([s]) => s), [0, 2], 'its keyframes as they were');
  await e.shows((p) => p[0][0] < later[0][0] - 15, 'darker');
  await e.undo();
  await until(async () => (await e.text()) === before, 'one step back');

  /* Only the first moves. The unselected half retains both its chain and the original bytes. */
  const inherited = await style(1), original = await layer('one');
  await e.pick(0);
  await e.at(0.5);
  await e.type('color-exposure', -1);
  await until(async () => (await exposure('one')) === -1 && (await exposure(other)) === 1, 'each its own');
  assert.equal(await style(1), inherited);
  assert.equal(await layer('one'), original);
  await e.at(2);
  await e.shows((p) => near(p.flat(), later.flat(), 2), 'the later half as it was');
  await e.pick(1);
  await e.says('color-exposure', '1', 'and says so');
  await e.undo();
  await until(async () => (await e.text()) === before && (await exposure('one')) === 1, 'one step back for both');
  assert.deepEqual(e.errors, []);
});

async function heldCurve(t) {
  const e = await editor(t, [{ id: 'one', src: 'photo.png', time: [0, 4] }], 30);
  const { page, inspector, until } = e;
  const body = page.frameLocator('iframe[title="film"]:not([data-loading]):not([data-leaving])').first().locator('body');
  // Hold only the 0.8 s sample. It is speculative at 2 s but needed at 1 s.
  const hold = () => {
    const send = Worker.prototype.postMessage;
    Worker.prototype.postMessage = function (message, ...args) {
      const { id, now } = message ?? {};
      if (message?.moving && now?.curve?.length === 6 && now['red-hue']?.[0] === 40 && !window.releaseCurve) {
        const receive = this.onmessage;
        this.onmessage = event => {
          if (event.data.id !== id) return receive.call(this, event);
          this.onmessage = receive;
          window.releaseCurve = () => receive.call(this, event);
        };
      }
      if (window.releaseCurve && message?.moving && now?.curve?.length === 6 && now['red-hue']?.[0] === 0) {
        this.addEventListener('message', event => { if (event.data.id === id) window.firstCurveReady = true; });
      }
      return send.call(this, message, ...args);
    };
  };
  await page.addInitScript(hold);
  await body.evaluate(hold);
  await e.pick(0);
  await e.open('Color', 'HSL');
  const plain = await e.shows(p => near(p[0], [110, 110, 110], 3), 'the photo');
  await e.at(0);
  await e.mark('color-red-hue').click();
  await e.at(2);
  await e.type('color-red-hue', 100);
  await until(async () => (await e.keys())['color-red-hue']?.length === 2, 'hue keyed');
  await e.open('Color', 'Curves');
  await e.at(0);
  await inspector.locator('section[data-section="curves"] [data-key-nav]').getByRole('button', { name: 'Add a keyframe at the playhead' }).click();
  await until(async () => (await e.keys())['color-curve']?.length === 1, 'curve keyed');
  await e.at(2);
  const canvas = inspector.locator('[data-key-row="color-curve"] canvas');
  await canvas.scrollIntoViewIfNeeded();
  const box = await canvas.boundingBox();
  await page.mouse.move(box.x + box.width * 0.35, box.y + box.height * 0.65);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * 0.35, box.y + box.height * 0.35, { steps: 4 });
  await page.mouse.up();
  await until(async () => (await e.keys())['color-curve']?.length === 2, 'second point');
  const bright = await e.shows(p => p[0][0] > plain[0][0] + 30, 'the gray brighter');
  await until(() => body.evaluate(() => Boolean(window.releaseCurve)), 'prefetch in flight');
  return { e, body, plain, bright };
}

test('a prefetched curve table does not redraw the paused picture at an exact keyframe', { timeout: 120_000, skip: !hasFfmpeg && 'no ffmpeg' }, async (t) => {
  const { e, body, bright } = await heldCurve(t);
  await body.evaluate(() => {
    const editor = window.__filmEditor, redraw = editor.redraw;
    window.draws = 0;
    editor.redraw = function (...args) { window.draws++; return redraw.apply(this, args); };
    window.releaseCurve();
  });
  // At 2 s the blend is zero. Wait through the reply for index zero, which is not part of that blend.
  await e.until(() => body.evaluate(() => window.firstCurveReady), 'the first sample returned');
  assert.deepEqual(await e.patches(), bright);
  assert.equal(await body.evaluate(() => window.draws), 0);
  assert.deepEqual(e.errors, []);
});

test('a prefetched curve table that becomes necessary during a seek redraws the paused picture', { timeout: 120_000, skip: !hasFfmpeg && 'no ffmpeg' }, async (t) => {
  const { e, body, plain, bright } = await heldCurve(t);
  await e.at(1);
  await body.evaluate(() => window.releaseCurve());
  await e.shows((p) => p[0][0] > plain[0][0] + 10 && p[0][0] < bright[0][0] - 10, 'half way between');
  assert.deepEqual(e.errors, []);
});
