// A mask that moves by keyframes of its numbers, as the film's page draws it: at any moment the very picture a mask
// that stands still at those numbers gives, whatever its shape, on a video and on a still, its stroke and the faded
// edges with it; the same moment the same every time; and in an export, on every frame.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright-core';
import { maskCss } from './clip-mask.mjs';
import { valueAt, writeMotion } from './clip-motion.mjs';
import { filmHtml } from './film-doc.mjs';
import { serve } from './host.mjs';
import { render } from './render.mjs';

const hasFfmpeg = (() => { try { execFileSync('ffmpeg', ['-version'], { stdio: 'ignore' }); return true; } catch { return false; } })();
const need = { skip: !hasFfmpeg && 'no ffmpeg', timeout: 180_000 };
const W = 320, H = 180;

/** @typedef {import('./clip-mask.mjs').Mask} Mask */
/** @type {Mask} */
const HALF = { shape: 'rect', x: 50, y: 50, w: 40, h: 60, rotate: 0, feather: 0, radius: 0, invert: false };
const css = (/** @type {Record<string, string | null | undefined>} */ set) => Object.entries(set).filter(([, v]) => v).map(([k, v]) => `${k}: ${v}`).join('; ');

/** Each: a mask, what of it moves (seconds of the clip → its value), a stroke, and what else its clip wears. */
/** @type {Record<string, { mask: Mask, moves: Partial<Record<keyof Mask, [number, number][]>>, stroke?: import('./clip-mask.mjs').MaskStroke, more?: Record<string, string> }>} */
const CASES = {
  'a line turning as it goes down': { mask: { ...HALF, shape: 'linear', w: 0, h: 0 }, moves: { y: [[0, 20], [1, 80]], rotate: [[0, 0], [1, 60]], feather: [[0, 0], [1, 30]] } },
  'a band opening': { mask: { ...HALF, shape: 'mirror', w: 0, h: 10, rotate: 20 }, moves: { h: [[0, 4], [1, 90]] } },
  'an ellipse crossing': { mask: { ...HALF, shape: 'ellipse', feather: 10 }, moves: { x: [[0, 10], [1, 90]], w: [[0, 20], [1, 60]] } },
  'a rectangle all of it moving': { mask: { ...HALF, feather: 8 }, moves: { x: [[0, 30], [1, 70]], y: [[0, 40], [1, 60]], w: [[0, 20], [1, 50]], h: [[0, 80], [1, 30]], rotate: [[0, 0], [1, 45]] } },
  'round corners, soft, inverted': { mask: { ...HALF, radius: 10, feather: 6, invert: true }, moves: { x: [[0, 30], [1, 70]], radius: [[0, 2], [1, 30]] } },
  'a star turning': { mask: { ...HALF, shape: 'star', w: 40, h: 71 }, moves: { rotate: [[0, 0], [1, 180]], x: [[0, 30], [1, 70]] } },
  'a heart growing with its stroke': { mask: { ...HALF, shape: 'heart', w: 20, h: 36 }, moves: { w: [[0, 20], [1, 50]], h: [[0, 36], [1, 89]] }, stroke: { width: 5, color: '#ffffff', position: 'center' } },
  'an ellipse under faded edges, blurred': { mask: { ...HALF, shape: 'ellipse', w: 80, h: 90 }, moves: { x: [[0, 30], [1, 70]] }, more: { 'mask-image': 'linear-gradient(to right, transparent, #000 20%)', filter: 'blur(1px)' } },
};
const BOX = { x: 20, y: 10, w: 280, h: 160 };

test('a mask that moves is at every moment the mask that stands there', need, async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'of-mask-motion-'));
  const make = (/** @type {string[]} */ ...args) => execFileSync('ffmpeg', ['-v', 'error', ...args]);
  make('-f', 'lavfi', '-i', `testsrc2=s=${W}x${H}:r=25:d=1`, '-frames:v', '1', join(dir, 'still.png'));
  make('-loop', '1', '-t', '1', '-r', '25', '-i', join(dir, 'still.png'), '-c:v', 'libx264', '-crf', '4', '-pix_fmt', 'yuv420p', join(dir, 'video.mp4'));
  const site = await serve(dir);
  const browser = await chromium.launch({ headless: true });
  t.after(async () => { await browser.close(); await site.close(); rmSync(dir, { recursive: true, force: true }); });
  const page = await browser.newPage({ viewport: { width: W, height: H } });
  /** @type {string[]} */
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  const reader = await browser.newPage();
  const open = async (/** @type {Record<string, unknown>} */ clip, /** @type {Record<string, string>} */ keyframes = {}) => {
    writeFileSync(join(dir, 'film.html'), filmHtml({ stage: { w: W, h: H }, keyframes, tracks: [{ clips: [{ id: 'a', at: 0, time: [0, 1], box: BOX, ...clip }] }] }));
    await page.goto(`${site.url}/film.html`);
    await page.waitForFunction(() => /** @type {any} */ (window).film?.ready);
    await page.evaluate(async () => { await /** @type {any} */ (window).film.ready; });
  };
  const shot = async (/** @type {number} */ s) => {
    await page.evaluate((s) => /** @type {any} */ (window).film.frame(s), s);
    return (await page.screenshot()).toString('base64');
  };
  /** The largest difference of a channel between two pictures, and the share of pixels that differ by more than 2. */
  const apart = (/** @type {string} */ a, /** @type {string} */ b) => reader.evaluate(async ([a, b]) => {
    const read = async (/** @type {string} */ s) => {
      const i = new Image(); i.src = `data:image/png;base64,${s}`; await i.decode();
      const g = /** @type {CanvasRenderingContext2D} */ (Object.assign(document.createElement('canvas'), { width: i.width, height: i.height }).getContext('2d'));
      g.drawImage(i, 0, 0);
      return g.getImageData(0, 0, i.width, i.height).data;
    };
    const p = await read(a), q = await read(b);
    let most = 0, far = 0, lit = 0;
    for (let k = 0; k < p.length; k += 4) {
      const d = Math.max(Math.abs(p[k] - q[k]), Math.abs(p[k + 1] - q[k + 1]), Math.abs(p[k + 2] - q[k + 2]));
      most = Math.max(most, d);
      if (d > 2) far += 1;
      if (p[k] + p[k + 1] + p[k + 2] > 30) lit += 1;
    }
    return { most, far: far / (p.length / 4), lit: lit / (p.length / 4) };
  }, [a, b]);

  for (const [name, { mask, moves, stroke, more = {} }] of Object.entries(CASES)) {
    const read = (/** @type {string} */ prop) => more[prop];
    const look = (/** @type {Mask} */ m) => css({ ...more, ...maskCss(read, m, BOX, stroke) });
    const motion = Object.fromEntries(Object.entries(moves).map(([k, keys]) => [`mask-${k}`, keys.map(([t, v], i) => ({ t, v, ...(i === 0 && k === 'x' ? { ease: 'ease-out' } : {}) }))]));
    const written = writeMotion({ id: 'a', style: look(mask) }, motion);
    const keyframes = /** @type {Record<string, string>} */ (Object.fromEntries(Object.entries(written.keyframes).filter(([, v]) => v)));
    const at = (/** @type {number} */ s) => /** @type {Mask} */ ({ ...mask, ...Object.fromEntries(Object.keys(moves).map((k) => [k, valueAt(/** @type {any} */ (`mask-${k}`), /** @type {any} */ (motion)[`mask-${k}`], s)])) });
    for (const src of name.startsWith('a rect') || name.startsWith('a heart') ? ['video.mp4', 'still.png'] : ['still.png']) {
      await open({ src, style: written.style }, keyframes);
      /* forward, back, and forward again: a moment is itself however it is come to */
      const times = [0, 0.24, 0.52, 0.96, 0.52, 0.24];
      const moving = [];
      for (const s of times) moving.push(await shot(s));
      assert.equal(moving[4], moving[2], `${name}, ${src}: the same moment the same`);
      assert.equal(moving[5], moving[1], `${name}, ${src}: the same moment the same`);
      assert.ok((await apart(moving[0], moving[3])).far > 0.02, `${name}, ${src}: it moves`);
      for (const [i, s] of times.slice(0, 4).entries()) {
        await open({ src, style: look(at(s)) });
        const d = await apart(moving[i], await shot(s));
        assert.ok(d.lit > 0.01 && d.far < 0.002, `${name}, ${src} at ${s}s: ${JSON.stringify(d)}`);
      }
    }
  }
  assert.deepEqual(errors, []);
});

test('an export has the mask where it is on every frame', need, async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'of-mask-export-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', `color=white:s=${W}x${H}:r=25:d=2`, '-c:v', 'libx264', '-pix_fmt', 'yuv420p', join(dir, 'white.mp4')]);
  const box = { w: W, h: H };
  /* a rectangle with round corners (its layer is an image, not a gradient) crossing from left to right and back */
  const style = css(maskCss(() => undefined, { ...HALF, w: 20, h: 40, radius: 6 }, box));
  const written = writeMotion({ id: 'a', style }, { 'mask-x': [{ t: 0, v: 20 }, { t: 1, v: 80 }, { t: 2, v: 20 }] });
  const keyframes = /** @type {Record<string, string>} */ (Object.fromEntries(Object.entries(written.keyframes).filter(([, v]) => v)));
  writeFileSync(join(dir, 'film.html'), filmHtml({ stage: box, keyframes, tracks: [{ clips: [{ id: 'a', src: 'white.mp4', at: 0, time: [0, 2], style: written.style }] }] }));
  const out = join(dir, 'out.mp4');
  await render([dir], { out, fps: 25, workers: 1, onProgress() {} });
  const raw = execFileSync('ffmpeg', ['-v', 'error', '-i', out, '-f', 'rawvideo', '-pix_fmt', 'gray', '-'], { maxBuffer: 1 << 28 });
  const frames = raw.length / (W * H);
  assert.equal(frames, 50);
  for (let f = 0; f < frames; f++) {
    let sum = 0, at = 0;
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const v = raw[f * W * H + y * W + x] > 128 ? 1 : 0; sum += v; at += v * (x + 0.5); }
    const s = f / 25, want = (s <= 1 ? 20 + 60 * s : 80 - 60 * (s - 1)) / 100 * W;
    assert.ok(Math.abs(sum / (W * H) - 0.08) < 0.004, `frame ${f}: ${sum / (W * H)} of the picture shows`);
    assert.ok(Math.abs(at / sum - want) < 1, `frame ${f}: at ${at / sum}, not ${want}`);
  }
});
