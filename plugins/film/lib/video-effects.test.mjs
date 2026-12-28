import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import { FilmPage, serve, launch } from './host.mjs';
import { filmHtml } from './film-doc.mjs';
import { studioHomeDir } from 'openfilm/kernel/locations';
import { visionModel } from 'openfilm/kernel/vision-assets';

const modelFolder = join(studioHomeDir(), 'cache/vision/1');
// The manual desktop suite starts with an empty cache. Only this test's shard needs these downloads.
if (process.env.GITHUB_ACTIONS === 'true') await Promise.all(['person.tflite'].map(visionModel));
const cached = (name) => existsSync(join(modelFolder, name));
const portraitModels = ['portrait.onnx', 'face.task'];
const testHome = mkdtempSync(join(tmpdir(), 'of-effects-home-'));
process.env.OPENFILM_HOME = testHome;
function useModels(names) {
  const cache = join(testHome, 'cache/vision/1');
  mkdirSync(cache, { recursive: true });
  for (const name of names) copyFileSync(join(modelFolder, name), join(cache, name));
}
process.on('exit', () => rmSync(testHome, { recursive: true, force: true }));
/* a Studio started all the same (what `film render` starts changed: see render below) asked to quit before its home goes */
after(() => quitStudio(testHome));
const hasFfmpeg = (() => { try { execFileSync('ffmpeg', ['-version'], { stdio: 'ignore' }); return true; } catch { return false; } })();

test('the editor grades the decoded picture before keying, refreshes the same LUT key and keeps exact frames independent',
  { skip: !hasFfmpeg, timeout: 60000 }, async t => {
    const root = mkdtempSync(join(tmpdir(), 'of-effects-grade-'));
    let browser, site;
    t.after(async () => {
      try { await Promise.all([browser?.close(), site?.close()]); }
      finally { rmSync(root, { recursive: true, force: true }); }
    });
    execFileSync('ffmpeg', ['-v','error','-f','lavfi','-i','color=red:s=320x180:r=10:d=2','-c:v','libvpx','-g','10',join(root,'v.webm')]);
    const clip = { id:'v', src:'v.webm', time:[0,2], style:'--of-cutout:1;--of-cutout-mode:3;--of-cutout-color:#00ff00' };
    writeFileSync(join(root,'film.html'), filmHtml({ stage:{ w:320, h:180 }, tracks:[{ clips:[clip] }] }));
    site = await serve(root);
    browser = await chromium.launch({ headless:true, args:['--use-angle=swiftshader'] });
    const film = await FilmPage.open(browser, site.url, 'film.html');
    const result = await film.page.evaluate(async () => {
      const { stage, watch } = window.__filmEditor;
      const flat = rgb => ({ size:2, data:new Float32Array(Array(8).fill(rgb).flat()), key:'same-key' });
      const pixels = () => {
        const frame = document.querySelector('canvas[data-film-vision="v"]');
        const state = stage.vision('v');
        if (!frame || state.error) throw Error(state.error || 'missing composited preview');
        const ctx = frame.getContext('2d');
        return [40,280].map(x => [...ctx.getImageData(x,90,1,1).data]);
      };
      const grade = async lut => { stage.grade('v', lut); await watch(.5); return pixels(); };
      const plain = await grade(null);
      const green = await grade(flat([0,1,0]));
      const blue = await grade(flat([0,0,1]));
      stage.compare(false, .5);
      await watch(.5);
      const split = pixels();
      const copies = document.querySelectorAll('[data-film-lut]').length;
      return { plain, green, blue, split, copies };
    });
    const red = p => p[0] > 230 && p[1] < 30 && p[2] < 30 && p[3] === 255;
    const blue = p => p[0] < 30 && p[1] < 30 && p[2] > 230 && p[3] === 255;
    assert.ok(result.plain.every(red), JSON.stringify(result));
    assert.ok(result.green.every(p => p[3] === 0), JSON.stringify(result));
    assert.ok(result.blue.every(blue), JSON.stringify(result));
    assert.ok(red(result.split[0]) && blue(result.split[1]), JSON.stringify(result));
    assert.equal(result.copies, 0);
    await film.seek(1.3);
    const exact = await film.page.evaluate(() => [...document.querySelector('[data-film-vision]').getContext('2d').getImageData(230,90,1,1).data]);
    assert.ok(red(exact), 'export reads the prepared source, ignoring live editor LUTs');
  });

test('exact frames and key sliders reuse only the matching picture, even across layers and worker texture loss',
  { skip: !hasFfmpeg, timeout: 60000 }, async t => {
    const root = mkdtempSync(join(tmpdir(), 'of-effects-reuse-'));
    let browser, site;
    t.after(async () => {
      try { await Promise.all([browser?.close(), site?.close()]); }
      finally { rmSync(root, { recursive: true, force: true }); }
    });
    execFileSync('ffmpeg', ['-v','error','-f','lavfi','-i','color=red:s=320x180:r=10:d=2',
      '-vf', "drawbox=x=0:y=0:w=iw:h=ih:color=blue:t=fill:enable='gte(t,1)'", '-c:v','libvpx','-g','10',join(root,'v.webm')]);
    writeFileSync(join(root,'index.html'), '<!doctype html><body>');
    site = await serve(root);
    browser = await chromium.launch({ headless:true, args:['--use-angle=swiftshader'] });
    const page = await browser.newPage();
    await page.goto(site.url + '/index.html');
    const result = await page.evaluate(async () => {
      const { drawVideoEffects, clearVideoEffects, videoEffectsState } = await import('/__film/video-effects.mjs');
      const { gradeForEffects } = await import('/__film/video-lut.mjs');
      const clip = async id => {
        const el = document.body.appendChild(document.createElement('video'));
        el.style.cssText = 'visibility:visible;--of-cutout:1;--of-cutout-mode:3;--of-cutout-color:#00ff00';
        el.src = 'v.webm';
        await new Promise((resolve, reject) => { el.onloadeddata = resolve; el.onerror = reject; });
        el.currentTime = .01;
        await new Promise(resolve => { el.onseeked = resolve; });
        return { el, id, shown:true, src:el.src };
      };
      const a = await clip('a'), b = await clip('b');
      const sent = [];
      let lose = false, delay = false;
      const post = Worker.prototype.postMessage;
      Worker.prototype.postMessage = function(message, ...rest) {
        sent.push(message.frame ? 'pixels' : 'controls');
        if (lose && !message.frame) { lose = false; message.texture = 'evicted'; }
        if (delay) {
          delay = false;
          setTimeout(() => post.call(this, message, ...rest), 240);
          return;
        }
        return post.call(this, message, ...rest);
      };
      const draw = async (c, time, lut) => {
        const before = sent.length;
        c.lastWant = time;
        await drawVideoEffects(c, time, !lut, { lut });
        const cv = document.querySelector('[data-film-vision="' + c.id + '"]');
        const rgba = [...cv.getContext('2d').getImageData(30,40,1,1).data];
        return { sent:sent.slice(before), rgba, opacity:cv.style.opacity, time:videoEffectsState(c).sourceTime };
      };
      const first = await draw(a, 0);
      a.el.style.opacity = '.75';
      const held = await draw(a, .02);
      a.el.style.setProperty('--of-cutout-color', '#ff0000');
      const key = await draw(a, .03);
      const other = await draw(b, 0);
      const heldAfterOther = await draw(a, .04);
      a.el.style.setProperty('--of-cutout-color', '#00ff00');
      const replaced = await draw(a, .05);
      lose = true;
      a.el.style.setProperty('--of-cutout-color', '#ff0000');
      const evicted = await draw(a, .06);
      a.el.currentTime = 1.2;
      await new Promise(resolve => { a.el.onseeked = resolve; });
      const changed = await draw(a, 1.2);
      a.el.dispatchEvent(new Event('emptied'));
      const reload = await draw(a, 1.2);
      const grade = color => gradeForEffects(a, { key:'same', size:2, data:new Float32Array(Array(8).fill(color).flat()) });
      const red = grade([1,0,0]);
      // Simulate a cold worker taking longer than the still-refinement debounce.
      delay = true;
      const live = await draw(a, 1.2, red);
      a.el.style.setProperty('--of-cutout-color', '#00ff00');
      const edit = await draw(a, 1.2, red);
      const next = await draw(a, 1.2, grade([0,1,0]));
      const exact = await draw(a, 1.2);
      // A second adjustment can arrive before the first bitmap has been captured.
      // Waiting for the last edit must show its own keyed pixels.
      const stale = drawVideoEffects(a, 1.2, false, { lut: grade([1,0,0]) });
      const newest = await draw(a, 1.2, grade([0,1,0]));
      const { refining, preview } = videoEffectsState(a);
      await stale;
      globalThis.VideoFrame = undefined;
      const fallback = await draw(a, 1.2);
      const again = await draw(a, 1.2);
      clearVideoEffects(a); clearVideoEffects(b);
      return { first, held, key, other, heldAfterOther, replaced, evicted, changed, reload, live, edit, next, exact, newest, refining, preview, fallback, again };
    });
    const red = p => p[0] > 230 && p[2] < 30 && p[3] === 255;
    const blue = p => p[2] > 230 && p[0] < 30 && p[3] === 255;
    assert.equal(result.newest.rgba[3], 0, 'the latest paused edit has finished');
    assert.equal(result.preview, 'quality');
    assert.equal(result.refining, false, 'a full-size key has no second pass');
    for (const name of ['first','other','replaced','changed','reload','live','next','fallback','again']) assert.deepEqual(result[name].sent, ['pixels'], name);
    for (const name of ['held','heldAfterOther']) assert.deepEqual(result[name].sent, [], name);
    for (const name of ['key','edit','exact']) assert.deepEqual(result[name].sent, ['controls'], name);
    assert.deepEqual(result.evicted.sent, ['controls','pixels']);
    assert.equal(result.held.opacity, '0.75');
    assert.equal(result.held.time, .02);
    for (const name of ['first','held','other','replaced','edit']) assert.ok(red(result[name].rgba), name);
    for (const name of ['key','heldAfterOther','evicted','live','next']) assert.equal(result[name].rgba[3], 0, name);
    for (const name of ['changed','reload','exact','fallback','again']) assert.ok(blue(result[name].rgba), name);
  });

test('a cut leaves the loaded worker to the next clip, and one with nothing to draw is let go', { skip: !hasFfmpeg, timeout: 60000 }, async t => {
  const root = mkdtempSync(join(tmpdir(), 'of-effects-cut-'));
  let browser, site;
  t.after(async () => {
    try { await Promise.all([browser?.close(), site?.close()]); }
    finally { rmSync(root, { recursive: true, force: true }); }
  });
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=red:s=320x180:r=10:d=1', '-c:v', 'libvpx', '-g', '10', join(root, 'v.webm')]);
  writeFileSync(join(root, 'index.html'), '<!doctype html><body>');
  site = await serve(root);
  browser = await chromium.launch({ headless: true, args: ['--use-angle=swiftshader'] });
  const page = await browser.newPage();
  await page.clock.install();
  await page.goto(site.url + '/index.html');
  await page.evaluate(async () => {
    const count = { started: 0, ended: 0 }, Native = Worker;
    window.Worker = class extends Native {
      constructor(...args) { super(...args); count.started++; }
      terminate() { count.ended++; super.terminate(); }
    };
    const { drawVideoEffects, clearVideoEffects } = await import('/__film/video-effects.mjs');
    const clips = {};
    for (const id of ['a', 'b']) {
      const el = document.body.appendChild(document.createElement('video'));
      el.style.cssText = 'visibility:visible;--of-cutout:1;--of-cutout-mode:3;--of-cutout-color:#00ff00';
      el.src = 'v.webm';
      await new Promise((resolve, reject) => { el.onloadeddata = resolve; el.onerror = reject; });
      el.currentTime = .01;
      await new Promise(resolve => { el.onseeked = resolve; });
      clips[id] = { el, id, shown: true, src: el.src };
    }
    window.draw = async (id, mode = 3) => {
      clips[id].el.style.setProperty('--of-cutout-mode', mode);
      await drawVideoEffects(clips[id], 0, true);
      const [r, g, b, a] = document.querySelector(`[data-film-vision="${id}"]`).getContext('2d').getImageData(160, 90, 1, 1).data;
      return { ...count, red: r > 230 && g < 30 && b < 30 && a === 255 };
    };
    window.clear = id => { clearVideoEffects(clips[id]); return { ...count }; };
    window.count = count;
  });
  const wait = async ms => { await page.clock.fastForward(ms); return page.evaluate(() => ({ ...window.count })); };

  assert.deepEqual(await page.evaluate(() => window.draw('a')), { started: 1, ended: 0, red: true });
  assert.deepEqual(await page.evaluate(() => { window.clear('a'); return window.draw('b'); }), { started: 1, ended: 0, red: true }, 'the next clip is drawn by the worker the last one loaded');
  assert.deepEqual(await wait(60_000), { started: 1, ended: 0 }, 'a clip held on screen keeps its worker');
  assert.deepEqual(await page.evaluate(() => window.clear('b')), { started: 1, ended: 0 });
  assert.deepEqual(await wait(60_000), { started: 1, ended: 1 }, 'its models are freed once nothing needs them');
  assert.deepEqual(await page.evaluate(() => window.draw('a')), { started: 2, ended: 1, red: true }, 'and loaded again when a clip does');
  await page.route('**/vision/portrait.onnx', route => route.abort());
  await assert.rejects(page.evaluate(() => window.draw('a', 1)), /clip "a": .*fetch/i);
  assert.deepEqual(await page.evaluate(() => window.clear('a')), { started: 2, ended: 2 }, 'one that failed is not kept for the next clip');
});

test('real person segmentation is shared by exact frames, backward seeks, preview, compare and reset', {
  timeout: 180_000,
  skip: !cached('person.tflite') ? 'person model not cached' : !hasFfmpeg && 'no ffmpeg',
}, async (t) => {
  useModels(['person.tflite']);
  const root = mkdtempSync(join(tmpdir(), 'of-video-effects-'));
  let site, browser;
  // The test runner also calls this hook when a page evaluation is stuck at the test deadline.
  t.after(async () => {
    try { await Promise.all([browser?.close(), site?.close()]); }
    finally { rmSync(root, { recursive: true, force: true }); }
  });

  // VP8 plays in the headless shell on every CI OS. The long blue tail leaves room for model startup during playback.
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=c=red:size=320x180:rate=10:duration=20', '-vf', "drawbox=x=0:y=0:w=iw:h=ih:color=blue:t=fill:enable='gte(t,1)'", '-c:v', 'libvpx', '-g', '10', '-pix_fmt', 'yuv420p', join(root, 'v.webm')]);
  writeFileSync(join(root, 'back.svg'), '<svg xmlns="http://www.w3.org/2000/svg" width="320" height="180"><path fill="#00ff00" d="M0 0h320v180H0z"/></svg>');
  const value = { stage: { w: 320, h: 180 }, tracks: [
    { clips: [{ id: 'v', src: 'v.webm', time: [0, 20], style: '--of-cutout: 1; --of-cutout-mode: 0' }] },
    { clips: [{ id: 'back', src: 'back.svg', time: [0, 20] }] },
  ] };
  writeFileSync(join(root, 'film.html'), filmHtml(value));
  site = await serve(root);
  browser = await chromium.launch({ headless: true, args: ['--use-angle=swiftshader'] });
  const film = await FilmPage.open(browser, site.url, 'film.html');
  const colour = async () => {
    const data = (await film.capture({ format: 'png' })).toString('base64');
    return film.page.evaluate(async (data) => {
      const image = new Image(); image.src = `data:image/png;base64,${data}`; await image.decode();
      const canvas = Object.assign(document.createElement('canvas'), { width: 320, height: 180 }); const ctx = canvas.getContext('2d'); ctx.drawImage(image, 0, 0);
      return [...ctx.getImageData(160, 90, 1, 1).data];
    }, data);
  };
  // Chromium can composite the old video surface for a moment after the effect canvas is hidden.
  const expectRed = async (message) => {
    const deadline = performance.now() + 10_000;
    let pixel;
    do {
      pixel = await colour();
      if (pixel[0] > 230 && pixel[1] < 60) return;
    } while (performance.now() < deadline);
    assert.fail(`${message}: ${pixel}`);
  };
  const watchAt = async (time) => {
    await film.page.evaluate((time) => window.__filmEditor.watch(time), time);
    await film.page.waitForFunction((time) => {
      const state = window.__filmEditor.stage.vision('v');
      if (state.error) throw new Error(state.error);
      return state.sourceTime === time && document.querySelector('video').hasAttribute('data-film-vision-source');
    }, time, { timeout: 30_000 });
  };
  const playUntil = async ({ after, frames = 1, profile }) => {
    const before = await film.page.evaluate(() => window.__filmEditor.stage.vision('v').frames);
    // Quarter-speed playback leaves software inference time to meet the preview's frame-lag budget.
    // The page clock is frozen by exact seeks, so Playwright owns the deadline.
    await film.page.waitForFunction(({ before, after, frames, profile }) => {
      const editor = window.__filmEditor;
      const video = document.querySelector('video');
      const state = editor.stage.vision('v');
      if (state.error) throw new Error(state.error);
      if (state.frames >= before + frames && state.sourceTime > after &&
          state.preview === profile && video.hasAttribute('data-film-vision-source')) return true;
      const t = video.currentTime;
      void editor.watch(t, { now: t, t, rate: 0.25 });
      return false;
    }, { before, after, frames, profile }, { timeout: 30_000 });
  };
  for (const time of [1.5, 0.4, 2, 0.4]) {
    await film.seek(time, { timeoutMs: 60000 });
    const pixel = await colour();
    assert.ok(pixel[1] > 230 && pixel[0] < 30, `background visible after cutout at ${time}: ${pixel}`);
    assert.equal(await film.page.evaluate(() => window.__filmEditor.stage.vision('v').phase), 'ready');
  }
  await film.page.evaluate(() => window.__filmEditor.stage.look('v', '--of-cutout: 1; --of-cutout-mode: 0; --of-vision-bypass: 1'));
  await expectRed('compare shows the original video');
  await film.page.evaluate(() => window.__filmEditor.stage.look('v', '--of-cutout: 1; --of-cutout-mode: 0'));
  await film.page.waitForFunction(() => document.querySelector('video').hasAttribute('data-film-vision-source'));
  assert.ok((await colour())[1] > 230);
  await watchAt(1.2);
  assert.ok((await colour())[1] > 230, 'preview uses the same effects');
  await playUntil({ after: 1.3, frames: 2, profile: 'draft' });
  await film.page.evaluate(() => window.__filmEditor.stage.look('v', '--of-beauty-smooth: 0.35'));
  await watchAt(0.2);
  const unchanged = await colour();
  assert.ok(unchanged[0] > 230, `retouching without a face preserves the source picture: ${unchanged}`);
  await playUntil({ after: 1.1, profile: 'draft' });
  const moving = await colour();
  assert.ok(moving[2] > 230 && moving[0] < 60, `processed playback shows new decoded frames after the source turns blue: ${moving}`);
  await film.page.evaluate(() => window.__filmEditor.stage.visionPreview({ mode: 'quality' }));
  await playUntil({ after: 1.3, profile: 'quality' });
  await film.page.evaluate(() => window.__filmEditor.stage.visionPreview({ mode: 'auto' }));
  await watchAt(0.4);
  await film.page.evaluate(() => window.__filmEditor.stage.look('v', ''));
  assert.equal(await film.page.locator('[data-film-vision]').count(), 0);
  assert.equal(await film.page.locator('[data-film-vision-source]').count(), 0);
  await expectRed('disabling restores the original');

  const out = join(root, 'cutout.mp4');
  render(root, '0-0.6', out, 60000);
  const pixels = execFileSync('ffmpeg', ['-v', 'error', '-i', out, '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-']);
  const at = (90 * 320 + 160) * 3;
  assert.ok(pixels[at + 1] > 220 && pixels[at] < 40, 'the encoded parallel export includes the cutout and lower track');
});

const portrait = process.env.OPENFILM_VISION_TEST_PORTRAIT;
test('real face retouching preserves the background and combines with person cutout', { timeout: 120000, skip: !portrait || !existsSync(portrait) || !portraitModels.every(cached) ? 'local portrait and cached portrait models required' : !hasFfmpeg && 'no ffmpeg' }, async () => {
  useModels(portraitModels);
  const root = mkdtempSync(join(tmpdir(), 'of-face-effects-'));
  let site, browser, film;
  try {
    copyFileSync(portrait, join(root, 'portrait.jpg'));
    execFileSync('ffmpeg', ['-v', 'error', '-loop', '1', '-i', join(root, 'portrait.jpg'), '-vf', 'scale=410:512', '-t', '2', '-r', '10', '-pix_fmt', 'yuv420p', join(root, 'v.mp4')]);
    const value = { stage: { w: 410, h: 512 }, tracks: [{ clips: [{ id: 'v', src: 'v.mp4', time: [0, 2], style: '--of-beauty-light: 0.8; --of-beauty-smooth: 0.5; --of-beauty-warm: 0.5' }] }] };
    writeFileSync(join(root, 'film.html'), filmHtml(value));
    site = await serve(root);
    browser = await chromium.launch({ headless: true, args: ['--use-angle=swiftshader'] });
    film = await FilmPage.open(browser, site.url, 'film.html');
    await film.seek(0.2, { timeoutMs: 60000 });
    const diff = await film.page.evaluate(() => {
      const video = document.querySelector('video'), output = document.querySelector('[data-film-vision]');
      const original = Object.assign(document.createElement('canvas'), { width: output.width, height: output.height });
      original.getContext('2d').drawImage(video, 0, 0);
      const a = original.getContext('2d').getImageData(0, 0, output.width, output.height).data;
      const b = output.getContext('2d').getImageData(0, 0, output.width, output.height).data;
      let changed = 0, outside = 0;
      for (let y = 0; y < output.height; y++) for (let x = 0; x < output.width; x++) {
        const i = (y * output.width + x) * 4, difference = Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2]);
        if (difference > 8) changed++;
        if (x < output.width * 0.15 || x > output.width * 0.85 || y > output.height * 0.5) outside = Math.max(outside, difference);
      }
      return { changed, outside };
    });
    assert.ok(diff.changed > 100, `the detected face is retouched: ${JSON.stringify(diff)}`);
    assert.ok(diff.outside < 5, `the background and clothing are preserved: ${JSON.stringify(diff)}`);
    await film.page.evaluate(() => window.__filmEditor.stage.look('v', '--of-cutout: 1; --of-beauty-light: 0.8'));
    await film.seek(1, { timeoutMs: 60000 });
    const alpha = await film.page.evaluate(() => {
      const canvas = document.querySelector('[data-film-vision]'), ctx = canvas.getContext('2d');
      return [ctx.getImageData(5, 5, 1, 1).data[3], ctx.getImageData(205, 110, 1, 1).data[3]];
    });
    assert.ok(alpha[0] < 30 && alpha[1] > 230, `cutout and retouching compose: ${alpha}`);
    value.tracks[0].clips[0].style = '--of-cutout: 1; --of-beauty-smooth: 0.3; --of-beauty-lip: 0.4';
    writeFileSync(join(root, 'film.html'), filmHtml(value));
    const out = join(root, 'portrait.mp4');
    render(root, '0-0.4', out, 60000);
    const pixels = execFileSync('ffmpeg', ['-v', 'error', '-i', out, '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-']);
    const corner = (5 * 410 + 5) * 3, face = (110 * 410 + 205) * 3;
    assert.ok(pixels[corner] < 15 && pixels[corner + 1] < 15 && pixels[corner + 2] < 15, 'full-quality parallel export removes the original background');
    assert.ok(pixels[face] > 80, 'full-quality parallel export preserves the face');

  } finally { await film?.close(); await browser?.close(); await site?.close(); rmSync(root, { recursive: true, force: true }); }
});

test('optional edge refinement and semantic beauty survive backward seeking and encoded export offline', {
  timeout: 180000,
  skip: !portrait || !existsSync(portrait) || !hasFfmpeg || ![...portraitModels, 'refine.onnx', 'face-regions.tflite'].every(cached)
    ? 'local portrait and optional model cache required' : false,
}, async () => {
  const root = mkdtempSync(join(tmpdir(), 'of-refined-export-'));
  let site, browser, film;
  try {
    useModels([...portraitModels, 'refine.onnx', 'face-regions.tflite']);
    execFileSync('ffmpeg', ['-v', 'error', '-loop', '1', '-i', portrait, '-vf', 'scale=410:512', '-t', '1', '-r', '5', '-pix_fmt', 'yuv420p', join(root, 'v.mp4')]);
    const style = '--of-cutout: 1; --of-cutout-mode: 4; --of-beauty-quality: 1; --of-beauty-smooth: .4; --of-beauty-blemish: .3; --of-beauty-highlights: .4; --of-beauty-lip: .2';
    writeFileSync(join(root, 'film.html'), filmHtml({ stage: { w: 410, h: 512 }, tracks: [{ clips: [{ id: 'v', src: 'v.mp4', time: [0, 1], style }] }] }));
    site = await serve(root); browser = await launch();
    film = await FilmPage.open(browser, site.url, 'film.html');
    const external = [];
    await film.page.route('**/*', (route) => { if (route.request().url().startsWith(site.url)) return route.continue(); external.push(route.request().url()); return route.abort(); });
    for (const time of [.6, .2, .6]) {
      await film.seek(time, { timeoutMs: 60000 });
      assert.equal(await film.page.evaluate(() => window.__filmEditor.stage.vision('v').phase), 'ready');
    }
    const preview = await film.page.evaluate(() => {
      const c = document.querySelector('[data-film-vision]'), x = c.getContext('2d');
      return { corner: Array.from(x.getImageData(5, 5, 1, 1).data), face: Array.from(x.getImageData(205, 110, 1, 1).data) };
    });
    assert.ok(preview.corner[3] < 20 && preview.face[3] > 230);
    const out = join(root, 'refined.mp4');
    render(root, '0-0.4', out, 120000);
    const pixels = execFileSync('ffmpeg', ['-v', 'error', '-i', out, '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-']);
    const corner = (5 * 410 + 5) * 3, face = (110 * 410 + 205) * 3;
    assert.ok(pixels[corner] < 15 && pixels[corner + 1] < 15 && pixels[corner + 2] < 15);
    for (let ch = 0; ch < 3; ch++) assert.ok(Math.abs(pixels[face + ch] - preview.face[ch]) < 20, 'encoded retouching agrees with the local preview within codec tolerance');
    assert.deepEqual(external, []);
  } finally { await film?.close(); await browser?.close(); await site?.close(); rmSync(root, { recursive: true, force: true }); }
});

/**
 * `openfilm film render` as an agent runs it, in a project marked as shown in Studio already: one never shown is shown
 * first (film-command.mjs), in a Studio started for it apart from this process (detached), which outlived every run.
 */
function render(root, range, out, timeout) {
  mkdirSync(join(root, '.openfilm'), { recursive: true });
  writeFileSync(join(root, '.openfilm', 'opened'), '');
  const bin = fileURLToPath(new URL('bin/openfilm.mjs', import.meta.resolve('openfilm/package.json')));
  execFileSync(process.execPath, [bin, 'film', 'render', root, range, '--fps', '5', '--workers', '2', '--out', out], { timeout, stdio: 'pipe' });
}

/**
 * The Studio named in `home`'s run.json asked to quit, as the CLI asks one (studio/client.mjs replace), and waited for;
 * one still there after a while is ended, its supervisor first.
 */
async function quitStudio(home) {
  let run;
  try { run = JSON.parse(readFileSync(join(home, 'run.json'), 'utf8')); } catch { return; }
  await fetch(`${run.origin}/api/quit`, { method: 'POST', headers: { 'x-studio-key': run.key }, signal: AbortSignal.timeout(5000) }).catch(() => {});
  const pids = [run.supervisor, run.pid].filter(Boolean);
  const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
  for (const end = Date.now() + 15_000; Date.now() < end && pids.some(alive);) await new Promise((r) => setTimeout(r, 100));
  for (const pid of pids.filter(alive)) process.kill(pid, 'SIGKILL');
}
