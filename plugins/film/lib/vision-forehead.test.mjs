import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { serve, launch } from './host.mjs';

test('face light fades over the forehead at both preview and export resolutions (#775)', { timeout: 120000 }, async () => {
  const root = mkdtempSync(join(tmpdir(), 'of-forehead-'));
  writeFileSync(join(root, 'index.html'), '<!doctype html><body>forehead</body>');
  const site = await serve(root);
  const browser = await launch();
  try {
    const page = await browser.newPage();
    await page.goto(site.url + '/index.html');
    const runs = await page.evaluate(async () => {
      const { faceAnalysis } = await import('/__film/vision-face.mjs');
      const { VisionComposite } = await import('/__film/vision-composite.mjs');
      const oval = [10,338,297,332,284,251,389,356,454,323,361,288,397,365,379,378,400,377,152,148,176,149,150,136,172,58,132,93,234,127,162,21,54,103,67,109];
      const canvas = new OffscreenCanvas(800, 800), ctx = canvas.getContext('2d');
      const out = new OffscreenCanvas(800, 800).getContext('2d');
      const renderer = new VisionComposite();
      const results = [];
      for (const [height, angle] of [[400, 0], [220, .45]]) {
        const point = (x, y) => ({
          x: .5 + height * (x * Math.cos(angle) - y * Math.sin(angle)) / 800,
          y: .5 + height * (y * Math.cos(angle) + x * Math.sin(angle)) / 800,
        });
        const face = Array.from({ length: 478 }, () => point(0, 0));
        oval.forEach((id, i) => {
          const a = i * Math.PI * 2 / oval.length;
          face[id] = point(.39 * Math.sin(a), -.5 * Math.cos(a));
        });
        ctx.fillStyle = 'rgb(192,134,108)';
        ctx.fillRect(0, 0, 800, 800);
        ctx.save();
        ctx.translate(400, 400); ctx.rotate(angle);
        ctx.fillStyle = 'rgb(10,10,10)';
        ctx.fillRect(-100, -.68 * height, 200, .06 * height);
        ctx.restore();
        const pair = [];
        for (const preview of [true, false]) {
          const analysis = faceAnalysis([face], 800, 800, preview);
          const bitmap = renderer.render(await createImageBitmap(canvas), analysis, { light: .82 });
          out.drawImage(bitmap, 0, 0);
          bitmap.close();
          const sample = (y) => {
            const p = point(0, y);
            return out.getImageData(Math.floor(p.x * 800), Math.floor(p.y * 800), 1, 1).data[2];
          };
          pair.push({ hair: sample(-.65), outside: sample(-.76), forehead: Array.from({ length: 24 }, (_, i) => sample(-.61 + i * .01)) });
        }
        results.push(pair);
      }
      return results;
    });
    for (const pair of runs) {
      for (const { hair, outside, forehead } of pair) {
        assert.ok(Math.abs(hair - 10) <= 1 && Math.abs(outside - 108) <= 1, 'hair and background are unchanged');
        assert.ok(forehead.at(-1) >= 133, 'the face still brightens');
        const jump = Math.max(...forehead.slice(1).map((v, i) => Math.abs(v - forehead[i])));
        assert.ok(jump <= 5, `no abrupt light boundary: ${forehead}`);
        assert.ok(forehead[7] >= 122, 'skin above the top landmark is included');
      }
      assert.ok(pair[0].forehead.every((value, i) => Math.abs(value - pair[1].forehead[i]) <= 3), 'preview matches export');
    }
  } finally { await browser.close(); await site.close(); rmSync(root, { recursive: true, force: true }); }
});
