import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright-core';
import { filmHtml } from '@openfilm/film';
import { openProject } from 'openfilm/kernel/server/projects';
import { startStudio } from 'openfilm/server';

const hasFfmpeg = (() => { try { execFileSync('ffmpeg', ['-version'], { stdio: 'ignore' }); return true; } catch { return false; } })();

test('the bar under the picture has no volume, and a film muted in full screen is heard again on leaving it', { timeout: 60_000, skip: !hasFfmpeg && 'no ffmpeg' }, async () => {
  const scratch = await mkdtemp(join(tmpdir(), 'of-viewer-bar-'));
  const names = ['HOME', 'SHARED_HOME', 'LIBRARY', 'SAVED', 'EXPORTS', 'TRASH_DIR'];
  const saved = new Map(names.map((name) => [`OPENFILM_${name}`, process.env[`OPENFILM_${name}`]]));
  for (const name of names) process.env[`OPENFILM_${name}`] = join(scratch, name.toLowerCase());
  let studio, browser;
  try {
    const root = join(process.env.OPENFILM_LIBRARY, 'Loud');
    await mkdir(root, { recursive: true });
    execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=320x180:rate=25:duration=30',
      '-f', 'lavfi', '-i', 'sine=duration=30', '-pix_fmt', 'yuv420p', join(root, 'clip.mp4')]);
    await writeFile(join(root, 'film.html'), filmHtml({ stage: { w: 320, h: 180 }, tracks: [{ clips: [{ id: 'one', src: 'clip.mp4', time: [0, 30] }] }] }));
    const project = await openProject(root);
    studio = await startStudio({ port: 0, openBrowser: () => {}, editorDir: process.env.OPENFILM_TEST_EDITOR_DIR });
    browser = await chromium.launch({ headless: true, args: ['--use-angle=swiftshader', '--autoplay-policy=no-user-gesture-required'] });
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 }, locale: 'en-US', reducedMotion: 'reduce' });
    page.setDefaultTimeout(15_000);
    /* a meter on whatever is sent to the speakers */
    await page.addInitScript(() => {
      const meters = [];
      window.peak = () => Math.max(0, ...meters.flatMap((meter) => { const wave = new Float32Array(meter.fftSize); meter.getFloatTimeDomainData(wave); return [...wave].map(Math.abs); }));
      const connect = AudioNode.prototype.connect;
      AudioNode.prototype.connect = function (to, ...rest) {
        if (to === this.context.destination && !(this.context instanceof OfflineAudioContext)) {
          const meter = this.context.createAnalyser();
          connect.call(this, meter);
          meters.push(meter);
        }
        return connect.call(this, to, ...rest);
      };
    });
    await page.goto(`${studio.origin}/projects/${project.id}?key=${studio.key}`);
    await page.locator('[data-page-front] [data-viewer-picture] iframe[title="film"]:not([data-loading])').waitFor();
    const bar = page.locator('[data-page-front] [data-project-player]');
    await bar.getByRole('button', { name: 'Play', exact: true }).click();
    await page.waitForFunction(() => window.peak() > 0.1);
    assert.equal(await bar.getByRole('slider', { name: 'Volume' }).count(), 0);
    assert.equal(await bar.getByRole('button', { name: 'Mute', exact: true }).count(), 0);

    await bar.getByRole('button', { name: 'Full screen', exact: true }).click();
    await page.waitForFunction(() => document.fullscreenElement);
    await page.keyboard.press('m');
    await page.waitForFunction(() => window.peak() === 0);
    await page.evaluate(() => document.exitFullscreen());
    await page.waitForFunction(() => !document.fullscreenElement && window.peak() > 0.1);
  } finally {
    await browser?.close();
    await studio?.close();
    for (const [name, value] of saved) { if (value === undefined) delete process.env[name]; else process.env[name] = value; }
    await rm(scratch, { recursive: true, force: true });
  }
});

test('a narrow viewer keeps Play reachable with zoom, mark and loop showing', { timeout: 60_000 }, async (t) => {
  const scratch = await mkdtemp(join(tmpdir(), 'of-narrow-viewer-'));
  const saved = new Map();
  for (const name of ['HOME', 'SHARED_HOME', 'LIBRARY', 'SAVED', 'EXPORTS', 'TRASH_DIR']) {
    const key = 'OPENFILM_' + name;
    saved.set(key, process.env[key]);
    process.env[key] = join(scratch, name);
  }
  let studio, browser;
  t.after(async () => {
    await browser?.close();
    await studio?.close();
    for (const [key, value] of saved) { if (value === undefined) delete process.env[key]; else process.env[key] = value; }
    await rm(scratch, { recursive: true, force: true, maxRetries: 5 });
  });
  const root = join(process.env.OPENFILM_LIBRARY, 'Narrow');
  await mkdir(root, { recursive: true });
  await writeFile(join(root, 'card.html'), '<!doctype html><body><script>window.film={duration:30,width:320,height:180,frame(){}}</script>');
  await writeFile(join(root, 'film.html'), filmHtml({ stage: { w: 320, h: 180 }, tracks: [{ clips: [{ id: 'card', src: 'card.html', time: [0, 30] }] }] }));
  const project = await openProject(root);
  studio = await startStudio({ port: 0, openBrowser: () => {}, editorDir: process.env.OPENFILM_TEST_EDITOR_DIR });
  browser = await chromium.launch({ headless: true, args: ['--use-angle=swiftshader'] });
  const page = await browser.newPage({ viewport: { width: 1080, height: 800 }, locale: 'en-US', reducedMotion: 'reduce' });
  page.setDefaultTimeout(15_000);
  await page.addInitScript(() => { window.openfilmHost = { version: 1, refer: () => {}, onCommand: () => {} }; });
  await page.goto(`${studio.origin}/projects/${project.id}?key=${studio.key}`);
  const picture = page.locator('[data-page-front] [data-viewer-picture]');
  await picture.locator('iframe[title="film"]:not([data-loading])').waitFor();
  const bar = page.locator('[data-page-front] [data-project-player]');
  const button = (name) => bar.getByRole('button', { name, exact: true });
  await bar.locator('[data-mark-picture]').waitFor();
  await button('Playback').click();
  await page.locator('[data-playback="loop"]').click();
  await page.locator('[data-playback="speed"] [role="radio"]').first().click();
  await page.keyboard.press('Escape');

  const pic = await picture.boundingBox();
  await page.mouse.move(pic.x + pic.width / 2, pic.y + pic.height / 2);
  await page.keyboard.down('Control');
  await page.mouse.wheel(0, -250);
  await page.keyboard.up('Control');
  await bar.locator('[data-viewer-zoom-fit]').waitFor();
  const seam = await page.getByRole('separator', { name: 'Resize viewer / inspector' }).boundingBox();
  const y = seam.y + seam.height / 2;
  await page.mouse.move(seam.x + seam.width / 2, y);
  await page.mouse.down();
  await page.mouse.move(280, y, { steps: 5 });
  await page.mouse.up();
  await page.waitForFunction(() => document.querySelector('[data-page-front] [data-project-player]').clientWidth < 300);
  const buttons = await bar.locator('button:visible').evaluateAll((els) => els.map((el) => {
    const { left, right } = el.getBoundingClientRect();
    return { left, right, name: el.getAttribute('aria-label') };
  }));
  for (let i = 1; i < buttons.length; i++) assert.ok(buttons[i].left >= buttons[i - 1].right, JSON.stringify(buttons));
  await button('Play').click();
  await button('Pause').waitFor();
  assert.ok(await bar.locator('[data-viewer-zoom-fit]').isVisible(), 'playing did not reset the zoom');
});
