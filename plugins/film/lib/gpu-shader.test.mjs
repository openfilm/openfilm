import { test } from 'node:test';
import assert from 'node:assert/strict';
import { launch } from 'openfilm/browser';
import { COMPOSITE_WGSL, createCompositor } from './gpu-shader.mjs';
import { metalParams } from './metal.mjs';
import { pictureUV } from './windows-pictures.mjs';

test('NV12 packing rejects incomplete 4x2 blocks before requesting a GPU', async () => {
  for (const [w, h] of [[0, 2], [2, 2], [6, 4], [4, 3], [4, 0]]) {
    await assert.rejects(createCompositor(w, h, [], COMPOSITE_WGSL), /NV12/);
  }
});

test('Windows WebGPU composites the actual layer layout to tight BT.709 NV12', {
  skip: process.platform !== 'win32', timeout: 60_000,
}, async t => {
  const browser = await launch({ args: ['--disable-dawn-features=use_dxc', '--use-angle=d3d11'] });
  t.after(() => browser.close());
  const page = await browser.newPage();
  await page.route('https://local.invalid/**', r => r.fulfill({ contentType: 'text/html', body: '<html></html>' }));
  await page.goto('https://local.invalid/');
  const hardware = await page.evaluate(async () => {
    const adapter = await navigator.gpu?.requestAdapter();
    return !!adapter && !adapter.info?.isFallbackAdapter;
  });
  if (!hardware) return t.skip('no hardware WebGPU adapter');
  await page.evaluate('globalThis.compositor = (' + createCompositor.toString() + ');void 0');
  const layer = (options = {}, fit = 'fill') => {
    const params = metalParams({ box: [0, 0, 4, 2], position: [.5, .5], scale: 1, opacity: 1,
      blend: 'normal', filter: 'none', clip: 'none', mask: 'none', ...options });
    return { params: pictureUV({ params, fit }, { width: 2, height: 2 }) };
  };
  const plain = layer();
  const cases = {
    black: [[], -1], red: [[plain], -1], green: [[plain, plain], -1], blue: [[plain, plain, plain], -1],
    corners: [[], 0], overRed: [[plain], 1], again: [[], 0],
    contain: [[layer({}, 'contain')], -1],
    inset: [[layer({ clip: 'inset(0px 1px)' })], -1],
    polygon: [[layer({ clip: 'polygon(1px 0px, 3px 0px, 3px 2px, 1px 2px)' })], -1],
    circle: [[layer({ clip: 'circle(1px at 2px 1px)' })], -1],
    fade: [[layer({ mask: 'radial-gradient(1px 1px at 2px 1px, rgb(0, 0, 0) 0%, rgba(0, 0, 0, 0) 100%)' })], -1],
    screen: [[plain, layer({ blend: 'screen' })], -1],
    dim: [[layer({ filter: 'brightness(2) brightness(0.5)' })], -1],
    gray: [[layer({ filter: 'saturate(0)' })], -1],
    sepia: [[layer({ filter: 'sepia(1)' })], -1],
  };
  const { actual, queued, posted } = await page.evaluate(async ({ shader, cases }) => {
    const canvas = document.createElement('canvas');
    canvas.width = 4;
    canvas.height = 2;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = 'red';
    ctx.fillRect(0, 0, 1, 1);
    ctx.fillStyle = 'blue';
    ctx.fillRect(3, 1, 1, 1);
    const png = () => canvas.toDataURL().split(',')[1];
    const corners = png();
    ctx.putImageData(new ImageData(new Uint8ClampedArray(Array(8).fill([0, 255, 0, 128]).flat()), 4, 2), 0, 0);
    const draw = await globalThis.compositor(4, 2, [corners, png()], shader);
    const videos = [[255, 0, 0], [0, 255, 0], [0, 0, 255]].map(rgb =>
      new VideoFrame(new Uint8Array(Array(4).fill([...rgb, 255]).flat()), {
        format: 'RGBA', codedWidth: 2, codedHeight: 2, timestamp: 0,
        colorSpace: { primaries: 'bt709', transfer: 'iec61966-2-1', matrix: 'rgb', fullRange: true },
      }));
    try {
      const results = [];
      for (const [key, [layers, index]] of Object.entries(cases)) {
        results.push([key, await draw(layers, videos.slice(0, layers.length), index)]);
      }
      const queued = await (await draw([], [], -1, true)).pixels;
      if (!(queued instanceof Uint8Array)) throw new Error('unexpected queued readback type');
      // Windows pipelines two readbacks. Keep each Blob until both GPU buffers have been reused.
      const bodies = [];
      for (const [key, [layers, index]] of Object.entries(cases)) {
        const { pixels } = await draw(layers, videos.slice(0, layers.length), index, true, true);
        bodies.push([key, pixels]);
        if (bodies.length > 1) await bodies.at(-2)[1];
      }
      const posted = {};
      for (const [key, pending] of bodies) {
        const body = await pending;
        if (!(body instanceof Blob)) throw new Error('expected a mapped readback snapshot');
        const request = new Request(location.href, { method: 'POST', body });
        posted[key] = [...new Uint8Array(await request.arrayBuffer())];
      }
      return { actual: Object.fromEntries(results.map(([key, bytes]) => [key, [...bytes]])), queued: [...queued], posted };
    } finally { videos.forEach(video => video.close()); }
  }, { shader: COMPOSITE_WGSL, cases });
  const flat = (y, u, v) => [...Array(8).fill(y), u, v, u, v];
  const center = (y, u, v) => [16, y, y, 16, 16, y, y, 16, u, v, u, v];
  // A single colored pixel in each 2x2 block contributes one quarter of its chroma.
  const corners = [63, 16, 16, 16, 16, 16, 16, 32, 122, 156, 156, 125];
  const clipped = center(63, 115, 184);
  assert.deepEqual(queued, actual.black);
  assert.deepEqual(posted, actual);
  assert.deepEqual(actual, {
    black: flat(16, 128, 128), red: flat(63, 102, 240), green: flat(173, 42, 26), blue: flat(32, 240, 118),
    corners, overRed: flat(118, 72, 133), again: corners,
    contain: clipped, inset: clipped, polygon: clipped, circle: center(53, 118, 172), fade: center(30, 124, 144),
    screen: flat(219, 16, 138), dim: flat(39, 115, 184), gray: flat(63, 128, 128), sepia: flat(93, 118, 134),
  });
});
