// A picture's finish, a picture turned over, a color behind it and a still through its whole grade, as the film's page
// draws them: a still and a video the same, the same moment the same every time, and never read as plain footage by an
// export.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright-core';
import { pickedHue, readLocalColor } from './local-color.mjs';
import { layersOf } from './direct.mjs';
import { filmHtml } from './film-doc.mjs';
import { FilmPage, serve } from './host.mjs';

const hasFfmpeg = (() => { try { execFileSync('ffmpeg', ['-version'], { stdio: 'ignore' }); return true; } catch { return false; } })();
const need = { skip: !hasFfmpeg && 'no ffmpeg', timeout: 120_000 };
const W = 320, H = 180;

/** A folder with a grey picture that has a fine and a coarse pattern, one half red and half blue, and a video of each. */
function folder() {
  const dir = mkdtempSync(join(tmpdir(), 'of-finish-'));
  const make = (/** @type {string[]} */ ...args) => execFileSync('ffmpeg', ['-v', 'error', ...args]);
  make('-f', 'lavfi', '-i', `nullsrc=s=${W}x${H},geq=lum='128+12*(mod(floor(X/2)+floor(Y/2)\\,2)*2-1)+24*(mod(floor(X/40)\\,2)*2-1)':cb=128:cr=128`, '-frames:v', '1', join(dir, 'grey.png'));
  make('-f', 'lavfi', '-i', `color=0xc00000:s=${W}x${H}`, '-vf', `drawbox=x=${W / 2}:w=${W / 2}:h=${H}:color=0x0000c0:t=fill`, '-frames:v', '1', join(dir, 'halves.png'));
  for (const name of ['grey', 'halves']) make('-loop', '1', '-t', '1', '-r', '25', '-i', join(dir, `${name}.png`), '-c:v', 'libx264', '-crf', '4', '-pix_fmt', 'yuv420p', join(dir, `${name}.mp4`));
  return dir;
}

/** What the page draws of a clip, asked by its source and its style: the pixels at `points` and how rough a patch is. */
async function studio(t) {
  const dir = folder();
  const site = await serve(dir);
  const browser = await chromium.launch({ headless: true });
  t.after(async () => { await browser.close(); await site.close(); rmSync(dir, { recursive: true, force: true }); });
  const page = await browser.newPage({ viewport: { width: W, height: H } });
  const reader = await browser.newPage();
  const seen = async (/** @type {{ x: number, y: number, width: number, height: number }} */ clip) => {
    const png = (await page.screenshot({ clip })).toString('base64');
    return reader.evaluate(async (s) => {
      const i = new Image(); i.src = `data:image/png;base64,${s}`; await i.decode();
      const g = /** @type {CanvasRenderingContext2D} */ (Object.assign(document.createElement('canvas'), { width: i.width, height: i.height }).getContext('2d'));
      g.drawImage(i, 0, 0);
      const d = g.getImageData(0, 0, i.width, i.height).data, n = d.length / 4;
      const mean = [0, 1, 2].map((c) => { let sum = 0; for (let k = c; k < d.length; k += 4) sum += d[k]; return sum / n; });
      let far = 0; for (let k = 0; k < d.length; k += 4) far += Math.abs(d[k] - mean[0]);
      return { mean, rough: far / n, pixels: [...d].join() };
    }, png);
  };
  return {
    dir, page, seen,
    /** @param {string} src @param {string} style @param {{ head?: string, at?: number, clip?: Record<string, unknown>, stage?: { w: number, h: number } }} [more] */
    async show(src, style, { head = '', at = 0.5, clip = {}, stage = { w: W, h: H } } = {}) {
      const text = filmHtml({ stage, tracks: [{ clips: [{ id: 'a', src, at: 0, time: [0, 1], ...(style ? { style } : {}), ...clip }] }] });
      writeFileSync(join(dir, 'film.html'), head ? text.replace('</head>', `<style>${head}</style></head>`) : text);
      await page.goto(`${site.url}/film.html`);
      await page.waitForFunction(() => /** @type {any} */ (window).film?.ready);
      await page.evaluate(async () => { await /** @type {any} */ (window).film.ready; });
      await this.at(at);
    },
    at: (/** @type {number} */ s) => page.evaluate((s) => /** @type {any} */ (window).film.frame(s), s),
    corner: () => seen({ x: 0, y: 0, width: 8, height: 8 }),
    middle: () => seen({ x: W / 2 - 20, y: H / 2 - 10, width: 40, height: 20 }),
    left: () => seen({ x: 10, y: 60, width: 40, height: 40 }),
    right: () => seen({ x: W - 50, y: 60, width: 40, height: 40 }),
  };
}

test('local color rejects neutral picks and malformed settings', () => {
  assert.equal(pickedHue(112, 114, 112), null);
  assert.equal(pickedHue(255, 0, 0), 0);
  assert.equal(pickedHue(0, 255, 0), 120);
  assert.equal(pickedHue(0, 0, 255), 240);
  assert.equal(readLocalColor('0 20 50 50 25 25 50 0 0 0 0.5'), null);
  assert.equal(readLocalColor('0 20 50 50 25 25 50 0 NaN 0 1'), null);
});

test('local color wraps through red and follows bypass and a moving split', need, async (t) => {
  const s = await studio(t);
  const compare = (off, split) => s.page.evaluate(([off, split]) => window.__filmEditor.stage.compare(off, split), [off, split]);
  for (const src of ['halves.png', 'halves.mp4']) {
    await s.show(src, '--of-local: 359 25 50 50 100 100 20 120 0 0 1');
    const left = async () => (await s.left()).mean;
    assert.ok((await left())[1] > 150, 'red becomes green across 0 degrees');
    assert.ok((await s.right()).mean[2] > 150, 'blue inside the ellipse stays blue');
    await compare(true, null);
    assert.ok((await left())[0] > 150, 'bypass');
    await compare(false, 0.45);
    assert.ok((await left())[0] > 150, 'original on left');
    await compare(false, 0.01);
    assert.ok((await left())[1] > 150, 'split moved past sample');
    await compare(false, null);
    assert.ok((await left())[1] > 150, 'restore');
    await s.show(src, '--of-local: 0 25 50 50 25 25 0 0 -100 0 0');
    const grey = await left();
    assert.ok(Math.max(...grey) - Math.min(...grey) < 4 && grey[0] > 45, 'desaturate');
  }
});

test('local color intersects a hue key with a soft window on both video and stills', need, async (t) => {
  const s = await studio(t);
  const red = async (x) => (await s.seen({ x, y: 90, width: 2, height: 2 })).mean[0];
  for (const src of ['halves.png', 'halves.mp4']) {
    await s.show(src, '');
    const plain = await red(80), blue = (await s.right()).mean;
    const key = '--of-local: 0 25 25 50 20 30 50 0 0 -80 ';
    await s.show(src, key + '0');
    assert.ok(await red(80) < plain * 0.4, 'target hue changes');
    assert.ok(await red(8) < plain * 0.4, 'same hue outside also keyed without window');
    assert.deepEqual((await s.right()).mean, blue, 'unrelated hue stays');
    await s.show(src, key + '1');
    const centre = await red(80), edge = await red(128);
    assert.ok(centre < plain * 0.4 && edge > centre + 15 && edge < plain - 15, `${src} feather ${centre}/${edge}/${plain}`);
    assert.ok(Math.abs(await red(8) - plain) < 2, 'same hue outside stays');
    await s.show(src, '--of-local: 0 25 25 50 0 30 50 0 0 -80 1');
    assert.equal(await red(80), plain, 'invalid window never falls back to a whole-frame edit');
  }
});

test('a vignette darkens or lightens the corners of a still and of a video alike, and leaves the middle', need, async (t) => {
  const s = await studio(t);
  for (const src of ['grey.png', 'grey.mp4']) {
    await s.show(src, '');
    const corner = (await s.corner()).mean[0], middle = (await s.middle()).mean[0];
    await s.show(src, '--of-vignette: 0.8');
    assert.ok((await s.corner()).mean[0] < corner * 0.45, `${src}: dark corners, ${(await s.corner()).mean[0]} from ${corner}`);
    assert.ok(Math.abs((await s.middle()).mean[0] - middle) < 2, `${src}: the middle as it was`);
    await s.show(src, '--of-vignette: -0.8');
    assert.ok((await s.corner()).mean[0] > corner + 50, `${src}: light corners`);
  }
  /* what a crop leaves has the corners */
  await s.show('grey.mp4', '--of-vignette: 0.8; clip-path: inset(0% 0% 0% 50%)');
  const cut = await s.page.screenshot({ clip: { x: W / 2 + 2, y: 2, width: 6, height: 6 } });
  assert.ok(cut.length > 0 && (await s.middle()).mean[0] < 90, 'the crop\'s own edge is dark, the bare stage beside it');
});

test('sharper, crisper, softer: the pattern of a still and of a video changes, its light does not', need, async (t) => {
  const s = await studio(t);
  /* a film of the size its reach is for, the picture pixel for pixel in its corner */
  const big = { stage: { w: 1920, h: 1080 }, clip: { box: { x: 0, y: 0, w: W, h: H } } };
  for (const src of ['grey.png', 'grey.mp4']) {
    await s.show(src, '', big);
    const was = await s.middle();
    for (const [style, rougher] of /** @type {[string, boolean][]} */ ([['--of-sharpen: 1', true], ['--of-clarity: 1', true], ['--of-clarity: -1', false]])) {
      await s.show(src, style, big);
      const now = await s.middle();
      assert.ok(rougher ? now.rough > was.rough * 1.15 : now.rough < was.rough * 0.9, `${src} ${style}: ${now.rough} from ${was.rough}`);
      assert.ok(Math.abs(now.mean[0] - was.mean[0]) < 4, `${src} ${style}: as light as it was`);
    }
  }
});

test('grain goes by the film\'s time: the same moment the same, another moment another', need, async (t) => {
  const s = await studio(t);
  for (const src of ['grey.png', 'grey.mp4']) {
    await s.show(src, '');
    const plain = await s.middle();
    await s.show(src, '--of-grain: 1');
    const half = await s.middle();
    assert.ok(half.rough > plain.rough * 1.15, `${src}: ${half.rough} from ${plain.rough}`);
    await s.at(0.7);
    const later = await s.middle();
    await s.at(0.5);
    const again = await s.middle();
    assert.notEqual(later.pixels, half.pixels, `${src}: it moves`);
    assert.equal(again.pixels, half.pixels, `${src}: back at the same moment, the same`);
  }
});

test('a finish from the film\'s rules and one that eases by keyframes; off again when the style says so', need, async (t) => {
  const s = await studio(t);
  await s.show('grey.png', '');
  const plain = (await s.corner()).mean[0];
  await s.show('grey.png', '', { head: '.old { --of-vignette: 0.8 }', clip: { class: 'old' } });
  assert.ok((await s.corner()).mean[0] < plain * 0.45, 'a class\'s');
  await s.show('grey.png', 'animation: close 1s linear both', { head: '@keyframes close { from { --of-vignette: 0 } to { --of-vignette: 1 } }', at: 0 });
  const start = (await s.corner()).mean[0];
  await s.at(0.5);
  const half = (await s.corner()).mean[0];
  await s.at(0.95);
  const end = (await s.corner()).mean[0];
  assert.ok(Math.abs(start - plain) < 3 && half < start - 25 && end < half - 25, `it closes: ${[start, half, end]}`);
  await s.show('grey.png', '--of-vignette: 0.8');
  await s.page.evaluate(() => { /** @type {any} */ (window).__filmEditor.stage.look('a', ''); });
  assert.ok(Math.abs((await s.corner()).mean[0] - plain) < 2, 'taken off');
  assert.equal(await s.page.evaluate(() => document.querySelectorAll('[id^="of-finish"]').length), 0, 'nothing of it left');
});

test('a picture turned over: its sides change places, and its crop with them', need, async (t) => {
  const s = await studio(t);
  const red = (/** @type {number[]} */ [r, , b]) => r > 120 && b < 60, blue = (/** @type {number[]} */ [r, , b]) => b > 120 && r < 60;
  for (const src of ['halves.png', 'halves.mp4']) {
    await s.show(src, '');
    assert.ok(red((await s.left()).mean) && blue((await s.right()).mean), `${src} as it is`);
    await s.show(src, '--of-flip: x');
    assert.ok(blue((await s.left()).mean) && red((await s.right()).mean), `${src} across`);
    await s.show(src, '--of-flip: y');
    assert.ok(red((await s.left()).mean) && blue((await s.right()).mean), `${src} down: left stays left`);
    /* its own left (red) cut away: what shows is blue, on the left */
    await s.show(src, '--of-flip: x; clip-path: inset(0% 0% 0% 50%)');
    assert.ok(blue((await s.left()).mean) && Math.max(...(await s.right()).mean) < 20, `${src}: the crop goes with the picture`);
    /* turned about its box's middle, on top of its place and its turn */
    await s.show(src, '--of-flip: x', { clip: { box: { x: 0, y: 0, w: W, h: H, r: 180 } } });
    assert.ok(red((await s.left()).mean) && blue((await s.right()).mean), `${src}: turned half round, back again`);
  }
});

test('a color behind a picture fills the stage around it', need, async (t) => {
  const s = await studio(t);
  await s.show('halves.png', '--of-fill: #20c040', { clip: { box: { x: 80, y: 45, w: 160, h: 90 } } });
  const [r, g, b] = (await s.corner()).mean;
  assert.ok(Math.abs(r - 0x20) < 4 && Math.abs(g - 0xc0) < 4 && Math.abs(b - 0x40) < 4, `${[r, g, b]}`);
  await s.show('halves.png', '--of-fill: none', { clip: { box: { x: 80, y: 45, w: 160, h: 90 } } });
  assert.ok(Math.max(...(await s.corner()).mean) < 4, 'none: the bare stage');
});

test('a still\'s 3D LUT, which no filter draws, is drawn through its whole grade, its finish and its turning over on it', need, async (t) => {
  const s = await studio(t);
  mkdirSync(join(s.dir, 'looks'), { recursive: true });
  /* red as green, blue as it is */
  const rows = [0, 1].flatMap((b) => [0, 1].flatMap(() => [0, 1].map((r) => `0 ${r} ${b}`)));
  writeFileSync(join(s.dir, 'looks', 'green.cube'), `LUT_3D_SIZE 2\n${rows.join('\n')}\n`);
  const green = (/** @type {number[]} */ [r, g, b]) => g > 120 && r < 40 && b < 40, blue = (/** @type {number[]} */ [r, g, b]) => b > 120 && r < 40 && g < 40;
  await s.show('halves.png', '--of-lut: url(looks/green.cube)');
  assert.ok(green((await s.left()).mean) && blue((await s.right()).mean), `${(await s.left()).mean} ${(await s.right()).mean}`);
  await s.show('halves.png', '--of-lut: url(looks/green.cube); --of-flip: x; --of-vignette: 0.8');
  assert.ok(blue((await s.left()).mean) && green((await s.right()).mean), 'turned over');
  assert.ok((await s.corner()).mean[2] < 90, 'its corners dark');
});

test('footage with a finish is not read straight from its file, whoever says it', need, async (t) => {
  const s = await studio(t);
  const site = await serve(s.dir);
  const browser = await chromium.launch({ headless: true });
  t.after(async () => { await browser.close(); await site.close(); });
  const straight = async (/** @type {string} */ style, head = '', clip = {}) => {
    await s.show('grey.mp4', style, { head, clip });
    const film = await FilmPage.open(browser, site.url, 'film.html');
    try { return Boolean((await layersOf(film, s.dir, 'film.html'))?.layers[0]?.footage); } finally { await film.close(); }
  };
  assert.equal(await straight(''), true, 'plain footage is');
  assert.equal(await straight('--of-sharpen: 0.5'), false);
  assert.equal(await straight('--of-flip: x'), false);
  assert.equal(await straight('--of-local: 359 25 50 50 25 25 20 120 0 0 1'), false);
  assert.equal(await straight('', '.old { --of-vignette: 0.8 }', { class: 'old' }), false, 'a class\'s');
});
