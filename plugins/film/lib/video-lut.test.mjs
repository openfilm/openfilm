import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright-core';
import { serve } from './host.mjs';
import { filmHtml } from './film-doc.mjs';

async function gradePage(t) {
  const root = mkdtempSync(join(tmpdir(), 'of-video-lut-'));
  writeFileSync(join(root, 'film.html'), filmHtml({ stage: { w: 320, h: 180 }, tracks: [] }));
  const site = await serve(root);
  const browser = await chromium.launch({ headless: true, args: ['--use-angle=swiftshader'] });
  t.after(async () => {
    await browser.close();
    await site.close();
    rmSync(root, { recursive: true, force: true });
  });
  const page = await browser.newPage();
  await page.goto(`${site.url}/film.html`);
  return page;
}

test('a grade baked again under its key is drawn as it is now, not as the texture of the grade before (#645)', { timeout: 60_000 }, async (t) => {
  const page = await gradePage(t);
  const drawn = await page.evaluate(async () => {
    const { drawVideoLut } = await import(new URL('__film/video-lut.mjs', location.href).href);
    /* a grey frame in a video's place: a canvas, which the chip takes as it takes a video's frame */
    const frame = Object.assign(document.createElement('canvas'), { width: 4, height: 4 });
    const ctx = /** @type {CanvasRenderingContext2D} */ (frame.getContext('2d'));
    ctx.fillStyle = '#808080';
    ctx.fillRect(0, 0, 4, 4);
    Object.defineProperties(frame, { readyState: { value: 4 }, videoWidth: { value: 4 }, videoHeight: { value: 4 } });
    document.body.append(frame);
    const c = { el: frame, id: 'v', shown: true };
    /* a 2-point LUT that makes every color `rgb`, under one key: a grade's files are its key (timeline.mjs gradeAsk) */
    const flat = (/** @type {number[]} */ rgb) => ({ size: 2, data: new Float32Array(Array.from({ length: 8 }, () => rgb).flat()), key: 'of=shot.mp4&lut=looks/shot.ctf' });
    const pixel = () => {
      const own = /** @type {HTMLCanvasElement} */ (document.querySelector('canvas[data-film-lut="v"]'));
      return [...(/** @type {CanvasRenderingContext2D} */ (own.getContext('2d'))).getImageData(1, 1, 1, 1).data.slice(0, 3)];
    };
    const seen = [];
    const warm = flat([1, 0, 0]);
    if (!drawVideoLut(c, warm)) return null;
    seen.push(pixel());
    /* the file written again (a slider let go): baked anew, the same key */
    drawVideoLut(c, flat([0, 0, 1]));
    seen.push(pixel());
    return seen;
  });
  if (drawn == null) { t.skip('no WebGL2 in this browser'); return; }
  assert.deepEqual(drawn[0], [255, 0, 0], 'the grade before');
  assert.deepEqual(drawn[1], [0, 0, 255], 'the grade as written now, at once');
});

test('graded layers reuse decoded frames and refresh on seek, split, reload or missing timestamps', { timeout: 60_000 }, async (t) => {
  const page = await gradePage(t);
  const counts = await page.evaluate(async () => {
    const { drawVideoLut, setVideoSplit } = await import('/__film/video-lut.mjs');
    const gl = globalThis.WebGL2RenderingContext?.prototype;
    if (!gl) return null;
    const { texImage2D, texSubImage2D, drawArrays } = gl;
    let uploads = 0, draws = 0, time = 0;
    gl.texImage2D = function (...args) { uploads++; return texImage2D.apply(this, args); };
    gl.texSubImage2D = function (...args) { uploads++; return texSubImage2D.apply(this, args); };
    gl.drawArrays = function (...args) { draws++; return drawArrays.apply(this, args); };
    globalThis.VideoFrame = class { timestamp = time; close() {} };
    const clip = id => {
      const el = Object.assign(document.createElement('canvas'), {
        width: 8, height: 8, readyState: 4, videoWidth: 8, videoHeight: 8, currentSrc: 'same.mp4',
      });
      document.body.append(el);
      return { el, id, shown: true };
    };
    const a = clip('a'), b = clip('b'), lut = { key: 'look', size: 2, data: new Float32Array(24) };
    if (!drawVideoLut(a, lut)) return null;
    drawVideoLut(b, lut);
    drawVideoLut(a, lut);
    drawVideoLut(b, lut);
    const layers = [uploads, draws];
    const changed = { ...lut, data: lut.data.slice() };
    drawVideoLut(a, changed);
    drawVideoLut(b, changed);
    setVideoSplit(.5);
    drawVideoLut(b, changed);
    const slider = [uploads, draws];
    time = 40000;
    drawVideoLut(b, changed);
    b.el.dispatchEvent(new Event('emptied'));
    drawVideoLut(b, changed);
    const reload = [uploads, draws];
    globalThis.VideoFrame = undefined;
    drawVideoLut(b, changed);
    drawVideoLut(b, changed);
    return { layers, slider, reload, fallback: [uploads, draws] };
  });
  if (counts == null) { t.skip('no WebGL2 in this browser'); return; }
  assert.deepEqual(counts, { layers: [2, 2], slider: [2, 5], reload: [4, 7], fallback: [6, 9] });
});

test('a reloaded still replaces both the graded canvas and the source texture for a moving grade', { timeout: 60_000 }, async (t) => {
  const page = await gradePage(t);
  let loads = 0;
  await page.route('**/still.svg', (route) => route.fulfill({
    contentType: 'image/svg+xml', headers: { 'cache-control': 'no-store' },
    body: `<svg xmlns="http://www.w3.org/2000/svg" width="8" height="8"><rect width="8" height="8" fill="${loads++ ? 'blue' : 'red'}"/></svg>`,
  }));
  const result = await page.evaluate(async () => {
    const { drawPictureLut, lutPicture, lutDrawn, gradeForEffects } = await import('/__film/video-lut.mjs');
    const { drawVideoEffects, effectsPicture, videoEffectsState } = await import('/__film/video-effects.mjs');
    const img = document.body.appendChild(new Image()), clip = { el: img, id: 'still', src: 'still.svg', shown: true };
    img.style.cssText = 'visibility:visible;--of-body-slim:0.05';
    const data = new Float32Array(Array.from({ length: 8 }, (_, i) => [i & 1, (i >> 1) & 1, i >> 2]).flat());
    const lut = { key: 'identity', size: 2, data, over: { key: 'next', data }, k: .5 };
    const capture = gradeForEffects(clip, lut);
    const pixel = (canvas) => [...canvas.getContext('2d').getImageData(4, 4, 1, 1).data.slice(0, 3)];
    const draw = async () => {
      img.removeAttribute('src');
      await new Promise((r) => requestAnimationFrame(r));
      const loaded = new Promise((ok, fail) => { img.onload = ok; img.onerror = fail; img.src = '/still.svg'; });
      await img.decode(); // The load event can still be pending when the first exact draw begins.
      drawPictureLut(clip, lut, 8);
      const first = lutDrawn(clip);
      await drawVideoEffects(clip, 0, true, { lut: capture });
      await loaded;
      drawPictureLut(clip, lut, 8);
      await drawVideoEffects(clip, 0, true, { lut: capture });
      return [pixel(lutPicture(clip)), pixel(effectsPicture(clip)), first === lutDrawn(clip), videoEffectsState(clip).frames];
    };
    return [await draw(), await draw()];
  });
  assert.deepEqual(result, [[[255, 0, 0], [255, 0, 0], true, 1], [[0, 0, 255], [0, 0, 255], true, 2]]);
});
