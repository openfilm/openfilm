import { test } from 'node:test';
import assert from 'node:assert/strict';
import { launch } from 'openfilm/browser';
import { COMPOSITE_WGSL, SCALE_WGSL, createCompositor } from './gpu-shader.mjs';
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
  const { actual, queued, posted, specialized } = await page.evaluate(async ({ shader, scaleShader, cases }) => {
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
      // Two alternating overlays on a held video should never trigger a
      // third PNG upload. The next window can replace either index.
      const uploads = { video: 0, png: 0, params: 0 };
      const hooks = [[GPUDevice.prototype, 'importExternalTexture', 'video'],
        [GPUQueue.prototype, 'copyExternalImageToTexture', 'png'], [GPUQueue.prototype, 'writeBuffer', 'params']];
      const restore = hooks.map(([proto, name, kind]) => {
        const method = proto[name];
        proto[name] = function (...args) { uploads[kind]++; return method.apply(this, args); };
        return () => { proto[name] = method; };
      });
      try {
        const overlays = [corners, png()];
        const hold = await globalThis.compositor(4, 2, overlays, shader);
        const seen = [];
        for (let i = 0; i < 8; i++) seen.push([...(await hold(cases.red[0], [videos[0]], i % 2))]);
        if (uploads.video !== 1 || uploads.png !== 2 || uploads.params !== 1)
          throw new Error('unexpected repeated uploads ' + JSON.stringify(uploads));
        if (seen[0].join() === seen[1].join() || seen.some((v, i) => v.join() !== seen[i % 2].join()))
          throw new Error('stale overlay');
        overlays[0] = overlays[1];
        if ([...(await hold(cases.red[0], [videos[0]], 0))].join() !== seen[1].join()) throw new Error('stale window');
      } finally { restore.forEach(fn => fn()); }
      const results = [];
      for (const [key, [layers, index]] of Object.entries(cases)) {
        results.push([key, await draw(layers, videos.slice(0, layers.length), index)]);
      }
      const queued = await (await draw([], [], -1, true)).pixels;
      if (!(queued instanceof Uint8Array)) throw new Error('unexpected queued readback type');
      // Windows pipelines two readbacks. Keep each Blob until both GPU buffers have been reused.
      const bodies = [], specialized = [];
      const fast = await globalThis.compositor(4, 2, [corners, png()], shader, scaleShader);
      for (const [key, [layers, index]] of Object.entries(cases)) {
        const { pixels, scaled } = await fast(layers, videos.slice(0, layers.length), index, true, true);
        if (scaled) specialized.push(key);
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
      // Compile the full shader inside a batch, alternate both staging
      // buffers and keep each snapshot across their reuse. A partial tail
      // must not include pixels from a previous, longer readback.
      const batched = await globalThis.compositor(4, 2, [corners, png()], shader, scaleShader, false, 4);
      const order = ['red', 'inset', 'blue', 'corners', 'overRed', 'green', 'black', 'gray', 'again', 'screen', 'dim'];
      const snapshots = [];
      for (const [i, key] of order.entries()) {
        const [layers, index] = cases[key];
        const last = i === order.length - 1;
        const { pixels } = await batched(layers, videos.slice(0, layers.length), index, true, true, last);
        if (!!pixels !== (last || i % 4 === 3)) throw new Error('wrong readback boundary');
        if (!pixels) continue;
        snapshots.push(pixels);
        if (snapshots.length > 1) await snapshots.at(-2);
      }
      const batch = new Blob(await Promise.all(snapshots));
      const bytes = new Uint8Array(await batch.arrayBuffer());
      const expected = order.flatMap(key => posted[key]);
      if (bytes.length !== expected.length || bytes.some((v, i) => v !== expected[i])) throw new Error('batched NV12 mismatch');
      return { actual: Object.fromEntries(results.map(([key, bytes]) => [key, [...bytes]])), queued: [...queued], posted, specialized };
    } finally { videos.forEach(video => video.close()); }
  }, { shader: COMPOSITE_WGSL, scaleShader: SCALE_WGSL, cases });
  const flat = (y, u, v) => [...Array(8).fill(y), u, v, u, v];
  const center = (y, u, v) => [16, y, y, 16, 16, y, y, 16, u, v, u, v];
  // A single colored pixel in each 2x2 block contributes one quarter of its chroma.
  const corners = [63, 16, 16, 16, 16, 16, 16, 32, 122, 156, 156, 125];
  const clipped = center(63, 115, 184);
  assert.deepEqual(queued, actual.black);
  assert.deepEqual(specialized, ['red', 'overRed', 'dim', 'gray', 'sepia']);
  assert.deepEqual(posted, actual);
  assert.deepEqual(actual, {
    black: flat(16, 128, 128), red: flat(63, 102, 240), green: flat(173, 42, 26), blue: flat(32, 240, 118),
    corners, overRed: flat(118, 72, 133), again: corners,
    contain: clipped, inset: clipped, polygon: clipped, circle: center(53, 118, 172), fade: center(30, 124, 144),
    screen: flat(219, 16, 138), dim: flat(39, 115, 184), gray: flat(63, 128, 128), sepia: flat(93, 118, 134),
  });
});

test('Windows scale kernel matches the compositor through six ordered filters and odd dispatch tails', {
  skip: process.platform !== 'win32', timeout: 60_000,
}, async t => {
  const browser = await launch({ args: ['--disable-dawn-features=use_dxc', '--use-angle=d3d11'] });
  t.after(() => browser.close());
  const page = await browser.newPage();
  await page.route('https://local.invalid/**', r => r.fulfill({ contentType: 'text/html', body: '<html></html>' }));
  await page.goto('https://local.invalid/');
  await page.evaluate('globalThis.compositor = (' + createCompositor.toString() + ');void 0');
  const width = 68, height = 34;
  const layer = (extra = {}, fit = 'contain', input = { width: 136, height: 68 }) => {
    const params = metalParams({ box: [0, 0, width, height], position: [.5, .5], scale: 1, opacity: 1,
      blend: 'normal', filter: 'contrast(1.3) brightness(1.2) saturate(1.1) sepia(0.4) hue-rotate(23deg) brightness(0.6)',
      clip: 'none', mask: 'none', ...extra });
    return { params: pictureUV({ params, fit }, input) };
  };
  const cases = [layer(), layer({ opacity: .9 }), layer({ scale: 1.01 }), layer({ box: [1, 0, width, height] }),
    layer({}, 'cover', { width: 192, height: 68 }), layer({ blend: 'screen' }), layer({}, 'fill')];
  const flags = await page.evaluate(async ({ width, height, cases, shader, scale }) => {
    let fast;
    try { fast = await globalThis.compositor(width, height, [], shader, scale); }
    catch (error) { if (/No hardware WebGPU adapter/.test(error.message)) return null; throw error; }
    const reference = await globalThis.compositor(width, height, [], shader);
    const data = Uint8Array.from({ length: 136 * 68 * 4 }, (_, i) => i % 4 === 3 ? 255 : (i * 53 + (i >> 6)) & 255);
    const frame = new VideoFrame(data, { format: 'RGBA', codedWidth: 136, codedHeight: 68, timestamp: 0 });
    const used = [];
    try {
      for (const layer of cases) {
        const expected = await reference([layer], [frame], -1);
        const { pixels, scaled } = await fast([layer], [frame], -1, true);
        const actual = await pixels;
        if (expected.length !== actual.length || expected.some((n, i) => n !== actual[i])) throw new Error('NV12 mismatch');
        used.push(scaled);
      }
      const rejected = await globalThis.compositor(width, height, [], shader, 'invalid');
      const { pixels, scaled } = await rejected([cases[0]], [frame], -1, true);
      await pixels;
      used.push(scaled);
      return used;
    } finally { frame.close(); }
  }, { width, height, cases, shader: COMPOSITE_WGSL, scale: SCALE_WGSL });
  if (!flags) return t.skip('no GPU');
  assert.deepEqual(flags, [true, false, false, false, true, false, true, false]);
});
