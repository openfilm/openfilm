// A color that moves by keyframes of its numbers, as the film's page draws it: at any moment the picture its grade
// gives with those numbers written in it, on a video, a still and a page; the same moment the same every time; under a
// cutout's hand too; and in an export, on every frame, a camera's footage made what the screen shows first.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { chromium } from 'playwright-core';
import { compile, filterCtf, parseColorTransform, withAdjust, withColor, withCurves } from 'openfilm/color';
import { writeMotion } from './clip-motion.mjs';
import { colorMotion } from './color-motion.mjs';
import { filmHtml } from './film-doc.mjs';
import { serve } from './host.mjs';
import { render } from './render.mjs';

const hasFfmpeg = (() => { try { execFileSync('ffmpeg', ['-version'], { stdio: 'ignore' }); return true; } catch { return false; } })();
const need = { skip: !hasFfmpeg && 'no ffmpeg', timeout: 300_000 };
const W = 320, H = 180;

/** @typedef {import('./clip-motion.mjs').Motion} Motion */
const transform = (/** @type {string} */ name) => fileURLToPath(import.meta.resolve(`openfilm/color/transforms/${name}`));
const make = (/** @type {string[]} */ ...args) => execFileSync('ffmpeg', ['-v', 'error', ...args]);
const written = (/** @type {string} */ style, /** @type {Motion} */ motion) => {
  const w = writeMotion({ id: 'a', style }, motion);
  return { style: w.style, keyframes: /** @type {Record<string, string>} */ (Object.fromEntries(Object.entries(w.keyframes).filter(([, v]) => v))) };
};
/** A picture of flat patches, `colors` in rows of `across`, as a file at `path`. @param {string} path @param {number[][]} colors @param {number} across */
function patchwork(path, colors, across) {
  const px = Buffer.alloc(W * H * 3), w = W / across, h = H / Math.ceil(colors.length / across);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) px.set(colors[Math.floor(x / w) + across * Math.floor(y / h)] ?? [0, 0, 0], (y * W + x) * 3);
  writeFileSync(path, Buffer.concat([Buffer.from(`P6\n${W} ${H}\n255\n`), px]));
}
/* what a camera sees of skin, sky, leaves, cloth and greys: the purest colors a screen has are where a table of 33
   points a side, as the preview has them, is a rough one */
const SEEN = [[115, 82, 68], [194, 150, 130], [98, 122, 157], [87, 108, 67], [133, 128, 177], [103, 189, 170], [214, 126, 44], [80, 91, 166], [193, 90, 99], [94, 60, 108], [157, 188, 64], [224, 163, 46],
  [56, 61, 150], [70, 148, 73], [175, 54, 60], [231, 199, 31], [187, 86, 149], [50, 133, 161], [243, 243, 242], [200, 200, 200], [160, 160, 160], [122, 122, 121], [85, 85, 85], [52, 52, 52]];
const CHAIN = '--of-lut: url(looks/in-rec709.ctf) url(looks/shot-a.ctf) url(looks/out-rec709.ctf)';
const LAYER = withCurves(withAdjust(null, { contrast: 15, saturation: 10 }), { red: [[0, 0], [0.4, 0.45], [1, 1]] });
const FILTER = { mix: [0.9, 0.1, 0, 0.02, 0.05, 0.95, 0, 0, 0, 0.1, 0.9, -0.01], sat: 1.3, all: [0.03, 0.3, 0.62, 0.97] };
const cube = (/** @type {(v: number[]) => number[]} */ f) => { let out = 'LUT_3D_SIZE 9\n'; for (let i = 0; i < 729; i++) out += `${f([i % 9, Math.floor(i / 9) % 9, Math.floor(i / 81)].map((v) => v / 8)).map((v) => v.toFixed(6)).join(' ')}\n`; return out; };

/** Each: what a clip wears, how it moves (one second), and whether a page can be drawn so. */
/** @type {Record<string, { style: string, motion: Motion, page?: boolean }>} */
const CASES = {
  'exposure and temperature over a layer of its own': { style: CHAIN, page: true, motion: { 'color-exposure': [{ t: 0, v: -1.5 }, { t: 1, v: 1, ease: 'linear' }], 'color-temperature': [{ t: 0, v: 60, ease: 'ease-in' }, { t: 0.6, v: -40 }] } },
  'a clip with no grade yet': { style: '', page: true, motion: { 'color-saturation': [{ t: 0, v: -100 }, { t: 1, v: 60 }], 'color-lift': [{ t: 0, v: [1, 1, 1, 1] }, { t: 1, v: [1.15, 1, 0.9, 1.05] }], 'color-curve': [{ t: 0, v: [0, 0, 1, 1] }, { t: 1, v: [0, 0.15, 1, 0.85] }] } },
  'one color turned, and a wheel': { style: CHAIN, motion: { 'color-red-hue': [{ t: 0, v: 0 }, { t: 1, v: 80 }], 'color-blue-saturation': [{ t: 0, v: 0 }, { t: 1, v: -100 }], 'color-wheel-midtones': [{ t: 0, v: [1, 1, 1] }, { t: 1, v: [1.15, 1, 0.9] }] } },
  'a filter coming on': { style: '--of-lut: url(looks/filter-warm-100.ctf)', page: true, motion: { 'color-filter': [{ t: 0, v: 0 }, { t: 1, v: 100 }] } },
  'an imported LUT coming on': { style: '--of-lut: url(looks/luts/turned.cube)', motion: { 'color-lut': [{ t: 0, v: 0 }, { t: 1, v: 100 }] } },
};

test('a color that moves is at every moment the color its numbers say then', need, async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'of-color-moves-'));
  mkdirSync(join(dir, 'looks', 'luts'), { recursive: true });
  for (const name of ['in-rec709.ctf', 'out-rec709.ctf']) copyFileSync(transform(name), join(dir, 'looks', name));
  const texts = /** @type {Record<string, string>} */ ({ 'looks/filter-warm-100.ctf': filterCtf('filter/warm', 'Warm', FILTER, 1), 'looks/luts/turned.cube': cube(([r, g, b]) => [1 - r, g * 0.8, b]), 'looks/shot-a.ctf': LAYER });
  for (const [name, text] of Object.entries(texts)) writeFileSync(join(dir, name), text);
  patchwork(join(dir, 'still.ppm'), SEEN, 6);
  make('-i', join(dir, 'still.ppm'), join(dir, 'still.png'));
  make('-loop', '1', '-t', '1', '-r', '25', '-i', join(dir, 'still.png'), '-vf', 'scale=out_color_matrix=bt709:out_range=tv,format=yuv420p,setparams=range=tv:color_primaries=bt709:color_trc=bt709:colorspace=bt709', '-c:v', 'libx264', '-crf', '4', join(dir, 'video.mp4'));
  writeFileSync(join(dir, 'page.html'), `<!doctype html><meta name="viewport" content="width=${W}, height=${H}"><body style="margin:0;height:${H}px;background:url(still.png)"><script>window.film={width:${W},height:${H},duration:1,frame(){}}</script>`);
  const site = await serve(dir);
  const browser = await chromium.launch({ headless: true });
  t.after(async () => { await browser.close(); await site.close(); rmSync(dir, { recursive: true, force: true }); });
  const page = await browser.newPage({ viewport: { width: W, height: H } });
  /** @type {string[]} */
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (/color could not be read|grade could not/.test(m.text())) errors.push(m.text()); });
  const reader = await browser.newPage();
  const open = async (/** @type {Record<string, unknown>} */ clip, /** @type {Record<string, string>} */ keyframes = {}) => {
    writeFileSync(join(dir, 'film.html'), filmHtml({ stage: { w: W, h: H }, keyframes, tracks: [{ clips: [{ id: 'a', at: 0, time: [0, 1], ...clip }] }] }));
    await page.goto(`${site.url}/film.html`);
    await page.waitForFunction(() => /** @type {any} */ (window).film?.ready);
    await page.evaluate(async () => { await /** @type {any} */ (window).film.ready; });
  };
  const shot = async (/** @type {number} */ s) => {
    await page.evaluate((s) => /** @type {any} */ (window).film.frame(s), s);
    const png = (await page.screenshot()).toString('base64');
    return reader.evaluate(async (s) => {
      const i = new Image(); i.src = `data:image/png;base64,${s}`; await i.decode();
      const g = /** @type {CanvasRenderingContext2D} */ (Object.assign(document.createElement('canvas'), { width: i.width, height: i.height }).getContext('2d'));
      g.drawImage(i, 0, 0);
      return Array.from(g.getImageData(0, 0, i.width, i.height).data);
    }, png);
  };
  /** How far two pictures are apart, a channel: on the whole, and all but one in two hundred of its values at most. */
  const apart = (/** @type {number[]} */ a, /** @type {number[]} */ b) => {
    const d = [];
    for (let k = 0; k < a.length; k++) if (k % 4 < 3) d.push(Math.abs(a[k] - b[k]));
    d.sort((x, y) => x - y);
    return { mean: d.reduce((s, v) => s + v, 0) / d.length, most: d[Math.floor(d.length * 0.995)] };
  };
  const plain = /** @type {Record<string, number[]>} */ ({});
  for (const src of ['video.mp4', 'still.png']) { await open({ src }); plain[src] = await shot(0.4); }

  for (const [name, { style, motion, page: onPage }] of Object.entries(CASES)) {
    const w = written(style, motion);
    const moves = colorMotion({ style: w.style }, w.keyframes, 1);
    assert.ok(moves);
    /** The files its clip goes through with the numbers of second `s` written in them. */
    const at = (/** @type {number} */ s) => {
      const now = moves.at(s), out = [];
      const own = moves.parts.some((p) => p !== 'filter' && p !== 'lut');
      if (style === CHAIN || own) out.push('looks/in-rec709.ctf', { name: 'looks/shot-now.ctf', text: withColor(style === CHAIN ? LAYER : null, now) }, 'looks/out-rec709.ctf');
      if (now.filter) out.push({ name: 'looks/filter-now-50.ctf', text: filterCtf('filter/now', 'Now', FILTER, now.filter[0] / 100) });
      if (now.lut) out.push({ name: 'looks/luts/now.cube', text: cube(([r, g, b]) => [r + (1 - 2 * r) * now.lut[0] / 100, g * (1 - 0.2 * now.lut[0] / 100), b]) });
      return out;
    };
    for (const src of ['video.mp4', 'still.png', ...(onPage ? ['page.html'] : [])]) {
      await open({ src, ...(w.style ? { style: w.style } : {}) }, w.keyframes);
      /* forward, back, and forward again: a moment is itself however it is come to */
      const times = [0, 0.24, 0.52, 0.96, 0.52, 0.24], seen = [];
      for (const s of times) seen.push(await shot(s));
      assert.deepEqual(apart(seen[4], seen[2]), { mean: 0, most: 0 }, `${name}, ${src}: the same moment the same`);
      assert.deepEqual(apart(seen[5], seen[1]), { mean: 0, most: 0 }, `${name}, ${src}: the same moment the same`);
      assert.ok(apart(seen[0], seen[3]).mean > 4, `${name}, ${src}: it moves`);
      for (const [i, s] of times.slice(0, 4).entries()) {
        const files = at(s);
        let want;
        if (src === 'video.mp4') {
          /* each of its own pixels through the grade itself */
          const run = compile(files.flatMap((f) => { const [n, text] = typeof f === 'string' ? [f, readFileSync(transform(/** @type {string} */ (f.split('/').pop())), 'utf8')] : [f.name, f.text]; return parseColorTransform(text, n); }));
          const out = [0, 0, 0], raw = plain[src];
          want = raw.slice();
          for (let k = 0; k < raw.length; k += 4) { run(raw[k] / 255, raw[k + 1] / 255, raw[k + 2] / 255, out); for (let c = 0; c < 3; c++) want[k + c] = Math.round(255 * Math.min(1, Math.max(0, out[c]))); }
        } else {
          /* the same clip with that grade written, standing still */
          for (const f of files) if (typeof f !== 'string') writeFileSync(join(dir, f.name), f.text);
          await open({ src, style: `--of-lut: ${files.map((f) => `url(${typeof f === 'string' ? f : f.name})`).join(' ')}` });
          want = await shot(s);
        }
        const d = apart(seen[i], want);
        /* (a picture that stands is drawn by the page's own filter, whose steps round down) */
        assert.ok(d.mean < 1.8 && d.most <= 6, `${name}, ${src} at ${s}s: ${JSON.stringify(d)}`);
      }
    }
  }
  assert.deepEqual(errors, []);
});

test('an export has the color of every frame\'s moment, a camera\'s footage developed first', need, async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'of-color-export-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  mkdirSync(join(dir, 'looks'));
  for (const name of ['in-sony-slog3.ctf', 'out-rec709.ctf']) copyFileSync(transform(name), join(dir, 'looks', name));
  const layer = withAdjust(null, { saturation: 20 });
  writeFileSync(join(dir, 'looks', 'shot-a.ctf'), layer);
  /* flat patches of a log picture: what an encoder takes away of them is little */
  const patches = [[90, 90, 90], [110, 95, 85], [130, 130, 130], [120, 140, 110], [150, 120, 125], [100, 110, 150], [170, 168, 166], [70, 72, 75]];
  patchwork(join(dir, 'log.ppm'), patches, 4);
  make('-loop', '1', '-t', '1', '-r', '25', '-i', join(dir, 'log.ppm'), '-vf', 'scale=out_color_matrix=bt709:out_range=tv,format=yuv420p10le,setparams=range=tv:color_primaries=bt709:color_trc=bt709:colorspace=bt709', '-c:v', 'libx264', '-crf', '4', join(dir, 'log.mp4'));
  const w = written('--of-lut: url(looks/in-sony-slog3.ctf) url(looks/shot-a.ctf) url(looks/out-rec709.ctf)', { 'color-exposure': [{ t: 0, v: -1 }, { t: 0.96, v: 1 }] });
  writeFileSync(join(dir, 'film.html'), filmHtml({ stage: { w: W, h: H }, keyframes: w.keyframes, tracks: [{ clips: [{ id: 'a', src: 'log.mp4', at: 0, time: [0, 1], style: w.style }] }] }));
  const out = join(dir, 'out.mp4');
  await render([dir], { out, fps: 25, workers: 1, onProgress() {} });
  const raw = execFileSync('ffmpeg', ['-v', 'error', '-i', out, '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'], { maxBuffer: 1 << 28 });
  assert.equal(raw.length, 25 * W * H * 3);
  const ctf = (/** @type {string} */ name) => parseColorTransform(readFileSync(transform(name), 'utf8'), name);
  for (const f of [0, 7, 13, 24]) {
    const run = compile([...ctf('in-sony-slog3.ctf'), ...parseColorTransform(withColor(layer, { exposure: [-1 + 2 * (f / 25) / 0.96] }), 'shot-a.ctf'), ...ctf('out-rec709.ctf')]);
    for (const [i, [r, g, b]] of patches.entries()) {
      const want = [0, 0, 0], at = ((45 + 90 * Math.floor(i / 4)) * W + 40 + 80 * (i % 4)) * 3 + f * W * H * 3;
      run(r / 255, g / 255, b / 255, want);
      for (let c = 0; c < 3; c++) assert.ok(Math.abs(raw[at + c] - 255 * Math.min(1, Math.max(0, want[c]))) < 5, `frame ${f}, patch ${i}: ${[...raw.subarray(at, at + 3)]} for ${want.map((v) => Math.round(v * 255))}`);
    }
  }
});

test('one timed color layer crosses a video cut and ends on the same preview and export frame', need, async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'of-timed-grade-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  for (const [id, gray] of [['a', '555555'], ['b', '777777']]) {
    make('-f', 'lavfi', '-i', `color=0x${gray}:s=${W}x${H}:r=4:d=4`, '-c:v', 'libx264', '-threads', '1', join(dir, `${id}.mp4`));
  }
  const film = { stage: { w: W, h: H }, tracks: [{ clips: ['a', 'b'].map((id, i) => ({ id, src: `${id}.mp4`, at: i * 4, time: [0, 4] })) }] };
  const layer = { id: 'day', startMs: 0, endMs: 8000, steps: [
    { id: 'one', key: 'exposure', value: 1, origin: 'user' },
    { id: 'two', key: 'contrast', value: 25, origin: 'user' },
    { id: 'three', key: 'temperature', value: 60, origin: 'agent' },
  ] };
  const file = join(dir, 'film.html');
  writeFileSync(file, filmHtml(film));
  const site = await serve(dir);
  t.after(() => site.close());
  const browser = await chromium.launch({ headless: true });
  /** @type {number[][]} */
  const preview = [];
  try {
    const page = await browser.newPage({ viewport: { width: W, height: H } });
    await page.goto(`${site.url}/film.html`);
    await page.waitForFunction(() => /** @type {any} */ (window).film?.ready);
    await page.evaluate(() => /** @type {any} */ (window).film.ready);
    const pixel = async (/** @type {number} */ s) => {
      await page.evaluate((s) => /** @type {any} */ (window).film.frame(s), s);
      const png = await page.screenshot({ clip: { x: 150, y: 80, width: 8, height: 8 } });
      return [...execFileSync('ffmpeg', ['-v', 'error', '-i', '-', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'], { input: png }).subarray(0, 3)];
    };
    const update = async (/** @type {typeof layer} */ next) => {
      assert.equal(await page.evaluate((value) => /** @type {any} */ (window).__filmEditor.update(value), { ...film, colorLayers: [next] }), true);
    };
    const rawA = await pixel(3.5), rawB = await pixel(4);
    assert.ok(rawB[0] > rawA[0] + 20);
    await update(layer);
    const litA = await pixel(3.5), litB = await pixel(4);
    for (const [lit, raw] of [[litA, rawA], [litB, rawB]]) {
      assert.ok(lit[0] > raw[0] + 15 && lit[0] > lit[2] + 5, `expected a brighter, warmer picture: ${raw} -> ${lit}`);
    }
    const trimmed = { ...layer, startMs: 1000, endMs: 7000 };
    await update(trimmed);
    for (const [s, expected] of /** @type {[number, number[]][]} */ ([[7, rawB], [1, litA], [0.5, rawA], [6.5, litB], [4, litB], [3.5, litA]])) assert.deepEqual(await pixel(s), expected);
    for (let frame = 0; frame < 16; frame++) preview.push(await pixel(frame / 2));
    await update({ ...layer, steps: layer.steps.map((step) => ({ ...step, enabled: false })) });
    assert.deepEqual(await pixel(4), rawB);
    // A film can already have its own filter. It must survive both endpoints of a new layer.
    await page.evaluate(() => { document.body.style.filter = 'brightness(0.8)'; });
    const dark = await pixel(7);
    assert.ok(dark[0] < rawB[0] - 15);
    await update(trimmed);
    const combined = await pixel(4);
    assert.ok(combined[0] < litB[0] - 15 && combined[0] > dark[0] + 15, `existing filter lost: ${dark} -> ${combined} vs ${litB}`);
    t.diagnostic(`existing brightness RGB: ${dark} -> ${combined} -> ${await pixel(7)}`);
    assert.deepEqual(await pixel(7), dark);
    assert.equal(await page.evaluate(() => document.body.style.filter), 'brightness(0.8)');
    writeFileSync(file, filmHtml({ ...film, colorLayers: [trimmed] }));
    t.diagnostic(`preview RGB: ${rawA} -> ${litA}, ${rawB} -> ${litB}`);
  } finally { await browser.close(); }
  const out = join(dir, 'out.mp4');
  await render([dir], { out, fps: 2, workers: 1, onProgress() {} });
  const raw = make('-i', out, '-vf', 'crop=8:8:150:80', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-');
  assert.equal(raw.length, 16 * 8 * 8 * 3);
  const rgb = Array.from({ length: 16 }, (_, i) => [...raw.subarray(i * 192, i * 192 + 3)]);
  t.diagnostic(`export RGB: ${rgb.map((v) => v.join('/')).join(' ')}`);
  for (const [f, [r, , b]] of rgb.entries()) {
    const inside = f >= 2 && f < 14;
    assert.equal(r - b > 5, inside, `frame ${f} warmth: ${rgb[f]}`);
    assert.equal(r > (f < 8 ? 85 : 119) + 15, inside, `frame ${f} light: ${rgb[f]}`);
    assert.ok(rgb[f].every((v, i) => Math.abs(v - preview[f][i]) <= 5), `frame ${f}: ${rgb[f]} vs preview ${preview[f]}`);
  }
  if (process.env.OPENFILM_COLOR_SCREENSHOTS) copyFileSync(out, join(process.env.OPENFILM_COLOR_SCREENSHOTS, 'two-shots.mp4'));
});

test('a finish, and an effect, that begins at nothing is on every frame of an export', need, async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'of-finish-export-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  make('-f', 'lavfi', '-i', `color=white:s=${W}x${H}:r=25:d=1`, '-c:v', 'libx264', '-pix_fmt', 'yuv420p', join(dir, 'white.mp4'));
  const w = written('', { 'of-vignette': [{ t: 0, v: 0 }, { t: 0.96, v: 1 }] });
  const dim = { dim: '0% { --fx-brightness: 100% } 100% { --fx-brightness: 0% }' };
  writeFileSync(join(dir, 'film.html'), filmHtml({ stage: { w: W, h: H }, keyframes: { ...w.keyframes, ...dim }, tracks: [{ clips: [
    { id: 'a', src: 'white.mp4', at: 0, time: [0, 1], style: w.style },
    { id: 'b', src: 'white.mp4', at: 1, time: [0, 1], style: 'filter: brightness(var(--fx-brightness, 100%)); animation: dim 0.96s linear both' },
  ] }] }));
  const out = join(dir, 'out.mp4');
  await render([dir], { out, fps: 25, workers: 1, onProgress() {} });
  const raw = execFileSync('ffmpeg', ['-v', 'error', '-i', out, '-f', 'rawvideo', '-pix_fmt', 'gray', '-'], { maxBuffer: 1 << 28 });
  assert.equal(raw.length, 50 * W * H);
  for (const [what, from] of [['the corner darkens', 0], ['the picture goes dark', 25]]) {
    const corner = [0, 6, 12, 18, 24].map((f) => raw[(from + f) * W * H + 4 * W + 4]);
    assert.ok(corner[0] > 250 && corner.every((v, i) => !i || v < corner[i - 1] - 8), `${what}: ${corner}`);
  }
});
