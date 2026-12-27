import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { studioHomeDir } from 'openfilm/kernel/locations';
import { VISION_MODELS } from 'openfilm/kernel/vision-models';
import { chromium } from 'playwright-core';
import { filmHtml, readFilmFile } from '@openfilm/film';
import { openProject } from 'openfilm/kernel/server/projects';
import { startStudio } from 'openfilm/server';

const cache = join(studioHomeDir(), 'cache/vision/1');
const models = Object.keys(VISION_MODELS).filter(name => name.startsWith('sam2-') || name === 'lama.onnx');
const cached = models.every(name => existsSync(join(cache, name)));
const encoders = spawnSync('ffmpeg', ['-v', 'error', '-encoders'], { encoding: 'utf8', windowsHide: true }).stdout;
const binaries = encoders?.includes('libx264 ') && spawnSync('ffprobe', ['-version'], { stdio: 'ignore', windowsHide: true }).status === 0;
const width = 640, height = 360, frames = 24, fps = 12;
const center = frame => 100 + Math.round(440 * frame / (frames - 1));
const shade = (x, y) => (Math.floor(x / 40) + Math.floor(y / 40)) % 2 * 85;
const ffmpeg = (args, input) => execFileSync('ffmpeg', ['-v', 'error', '-nostdin', ...args], { input, windowsHide: true, maxBuffer: 32 << 20 });

// The checkerboard underneath the ball is known even when the ball covers it.
function shoot(file) {
  const rgb = Buffer.alloc(width * height * frames * 3);
  let p = 0;
  for (let f = 0; f < frames; f++) {
    const cx = center(f);
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
      const ball = (x - cx) ** 2 + (y - height / 2) ** 2 <= 36 ** 2;
      const light = shade(x, y);
      rgb[p++] = ball ? 247 : 48 + light;
      rgb[p++] = ball ? 86 : 78 + light;
      rgb[p++] = ball ? 25 : 100 + light;
    }
  }
  ffmpeg(['-f', 'rawvideo', '-pix_fmt', 'rgb24', '-s', `${width}x${height}`, '-framerate', String(fps), '-i', '-',
    '-f', 'lavfi', '-i', 'sine=frequency=440:duration=2:sample_rate=48000',
    '-c:v', 'libx264', '-crf', '14', '-pix_fmt', 'yuv420p', '-c:a', 'aac', file], rgb);
}

function checkResult(file) {
  const { streams } = JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-show_streams', '-of', 'json', file], { windowsHide: true }));
  const video = streams.find(s => s.codec_type === 'video');
  assert.deepEqual([video.width, video.height], [width, height]);
  assert.ok(streams.some(s => s.codec_type === 'audio'), 'the new file keeps the audio track');
  const audio = ffmpeg(['-i', file, '-map', '0:a:0', '-ac', '1', '-ar', '8000', '-f', 's16le', '-']);
  assert.ok(Math.abs(audio.length / 16000 - 2) < .1, 'two seconds of audio');
  for (const start of [1000, 26000]) {
    let peak = 0;
    for (let i = start; i < start + 2000; i += 2) peak = Math.max(peak, Math.abs(audio.readInt16LE(i)));
    assert.ok(peak > 2000, 'the tone is audible at both ends of the result');
  }

  // Sample the result at the source frame rate, even if the project timeline uses a different rate.
  const rgb = ffmpeg(['-i', file, '-vf', 'fps=' + fps, '-pix_fmt', 'rgb24', '-f', 'rawvideo', '-']);
  assert.equal(rgb.length, width * height * frames * 3);
  for (let f = 0; f < frames; f++) {
    let error = 0;
    for (let y = 160; y < 200; y++) for (let x = center(f) - 20; x < center(f) + 20; x++) {
      const i = ((f * height + y) * width + x) * 3, light = shade(x, y);
      error += Math.abs(rgb[i] - 48 - light) + Math.abs(rgb[i + 1] - 78 - light) + Math.abs(rgb[i + 2] - 100 - light);
    }
    assert.ok(error / 4800 < 20, `frame ${f} did not restore the checkerboard: mean error ${error / 4800}`);
  }
}

test('locally erase a moving object, compare both videos, apply and undo without changing the source', {
  timeout: 300_000, skip: !binaries ? 'requires FFmpeg with libx264 and ffprobe' : !cached && 'requires the optional SAM 2.1 and LaMa cache',
}, async t => {
  const scratch = await mkdtemp(join(tmpdir(), 'of-erase-ui-'));
  const saved = new Map();
  let studio, browser;
  for (const key of ['HOME', 'SHARED_HOME', 'LIBRARY', 'SAVED', 'EXPORTS', 'SKILLS', 'TRASH_DIR']) {
    const name = 'OPENFILM_' + key;
    saved.set(name, process.env[name]);
    process.env[name] = join(scratch, key.toLowerCase());
  }
  t.after(async () => {
    await browser?.close();
    await studio?.close();
    for (const [key, value] of saved) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    await rm(scratch, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  });
  const local = join(studioHomeDir(), 'cache/vision/1');
  await mkdir(local, { recursive: true });
  for (const model of models) await copyFile(join(cache, model), join(local, model));
  const root = join(process.env.OPENFILM_LIBRARY, 'Erase'), html = join(root, 'film.html'), src = 'assets/ball.mp4';
  await mkdir(join(root, 'assets'), { recursive: true });
  shoot(join(root, src));
  const before = await readFile(join(root, src));
  await writeFile(html, filmHtml({ stage: { w: width, h: height }, tracks: [{ clips: [{ id: 'ball', src, time: [0, 2] }] }] }));
  const project = await openProject(root);
  studio = await startStudio({ port: 0, openBrowser: () => {}, editorDir: process.env.OPENFILM_TEST_EDITOR_DIR });
  browser = await chromium.launch({ headless: true });
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 }, locale: 'zh-CN', reducedMotion: 'reduce' });
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.addInitScript(() => {
    localStorage.setItem('openfilm.language', 'zh-CN');
    localStorage.setItem('openfilm.workspace.current.v3', JSON.stringify({ version: 3, arrangements: { cut: { mode: 'cut', tree: null, assets: {} } } }));
  });
  await page.goto(`${studio.origin}/projects/${project.id}?key=${studio.key}`);
  await page.locator('[data-block-kind="video"][data-block-title="ball.mp4"]').click({ position: { x: 24, y: 10 } });
  await page.locator('[data-inspector-pages]').getByRole('tab', { name: '抠像', exact: true }).click();
  const shot = async name => {
    if (process.env.OPENFILM_TEST_ARTIFACTS)
      await page.screenshot({ path: join(process.env.OPENFILM_TEST_ARTIFACTS, name + '.png') });
  };
  await page.locator('[data-erase-open]').scrollIntoViewIfNeeded();
  await shot('erase-entry');
  await page.locator('[data-erase-open]').click();
  const dialog = page.locator('[data-erase-dialog]');
  const step = async (selector, timeout = 60_000) => {
    await dialog.locator(selector + ', [role="alert"], [data-erase-limit]').first().waitFor({ timeout });
    assert.ok(await dialog.locator(selector).isVisible(), await dialog.innerText());
  };
  const ready = (selector, time) => page.waitForFunction(([selector, time]) => {
    const video = document.querySelector(selector);
    return video?.readyState >= 2 && !video.seeking && Math.abs(video.currentTime - time) < .05;
  }, [selector, time]);
  await step('[data-track-picture]');
  assert.equal(await dialog.locator('[data-track-tool="box"]').getAttribute('aria-pressed'), 'true');
  await dialog.locator('input[type="range"]').press('Home');
  await ready('[data-erase-dialog] video', 0);
  const rect = await dialog.locator('[data-track-picture]').boundingBox();
  const move = (x, y) => page.mouse.move(rect.x + rect.width * x / width, rect.y + rect.height * y / height);
  await move(60, 140);
  await page.mouse.down();
  await move(140, 220);
  await page.mouse.up();
  await dialog.locator('[data-track-preview]').click();
  await step('[data-track-mask]');
  await dialog.locator('[data-track-start]').click();
  await step('[data-erase-start]', 150_000);
  await step('[data-track-mask]');
  await dialog.locator('[data-erase-reference]').click();
  assert.equal(await dialog.locator('[data-erase-reference]').getAttribute('aria-pressed'), 'true');
  await dialog.locator('[data-track-tool="protect"]').click();
  const all = dialog.locator('[data-erase-all]');
  assert.ok(!(await all.isChecked()));
  await all.check();
  const brush = dialog.locator('[data-erase-strokes]');
  await brush.click({ position: { x: 40, y: 40 } });
  await step('[data-erase-all-count]');
  await dialog.locator('[data-erase-undo]').click();
  assert.equal(await dialog.locator('[data-erase-all-count]').count(), 0);
  await all.uncheck();
  await dialog.locator('[data-track-tool="paint"]').click();
  await brush.click({ position: { x: 100, y: 180 } });
  assert.ok(await dialog.locator('[data-erase-undo]').isEnabled());
  await shot('erase-ui');
  await dialog.locator('[data-erase-start]').click();
  await step('[data-erase-path]', 100_000);
  const path = await dialog.locator('[data-erase-path]').innerText();
  assert.notEqual(path, src);
  await ready('[data-erase-result="after"]', 0);
  await dialog.locator('[data-erase-play]').click();
  await page.waitForFunction(() => document.querySelector('[data-erase-result="after"]')?.currentTime > .1);
  await dialog.locator('[data-erase-play]').click();
  await dialog.locator('input[type="range"]').fill('1');
  await ready('[data-erase-result="after"]', 1);
  const after = await dialog.locator('[data-erase-result]').evaluate(v => v.currentSrc);
  await dialog.locator('[data-erase-original]').click();
  await ready('[data-erase-result="original"]', 1);
  assert.notEqual(await dialog.locator('[data-erase-result]').evaluate(v => v.currentSrc), after);
  await shot('erase-original');
  await dialog.locator('[data-erase-after]').click();
  await ready('[data-erase-result="after"]', 1);
  await shot('erase-review');
  checkResult(join(root, path));

  const clip = async () => readFilmFile(await readFile(html, 'utf8')).doc.tracks[0].clips[0];
  const savedSource = async expected => {
    for (let i = 0; i < 100; i++) {
      if ((await clip()).src === expected) return;
      await page.waitForTimeout(60);
    }
    assert.equal((await clip()).src, expected);
  };
  assert.equal((await clip()).src, src, 'preview does not edit the timeline');
  await dialog.locator('[data-erase-apply]').click();
  await dialog.waitFor({ state: 'detached' });
  await savedSource(path);
  assert.equal((await clip()).id, 'ball');
  await page.keyboard.press('ControlOrMeta+z');
  await savedSource(src);
  assert.deepEqual((await clip()).time, [0, 2]);
  assert.deepEqual(await readFile(join(root, src)), before);
  assert.deepEqual(errors, []);
});
