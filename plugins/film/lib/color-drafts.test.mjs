// A color as the hand that changes it goes: an editor asks for one after another faster than any is baked, and the picture
// is drawn through one after another all the while, not when the hand rests; then through the last, exactly; and what was
// written meanwhile never takes the place of what the hand has gone on to. With it, what an editor's scopes read
// (stage.scope): the picture as it is on screen, small.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import { compile, parseColorTransform, withAdjust } from 'openfilm/color';
import { filmHtml } from './film-doc.mjs';
import { serve } from './host.mjs';

const hasFfmpeg = (() => { try { execFileSync('ffmpeg', ['-version'], { stdio: 'ignore' }); return true; } catch { return false; } })();
const W = 320, H = 180;
const transform = (/** @type {string} */ name) => fileURLToPath(import.meta.resolve(`openfilm/color/transforms/${name}`));
const make = (/** @type {string[]} */ ...args) => execFileSync('ffmpeg', ['-v', 'error', ...args]);
/* four rows, the same all the way across: skin, sky, a leaf, a grey */
const ROWS = [[194, 150, 130], [98, 122, 157], [87, 128, 67], [122, 122, 121]];
const layer = (/** @type {number} */ exposure) => withAdjust(null, { exposure, contrast: 10 });
const VIDEO = ['looks/in-rec709.ctf', 'looks/shot-a.ctf', 'looks/out-rec709.ctf'];
/* a table that mixes the channels in its grade: a still that has one is drawn through a cube of it all, not a filter */
const STILL = ['looks/shot-a.ctf', 'looks/luts/mixed.cube'];
const wearing = (/** @type {string[]} */ files) => `--of-lut: ${files.map((f) => `url(${f})`).join(' ')}`;
const close = (/** @type {number[]} */ a, /** @type {number[]} */ b, by = 4) => a.every((v, i) => Math.abs(v - b[i]) <= by);
/** What the video's grade with this much light makes of a color. @param {number[]} rgb @param {number} exposure */
function graded(rgb, exposure) {
  const out = [0, 0, 0];
  compile(VIDEO.flatMap((f) => parseColorTransform(f.includes('shot') ? layer(exposure) : readFileSync(transform(f.slice(6)), 'utf8'), f)))(rgb[0] / 255, rgb[1] / 255, rgb[2] / 255, out);
  return out.map((v) => Math.round(255 * Math.min(1, Math.max(0, v))));
}

test('a color dragged is on the picture all the while, then exactly; its scopes read what is there', { skip: !hasFfmpeg && 'no ffmpeg', timeout: 120_000 }, async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'of-color-drafts-'));
  mkdirSync(join(dir, 'looks/luts'), { recursive: true });
  for (const name of ['in-rec709.ctf', 'out-rec709.ctf']) copyFileSync(transform(name), join(dir, 'looks', name));
  writeFileSync(join(dir, 'looks/shot-a.ctf'), layer(0));
  writeFileSync(join(dir, 'looks/luts/mixed.cube'), `LUT_3D_SIZE 2\n${[0, 1].flatMap((b) => [0, 1].flatMap((g) => [0, 1].map((r) => `${0.8 * r + 0.2 * g * b} ${g} ${b}`))).join('\n')}\n`);
  const px = Buffer.alloc(W * H * 3);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) px.set(ROWS[Math.floor((4 * y) / H)], (y * W + x) * 3);
  writeFileSync(join(dir, 'still.ppm'), Buffer.concat([Buffer.from(`P6\n${W} ${H}\n255\n`), px]));
  make('-i', join(dir, 'still.ppm'), join(dir, 'still.png'));
  make('-loop', '1', '-t', '1', '-r', '25', '-i', join(dir, 'still.png'), '-vf', 'scale=out_color_matrix=bt709:out_range=tv,format=yuv420p,setparams=range=tv:color_primaries=bt709:color_trc=bt709:colorspace=bt709', '-c:v', 'libx264', '-crf', '4', join(dir, 'video.mp4'));
  const site = await serve(dir), browser = await chromium.launch({ headless: true });
  t.after(async () => { await browser.close(); await site.close(); rmSync(dir, { recursive: true, force: true }); });
  const page = await browser.newPage({ viewport: { width: W, height: H } });
  /** @type {string[]} */
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));

  const open = async (/** @type {string} */ src, /** @type {string} */ style) => {
    writeFileSync(join(dir, 'looks/shot-a.ctf'), layer(0));
    writeFileSync(join(dir, 'film.html'), filmHtml({ stage: { w: W, h: H }, tracks: [{ clips: [{ id: 'a', at: 0, time: [0, 1], src, style }] }] }));
    await page.goto(`${site.url}/film.html`);
    await page.waitForFunction(() => /** @type {any} */ (window).film?.ready, null, { timeout: 15_000 });
    await page.evaluate(async () => {
      const w = /** @type {any} */ (window);
      await w.film.ready;
      await w.film.frame(0.4);
      /* as Studio's bridge draws a page again, and each time the graded picture is */
      let asked = 0;
      w.__filmEditor.redraw = () => { asked ||= requestAnimationFrame(() => { asked = 0; void w.__filmEditor.watch(0.4); }); };
      w.draws = [];
      const own = CanvasRenderingContext2D.prototype.drawImage;
      CanvasRenderingContext2D.prototype.drawImage = function (/** @type {any[]} */ ...a) { if (this.canvas.hasAttribute('data-film-lut')) w.draws.push(performance.now()); return /** @type {any} */ (own).apply(this, a); };
      await w.__filmEditor.watch(0.4);
    });
  };
  /** The colors of the four rows as the scopes read them. */
  const scope = () => page.evaluate(async () => {
    const said = await /** @type {any} */ (window).__filmEditor.stage.scope('a');
    if (!said?.data) return { rows: [], ...said };
    const { w, h, data, seen } = said;
    return { w, h, seen, rows: [0, 1, 2, 3].map((i) => { const p = 4 * (Math.round((i + 0.5) * h / 4) * w + (w >> 1)); return [...data.slice(p, p + 3)]; }) };
  });
  const until = async (/** @type {() => Promise<unknown>} */ is, /** @type {string} */ why) => {
    for (const end = Date.now() + 15_000; Date.now() < end; await page.waitForTimeout(50)) if (await is()) return;
    assert.fail(`${why}: ${JSON.stringify((await scope()).rows)}`);
  };
  /** Asked again every 4 ms for a second, a little more light each time: how often the picture was drawn meanwhile. */
  const drag = (/** @type {string[]} */ files, /** @type {number} */ from, /** @type {number} */ to) => {
    const texts = Array.from({ length: 250 }, (_, i) => layer(from + ((to - from) * i) / 249));
    return page.evaluate(async ({ files, texts }) => {
      const w = /** @type {any} */ (window), at = performance.now();
      for (let i = 0; i < texts.length; i++) {
        w.__filmEditor.stage.grade('a', { files, texts: { 'looks/shot-a.ctf': texts[i] } });
        while (performance.now() - at < 4 * (i + 1)) await new Promise((r) => setTimeout(r, 1));
      }
      const end = performance.now();
      return w.draws.filter((/** @type {number} */ d) => d > at && d <= end).length;
    }, { files, texts });
  };

  await t.test('a video', async () => {
    await open('video.mp4', '');
    /* what this browser makes of the file: a video's colors are a little off the picture's */
    const plain = (await scope()).rows;
    assert.ok(ROWS.every((rgb, i) => close(plain[i], rgb, 6)), `the video as it is: ${JSON.stringify(plain)}`);
    const shows = (/** @type {number} */ exposure) => async () => { const { rows } = await scope(); return rows.length && plain.every((/** @type {number[]} */ rgb, /** @type {number} */ i) => close(rows[i], graded(rgb, exposure))); };
    const drawn = await drag(VIDEO, -1, 1);
    t.diagnostic(`a video: ${drawn} pictures in a second of dragging`);
    assert.ok(drawn >= 6, `${drawn} pictures while the hand moved`);
    await until(shows(1), 'the last of them');
    /* written, and the hand goes on before it is read again: the picture stays with the hand */
    writeFileSync(join(dir, 'looks/shot-a.ctf'), layer(1));
    await page.evaluate(() => /** @type {any} */ (window).__filmEditor.stage.grade('a', { written: true }));
    await drag(VIDEO, 0.9, -1);
    await until(shows(-1), 'where the hand is');
    await page.waitForTimeout(500);
    assert.ok(await shows(-1)(), 'and there it stays');
    await page.evaluate(() => /** @type {any} */ (window).__filmEditor.stage.grade('a', null));
    await until(async () => { const { rows } = await scope(); return rows.length && plain.every((/** @type {number[]} */ rgb, /** @type {number} */ i) => close(rows[i], rgb)); }, 'as its file is again');
  });
  await t.test('a still drawn through a cube', async () => {
    await open('still.png', wearing(STILL));
    await until(async () => (await scope()).rows.length, 'its color');
    const before = (await scope()).rows, drawn = await drag(STILL, 0, 1.5);
    t.diagnostic(`a still: ${drawn} pictures in a second of dragging`);
    assert.ok(drawn >= 6, `${drawn} pictures while the hand moved`);
    await until(async () => { const { rows } = await scope(); return rows[3]?.[0] > before[3][0] + 40; }, 'the last of them');
    await page.evaluate(() => /** @type {any} */ (window).__filmEditor.stage.grade('a', null));
    await until(async () => { const { rows } = await scope(); return rows.length && before.every((/** @type {number[]} */ rgb, /** @type {number} */ i) => close(rows[i], rgb, 2)); }, 'as it was');
  });
  await t.test('what the scopes read', async () => {
    /* a still graded by a filter on its element: read through it */
    await open('still.png', '');
    const plain = await scope();
    assert.deepEqual([plain.w, plain.h], [W, H]);
    assert.ok(ROWS.every((rgb, i) => close(plain.rows[i], rgb, 1)), JSON.stringify(plain.rows));
    const again = (/** @type {string} */ since) => page.evaluate((since) => /** @type {any} */ (window).__filmEditor.stage.scope('a', since), since);
    assert.deepEqual(await again(plain.seen), { same: true });
    await page.evaluate((text) => /** @type {any} */ (window).__filmEditor.stage.grade('a', { files: ['looks/shot-a.ctf'], texts: { 'looks/shot-a.ctf': text } }), layer(1));
    await until(async () => (await scope()).rows[3]?.[0] > 150, 'its color through the filter');
    assert.notDeepEqual(await again(plain.seen), { same: true });
    const shown = await page.screenshot(), there = await page.evaluate(async (png) => {
      const i = new Image(); i.src = `data:image/png;base64,${png}`; await i.decode();
      const g = /** @type {CanvasRenderingContext2D} */ (Object.assign(document.createElement('canvas'), { width: i.width, height: i.height }).getContext('2d'));
      g.drawImage(i, 0, 0);
      return [0, 1, 2, 3].map((r) => [...g.getImageData(i.width >> 1, Math.round((r + 0.5) * i.height / 4), 1, 1).data].slice(0, 3));
    }, shown.toString('base64'));
    const { rows } = await scope();
    assert.ok(there.every((rgb, i) => close(rows[i], rgb, 2)), `${JSON.stringify(rows)} on screen as ${JSON.stringify(there)}`);
    /* one that is not there has none */
    assert.equal(await page.evaluate(() => /** @type {any} */ (window).__filmEditor.stage.scope('nobody')), null);
  });
  assert.deepEqual(errors, []);
});
