import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { crc32, deflateSync } from 'node:zlib';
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

function cicpRgba16Png(width, height, transfer, alpha16) {
  const chunk = (type, data) => {
    const out = Buffer.alloc(12 + data.length);
    out.writeUInt32BE(data.length, 0);
    out.write(type, 4, 4, 'ascii');
    data.copy(out, 8);
    out.writeUInt32BE(crc32(out.subarray(4, 8 + data.length)), 8 + data.length);
    return out;
  };
  const hdr = transfer === 16 || transfer === 18;
  const bars = [512, 768, 900].map((y10) => {
    const y = (y10 / 4 - 16) / 219, cb = (512 / 4 - 128) / 224, cr = (540 / 4 - 128) / 224;
    const [kr, kb, rc, bc] = hdr ? [0.2627, 0.0593, 1.4746, 1.8814] : [0.2126, 0.0722, 1.5748, 1.8556];
    const r = y + rc * cr, b = y + bc * cb, g = (y - kr * r - kb * b) / (1 - kr - kb);
    return [r, g, b].map((v) => Math.max(0, Math.min(65535, Math.round(v * 65535))));
  });
  const stride = 1 + width * 8;
  const raw = Buffer.alloc(height * stride);
  for (let row = 0; row < height; row++) {
    const base = row * stride;
    for (let x = 0; x < width; x++) {
      const [r, g, b] = bars[Math.min(2, Math.floor((x * 3) / width))];
      const at = base + 1 + x * 8;
      raw.writeUInt16BE(r, at);
      raw.writeUInt16BE(g, at + 2);
      raw.writeUInt16BE(b, at + 4);
      raw.writeUInt16BE(alpha16, at + 6);
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 16; ihdr[9] = 6;
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', ihdr),
    chunk('cICP', Buffer.from([hdr ? 9 : 1, transfer, 0, 1])),
    chunk('IDAT', deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

test('a paused still reload replaces its effects, pending frame and masks even at the same URL and size', { timeout: 60000 }, async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'of-still-reload-'));
  writeFileSync(join(root, 'index.html'), '<!doctype html><body>');
  const site = await serve(root);
  const browser = await chromium.launch({ headless: true, args: ['--use-angle=swiftshader'] });
  t.after(async () => {
    await browser.close();
    await site.close();
    rmSync(root, { recursive: true, force: true });
  });
  const page = await browser.newPage();
  await page.goto(site.url + '/index.html');
  const loads = [[13, 255, 'a'], [18, 255, 'b'], [13, 160], [13, 80]];
  let load = -1, heads = 0;
  await page.route('**/reload.png', (route) => {
    const head = route.request().method() === 'HEAD';
    if (head) heads++; else load++;
    const [transfer, alpha, version] = loads[load];
    return route.fulfill({
      contentType: 'image/png', headers: { 'cache-control': 'no-store', ...(version && { 'x-openfilm-media-id': version }) },
      body: head ? '' : cicpRgba16Png(384, 216, transfer, alpha * 257),
    });
  });
  // Read the input alpha as a mask, exercising the real worker caches without downloading a model.
  await page.route('**/vision-analyzer.mjs', (route) => route.fulfill({
    contentType: 'text/javascript',
    body: `
      export function clearFrameAnalysis() {}
      export function analyzeFrame({ frame }) {
        const ctx = new OffscreenCanvas(1, 1).getContext('2d');
        ctx.drawImage(frame, 0, 0, 1, 1);
        return { person: { w: 1, h: 1, data: new Uint8Array([ctx.getImageData(0, 0, 1, 1).data[3]]) } };
      }
    `,
  }));
  const result = await page.evaluate(async () => {
    const { drawVideoEffects, effectsPicture, videoEffectsState, findPeople, peopleIn } = await import('/__film/video-effects.mjs');
    const img = document.body.appendChild(new Image());
    img.style.cssText = 'visibility:visible;--of-body-slim:0.05';
    const clip = { id: 'p', el: img, src: 'reload.png', shown: true };
    const reload = async () => {
      img.removeAttribute('src');
      await new Promise((r) => requestAnimationFrame(r));
      await new Promise((ok, fail) => { img.onload = ok; img.onerror = fail; img.src = '/reload.png'; });
    };
    const draw = () => drawVideoEffects(clip, 0, false, { playing: false });
    const frames = () => videoEffectsState(clip).frames;
    const masks = [], stamps = [];
    const post = Worker.prototype.postMessage;
    let hold;
    Worker.prototype.postMessage = function (msg, ...rest) {
      if (msg.type === 'people') stamps.push(msg.sourceVersion);
      if (hold) { hold(() => post.call(this, msg, ...rest)); hold = null; return; }
      return post.call(this, msg, ...rest);
    };
    const mask = async () => {
      if (peopleIn(clip)) throw new Error('the new picture inherited the last mask');
      await findPeople(clip, { exact: true });
      masks.push(peopleIn(clip).data[0]);
    };
    await reload(); await draw(); await mask();
    await reload(); await draw(); await draw(); await mask();
    const count = frames();
    const rgb = (ctx) => [...ctx.getImageData(192, 108, 1, 1).data].slice(0, 3);
    const ctx = new OffscreenCanvas(384, 216).getContext('2d', { colorSpace: 'srgb' });
    ctx.drawImage(img, 0, 0);
    const want = rgb(ctx), got = rgb(effectsPicture(clip).getContext('2d'));
    // The old worker reply arrives after the replacement loads but before the next draw.
    img.style.setProperty('--of-body-slim', '0.08');
    const held = new Promise((resolve) => { hold = resolve; });
    const pending = draw(), release = await held;
    await reload(); release(); await pending;
    const late = frames();
    await draw(); await mask();
    await reload(); await mask();
    return { count, got, want, late, final: frames(), masks, stamps };
  });
  assert.equal(result.count, 2, 'one paused draw per load, with unchanged draws reused');
  assert.ok(result.got.every((v, i) => Math.abs(v - result.want[i]) <= 4), `HLG reload: ${result.got} vs ${result.want}`);
  assert.equal(result.late, 2, 'the previous load cannot paint its late reply');
  assert.equal(result.final, 3);
  assert.equal(heads, 4);
  assert.deepEqual(result.stamps, ['a', 'b', null, null]);
  assert.deepEqual(result.masks, [255, 255, 160, 80], 'even unversioned replacement bytes get their own analysis');
});

test('ungraded HLG and PQ video frames and stills tone-map to sRGB before WebGL effects while preserving alpha and LUT inputs', { timeout: 90000 }, async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'of-hdr-effects-'));
  let site, browser;
  t.after(async () => {
    try { await Promise.all([browser?.close(), site?.close()]); }
    finally { rmSync(root, { recursive: true, force: true }); }
  });
  writeFileSync(join(root, 'hdr-alpha.png'), cicpRgba16Png(384, 216, 18, 32768));
  writeFileSync(join(root, 'swap.png'), cicpRgba16Png(384, 216, 13, 65535));
  writeFileSync(join(root, 'film.html'), filmHtml({
    stage: { w: 384, h: 216 },
    tracks: [{ clips: [{ id: 'p', src: 'hdr-alpha.png', time: [0, 1], style: '--of-body-slim: 0.05' }] }],
  }));
  site = await serve(root);
  browser = await chromium.launch({ headless: true, args: ['--use-angle=swiftshader'] });
  const film = await FilmPage.open(browser, site.url, 'film.html');
  try {
    await film.seek(0.2, { timeoutMs: 30000 });
    const stillCheck = await film.page.evaluate(async () => {
      const { effectsPicture } = await import('/__film/video-effects.mjs');
      const clip = window.__filmEditor.stage.clips().find((c) => c.id === 'p');
      const out = effectsPicture(clip);
      const ctx = out.getContext('2d');
      const refCanvas = new OffscreenCanvas(384, 216);
      const refCtx = refCanvas.getContext('2d', { colorSpace: 'srgb' });
      refCtx.imageSmoothingQuality = 'high';
      refCtx.drawImage(clip.el, 0, 0, 384, 216);
      const straight = await createImageBitmap(refCanvas, { premultiplyAlpha: 'none' });
      const readCanvas = new OffscreenCanvas(384, 216);
      const readCtx = readCanvas.getContext('2d');
      readCtx.globalCompositeOperation = 'copy';
      readCtx.drawImage(straight, 0, 0);
      straight.close();
      const at = (g, x) => [...g.getImageData(x, 108, 1, 1).data];
      return {
        got: [64, 192, 320].map((x) => at(ctx, x)),
        want: [64, 192, 320].map((x) => at(readCtx, x)),
      };
    });
    for (let b = 0; b < 3; b++) {
      assert.ok(stillCheck.got[b][3] >= 126 && stillCheck.got[b][3] <= 129, `50% alpha preserved on bar ${b}: ${stillCheck.got[b]}`);
      for (let ch = 0; ch < 3; ch++) {
        assert.ok(Math.abs(stillCheck.got[b][ch] - stillCheck.want[b][ch]) <= 4,
          `bar ${b} ch ${ch}: got ${stillCheck.got[b]} vs straight sRGB ${stillCheck.want[b]}`);
      }
    }
    assert.ok(stillCheck.got[0][0] > 100 && stillCheck.got[1][1] < 230, `neither double-premultiplied nor blown out: ${JSON.stringify(stillCheck.got)}`);

    for (const [bg, minMid, maxBright] of [['#000000', 45, 130], ['#ffffff', 170, 248]]) {
      await film.page.evaluate(async (color) => {
        document.body.style.background = color;
        await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
      }, bg);
      const png = await film.page.screenshot({ type: 'png' });
      if (hasFfmpeg) {
        const rgb = execFileSync('ffmpeg', ['-v', 'error', '-i', 'pipe:0', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'], { input: png });
        const midR = rgb[(108 * 384 + 64) * 3], brightG = rgb[(108 * 384 + 192) * 3 + 1];
        assert.ok(midR >= minMid && brightG <= maxBright, `composited over ${bg}: midR=${midR} brightG=${brightG}`);
      }
    }

    // Reloading HDR bytes onto the same <img> element at the same URL and size must reclassify as HDR.
    let serveHdrSwap = false;
    const hlgOpaque = cicpRgba16Png(384, 216, 18, 65535);
    await film.page.route('**/swap.png', (route) => serveHdrSwap
      ? route.fulfill({ contentType: 'image/png', headers: { 'cache-control': 'no-store' }, body: hlgOpaque })
      : route.continue());
    const reloadBefore = await film.page.evaluate(async () => {
      const { drawVideoEffects, effectsPicture } = await import('/__film/video-effects.mjs');
      const img = new Image();
      img.style.cssText = 'position:absolute;left:0;top:0;width:384px;height:216px;--of-body-slim:0.05';
      document.body.append(img);
      window.__swapImg = img;
      await new Promise((ok, fail) => { img.onload = ok; img.onerror = fail; img.src = '/swap.png'; });
      const probe = new VideoFrame(img, { timestamp: 0 });
      const transfer = probe.colorSpace?.transfer ?? null;
      probe.close();
      const c = (window.__swapClip = { id: 'swap', src: 'swap.png', el: img, shown: true });
      await drawVideoEffects(c, 0, true, { playing: false });
      return { transfer, pixel: [...effectsPicture(c).getContext('2d').getImageData(192, 108, 1, 1).data.slice(0, 3)] };
    });
    assert.equal(reloadBefore.transfer, 'iec61966-2-1');
    assert.ok(reloadBefore.pixel[1] > 190, `initial SDR load drawn: ${reloadBefore.pixel}`);
    serveHdrSwap = true;
    const reloadAfter = await film.page.evaluate(async () => {
      const { drawVideoEffects, effectsPicture, clearVideoEffects } = await import('/__film/video-effects.mjs');
      const img = window.__swapImg, c = window.__swapClip;
      const sent = [];
      const origPost = Worker.prototype.postMessage;
      Worker.prototype.postMessage = function (msg, ...rest) {
        if (msg?.src === 'swap.png') sent.push([Boolean(msg.sdr), Boolean(msg.frame)]);
        return origPost.call(this, msg, ...rest);
      };
      try {
        img.removeAttribute('src');
        await new Promise((r) => requestAnimationFrame(r));
        await new Promise((ok, fail) => { img.onload = ok; img.onerror = fail; img.src = '/swap.png'; });
        const probe = new VideoFrame(img, { timestamp: 0 });
        const transfer = probe.colorSpace?.transfer ?? null;
        probe.close();
        await drawVideoEffects(c, 0, true, { playing: false });
        const pixel = [...effectsPicture(c).getContext('2d').getImageData(192, 108, 1, 1).data.slice(0, 3)];
        const ref = new OffscreenCanvas(384, 216);
        const rctx = ref.getContext('2d', { colorSpace: 'srgb' });
        rctx.imageSmoothingQuality = 'high';
        rctx.drawImage(img, 0, 0, 384, 216);
        const want = [...rctx.getImageData(192, 108, 1, 1).data.slice(0, 3)];
        img.style.setProperty('--of-body-slim', '0.08');
        await drawVideoEffects(c, 0, true, { playing: false });
        return { transfer, pixel, want, sent };
      } finally {
        Worker.prototype.postMessage = origPost;
        clearVideoEffects(c);
        img.remove();
      }
    });
    assert.equal(reloadAfter.transfer, 'hlg');
    for (let ch = 0; ch < 3; ch++) {
      assert.ok(Math.abs(reloadAfter.pixel[ch] - reloadAfter.want[ch]) <= 4,
        `same-element reload ch ${ch}: got ${reloadAfter.pixel} vs ${reloadAfter.want}`);
    }
    assert.deepEqual(reloadAfter.sent, [[true, true], [true, false]],
      'sender flags sdr on both initial capture and texture-reused slider redraw');
    await film.page.unroute('**/swap.png');

    const videoCheck = await film.page.evaluate(async () => {
      const { drawVideoEffects, effectsPicture, clearVideoEffects, videoEffectsState } = await import('/__film/video-effects.mjs');
      const w = 384, h = 216;
      const makeFrame = (format, transfer, timestamp) => {
        const hdr = transfer !== 'bt709';
        const ten = format === 'I420P10';
        const ys = ten ? [512, 768, 900] : [128, 192, 225];
        const cb = ten ? 512 : 128, cr = ten ? 540 : 135;
        const yCount = w * h, cCount = (w / 2) * (h / 2);
        const Plane = ten ? Uint16Array : Uint8Array;
        const data = new Plane(yCount + cCount * 2);
        for (let row = 0; row < h; row++) {
          for (let x = 0; x < w; x++) data[row * w + x] = ys[Math.min(2, Math.floor((x * 3) / w))];
        }
        data.fill(cb, yCount, yCount + cCount);
        data.fill(cr, yCount + cCount);
        return new VideoFrame(data, {
          format, codedWidth: w, codedHeight: h, timestamp,
          colorSpace: { primaries: hdr ? 'bt2020' : 'bt709', transfer, matrix: hdr ? 'bt2020-ncl' : 'bt709', fullRange: false },
        });
      };

      const rows = [];
      for (const format of ['I420', 'I420P10']) {
        for (const transfer of ['hlg', 'pq', 'bt709']) {
          const gen = new MediaStreamTrackGenerator({ kind: 'video' });
          const writer = gen.writable.getWriter();
          const v = document.createElement('video');
          v.muted = true; v.playsInline = true;
          v.style.cssText = 'position:absolute;left:0;top:0;width:384px;height:216px;--of-body-slim:0.05';
          document.body.append(v);
          let ts = 0, alive = true, feed = 0;
          const c = { id: `${format}-${transfer}`, src: `${format}-${transfer}.mp4`, el: v, shown: true };
          try {
            v.srcObject = new MediaStream([gen]);
            feed = setInterval(() => {
              if (!alive || !(writer.desiredSize > 0)) return;
              const vf = makeFrame(format, transfer, (ts += 33333));
              writer.write(vf).catch(() => {}).finally(() => vf.close());
            }, 25);
            const presented = new Promise((done, fail) => {
              const timer = setTimeout(() => fail(new Error(`timed out presenting ${format} ${transfer}`)), 10000);
              v.requestVideoFrameCallback(() => { clearTimeout(timer); done(); });
            });
            const first = makeFrame(format, transfer, 0);
            await writer.write(first); first.close();
            await v.play();
            await presented;
            alive = false; clearInterval(feed); feed = 0;

            const probe = new VideoFrame(v);
            const seenTransfer = probe.colorSpace?.transfer ?? null;
            probe.close();

            const ref = new OffscreenCanvas(w, h);
            const rctx = ref.getContext('2d', { colorSpace: 'srgb' });
            rctx.drawImage(v, 0, 0, w, h);
            const at = (g, x) => [...g.getImageData(x, 108, 1, 1).data.slice(0, 3)];
            const want = [64, 192, 320].map((x) => at(rctx, x));

            await drawVideoEffects(c, 0, true, { playing: false });
            const out = effectsPicture(c).getContext('2d');
            const got = [64, 192, 320].map((x) => at(out, x));
            let lutBlue = null, lutFallback = null;
            if (format === 'I420P10' && transfer === 'hlg') {
              await drawVideoEffects(c, 0, true, {
                playing: false,
                lut: {
                  revision: 1,
                  capture: async () => {
                    const b = new OffscreenCanvas(w, h), bx = b.getContext('2d');
                    bx.fillStyle = 'rgb(17, 111, 201)'; bx.fillRect(0, 0, w, h);
                    return b.transferToImageBitmap();
                  },
                },
              });
              lutBlue = at(effectsPicture(c).getContext('2d'), 192);
              const beforeFrames = videoEffectsState(c).frames;
              void drawVideoEffects(c, v.currentTime || 0.04, false, {
                playing: true,
                lut: { revision: 2, capture: () => null },
              });
              const realClock = () => window.filmHost?.now?.() ?? performance.now();
              const deadline = realClock() + 5000;
              while (videoEffectsState(c).frames <= beforeFrames) {
                if (videoEffectsState(c).error) throw new Error(videoEffectsState(c).error);
                if (realClock() > deadline) throw new Error('timed out waiting for playing LUT fallback frame');
                await new Promise((r) => setTimeout(r, 20));
              }
              lutFallback = at(effectsPicture(c).getContext('2d'), 192);
            }
            rows.push({ format, transfer, seenTransfer, got, want, lutBlue, lutFallback });
          } finally {
            alive = false;
            if (feed) clearInterval(feed);
            clearVideoEffects(c);
            v.pause();
            v.srcObject = null;
            v.remove();
            await writer.close().catch(() => {});
            gen.stop();
          }
        }
      }
      return rows;
    });

    for (const row of videoCheck) {
      assert.equal(row.seenTransfer, row.transfer);
      for (let b = 0; b < 3; b++) {
        for (let ch = 0; ch < 3; ch++) {
          assert.ok(Math.abs(row.got[b][ch] - row.want[b][ch]) <= 4,
            `${row.format} ${row.transfer} bar ${b} ch ${ch}: got ${row.got[b]} vs sRGB 2D ${row.want[b]}`);
        }
      }
      if (row.transfer === 'hlg') {
        assert.ok(row.got[1][1] < 230, `${row.format} HLG bright bar is not clipped white: ${row.got[1]}`);
        assert.ok(row.got[2][1] - row.got[1][1] > 15, `${row.format} HLG preserves highlight separation: ${row.got[1]} -> ${row.got[2]}`);
      } else if (row.transfer === 'pq') {
        assert.ok(row.got[0][0] < 230 && row.got[1][1] < 230, `${row.format} PQ bars are not clipped white: ${JSON.stringify(row.got)}`);
      }
      if (row.lutBlue) {
        assert.deepEqual(row.lutBlue, [17, 111, 201], 'explicit LUT capture is used as-is');
        for (let ch = 0; ch < 3; ch++) {
          assert.ok(Math.abs(row.lutFallback[ch] - row.want[1][ch]) <= 4,
            `null LUT capture while playing tone-maps HDR fallback ch ${ch}: got ${row.lutFallback} vs ${row.want[1]}`);
        }
      }
    }

    // Tone-mapped HDR analysis entries (\0sdr) must miss stale unmapped disk caches (both face v7 and matte v5),
    // leave unrelated SDR disk caches intact, and never collide with unmapped findPeople() inputs in the same worker.
    await film.page.route('**/vision-analyzer.mjs', (route) => route.fulfill({
      contentType: 'text/javascript',
      body: `
        const seen = new Map();
        export async function analyzeFrame({ src, settings }) {
          const key = src + ':' + (settings.mode ?? '-');
          if (!seen.has(key)) seen.set(key, src.endsWith('\\0sdr') ? 200 : 40);
          const alpha = seen.get(key);
          return { faceCount: 0, person: { w: 1, h: 1, data: new Uint8Array([alpha]) } };
        }
        export function clearFrameAnalysis() { seen.clear(); }
      `,
    }));
    const cacheAndOrder = await film.page.evaluate(async () => {
      const { storeAnalysis } = await import('/__film/vision-cache.mjs');
      const { analysisVariant } = await import('/__film/vision-preview.mjs');
      const { VISION_MODELS } = await import('/__film/vision-models.mjs');
      const models = Object.values(VISION_MODELS).map((m) => m.sha256).join(':');
      const worker = new Worker('/__film/vision-worker.mjs', { type: 'module' });
      const ask = (msg, transfer = []) => new Promise((resolve, reject) => {
        worker.onerror = (e) => reject(new Error(e.message));
        worker.onmessage = ({ data }) => {
          if (data.phase === 'error') reject(new Error(data.error));
          if (data.phase === 'ready') resolve(data);
        };
        worker.postMessage(msg, transfer);
      });
      const out = [];
      for (const [id, ver, settings, sdr] of [
        [1, '5:' + models, { cutout: true, mode: 0 }, false],
        [2, '5:' + models, { cutout: true, mode: 0 }, true],
        [3, '7:' + models, { light: 0.5 }, false],
        [4, '7:' + models, { light: 0.5 }, true],
      ]) {
        const sourceVersion = 'shared-clip';
        const key = [ver, sourceVersion, '0.000000', '8/8', analysisVariant(settings), 'quality'].join('\0');
        await storeAnalysis(key, { faceCount: 0, person: { w: 1, h: 1, data: new Uint8Array([10]) } }, 1);
        const frame = await createImageBitmap(new ImageData(8, 8));
        const reply = await ask({ id, sourceVersion, settings, sdr, time: 0, playing: false, frame }, [frame]);
        reply.bitmap?.close();
        out.push(reply.meta.cache);
      }
      // Same-session order check: unmapped people request (sdr: false) before mapped cutout (sdr: true) on identical sourceVersion/mode.
      const f1 = await createImageBitmap(new ImageData(8, 8));
      const people = await ask({ id: 5, type: 'people', sourceVersion: 'order-clip', settings: { cutout: true, mode: 1 }, sdr: false, time: 0, exact: true, frame: f1 }, [f1]);
      const srcImg = new ImageData(8, 8); srcImg.data.fill(255);
      const f2 = await createImageBitmap(srcImg);
      const renderReply = await ask({ id: 6, sourceVersion: 'order-clip', settings: { cutout: true, mode: 1 }, sdr: true, time: 0, exact: true, frame: f2 }, [f2]);
      const readC = new OffscreenCanvas(8, 8), readX = readC.getContext('2d');
      readX.globalCompositeOperation = 'copy'; readX.drawImage(renderReply.bitmap, 0, 0);
      renderReply.bitmap.close();
      const renderedAlpha = readX.getImageData(4, 4, 1, 1).data[3];
      worker.terminate();
      return { caches: out, peopleAlpha: people.meta.people.data[0], renderedAlpha };
    });
    assert.deepEqual(cacheAndOrder.caches, ['disk', null, 'disk', null],
      'SDR hits existing v5/v7 disk caches while tone-mapped HDR misses stale unmapped v5/v7 entries');
    assert.equal(cacheAndOrder.peopleAlpha, 40);
    assert.ok(cacheAndOrder.renderedAlpha >= 195, `mapped cutout does not collide with unmapped people mask: ${cacheAndOrder.renderedAlpha}`);
  } finally {
    await film.close();
  }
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
