import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { serve, launch } from './host.mjs';

test('spot repair, skin tone and eye light respond independently at low and high strength (#789)', { timeout: 120000 }, async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'of-retouch-'));
  let site, browser;
  t.after(async () => {
    await browser?.close();
    await site?.close();
    rmSync(root, { recursive: true, force: true });
  });
  writeFileSync(join(root, 'index.html'), '<!doctype html><body>retouch</body>');
  site = await serve(root);
  browser = await launch();
  const page = await browser.newPage();
  await page.goto(site.url + '/index.html');
  const { off, spots, tone, eyes, both, teeth } = await page.evaluate(async () => {
    const { VisionComposite } = await import('/__film/vision-composite.mjs');
    const w = 640, h = 320;
    const ctx = new OffscreenCanvas(w, h).getContext('2d', { willReadFrequently: true });
    const skin = new Uint8Array(w * h).fill(255, 0, 224 * w);
    const features = new Uint8Array(w * h * 4);
    const anchors = new Float32Array(96);
    // Equally sized blemishes relative to two different faces in the same wide shot.
    anchors.set([100/w, .5, 152/w, .6]);
    anchors.set([390/w, .5, 380/w, 1], 24);
    const analysis = { faceCount: 2, anchors, skin: { w, h, data: skin }, features: { w, h, data: features, rgba: true } };
    ctx.fillStyle = 'rgb(196,143,118)';
    ctx.fillRect(0, 0, w, h);
    const sites = { plain: [565, 115], edge: [288, 180] };
    const paint = (name, x, y, radius, rgb, channel) => {
      sites[name] = [x, y];
      ctx.fillStyle = 'rgb(' + rgb.join(',') + ')';
      ctx.fillRect(x-radius, y-radius, 2*radius+1, 2*radius+1);
      if (channel !== undefined) for (let j = y-radius; j <= y+radius; j++) {
        for (let i = x-radius; i <= x+radius; i++) features[(j*w+i)*4+channel] = 255;
      }
    };
    paint('small', 100, 115, 2, [132,79,54]);
    paint('dark', 252, 115, 7, [132,79,54]);
    paint('red', 324, 115, 5, [225,136,104]);
    paint('patch', 420, 115, 12, [211,128,103]);
    paint('shadow', 316, 180, 30, [132,79,54]);
    paint('pore', 420, 180, 0, [187,134,109]);
    paint('pinpoint', 520, 180, 0, [225,136,104]);
    paint('pupil', 50, 260, 10, [19,16,13], 1);
    paint('iris', 100, 260, 10, [97,66,46], 1);
    paint('white', 150, 260, 10, [148,141,137], 1);
    paint('tooth', 200, 260, 10, [148,141,137], 2);
    paint('outside', 250, 260, 5, [225,136,104]);
    const frame = await createImageBitmap(ctx.canvas);
    const renderer = new VisionComposite();
    const sample = (settings) => {
      const bitmap = renderer.render(frame, analysis, settings);
      ctx.drawImage(bitmap, 0, 0);
      bitmap.close();
      return Object.fromEntries(Object.entries(sites).map(([name, [x,y]]) =>
        [name, Array.from(ctx.getImageData(x, y, 1, 1).data.slice(0, 3))]));
    };
    const ramp = (key) => [.25, 1].map((value) => sample({ [key]: value }));
    const results = {
      off: sample({}), spots: ramp('blemish'), tone: ramp('even'), eyes: ramp('eyeBright'),
      both: sample({ blemish: 1, even: 1 }), teeth: sample({ teeth: 1 }),
    };
    frame.close();
    return results;
  });
  const brightness = ([r, g, b]) => .2126*r + .7152*g + .0722*b;
  const redness = ([r, g, b]) => r - (g+b)/2;
  const increases = (ramp, name, metric, min) => {
    const [low, high] = ramp.map((value) => metric(value[name]) - metric(off[name]));
    assert.ok(low > 1 && high >= min && high > 2*low, `${name} increased by ${low} and ${high}`);
  };
  const unchanged = (value, ...names) => {
    for (const name of names) assert.ok(value[name].every((c,i) => Math.abs(c-off[name][i]) <= 1),
      `${name} changed from ${off[name]} to ${value[name]}`);
  };
  for (const size of ['small', 'dark']) increases(spots, size, brightness, 30);
  increases(spots, 'red', c => -redness(c), 20);
  unchanged(spots[1], 'edge', 'shadow', 'plain', 'outside', 'white');
  assert.ok(Math.abs(redness(both.pinpoint)-redness(off.plain)) < 3, 'evening must not bring a repaired red pixel back');
  increases(tone, 'patch', c => -redness(c), 9);
  unchanged(tone[1], 'pore', 'plain', 'outside', 'white');
  increases(eyes, 'iris', brightness, 12);
  increases(eyes, 'white', brightness, 30);
  unchanged(eyes[1], 'pupil', 'tooth', 'plain', 'outside');
  unchanged(teeth, 'iris', 'white', 'pupil');
  assert.ok(brightness(teeth.tooth) > brightness(off.tooth) + 10);
});
