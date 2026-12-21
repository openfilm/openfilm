import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright-core';
import { serve } from './host.mjs';
import { filmHtml } from './film-doc.mjs';
import { render } from './render.mjs';

const hasFfmpeg = (() => { try { execFileSync('ffmpeg', ['-version'], { stdio: 'ignore' }); return true; } catch { return false; } })();

/** A folder with a tall green video and a tall green picture, and a wide film of one of them, filled or not. */
function project(src, style) {
  const dir = mkdtempSync(join(tmpdir(), 'of-video-fill-'));
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=0x00c000:s=64x128:r=25:d=2', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', join(dir, 'tall.mp4')]);
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=0x00c000:s=64x128', '-frames:v', '1', join(dir, 'tall.png')]);
  writeFileSync(join(dir, 'film.html'), filmHtml({ stage: { w: 320, h: 180 }, tracks: [{ clips: [{ id: 'tall', src, at: 0, time: [0, 1], ...(style ? { style } : {}) }] }] }));
  return dir;
}

/** The pixel at `x, y` of the frame at `seconds` of a video, as [r, g, b]. */
function pixel(file, seconds, x, y) {
  const raw = execFileSync('ffmpeg', ['-v', 'error', '-ss', String(seconds), '-i', file, '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-']);
  const at = (y * 320 + x) * 3;
  return [raw[at], raw[at + 1], raw[at + 2]];
}

const green = ([r, g, b]) => g > 140 && r < 60 && b < 60;
const black = ([r, g, b]) => r < 24 && g < 24 && b < 24;

for (const src of ['tall.mp4', 'tall.png']) {
  for (const compose of [false, true]) {
    test(`a ${src.endsWith('.png') ? 'still' : 'video'} filled with itself blurred exports its bars so${compose ? ', composed' : ''} (#674)`, { skip: !hasFfmpeg && 'no ffmpeg', timeout: 120_000 }, async () => {
      const filled = project(src, 'object-fit: contain; --of-fill: blur');
      const plain = project(src);
      try {
        const quiet = { fps: 25, workers: 1, hardware: false, compose, onProgress() {} };
        const a = await render([filled], { ...quiet, out: join(filled, 'cut.mp4') });
        const b = await render([plain], { ...quiet, out: join(plain, 'cut.mp4') });
        /* the picture, 90 × 180 in the middle of the 320 × 180 film; its bars either side */
        assert.ok(green(pixel(a.out, 0.5, 160, 90)), 'the picture itself');
        assert.ok(green(pixel(a.out, 0.5, 20, 90)) && green(pixel(a.out, 0.5, 300, 90)), `its bars filled: ${pixel(a.out, 0.5, 20, 90)}`);
        assert.ok(green(pixel(a.out, 0.5, 2, 2)), 'to the film\'s corner');
        assert.ok(black(pixel(b.out, 0.5, 20, 90)), 'without it, the bars are black');
      } finally {
        rmSync(filled, { recursive: true, force: true });
        rmSync(plain, { recursive: true, force: true });
      }
    });
  }
}

test('a fill is drawn under its clip, in its bars alone, and goes when it is taken off (#674)', { skip: !hasFfmpeg && 'no ffmpeg', timeout: 60_000 }, async (t) => {
  const root = project('tall.png', 'object-fit: contain; --of-fill: blur');
  const site = await serve(root);
  const browser = await chromium.launch({ headless: true });
  t.after(async () => {
    await browser.close();
    await site.close();
    rmSync(root, { recursive: true, force: true });
  });
  const page = await browser.newPage();
  await page.goto(`${site.url}/film.html`);
  await page.waitForFunction(() => window.film?.ready);
  await page.evaluate(() => window.film.frame(0.5));
  const seen = await page.evaluate(async () => {
    const { fillBars } = await import(new URL('__film/video-fill.mjs', location.href).href);
    const canvas = /** @type {HTMLCanvasElement | null} */ (document.querySelector('canvas[data-film-fill="tall"]'));
    if (!canvas) return null;
    const g = /** @type {CanvasRenderingContext2D} */ (canvas.getContext('2d'));
    const alpha = (/** @type {number} */ x, y = canvas.height / 2) => g.getImageData(x, y, 1, 1).data[3];
    return {
      corners: [alpha(0, 0), alpha(canvas.width - 1, canvas.height - 1)],
      before: canvas.nextElementSibling?.matches('img') ?? false,
      visible: getComputedStyle(canvas).visibility,
      bar: alpha(2), middle: alpha(Math.floor(canvas.width / 2)),
      bars: [fillBars({ w: 64, h: 128 }, 320, 180, 'contain', '50% 50%'), fillBars({ w: 64, h: 128 }, 320, 180, 'cover', '50% 50%'),
        fillBars({ w: 320, h: 180 }, 320, 180, 'contain', '50% 50%'), fillBars({ w: 64, h: 128 }, 320, 180, 'contain', 'left top')],
    };
  });
  assert.ok(seen, 'a canvas for its bars');
  assert.equal(seen.before, true, 'just before the picture: under it');
  assert.equal(seen.visible, 'visible');
  assert.equal(seen.bar, 255, 'its bars painted');
  assert.deepEqual(seen.corners, [255, 255], 'whole to the box\'s edges: the blur does not fade there');
  assert.equal(seen.middle, 0, 'the picture\'s own place left clear');
  assert.deepEqual(seen.bars, [{ x: 115, y: 0, w: 90, h: 180 }, null, null, { x: 0, y: 0, w: 90, h: 180 }]);
  /* taken off, as the inspector's fit set back to Fit does */
  await page.evaluate(() => { window.__filmEditor.stage.look('tall', 'object-fit: contain'); });
  assert.equal(await page.evaluate(() => document.querySelector('canvas[data-film-fill]') == null), true, 'no fill left');
});

test('a clip in a smaller or aspect-matched box fills the whole stage behind it (#720)', { skip: !hasFfmpeg && 'no ffmpeg', timeout: 120_000 }, async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'of-video-fill-stage-'));
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=0x00c000:s=128x72', '-frames:v', '1', join(dir, 'wide.png')]);
  /* 16:9 still inside an aspect-matched 180 × 102 box centered on a 9:16 (180 × 320) stage */
  writeFileSync(join(dir, 'film.html'), filmHtml({
    stage: { w: 180, h: 320 },
    tracks: [{
      clips: [{
        id: 'wide',
        src: 'wide.png',
        at: 0,
        time: [0, 1],
        box: { x: 0, y: 109, w: 180, h: 102 },
        style: 'object-fit: contain; --of-fill: blur',
      }],
    }],
  }));
  const site = await serve(dir);
  const browser = await chromium.launch({ headless: true });
  t.after(async () => {
    await browser.close();
    await site.close();
    rmSync(dir, { recursive: true, force: true });
  });
  const page = await browser.newPage();
  await page.goto(`${site.url}/film.html`);
  await page.waitForFunction(() => window.film?.ready);
  await page.evaluate(() => window.film.frame(0.5));
  const seen = await page.evaluate(() => {
    const canvas = /** @type {HTMLCanvasElement | null} */ (document.querySelector('canvas[data-film-fill="wide"]'));
    if (!canvas) return null;
    const g = /** @type {CanvasRenderingContext2D} */ (canvas.getContext('2d'));
    const alpha = (/** @type {number} */ x, /** @type {number} */ y) => g.getImageData(x, y, 1, 1).data[3];
    return {
      width: canvas.style.width,
      height: canvas.style.height,
      before: canvas.nextElementSibling?.matches('img') ?? false,
      visible: getComputedStyle(canvas).visibility,
      topBar: alpha(Math.floor(canvas.width / 2), 2),
      bottomBar: alpha(Math.floor(canvas.width / 2), canvas.height - 2),
      middle: alpha(Math.floor(canvas.width / 2), Math.floor(canvas.height / 2)),
    };
  });
  assert.ok(seen, 'a stage-filling blur canvas is drawn even when the clip box matches the picture aspect ratio');
  assert.equal(seen.width, '180px');
  assert.equal(seen.height, '320px');
  assert.equal(seen.before, true, 'drawn under the clip');
  assert.equal(seen.visible, 'visible');
  assert.equal(seen.topBar, 255, 'top stage bar is filled');
  assert.equal(seen.bottomBar, 255, 'bottom stage bar is filled');
  assert.equal(seen.middle, 0, 'the clip\'s own area is left clear');

  /* switching away from blur (e.g. to fill/stretch) removes the blur canvas on still frames too */
  await page.evaluate(() => {
    const img = document.querySelector('img');
    img?.style.setProperty('object-fit', 'fill');
    img?.style.removeProperty('--of-fill');
    return window.film.frame(0.5);
  });
  assert.equal(await page.evaluate(() => document.querySelector('canvas[data-film-fill="wide"]') == null), true, 'blur canvas cleared when switched to fill');

  /* export also renders the stage-filling blur in the top and bottom bars */
  const out = await render([dir], { fps: 25, workers: 1, hardware: false, compose: false, onProgress() {}, out: join(dir, 'cut.mp4') });
  const px = (x, y) => {
    const raw = execFileSync('ffmpeg', ['-v', 'error', '-ss', '0.5', '-i', out.out, '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-']);
    const at = (y * 180 + x) * 3;
    return [raw[at], raw[at + 1], raw[at + 2]];
  };
  assert.ok(green(px(90, 20)), `top stage bar exported filled: ${px(90, 20)}`);
  assert.ok(green(px(90, 160)), `clip center exported: ${px(90, 160)}`);
  assert.ok(green(px(90, 300)), `bottom stage bar exported filled: ${px(90, 300)}`);
});

test('a shaped clip and its backdrop fade once, and a 3D turn exposes blur across the old box', { skip: !hasFfmpeg, timeout: 120_000 }, async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'of-fill-composite-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=0x00c000:s=160x90', '-frames:v', '1', join(dir, 'wide.png')]);
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=0x00c000:s=160x90:r=24:d=1', '-c:v', 'libx264', join(dir, 'wide.mp4')]);
  const clips = ['border-radius: 12px', 'clip-path: inset(10%)', '--fx-ry: 60deg'].map((shape, at) => ({
    id: 'clip' + at, at, src: at === 1 ? 'wide.mp4' : 'wide.png', time: [0, 1], box: { x: 80, y: 45, w: 160, h: 90 },
    style: 'object-fit: contain; --of-fill: blur; ' + (at === 1 ? '' : 'opacity: 0.5; ') + shape,
    ...(at === 1 ? { overrides: [{ fade: [1, 0] }] } : {}),
  }));
  writeFileSync(join(dir, 'film.html'), filmHtml({ stage: { w: 320, h: 180 }, tracks: [{ clips }] }));
  const site = await serve(dir);
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 320, height: 180 } });
    await page.goto(site.url + '/film.html');
    await page.waitForFunction(() => window.film?.ready);
    for (const at of [0.5, 1.25, 1.5, 2.5, 0.5]) {
      await page.evaluate(t => window.film.frame(t), at);
      const raw = execFileSync('ffmpeg', ['-v', 'error', '-i', '-', '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'], { input: await page.screenshot() });
      for (const x of [10, 95, 160]) {
        const g = raw[(90 * 320 + x) * 3 + 1];
        assert.ok(Math.abs(g - (at === 1.25 ? 48 : 96)) < 6, `preview at ${at}, x=${x}, green=${g}`);
      }
    }
    await page.evaluate(() => window.__filmEditor.stage.look('clip0', 'opacity: 0.5'));
    assert.equal(await page.locator('canvas[data-film-fill="clip0"]').count(), 0);
    assert.equal(await page.locator('section > img').count(), 1);
  } finally { await browser.close(); await site.close(); }
  const { out } = await render([dir], { fps: 24, workers: 1, hardware: false, compose: true, onProgress() {}, out: join(dir, 'out.mp4') });
  for (const at of [0.5, 1.5, 2.5]) for (const x of [10, 95, 160]) {
    const g = pixel(out, at, x, 90)[1];
    assert.ok(Math.abs(g - 96) < 8, `export at ${at}, x=${x}, green=${g}`);
  }
});
