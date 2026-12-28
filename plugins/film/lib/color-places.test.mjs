// A layer of a color that works in a part of the picture alone (SPEC.md `--of-place`), or on some colors alone, as the
// film's page draws it: where it works the picture its whole grade gives, elsewhere the one without it; on a video and a
// still, standing and moving, with an effect of its own; as an editor has it before it is written; and in an export.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import { studioHomeDir } from 'openfilm/kernel/locations';
import { compile, intoWorking, outOfWorking, parseColorTransform, withAdjust, withKey, withOff } from 'openfilm/color';
import { writeMotion } from './clip-motion.mjs';
import { filmHtml } from './film-doc.mjs';
import { FilmPage, serve } from './host.mjs';
import { render } from './render.mjs';

const hasFfmpeg = (() => { try { execFileSync('ffmpeg', ['-version'], { stdio: 'ignore' }); return true; } catch { return false; } })();
const need = { skip: !hasFfmpeg && 'no ffmpeg', timeout: 240_000 };
const W = 320, H = 180;
const transform = (/** @type {string} */ name) => fileURLToPath(import.meta.resolve(`openfilm/color/transforms/${name}`));
const make = (/** @type {string[]} */ ...args) => execFileSync('ffmpeg', ['-v', 'error', ...args]);
/* four rows, the same all the way across: skin, sky, a leaf, a grey */
const ROWS = [[194, 150, 130], [98, 122, 157], [87, 128, 67], [122, 122, 121]];
const UNDER = withAdjust(null, { contrast: 12, saturation: 8 }), OVER = withAdjust(null, { exposure: 0.8, temperature: 30 });
const CHAIN = '--of-lut: url(looks/in-rec709.ctf) url(looks/shot-a.ctf) url(looks/shot-a~2.ctf) url(looks/out-rec709.ctf)';
const read = (/** @type {string} */ name) => parseColorTransform(readFileSync(transform(name), 'utf8'), name);
/** What the layers `texts` make of `rgb`. @param {string[]} texts @param {number[]} rgb */
function film(texts, rgb) {
  const out = [0, 0, 0];
  compile([...read('in-rec709.ctf'), ...texts.flatMap((t, i) => parseColorTransform(t, `shot-${i}.ctf`)), ...read('out-rec709.ctf')])(rgb[0] / 255, rgb[1] / 255, rgb[2] / 255, out);
  return out.map((v) => Math.round(255 * Math.min(1, Math.max(0, v))));
}
/** The same of a still's, which the screen shows already: no input, no output. @param {string[]} texts @param {number[]} rgb */
function pictured(texts, rgb) {
  const v = [0, 0, 0], out = [0, 0, 0];
  intoWorking(rgb[0] / 255, rgb[1] / 255, rgb[2] / 255, v);
  compile(texts.flatMap((t, i) => parseColorTransform(t, `shot-${i}.ctf`)))(v[0], v[1], v[2], out);
  const at = Float64Array.from(out);
  outOfWorking(at);
  return [...at].map((x) => Math.round(255 * Math.min(1, Math.max(0, x))));
}

/** A folder with the pictures and the layers, and a page for what is in it. @param {import('node:test').TestContext} t */
async function folder(t) {
  const dir = mkdtempSync(join(tmpdir(), 'of-color-places-'));
  mkdirSync(join(dir, 'looks'));
  for (const name of ['in-rec709.ctf', 'out-rec709.ctf']) copyFileSync(transform(name), join(dir, 'looks', name));
  writeFileSync(join(dir, 'looks/shot-a.ctf'), UNDER);
  writeFileSync(join(dir, 'looks/shot-a~2.ctf'), OVER);
  const px = Buffer.alloc(W * H * 3);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) px.set(ROWS[Math.floor((4 * y) / H)], (y * W + x) * 3);
  writeFileSync(join(dir, 'still.ppm'), Buffer.concat([Buffer.from(`P6\n${W} ${H}\n255\n`), px]));
  make('-i', join(dir, 'still.ppm'), join(dir, 'still.png'));
  make('-loop', '1', '-t', '1', '-r', '25', '-i', join(dir, 'still.png'), '-vf', 'scale=out_color_matrix=bt709:out_range=tv,format=yuv420p,setparams=range=tv:color_primaries=bt709:color_trc=bt709:colorspace=bt709', '-c:v', 'libx264', '-crf', '4', join(dir, 'video.mp4'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}
const filmOf = (/** @type {string} */ dir, /** @type {Record<string, unknown>} */ clip, /** @type {Record<string, string>} */ keyframes = {}) =>
  writeFileSync(join(dir, 'film.html'), filmHtml({ stage: { w: W, h: H }, keyframes, tracks: [{ clips: [{ id: 'a', at: 0, time: [0, 1], ...clip }] }] }));
const moving = (/** @type {string} */ style, /** @type {import('./clip-motion.mjs').Motion} */ motion) => {
  const w = writeMotion({ id: 'a', style }, motion);
  return { style: w.style, keyframes: /** @type {Record<string, string>} */ (Object.fromEntries(Object.entries(w.keyframes).filter(([, v]) => v))) };
};
const close = (/** @type {number[]} */ a, /** @type {number[]} */ b, by = 5) => a.every((v, i) => Math.abs(v - b[i]) <= by);

test('a layer with a place, or of some colors, works there alone: on a video and a still, standing, moving, and put out', need, async (t) => {
  const dir = await folder(t), site = await serve(dir), browser = await chromium.launch({ headless: true });
  t.after(async () => { await browser.close(); await site.close(); });
  const page = await browser.newPage({ viewport: { width: W, height: H } }), reader = await browser.newPage();
  /** @type {string[]} */
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (/color could not|grade c/.test(m.text())) errors.push(m.text()); });
  /** The picture at second `s`: `at(x, y)` its color there, in parts of it. */
  const shot = async (/** @type {number} */ s) => {
    await page.evaluate((s) => /** @type {any} */ (window).film.frame(s), s);
    return see();
  };
  const see = async () => {
    const png = (await page.screenshot()).toString('base64');
    const data = await reader.evaluate(async (s) => {
      const i = new Image(); i.src = `data:image/png;base64,${s}`; await i.decode();
      const g = /** @type {CanvasRenderingContext2D} */ (Object.assign(document.createElement('canvas'), { width: i.width, height: i.height }).getContext('2d'));
      g.drawImage(i, 0, 0);
      return Array.from(g.getImageData(0, 0, i.width, i.height).data);
    }, png);
    return (/** @type {number} */ x, /** @type {number} */ row) => { const p = 4 * (Math.round((row + 0.5) * H / 4) * W + Math.round(x * W)); return data.slice(p, p + 3); };
  };
  const open = async (/** @type {Record<string, unknown>} */ clip, keyframes = {}) => {
    filmOf(dir, clip, keyframes);
    await page.goto(`${site.url}/film.html`);
    await page.waitForFunction(() => /** @type {any} */ (window).film?.ready, null, { timeout: 15_000 }).catch((e) => { throw new Error(`${e.message} ${errors}`); });
    await page.evaluate(async () => { await /** @type {any} */ (window).film.ready; });
  };
  for (const src of ['video.mp4', 'still.png']) await t.test(src, async () => {
    const named = (/** @type {string} */ what) => `${src}: ${what}`;
    /* what this browser makes of the file itself: a video's colors are a little off the picture's */
    await open({ src });
    const plain = await shot(0.4), rows = ROWS.map((_, i) => plain(0.3, i)), graded = src === 'video.mp4' ? film : pictured;
    const both = (/** @type {number[]} */ rgb, over = OVER) => graded([UNDER, over], rgb), under = (/** @type {number[]} */ rgb) => graded([UNDER], rgb);
    const half = `${CHAIN}; --of-place-2: rect x 25 y 50 w 50 h 100`;
    await open({ src, style: half });
    let at = await shot(0.4);
    for (const [i, rgb] of rows.entries()) {
      assert.ok(close(at(0.2, i), both(rgb)), named(`where it works, row ${i}: ${at(0.2, i)} for ${both(rgb)}`));
      assert.ok(close(at(0.8, i), under(rgb)), named(`elsewhere, row ${i}: ${at(0.8, i)} for ${under(rgb)}`));
    }
    await open({ src, style: `${half} invert` });
    at = await shot(0.4);
    assert.ok(close(at(0.8, 1), both(rows[1])) && close(at(0.2, 1), under(rows[1])), named('turned over'));
    /* its place moves: the same moment the same, however it is come to */
    const w = moving(half, { 'color-place-x-2': [{ t: 0, v: 25 }, { t: 0.8, v: 75, ease: 'linear' }] });
    await open({ src, style: w.style }, w.keyframes);
    at = await shot(0);
    assert.ok(close(at(0.1, 0), both(rows[0])) && close(at(0.9, 0), under(rows[0])), named('where it begins'));
    at = await shot(0.4);
    assert.ok(close(at(0.1, 0), under(rows[0])) && close(at(0.5, 0), both(rows[0])) && close(at(0.9, 0), under(rows[0])), named('half way across'));
    at = await shot(0.8);
    assert.ok(close(at(0.1, 0), under(rows[0])) && close(at(0.9, 0), both(rows[0])), named('where it ends'));
    /* so do its numbers, there alone */
    const lit = moving(half, { 'color-exposure-2': [{ t: 0, v: -1 }, { t: 0.8, v: 1, ease: 'linear' }] });
    await open({ src, style: lit.style }, lit.keyframes);
    for (const [s, exposure] of [[0, -1], [0.4, 0], [0.8, 1]]) {
      at = await shot(s);
      const want = both(rows[2], withAdjust(OVER, { exposure }));
      assert.ok(close(at(0.2, 2), want, 6) && close(at(0.8, 2), under(rows[2])), named(`at ${s}s: ${at(0.2, 2)} for ${want}`));
    }
    /* put out, nothing of it is there, its effects neither */
    writeFileSync(join(dir, 'looks/shot-a~2.ctf'), withOff(OVER, true));
    await open({ src, style: `${half}; --of-vignette-2: -1` });
    at = await shot(0.4);
    assert.ok(close(at(0.2, 1), under(rows[1])) && close(at(0.02, 0), under(rows[0])), named(`put out: ${at(0.02, 0)} for ${under(rows[0])}`));
    writeFileSync(join(dir, 'looks/shot-a~2.ctf'), OVER);
    /* an effect of its own is there alone too: the corners of the left half grow bright, the right one's do not */
    await open({ src, style: `${half}; --of-vignette-2: -1` });
    at = await shot(0.4);
    assert.ok(at(0.01, 0)[2] > both(rows[0])[2] + 30 && close(at(0.99, 0), under(rows[0])), named(`its vignette: ${at(0.01, 0)}, ${at(0.99, 0)}`));
    /* on a color alone: the sky */
    const sky = [0, 0, 0];
    if (src === 'video.mp4') compile([...read('in-rec709.ctf'), ...parseColorTransform(UNDER, 'a.ctf')])(98 / 255, 122 / 255, 157 / 255, sky);
    else { const v = [0, 0, 0]; intoWorking(98 / 255, 122 / 255, 157 / 255, v); compile(parseColorTransform(UNDER, 'a.ctf'))(v[0], v[1], v[2], sky); }
    writeFileSync(join(dir, 'looks/shot-a~2.ctf'), withKey(OVER, { color: /** @type {[number, number, number]} */ (sky), hue: 15, saturation: 40, brightness: 60, soft: 20, invert: false }));
    /* (a video graded alike everywhere has a copy, which this page's host makes none of: the export's test) */
    for (const style of src === 'still.png' ? [CHAIN, half] : [half]) {
      await open({ src, style });
      at = await shot(0.4);
      assert.ok(close(at(0.2, 1), both(rows[1]), 6), named(`the sky: ${at(0.2, 1)} for ${both(rows[1])}`));
      for (const i of [0, 2]) assert.ok(close(at(0.2, i), under(rows[i]), 6), named(`not row ${i}: ${at(0.2, i)} for ${under(rows[i])}`));
      assert.ok(close(at(0.8, 1), (style === half ? under : both)(rows[1]), 6), named('in its place'));
    }
    writeFileSync(join(dir, 'looks/shot-a~2.ctf'), OVER);

    /* as an editor has it, nothing written: a place put on, moved, its layer changed; what it works on; and as it was */
    await open({ src, style: CHAIN });
    const files = ['looks/in-rec709.ctf', 'looks/shot-a.ctf', 'looks/shot-a~2.ctf', 'looks/out-rec709.ctf'];
    const drawn = async (/** @type {string | null} */ style, texts = {}, /** @type {number | null} */ view = null) => {
      await page.evaluate(async ({ style, files, texts, view }) => {
        const { stage, watch } = /** @type {any} */ (window).__filmEditor;
        stage.colorView('a', view);
        stage.grade('a', style && { files, texts, style });
        for (let i = 0; i < 6; i++) { await new Promise((r) => setTimeout(r, 60)); await watch(0.4); }
      }, { style, files, texts, view });
      return see();
    };
    at = await drawn(half);
    assert.ok(close(at(0.2, 0), both(rows[0])) && close(at(0.8, 0), under(rows[0])), named(`a draft: ${at(0.2, 0)}, ${at(0.8, 0)} for ${both(rows[0])}, ${under(rows[0])}`));
    at = await drawn(half.replace('x 25', 'x 75'), { 'looks/shot-a~2.ctf': withAdjust(OVER, { exposure: -0.5 }) });
    assert.ok(close(at(0.8, 0), both(rows[0], withAdjust(OVER, { exposure: -0.5 }))) && close(at(0.2, 0), under(rows[0])), named('the draft moved'));
    at = await drawn(half, {}, 2);
    assert.ok(close(at(0.2, 0), [255, 255, 255]) && close(at(0.8, 0), [0, 0, 0]), named(`what it works on: ${at(0.2, 0)}, ${at(0.8, 0)}`));
    at = await drawn(null);
    if (src === 'still.png') assert.ok(close(at(0.2, 0), both(rows[0])) && close(at(0.8, 0), both(rows[0])), named(`as it was: ${at(0.2, 0)}`));
    assert.deepEqual(errors, []);
  });
});

test('an export has a layer in its place on every frame, where its keyframes have it then', need, async (t) => {
  const dir = await folder(t);
  const w = moving(`${CHAIN}; --of-place-2: rect x 25 y 50 w 50 h 100`, { 'color-place-x-2': [{ t: 0, v: 25 }, { t: 0.96, v: 75, ease: 'linear' }] });
  /* and after it one whose layer works on the sky alone, all over the picture, with an effect of that layer's */
  const sky = [0, 0, 0], both = (/** @type {number[]} */ rgb) => film([UNDER, OVER], rgb), under = (/** @type {number[]} */ rgb) => film([UNDER], rgb);
  compile([...read('in-rec709.ctf'), ...parseColorTransform(UNDER, 'a.ctf')])(98 / 255, 122 / 255, 157 / 255, sky);
  writeFileSync(join(dir, 'looks/shot-b~2.ctf'), withKey(OVER, { color: /** @type {[number, number, number]} */ (sky), hue: 15, saturation: 40, brightness: 60, soft: 20, invert: false }));
  writeFileSync(join(dir, 'film.html'), filmHtml({ stage: { w: W, h: H }, keyframes: w.keyframes, tracks: [{ clips: [
    { id: 'a', src: 'video.mp4', at: 0, time: [0, 1], style: w.style },
    { id: 'b', src: 'video.mp4', at: 1, time: [0, 1], style: `${CHAIN.replace('shot-a~2', 'shot-b~2')}; --of-vignette-2: 1` },
  ] }] }));
  const out = join(dir, 'out.mp4');
  await render([dir], { out, fps: 25, workers: 1, onProgress() {} });
  const raw = execFileSync('ffmpeg', ['-v', 'error', '-i', out, '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'], { maxBuffer: 1 << 28 });
  assert.equal(raw.length, 50 * W * H * 3);
  const at = (/** @type {number} */ f, /** @type {number} */ x, /** @type {number} */ i) => { const p = 3 * (f * W * H + Math.round((i + 0.5) * H / 4) * W + Math.round(x * W)); return [...raw.subarray(p, p + 3)]; };
  for (const f of [0, 12, 24]) {
    const middle = 0.25 + (0.5 * f) / 24;
    for (const x of [0.06, 0.25, 0.5, 0.75, 0.94]) {
      if (Math.abs(Math.abs(x - middle) - 0.25) < 0.05) continue;
      for (const [i, rgb] of ROWS.entries()) {
        const want = Math.abs(x - middle) < 0.25 ? both(rgb) : under(rgb);
        assert.ok(close(at(f, x, i), want, 7), `frame ${f} at ${x}, row ${i}: ${at(f, x, i)} for ${want}`);
      }
    }
  }
  for (const [i, want] of /** @type {const} */ ([[1, both(ROWS[1])], [2, under(ROWS[2])]])) assert.ok(close(at(37, 0.5, i), want, 7), `the sky alone, row ${i}: ${at(37, 0.5, i)} for ${want}`);
  assert.ok(at(37, 0.01, 3)[0] < under(ROWS[3])[0] / 2, `its corners dark: ${at(37, 0.01, 3)}`);
});

/* the model that finds people, and a picture with one that is not in the repository: as in video-effects.test.mjs */
const portrait = process.env.OPENFILM_VISION_TEST_PORTRAIT, model = join(studioHomeDir(), 'cache/vision/1/portrait.onnx');
test('a layer that works on the people in the picture: a still’s and a video’s, as an editor shows it and as an export has it', { ...need, skip: need.skip || (!(portrait && existsSync(portrait) && existsSync(model)) && 'a portrait and the cached model required') }, async (t) => {
  const dir = await folder(t), home = mkdtempSync(join(tmpdir(), 'of-color-people-')), had = process.env.OPENFILM_HOME;
  mkdirSync(join(home, 'cache/vision/1'), { recursive: true });
  copyFileSync(model, join(home, 'cache/vision/1/portrait.onnx'));
  process.env.OPENFILM_HOME = home;
  const site = await serve(dir), browser = await chromium.launch({ headless: true });
  t.after(async () => {
    await browser.close(); await site.close();
    if (had === undefined) delete process.env.OPENFILM_HOME; else process.env.OPENFILM_HOME = had;
    rmSync(home, { recursive: true, force: true });
  });
  make('-i', /** @type {string} */ (portrait), '-vf', `scale=${W}:${H}:force_original_aspect_ratio=increase,crop=${W}:${H}:0:0`, join(dir, 'person.png'));
  make('-loop', '1', '-t', '1', '-r', '25', '-i', join(dir, 'person.png'), '-vf', 'scale=out_color_matrix=bt709:out_range=tv,format=yuv420p,setparams=range=tv:color_primaries=bt709:color_trc=bt709:colorspace=bt709', '-c:v', 'libx264', '-crf', '4', join(dir, 'person.mp4'));
  const page = await browser.newPage({ viewport: { width: W, height: H } });
  const shown = async () => { const png = join(dir, 'shown.png'); writeFileSync(png, await page.screenshot()); return execFileSync('ffmpeg', ['-v', 'error', '-i', png, '-f', 'rawvideo', '-pix_fmt', 'gray', '-']); };
  const editor = (/** @type {number | null} */ view) => page.evaluate(async (view) => {
    const { stage, watch } = /** @type {any} */ (window).__filmEditor;
    stage.colorView('a', view);
    const seen = [];
    for (let i = 0; i < 400; i++) { await watch(0.4); const now = stage.colorPeople('a'); seen.push(now.phase); if (now.phase === 'ready' || now.phase === 'error') { for (let k = 0; k < 4; k++) { await new Promise((r) => setTimeout(r, 80)); await watch(0.4); } return { ...now, seen: [...new Set(seen)] }; } await new Promise((r) => setTimeout(r, 100)); }
    return { phase: 'never', seen };
  }, view);
  for (const src of ['person.png', 'person.mp4']) {
    filmOf(dir, { src });
    await page.goto(`${site.url}/film.html`);
    await page.evaluate(async () => { await /** @type {any} */ (window).film.ready; await /** @type {any} */ (window).film.frame(0.4); });
    const plain = await shown();
    writeFileSync(join(dir, 'looks/shot-a.ctf'), withAdjust(null, { exposure: -2 }));
    const style = '--of-lut: url(looks/in-rec709.ctf) url(looks/shot-a.ctf) url(looks/out-rec709.ctf); --of-place: person feather 0';
    filmOf(dir, { src, style });
    await page.goto(`${site.url}/film.html`);
    await page.evaluate(async () => { await /** @type {any} */ (window).film.ready; });
    const state = await editor(1);
    assert.deepEqual([state.phase, state.none], ['ready', false], JSON.stringify(state));
    const mask = await shown(), of = (/** @type {(v: number) => boolean} */ is) => [...mask.keys()].filter((i) => is(mask[i]));
    const people = of((v) => v > 250), rest = of((v) => v < 5);
    assert.ok(people.length > 0.03 * W * H && rest.length > 0.2 * W * H, `${src}: ${people.length} and ${rest.length} of ${W * H}`);
    await editor(null);
    /** What it does: darker in the people, nothing past them. */
    const does = (/** @type {Uint8Array} */ now, /** @type {string} */ what) => {
      const mean = (/** @type {number[]} */ list) => list.reduce((n, i) => n + now[i] - plain[i], 0) / list.length;
      assert.ok(mean(people) < -25 && Math.abs(mean(rest)) < 3, `${src}, ${what}: ${mean(people)} in them, ${mean(rest)} past them`);
    };
    does(await shown(), 'in the editor');
    await page.goto(`${site.url}/film.html`);
    await page.evaluate(async () => { await /** @type {any} */ (window).film.ready; await /** @type {any} */ (window).film.frame(0.4); });
    does(await shown(), 'at a moment, exactly');
    const out = join(dir, 'people.mp4');
    await render([dir], { out, fps: 25, workers: 1, onProgress() {} });
    does(execFileSync('ffmpeg', ['-v', 'error', '-ss', '0.4', '-i', out, '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'gray', '-']), 'exported');
  }
});
