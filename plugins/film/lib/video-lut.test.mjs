import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright-core';
import { serve } from './host.mjs';
import { filmHtml } from './film-doc.mjs';

test('a grade baked again under its key is drawn as it is now, not as the texture of the grade before (#645)', { timeout: 60_000 }, async (t) => {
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
