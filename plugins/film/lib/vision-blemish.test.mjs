import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { serve, launch } from './host.mjs';

/* skin (217,166,140); a pimple as bright as it but redder; a broad rosy patch; all inside one skin mask */
const SKIN = [217, 166, 140], PIMPLE = [240, 161, 125], ROSY = [228, 163, 133];

test('blemish reduction takes the red out of a pimple as bright as the skin, and leaves broad redness alone (#722)', { timeout: 120000 }, async () => {
  const root = mkdtempSync(join(tmpdir(), 'of-blemish-'));
  writeFileSync(join(root, 'index.html'), '<!doctype html><body>blemish</body>');
  const site = await serve(root);
  const browser = await launch();
  try {
    const page = await browser.newPage();
    await page.goto(site.url + '/index.html');
    const read = await page.evaluate(async ({ SKIN, PIMPLE, ROSY }) => {
      const { VisionComposite } = await import('/__film/vision-composite.mjs');
      const canvas = new OffscreenCanvas(600, 400), ctx = canvas.getContext('2d');
      const rgb = (c) => `rgb(${c.join(',')})`;
      ctx.fillStyle = rgb(SKIN); ctx.fillRect(0, 0, 600, 400);
      ctx.fillStyle = rgb(ROSY); ctx.fillRect(380, 140, 140, 140);
      ctx.fillStyle = rgb(PIMPLE); ctx.beginPath(); ctx.arc(200, 200, 5, 0, Math.PI * 2); ctx.fill();
      const analysis = { skin: { w: 1, h: 1, data: new Uint8Array([255]) }, faceCount: 1 };
      const at = async (settings, input = analysis) => {
        const bitmap = new VisionComposite().render(await createImageBitmap(canvas), input, settings);
        const c = new OffscreenCanvas(bitmap.width, bitmap.height), x = c.getContext('2d');
        x.drawImage(bitmap, 0, 0);
        const px = (u, v) => Array.from(x.getImageData(u, v, 1, 1).data.slice(0, 3));
        return { pimple: px(200, 200), skin: px(60, 60), rosy: px(450, 210) };
      };
      return {
        off: await at({ blemish: 0 }), on: await at({ blemish: 1 }), both: await at({ smooth: 1, blemish: 1 }),
        absent: await at({ blemish: 1 }, { ...analysis, faceCount: 0 }),
      };
    }, { SKIN, PIMPLE, ROSY });
    const redness = ([r, g, b]) => r - (g + b) / 2, light = ([r, g, b]) => 0.2126 * r + 0.7152 * g + 0.0722 * b;
    const near = (a, b, tolerance, what) => a.forEach((v, i) => assert.ok(Math.abs(v - b[i]) <= tolerance, `${what}: ${a} against ${b}`));
    near(read.absent.pimple, PIMPLE, 1, 'no retouching when no face was found');
    near(read.off.pimple, PIMPLE, 1, 'blemish at 0 leaves the pimple');
    const excess = redness(PIMPLE) - redness(SKIN), left = redness(read.on.pimple) - redness(SKIN);
    assert.ok(left < excess * 0.3, `the pimple's extra red is mostly gone: ${left.toFixed(1)} of ${excess.toFixed(1)} left`);
    assert.ok(Math.abs(light(read.on.pimple) - light(PIMPLE)) <= 4, `a pimple as bright as the skin stays that bright: ${read.on.pimple}`);
    near(read.both.pimple, SKIN, 3, 'smoothing and blemish reduction together do not turn the spot cyan');
    near(read.on.skin, SKIN, 1, 'plain skin is left alone');
    near(read.on.rosy, ROSY, 2, 'a broad rosy patch is no blemish');
  } finally { await browser.close(); await site.close(); rmSync(root, { recursive: true, force: true }); }
});
