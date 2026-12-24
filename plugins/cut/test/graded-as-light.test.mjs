// What a color leaves alone looks as it did: a Mac's browser shows footage lighter than its numbers, and the picture a
// color is on (drawn here at first, then its graded copy) as light as that. A gray no color touches stays the gray it was
// while a slider is dragged, once it is written, once its copy plays, in a before and after, and in the blur behind it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { hasFfmpeg, editor, near } from './patches-editor.mjs';

test('the tones a color leaves alone stay as light as the footage', { timeout: 200_000, skip: !hasFfmpeg && 'no ffmpeg' }, async (t) => {
  const e = await editor(t, [{ id: 'one', src: 'shot.mp4', time: [0, 4] }]);
  const { page, until, row, text } = e;
  await e.pick(0);
  await e.open('Color', 'Basic');
  await e.at(1);
  const plain = await e.shows((p) => p[0][0] > 100 && p[1][0] > p[1][1] + 60, 'the shot');
  const settled = async (is, why) => { await e.shows(is, why); await page.waitForTimeout(400); const p = await e.patches(); assert.ok(is(p), `${why}, and stays so: ${JSON.stringify(p)}`); return p; };
  t.diagnostic(`the gray as footage: ${plain[0]}`);

  /* dragged: drawn here through its grade; the gray has no color to lose */
  const slider = row('color-saturation').getByRole('slider');
  const track = await slider.boundingBox();
  await page.mouse.move(track.x + track.width / 2, track.y + track.height / 2);
  await page.mouse.down();
  await page.mouse.move(track.x + track.width / 4, track.y + track.height / 2, { steps: 6 });
  await e.shows((p) => p[1][0] < plain[1][0] - 10 && near(p[0], plain[0], 4), 'less red, the gray as it was, while it is dragged');
  await page.mouse.up();
  await settled((p) => p[1][0] < plain[1][0] - 10 && near(p[0], plain[0], 4), 'and once it is written');

  /* its graded copy, once that is made */
  const film = page.frameLocator('iframe[title="film"]:not([data-loading]):not([data-leaving])');
  const copyPlays = () => film.locator('video').evaluateAll((all) => all.some((v) => /of-grade/.test(v.currentSrc) && v.readyState >= 2 && !v.hasAttribute('data-film-lut-source')));
  await until(copyPlays, 'its graded copy plays');
  const graded = await settled((p) => p[1][0] < plain[1][0] - 10 && near(p[0], plain[0], 4), 'and in its graded copy');

  /* a before and after: the gray, the same on both sides of the line */
  await e.type('color-saturation', 0);
  await e.type('color-exposure', 0);
  await e.type('color-saturation', -100);
  await settled((p) => near(p[2], [p[2][0], p[2][0], p[2][0]], 5) && near(p[0], plain[0], 4), 'no color left');

  /* the blur behind it, where it does not reach the stage's sides */
  await e.undo();
  const before = await text();
  await e.open('Picture', 'Basic');
  await e.type('scale', 40);
  await page.getByRole('radiogroup', { name: 'Background fill' }).getByRole('radio', { name: 'Blur', exact: true }).click();
  await until(async () => /--of-fill: blur/.test(await text()), 'the blur is on');
  /* drawn from the footage by its numbers, seen as light as the footage: 110 as a Mac shows the gray's 110 */
  const light = (/** @type {number} */ v) => { if (Math.abs(plain[0][0] - 110) < 4) return v; const l = (v / 255) ** 1.961; return 255 * (l <= 0.0031308 ? 12.92 * l : 1.055 * l ** (1 / 2.4) - 0.055); };
  await until(async () => {
    const numbers = await film.locator('canvas[data-film-fill]').evaluate((c) => [...c.getContext('2d').getImageData(Math.round(c.width * 0.125), c.height >> 1, 1, 1).data].slice(0, 3));
    const p = await e.patches();
    if (!near(p[0], numbers.map(light), 5)) throw new Error(`${numbers} seen as ${p[0]}`);
    return true;
  }, 'what is behind it as light as it is');
  assert.notEqual(await text(), before);
  assert.ok(graded.length === 4);
  assert.deepEqual(e.errors, []);
});

test('a color typed, dragged, let go of or undone never blinks: no black frame, none without its color', { timeout: 200_000, skip: !hasFfmpeg && 'no ffmpeg' }, async (t) => {
  const e = await editor(t, [{ id: 'one', src: 'shot.mp4', time: [0, 4] }]);
  const { page, until, row, text } = e;
  await e.pick(0);
  await e.open('Color', 'Basic');
  await e.at(1);
  const plain = await e.shows((p) => p[0][0] > 100 && p[1][0] > p[1][1] + 60, 'the shot');
  const film = page.frameLocator('iframe[title="film"]:not([data-loading]):not([data-leaving])');
  let loads = 0;
  page.on('frameattached', () => { loads++; });
  /* every frame the film draws: whether anything is there, and whether the graded clip is seen without its color */
  await film.locator('body').evaluate(() => {
    const w = /** @type {any} */ (window), see = (/** @type {Element | null} */ el) => Boolean(el && getComputedStyle(el).visibility === 'visible');
    w.blinks = [];
    let graded = false;
    const look = () => {
      const v = /** @type {HTMLVideoElement} */ (document.querySelector('video'));
      const drawn = see(document.querySelector('canvas[data-film-kept]')) || see(document.querySelector('canvas[data-film-lut]'));
      const bare = !drawn && see(v) && v.readyState >= 2 && !/of-grade/.test(v.currentSrc);
      const has = /--of-lut/.test(v.getAttribute('style') ?? '');
      if (!drawn && !(see(v) && v.readyState >= 2)) w.blinks.push(`${Math.round(performance.now())}: nothing there`);
      if (!has) graded = false;
      else if (!bare) graded = true;
      else if (graded) w.blinks.push(`${Math.round(performance.now())}: without its color`);
      requestAnimationFrame(look);
    };
    look();
  });
  const none = async (why) => assert.deepEqual(await film.locator('body').evaluate(() => /** @type {any} */ (window).blinks), [], why);

  await e.type('color-saturation', -100);
  await e.shows((p) => near(p[1], [p[1][0], p[1][0], p[1][0]], 5), 'no color left');
  await page.waitForTimeout(2500);
  await none('the first color of the film');
  await e.type('color-saturation', -60);
  await e.shows((p) => p[1][0] > p[1][1] + 20 && p[1][0] < plain[1][0] - 20, 'some of it back');
  await page.waitForTimeout(2500);
  await none('another after it');

  const track = await row('color-saturation').locator('input[type="range"]').boundingBox();
  await page.mouse.move(track.x + track.width * 0.2, track.y + track.height / 2);
  await page.mouse.down();
  await page.mouse.move(track.x + track.width * 0.3, track.y + track.height / 2, { steps: 6 });
  await page.waitForTimeout(400);
  await page.mouse.up();
  /* as it is seen: the picture itself, asked for again and again while the color is written and its copy made */
  for (const end = Date.now() + 2500; Date.now() < end;) { const p = await e.patches(); assert.ok(p[0][0] > 100 && p[1][0] < plain[1][0] - 8, `in between: ${JSON.stringify(p)}`); }
  await none('dragged and let go of');

  /* undone at once, before anything is made of it, and after */
  await e.type('color-saturation', 0);
  await until(async () => !/--of-lut/.test(await text()), 'no color of its own');
  await e.shows((p) => near(p.flat(), plain.flat(), 2), 'as the footage is');
  await e.type('color-saturation', -100);
  await until(async () => /--of-lut/.test(await text()), 'a color');
  await e.undo();
  await until(async () => !/--of-lut/.test(await text()), 'undone at once');
  await e.shows((p) => near(p.flat(), plain.flat(), 2), 'the footage again, not the color undone');
  await none('undone');
  await until(async () => !(await film.locator('canvas[data-film-kept], canvas[data-film-lut]').count()), 'nothing is left over it');
  assert.equal(loads, 0, 'the film is not loaded again');
  assert.deepEqual(e.errors, []);
});
