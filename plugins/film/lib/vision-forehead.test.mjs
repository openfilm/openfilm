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

test('semantic forehead coverage respects the hairline and earlier masks are not reused (#789)', { timeout: 60000 }, async t => {
  const root = mkdtempSync(join(tmpdir(), 'of-forehead-parsed-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  writeFileSync(join(root, 'index.html'), '<!doctype html><body>Face masks</body>');
  const site = await serve(root);
  t.after(() => site.close());
  const browser = await launch();
  t.after(() => browser.close());
  const page = await browser.newPage();
  await page.goto(site.url + '/index.html');

  await t.test('only confirmed skin above the landmark gains coverage, even with a tilted face', async () => {
    // Supply what the segmenter is sure of without installing the optional model.
    const results = await page.evaluate(async () => {
      const { parseFaces } = await import('/__film/vision-parse.mjs');
      const frame = new OffscreenCanvas(100, 100);
      const runs = [];
      for (const glasses of [false, true]) for (const sideways of [false, true]) {
        const point = (x, y) => sideways ? { x: 1 - y, y: x } : { x, y };
        const face = Array.from({ length: 478 }, () => point(.5, .5));
        face[10] = point(.5, .3); face[152] = point(.5, .7);
        // The crop spans [21, 79) in both directions. Its first five rows are hair and a hat, and a frame's rim crosses the eyes.
        const side = 58, own = new Float32Array(side * side), others = new Float32Array(side * side);
        const index = (x, y, size) => sideways ? x * size + size - 1 - y : y * size + x;
        for (let y = 0; y < side; y++) for (let x = 0; x < side; x++) {
          const rim = glasses && y === 20 && x > 14 && x < 44;
          own[index(x, y, side)] = y < 5 || rim ? 0 : 1;
          others[index(x, y, side)] = rim || (y < 5 && x > 28) ? 1 : 0;
        }
        const none = { getAsFloat32Array: () => new Float32Array(side * side), width: side, height: side };
        const task = { segment: (crop, done) => done({ confidenceMasks: [none, none, none, { ...none, getAsFloat32Array: () => own }, none, { ...none, getAsFloat32Array: () => others }] }) };
        const plane = (channels) => ({ w: 100, h: 100, data: new Uint8Array(10000 * channels).fill(128) });
        const analysis = { skin: plane(1), features: plane(4), makeup: plane(4) };
        parseFaces(task, frame, [face], analysis);
        const sample = (x, y) => analysis.skin.data[index(x, y, 100)];
        runs.push({ worn: glasses, glasses: analysis.glasses[0], hair: sample(40, 25), hat: sample(60, 25), forehead: sample(50, 27), cheek: sample(50, 55), rim: sample(50, 41),
          painted: [analysis.features, analysis.makeup].map((p) => [p.data[index(50, 41, 100) * 4 + 1], p.data[index(50, 55, 100) * 4 + 1]]) });
      }
      return runs;
    });
    for (const { worn, glasses, hair, hat, forehead, cheek, rim, painted } of results) {
      assert.equal(hair, 0);
      assert.equal(hat, 0);
      assert.ok(forehead > 160 && forehead < 220, 'confident forehead skin retains a gradual fade');
      assert.equal(cheek, 128);
      assert.equal(glasses, worn ? 1 : 0, 'a rim across the eyes is glasses, a hat is not');
      assert.equal(rim, worn ? 0 : 128);
      assert.deepEqual(painted, worn ? [[0, 128], [0, 128]] : [[128, 128], [128, 128]], 'no pigment on what lies over the face');
    }
  });

  await t.test('pre-forehead disk entries miss for beauty only, including automatic playback', async () => {
    await page.route('**/vision-analyzer.mjs', route => route.fulfill({ contentType: 'text/javascript',
      body: 'export async function analyzeFrame() { return {faceCount: 0}; } export function clearFrameAnalysis() {}' }));
    const hits = await page.evaluate(async () => {
      const { storeAnalysis } = await import('/__film/vision-cache.mjs');
      const { analysisVariant } = await import('/__film/vision-preview.mjs');
      const { VISION_MODELS } = await import('/__film/vision-models.mjs');
      const oldVersion = '5:' + Object.values(VISION_MODELS).map(m => m.sha256).join(':');
      const worker = new Worker('/__film/vision-worker.mjs', { type: 'module' });
      const results = [];
      for (const [id, light, playing] of [[1, 0, false], [2, .8, false], [3, .8, true]]) {
        const settings = { light }, sourceVersion = 'clip-' + id;
        const key = [oldVersion, sourceVersion, '0.000000', '8/8', analysisVariant(settings), 'quality'].join('\0');
        await storeAnalysis(key, { faceCount: 0 }, 1);
        const frame = await createImageBitmap(new ImageData(8, 8));
        results.push(await new Promise((resolve, reject) => {
          worker.onerror = event => reject(new Error(event.message));
          worker.onmessage = ({ data }) => {
            if (data.phase === 'error') reject(new Error(data.error));
            if (data.phase === 'ready') { data.bitmap.close(); resolve(data.meta.cache); }
          };
          worker.postMessage({ id, sourceVersion, settings, time: 0, playing, frame }, [frame]);
        }));
      }
      worker.terminate();
      return results;
    });
    assert.deepEqual(hits, ['disk', null, null]);
  });
});
