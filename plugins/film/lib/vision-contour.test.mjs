import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { serve, launch } from './host.mjs';

test('slim and jaw follow each face contour without changing eye or lip spacing (#789)', { timeout: 120000 }, async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'of-contour-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  writeFileSync(join(root, 'index.html'), '<!doctype html><body>Contour measurement</body>');
  const site = await serve(root);
  t.after(() => site.close());
  const browser = await launch();
  t.after(() => browser.close());
  const page = await browser.newPage();
  await page.goto(site.url + '/index.html');
  const runs = await page.evaluate(async () => {
    const { VisionComposite } = await import('/__film/vision-composite.mjs');
    const renderer = new VisionComposite();
    const w = 1200, h = 640, canvas = new OffscreenCanvas(w, h), ink = canvas.getContext('2d');
    const anchors = new Float32Array(96);
    ink.fillStyle = 'black';
    ink.fillRect(0, 0, w, h);
    ink.fillStyle = 'white';
    // Mark the same landmarks on two heads with different sizes and orientations.
    const faces = [[300, 320, 300, 0], [900, 300, 240, -0.48]].map(([cx, cy, size, angle], i) => {
      const c = Math.cos(angle), s = Math.sin(angle);
      const point = (x, y) => [cx + size * (c * x - s * y), cy + size * (s * x + c * y)];
      const pair = (x, y) => [point(-x, y), point(x, y)];
      const eyes = pair(.2, -.2), cheek = pair(.5, 0), jaw = pair(.38, .36);
      const data = [[cx, cy], [size, 1.4 * size], ...eyes, point(0, .08), point(0, .28), ...jaw, ...cheek, point(0, .7), point(0, -.7)];
      anchors.set(data.flatMap(([x, y]) => [x / w, y / h]), i * 24);
      const marks = { eyes, cheek, jaw, mouth: pair(.16, .28), background: pair(.87, 0) };
      for (const [x, y] of Object.values(marks).flat()) {
        ink.beginPath();
        ink.arc(x, y, 5, 0, Math.PI * 2);
        ink.fill();
      }
      return marks;
    });
    const frame = await createImageBitmap(canvas);
    const measure = (maxSide, settings, faceCount = 2) => {
      const image = renderer.render(frame, { anchors, faceCount }, settings, maxSide);
      const scale = image.width / w;
      const ctx = new OffscreenCanvas(image.width, image.height).getContext('2d', { willReadFrequently: true });
      ctx.drawImage(image, 0, 0);
      image.close();
      // Measure the centroids after the real WebGL pass, including any preview downsampling.
      const center = ([x, y]) => {
        const r = Math.ceil(24 * scale), left = Math.round(x * scale) - r, top = Math.round(y * scale) - r;
        const { data } = ctx.getImageData(left, top, 2 * r, 2 * r);
        let sum = 0, sx = 0, sy = 0;
        for (let i = 0; i < data.length / 4; i++) {
          const value = data[i * 4];
          sum += value;
          sx += value * (left + i % (2 * r));
          sy += value * (top + Math.floor(i / (2 * r)));
        }
        return [sx / sum, sy / sum];
      };
      return faces.map(marks => Object.fromEntries(Object.entries(marks).map(([key, pair]) => {
        const [[x, y], [u, v]] = pair.map(center);
        return [key, Math.hypot(x - u, y - v) / scale];
      })));
    };
    const results = [w, w / 2].flatMap(size => {
      const base = measure(size, {});
      const cases = [measure(size, { slim: 1, jaw: 1 }, 0), measure(size, { slim: .5 }), measure(size, { slim: 1 }),
        measure(size, { jaw: .5 }), measure(size, { jaw: 1 }), measure(size, { slim: 1, jaw: 1 })];
      return base.map((original, i) => cases.map(run => Object.fromEntries(Object.keys(original).map(key =>
        [key, 1 - run[i][key] / original[key]]))));
    });
    frame.close();
    return results;
  });
  for (const measurements of runs) {
    const [absent, halfSlim, slim, halfJaw, jaw, both] = measurements;
    for (const n of Object.values(absent)) assert.ok(Math.abs(n) < .001);
    for (const { eyes, mouth, background } of measurements) {
      for (const n of [eyes, mouth, background]) assert.ok(Math.abs(n) < .01, 'features and distant pixels stay put');
    }
    assert.ok(.03 < halfSlim.cheek && halfSlim.cheek < slim.cheek && .07 < slim.cheek && slim.cheek < .11);
    assert.ok(.03 < halfJaw.jaw && halfJaw.jaw < jaw.jaw && .07 < jaw.jaw && jaw.jaw < .13);
    assert.ok(both.cheek > .07 && both.cheek < .12 && both.jaw > .07 && both.jaw < .15);
  }
});
