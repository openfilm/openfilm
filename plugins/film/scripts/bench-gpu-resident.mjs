// Exercise the production WebGPU compositor with a held video and two alternating
// transparent 4K graphics. An optional previous gpu-shader.mjs gives an A/B reference.
import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';
import { launch } from 'openfilm/browser';
import { metalParams } from '../lib/metal.mjs';
import { pictureUV } from '../lib/windows-pictures.mjs';
import * as current from '../lib/gpu-shader.mjs';

const width = 3840, height = 2160;
const params = metalParams({ box: [0,0,width,height], position: [.5,.5], scale: 1, opacity: 1,
  blend: 'normal', filter: 'none', clip: 'none', mask: 'none' });
const layer = { params: pictureUV({params, fit: 'fill'}, {width, height}) };
const browser = await launch({ args: ['--disable-dawn-features=use_dxc', '--use-angle=d3d11'] });
try {
  const page = await browser.newPage();
  await page.route('https://local.invalid/**', route => route.fulfill({ contentType: 'text/html', body: '<html></html>' }));
  await page.goto('https://local.invalid/');
  const reference = process.argv[2] ? await import(pathToFileURL(process.argv[2]).href) : null;
  const runs = {};
  for (const [key, impl] of Object.entries({ reference, current })) {
    if (!impl) continue;
    await page.evaluate('globalThis.make = (' + impl.createCompositor.toString() + ');void 0');
    runs[key] = await page.evaluateHandle(async ({ width, height, layer, shader }) => {
      const canvas = document.createElement('canvas');
      canvas.width = width; canvas.height = height;
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = 'navy'; ctx.fillRect(0,0,width,height);
      const frame = new VideoFrame(canvas, { timestamp: 0 });
      const overlays = ['red', 'white'].map(color => {
        ctx.clearRect(0,0,width,height);
        ctx.fillStyle = color;
        ctx.fillRect(0,0,720,130);
        return canvas.toDataURL().split(',')[1];
      });
      const draw = await globalThis.make(width, height, overlays, shader);
      return { close: () => frame.close(), async run() {
        const samples = [], start = performance.now();
        for (let i = 0; i < 12; i++) {
          const pixels = await draw([layer], [frame], i % 2);
          samples.push([pixels[0], pixels[width - 1], pixels[width * height]]);
        }
        return { elapsed: Math.round(performance.now() - start), samples };
      }};
    }, { width, height, layer, shader: impl.COMPOSITE_WGSL });
  }
  let expected;
  const entries = Object.entries(runs);
  for (let round = 0; round <= 3; round++) {
    for (const [key, handle] of entries) {
      const { elapsed, samples } = await handle.evaluate(state => state.run());
      expected ??= samples;
      assert.deepEqual(samples, expected);
      assert.notDeepEqual(samples[0], samples[1]);
      console.log(round ? 'run ' + round : 'warmup', key, elapsed, 'ms');
    }
    entries.reverse();
  }
  for (const [, handle] of entries) await handle.evaluate(state => state.close());
} finally { await browser.close(); }
