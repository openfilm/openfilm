// The scopes in the color tab: folded until they are asked for, over the sliders on every page of the color and there
// while those are scrolled; they show the picture as it is on screen, also while a slider is dragged.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { OWN, hasFfmpeg, editor, near } from './patches-editor.mjs';

test('the scopes show what is on the picture, as it is dragged, on every page of the color', { timeout: 200_000, skip: !hasFfmpeg && 'no ffmpeg' }, async (t) => {
  const e = await editor(t, [{ id: 'one', src: 'shot.mp4', at: 0, time: [0, 4] }, { id: 'two', src: 'other.mp4', at: 4, time: [0, 4] }]);
  const { page, until, row, inspector } = e;
  await e.pick(0);
  await e.open('Color', 'Basic');
  await e.at(1);
  await e.shows((p) => p[0][0] > 100 && p[1][0] > p[1][1] + 60, 'the shot');
  const panel = inspector.locator('[data-color-scopes]'), screen = panel.locator('[data-scope]'), fold = panel.getByRole('button', { name: 'Scopes', exact: true });
  await fold.waitFor();
  assert.equal(await screen.count(), 0, 'folded at first');
  await fold.click();
  /** Where the trace of the waveform is lit in the middle of each patch: its level, 0 to 255. */
  const levels = () => screen.locator('canvas').evaluate((c) => {
    const g = c.getContext('2d'), dpr = c.width / c.clientWidth, x0 = 26 * dpr, y0 = 9 * dpr, iw = c.width - 34 * dpr, ih = c.height - 18 * dpr;
    return [0.125, 0.375, 0.625, 0.875].map((at) => {
      const x = Math.round(x0 + iw * at), { data } = g.getImageData(x, 0, 1, c.height);
      let most = 90, row = -1;
      for (let y = 0; y < c.height; y++) { const v = data[4 * y] + data[4 * y + 1] + data[4 * y + 2]; if (data[4 * y + 3] > 60 && v > most) { most = v; row = y; } }
      return row < 0 ? null : Math.round(255 * (1 - (row - y0) / ih));
    });
  });
  /* the footage's own numbers, though a Mac's browser shows it lighter */
  const own = [0, 3, 6, 9].map((i) => 0.2126 * OWN[i] + 0.7152 * OWN[i + 1] + 0.0722 * OWN[i + 2]);
  const said = (is, why) => until(async () => { const v = await levels(); if (v.includes(null) || !is(v)) throw new Error(`${v}`); return v; }, why);
  await said((v) => near(v, own, 5), `the waveform has the picture’s light, ${own.map(Math.round)}`);

  /* dragged, and not let go of */
  await row('color-exposure').scrollIntoViewIfNeeded();
  const track = await row('color-exposure').getByRole('slider').boundingBox();
  await page.mouse.move(track.x + track.width / 2, track.y + track.height / 2);
  await page.mouse.down();
  await page.mouse.move(track.x + track.width * 0.66, track.y + track.height / 2, { steps: 12 });
  await said((v) => v.every((one, i) => one > own[i] + 15), 'it goes up with the hand');
  /* the last of the hand's steps may still be on its way: read once it has stood still for a second */
  let lit = await levels(), since = Date.now();
  while (Date.now() - since < 1000) {
    await page.waitForTimeout(100);
    const v = await levels();
    if (`${v}` !== `${lit}`) { lit = v; since = Date.now(); }
  }
  await page.mouse.up();
  await said((v) => near(v, lit, 5), 'and stays there once it is written');
  /* the copy of it says the same of it */
  const film = page.frameLocator('iframe[title="film"]:not([data-loading]):not([data-leaving])');
  await until(() => film.locator('video').evaluateAll((all) => all.some((v) => /of-grade/.test(v.currentSrc) && v.readyState >= 2 && !v.hasAttribute('data-film-lut-source'))), 'its graded copy plays');
  await page.waitForTimeout(1200);
  await said((v) => near(v, lit, 5), 'and on its graded copy');

  /* it stays while the sliders go by under it, and on the color's other pages; not with the picture */
  const at = await screen.boundingBox();
  await page.mouse.move(track.x, track.y);
  await page.mouse.wheel(0, -400);
  await page.waitForTimeout(200);
  assert.deepEqual(await screen.boundingBox(), at);
  await inspector.getByRole('tab', { name: 'Curves', exact: true }).click();
  assert.ok(await screen.isVisible());
  await inspector.getByRole('tab', { name: 'Picture', exact: true }).click();
  assert.equal(await panel.count(), 0);
  await e.open('Color', 'Basic');

  /* each of the four, drawn */
  for (const [name, kind] of [['Parade', 'parade'], ['Vector', 'vector'], ['Histogram', 'histogram'], ['Waveform', 'waveform']]) {
    await panel.getByRole('radio', { name, exact: true }).click();
    await panel.locator(`[data-scope="${kind}"]`).waitFor();
    await until(() => screen.locator('canvas').evaluate((c) => { const { data } = c.getContext('2d').getImageData(0, 0, c.width, c.height); let n = 0; for (let i = 0; i < data.length; i += 4) if (data[i + 3] > 120) n++; return n > 3; }), `the ${kind}`);
  }

  /* the playhead on the other clip: it says so; kept as it was left */
  await e.at(5);
  await panel.getByText('Move the playhead onto this clip to see its scopes.').waitFor();
  await e.at(2);
  await said((v) => near(v, lit, 5), 'back on it');
  assert.deepEqual(await page.evaluate(() => [localStorage.getItem('openfilm.inspector.scopes'), localStorage.getItem('openfilm.inspector.scope')]), ['open', 'waveform']);
  await fold.click();
  assert.equal(await screen.count(), 0);
  assert.deepEqual(e.errors, []);
});
