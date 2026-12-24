import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { launch, serve } from './host.mjs';
import { render } from './render.mjs';
import { filmHtml } from './film-doc.mjs';

const hasFfmpeg = (() => { try { execFileSync('ffmpeg', ['-version'], { stdio: 'ignore' }); return true; } catch { return false; } })();
const luma = (rgb) => 0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2];
const only = { skip: !hasFfmpeg && 'no ffmpeg', timeout: 180_000 };

/**
 * A film of a page clip (the packaging, id `panel`) over what is under it, opened as Studio's preview shows it.
 * `tracks`: one clip each, the first on top; `files`: the pages; `seconds`: the footage's length.
 */
async function preview(tracks, files, seconds = 2, videoStyle = '') {
  const dir = mkdtempSync(join(tmpdir(), 'of-backdrop-'));
  mkdirSync(join(dir, 'assets'));
  /* footage of hard black and white bars: under a blur both come out grey */
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', `color=c=white:s=320x180:r=10:d=${seconds}`,
    '-vf', 'drawbox=x=0:y=0:w=160:h=180:color=black:t=fill', '-pix_fmt', 'yuv420p', '-c:v', 'libx264', join(dir, 'assets/bars.mp4')]);
  for (const [name, text] of Object.entries(files)) writeFileSync(join(dir, name), text);
  writeFileSync(join(dir, 'film.html'), filmHtml({ stage: { w: 320, h: 180 }, tracks: [
    /* the first track is the one drawn on top */
    ...tracks.map((clip) => ({ clips: [clip] })),
    { clips: [{ src: 'assets/bars.mp4', id: 'bars', style: videoStyle }] },
  ] }));
  const site = await serve(dir, { film: 'film.html' });
  const browser = await launch();
  const tab = await browser.newPage({ viewport: { width: 320, height: 180 } });
  await tab.goto(new URL('film.html?film-missing=skip', site.url).href, { waitUntil: 'load' });
  await tab.waitForFunction(() => window.film && typeof window.film.frame === 'function' && window.__filmEditor?.watch, null, { timeout: 30_000 });
  await tab.evaluate(async () => { await window.film.ready; });
  /** Draw t and wait until the footage is at t and the clips that are on then are shown. */
  const watch = async (t, { stripes = false } = {}) => {
    await tab.evaluate((at) => window.__filmEditor.watch(at, null), t);
    await tab.waitForFunction(([at, want]) => {
      const v = document.querySelector('video'), panel = document.querySelector('#panel'), st = document.querySelector('#stripes');
      const on = (el) => !!el && getComputedStyle(el).visibility === 'visible';
      return !!v && v.readyState >= 2 && Math.abs(v.currentTime - at) < 0.25 && on(panel) && (!st || on(st) === want);
    }, [t, stripes], { timeout: 30_000 });
    await tab.evaluate((at) => window.__filmEditor.watch(at, null), t);
    await tab.waitForTimeout(600);
  };
  /** The pixel at (x, y) of the picture as composited, read back by the browser itself. */
  const read = async (x, y) => {
    const png = (await tab.screenshot()).toString('base64');
    return tab.evaluate(async ([data, px, py]) => {
      const img = new Image();
      img.src = 'data:image/png;base64,' + data;
      await img.decode();
      const c = document.createElement('canvas');
      c.width = img.width; c.height = img.height;
      const ctx = c.getContext('2d');
      ctx.drawImage(img, 0, 0);
      return [...ctx.getImageData(px, py, 1, 1).data].slice(0, 3);
    }, [png, x, y]);
  };
  const state = () => tab.evaluate(() => ({
    willChange: document.querySelector('#panel').style.willChange,
    stripes: !!document.querySelector('#stripes') && getComputedStyle(document.querySelector('#stripes')).visibility === 'visible',
  }));
  const update = (value) => tab.evaluate((v) => window.__filmEditor.update(v), value);
  return { dir, watch, read, state, update, close: async () => { await browser.close(); await site.close?.(); rmSync(dir, { recursive: true, force: true }); } };
}

const page = (body, extra = '') => `<!doctype html><meta charset="utf-8">
<style>html,body{margin:0;background:transparent;width:320px;height:180px;overflow:hidden}${extra}</style>
${body}
<script>window.film={duration:6,width:320,height:180,frame(){}}</script>`;
const panel = (css) => page('<div class="panel"></div>', `
.panel{position:absolute;left:40px;top:20px;width:240px;height:140px;${css}}`);
const stripes = page('<div class="stripes"></div>', `
.stripes{position:absolute;left:30px;top:10px;width:260px;height:160px;background:repeating-linear-gradient(90deg,#ff0000 0 16px,#ffffff 16px 32px)}`);
/** Either side of the bars' edge, both inside the panel: black and white, not the grey a blur of them gives. */
const barsSharp = async (film, what) => {
  const dark = await film.read(152, 90), light = await film.read(168, 90);
  assert.ok(luma(dark) < 60, `${what}: the black bar stays black under the panel (got ${dark})`);
  assert.ok(luma(light) > 195, `${what}: the white bar stays white under the panel (got ${light})`);
};
/** The red and white stripes under the panel come out pink, as a blur of them does: neither red nor white is left. */
const stripesBlurred = async (film, what) => {
  const mid = await film.read(160, 100);
  assert.ok(mid[0] > 200 && mid[1] > 80 && mid[1] < 180 && mid[2] > 80 && mid[2] < 180, `${what}: the stripes under the panel are blurred (got ${mid})`);
};
const hasOpacity = (value) => /(^|[\s,])opacity([\s,]|$)/.test(value);

/**
 * An editor's preview draws a page clip over the footage it is on; a composed export lays the pages over the footage
 * as a picture of the pages alone (compose.mjs pagesAlone). A page's backdrop-filter used to reach through the clip
 * to the footage in the preview, so a frosted panel over a clip blurred the footage there and showed a patch no
 * composed export has. The preview now keeps such a page's blur to its own picture (timeline.mjs).
 */
test("a page clip's backdrop-filter does not blur the footage under it in the preview", only, async () => {
  const film = await preview([{ src: 'panel.html', id: 'panel' }], { 'panel.html': panel('backdrop-filter:blur(20px);background:rgba(255,255,255,.1)') });
  try {
    await film.watch(1);
    await barsSharp(film, 'over footage');
  } finally { await film.close(); }
});

/** A page under it is another page's picture, which a composed export draws in the same picture and blurs as well. */
test('a page clip over another page clip still blurs that page in the preview', only, async () => {
  const film = await preview([{ src: 'panel.html', id: 'panel' }, { src: 'stripes.html', id: 'stripes' }],
    { 'panel.html': panel('backdrop-filter:blur(20px);background:rgba(255,255,255,.1)'), 'stripes.html': stripes });
  try {
    await film.watch(1, { stripes: true });
    await stripesBlurred(film, 'over a page');
  } finally { await film.close(); }
});

/** A page that blurs nothing behind it is left as it is: no clip of it is made a backdrop root. */
test('a page clip with no backdrop-filter is left alone in the preview', only, async () => {
  const film = await preview([{ src: 'panel.html', id: 'panel' }], { 'panel.html': panel('background:rgba(255,255,255,.1)') });
  try {
    await film.watch(1);
    assert.deepEqual((await film.state()).willChange, '', 'no will-change is put on the clip');
    await barsSharp(film, 'over footage');
  } finally { await film.close(); }
});

/**
 * What is under it is asked at every frame: footage alone keeps the blur off the footage, a page under it gets its
 * blur back, and a cut, a drag back or a new turn of the film finds the right one again.
 */
test("a page clip's blur follows what is under it at the moment, and after a drag back", only, async () => {
  const film = await preview([
    { src: 'panel.html', id: 'panel' },
    { src: 'stripes.html', id: 'stripes', at: 2, time: [0, 2] },
  ], { 'panel.html': panel('backdrop-filter:blur(20px);background:rgba(255,255,255,.1)'), 'stripes.html': stripes }, 6);
  try {
    await film.watch(1);
    await barsSharp(film, '1 s, footage alone');
    assert.ok(hasOpacity((await film.state()).willChange), '1 s: the clip is a backdrop root');
    await film.watch(3, { stripes: true });
    await stripesBlurred(film, '3 s, a page under it');
    assert.ok(!hasOpacity((await film.state()).willChange), '3 s: it is taken off again');
    await film.watch(5);
    await barsSharp(film, '5 s, footage alone again');
    assert.ok(hasOpacity((await film.state()).willChange), '5 s: it is on again');
    await film.watch(1);
    await barsSharp(film, 'dragged back to 1 s');
    assert.ok(hasOpacity((await film.state()).willChange), 'dragged back: it is on again');
    await film.watch(3, { stripes: true });
    await stripesBlurred(film, '3 s again');
    assert.ok(!hasOpacity((await film.state()).willChange), '3 s again: it is off again');
  } finally { await film.close(); }
});

/** Only what this put on is taken off: a will-change the film wrote on the clip stays as it is. */
test("a clip's own will-change stays when the backdrop root is put on and taken off", only, async () => {
  const film = await preview([
    { src: 'panel.html', id: 'panel', style: 'will-change: transform' },
    { src: 'stripes.html', id: 'stripes', at: 2, time: [0, 2] },
  ], { 'panel.html': panel('backdrop-filter:blur(20px);background:rgba(255,255,255,.1)'), 'stripes.html': stripes }, 6);
  try {
    await film.watch(1);
    assert.equal((await film.state()).willChange, 'transform, opacity', '1 s: its own is kept, opacity is added');
    await barsSharp(film, '1 s, footage alone');
    await film.watch(3, { stripes: true });
    assert.equal((await film.state()).willChange, 'transform', '3 s: only opacity is taken off');
    await stripesBlurred(film, '3 s, a page under it');
  } finally { await film.close(); }
});

/** An edit at the same moment: a page moved under it takes the blur back, and moved away gives it back again. */
test('an edit at the same moment moves a page under the clip and away again', only, async () => {
  const film = await preview([
    { src: 'panel.html', id: 'panel', style: 'will-change: transform' },
    { src: 'stripes.html', id: 'stripes', at: 2, time: [0, 2] },
  ], { 'panel.html': panel('backdrop-filter:blur(20px);background:rgba(255,255,255,.1)'), 'stripes.html': stripes }, 6);
  /* the film as an edit writes it: the same clips, the stripes page placed elsewhere */
  const value = (stripesAt) => ({ stage: { w: 320, h: 180 }, tracks: [
    { clips: [{ src: 'panel.html', id: 'panel', style: 'will-change: transform' }] },
    { clips: [{ src: 'stripes.html', id: 'stripes', at: stripesAt, time: [0, 2] }] },
    { clips: [{ src: 'assets/bars.mp4', id: 'bars' }] },
  ] });
  try {
    await film.watch(1);
    await barsSharp(film, 'before the edit');
    assert.equal((await film.state()).willChange, 'transform, opacity', 'before the edit: its own is kept, opacity is added');
    assert.equal(await film.update(value(0)), true, 'the edit is applied in place');
    await film.watch(1, { stripes: true });
    await stripesBlurred(film, 'after moving a page under it');
    assert.equal((await film.state()).willChange, 'transform', 'after the edit: only opacity is taken off');
    assert.equal(await film.update(value(2)), true, 'the second edit is applied in place');
    await film.watch(1);
    await barsSharp(film, 'after moving it away again');
    assert.equal((await film.state()).willChange, 'transform, opacity', 'after the second edit: opacity is on again');
  } finally { await film.close(); }
});

const glass = { src: 'panel.html', id: 'panel' };
const pattern = { src: 'stripes.html', id: 'stripes' };
const pages = { 'panel.html': panel('backdrop-filter:blur(20px);background:rgba(255,255,255,.1)'), 'stripes.html': stripes };
const stack = (...clips) => ({ stage: { w: 320, h: 180 }, tracks: [...clips, { src: 'assets/bars.mp4', id: 'bars' }].map((clip) => ({ clips: [clip] })) });

test('moving a page to another track updates the blur without reloading its iframe', only, async () => {
  const film = await preview([pattern, glass], pages);
  try {
    await film.watch(1, { stripes: true });
    assert.equal(await film.update(stack(glass, pattern)), true);
    await film.watch(1, { stripes: true });
    await stripesBlurred(film, 'the page now beneath the panel');
    assert.equal((await film.state()).willChange, '');
    assert.equal(await film.update(stack(pattern, glass)), true);
    await film.watch(1, { stripes: true });
    assert.equal((await film.state()).willChange, 'opacity');
  } finally { await film.close(); }
});

test('will-change auto is restored and a newly authored opacity is kept across edits', only, async () => {
  const clip = { ...glass, style: 'will-change: auto' };
  const film = await preview([clip], pages);
  try {
    await film.watch(1);
    await barsSharp(film, 'auto is a standalone value');
    assert.equal(await film.update(stack(clip, pattern)), true);
    await film.watch(1, { stripes: true });
    assert.equal((await film.state()).willChange, 'auto');
    assert.equal(await film.update(stack(clip)), true);
    await film.watch(1);
    assert.equal(await film.update(stack({ ...glass, style: 'will-change: opacity' }, pattern)), true);
    await film.watch(1, { stripes: true });
    assert.equal((await film.state()).willChange, 'opacity');
  } finally { await film.close(); }
});

test('a rounded video drawn by the browser stays sharp under the panel in the exported frame', only, async () => {
  const film = await preview([{ ...glass, time: [0, 2] }], pages, 2, 'border-radius: 16px');
  try {
    await film.watch(1);
    await barsSharp(film, 'preview');
    const result = await render([film.dir], { out: join(film.dir, 'rounded.mp4'), fps: 10, workers: 1, hardware: false, silent: true, onProgress() {} });
    assert.ok(!result.composed, 'this export draws the whole frame in the browser');
    const rgb = execFileSync('ffmpeg', ['-v', 'error', '-ss', '1', '-i', result.out, '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-']);
    assert.equal(rgb.length, 320 * 180 * 3);
    const at = (x) => luma(rgb.subarray((90 * 320 + x) * 3, (90 * 320 + x + 1) * 3));
    assert.ok(at(152) < 60 && at(168) > 195, `exported edge: ${at(152)}, ${at(168)}`);
  } finally { await film.close(); }
});
