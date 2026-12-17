// A video clip steadied from the inspector (#674, a survey's "画面稳定/去抖"): its switch writes `--of-stabilize`, the
// inspector says how far along the steadied copy is, the preview plays that copy once it is made; Auto crop off asks
// for another; off, the clip plays its own file again.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright-core';
import { filmHtml, readFilmFile } from '@openfilm/film';
import { openProject } from 'openfilm/kernel/server/projects';
import { startStudio } from 'openfilm/server';

const hasFfmpeg = (() => { try { execFileSync('ffmpeg', ['-version'], { stdio: 'ignore' }); return true; } catch { return false; } })();

test('a video is steadied from the inspector, its copy\'s progress said, the preview playing it once made (#674)', { timeout: 180_000, skip: !hasFfmpeg && 'no ffmpeg' }, async () => {
  const scratch = await mkdtemp(join(tmpdir(), 'of-stabilize-'));
  const names = ['HOME', 'SHARED_HOME', 'LIBRARY', 'SAVED', 'EXPORTS', 'TRASH_DIR'];
  const saved = new Map(names.map((name) => [`OPENFILM_${name}`, process.env[`OPENFILM_${name}`]]));
  for (const name of names) process.env[`OPENFILM_${name}`] = join(scratch, name.toLowerCase());
  let studio, browser;
  try {
    const root = join(process.env.OPENFILM_LIBRARY, 'Shaky');
    await mkdir(root, { recursive: true });
    execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'mandelbrot=s=1600x900:end_pts=1', '-frames:v', '1', join(root, 'scene.png')]);
    execFileSync('ffmpeg', ['-v', 'error', '-y', '-loop', '1', '-i', join(root, 'scene.png'), '-t', '3', '-r', '30', '-vf',
      "crop=w=640:h=360:x='400+20*t+14*sin(t*7)':y='250+10*sin(t*11)'", '-c:v', 'libx264', '-pix_fmt', 'yuv420p', join(root, 'shaky.mp4')]);
    const path = join(root, 'film.html');
    await writeFile(path, filmHtml({ stage: { w: 640, h: 360 }, tracks: [{ clips: [{ id: 'shot', src: 'shaky.mp4', time: [0, 3] }] }] }));
    const project = await openProject(root);
    studio = await startStudio({ port: 0, openBrowser: () => {}, editorDir: process.env.OPENFILM_TEST_EDITOR_DIR });
    browser = await chromium.launch({ headless: true, args: ['--use-angle=swiftshader'] });
    const page = await browser.newPage({ viewport: { width: 1600, height: 1000 }, locale: 'en-US', reducedMotion: 'reduce' });
    page.setDefaultTimeout(15_000);
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.addInitScript(() => { localStorage.setItem('openfilm.language', 'en'); });
    const style = async () => readFilmFile(await readFile(path, 'utf8')).value.tracks[0].clips[0].style ?? '';
    const until = async (check, why, tries = 400) => {
      for (let i = 0; i < tries; i++) { if (await check()) return; await page.waitForTimeout(100); }
      assert.fail(`${why}: ${JSON.stringify(await style())}`);
    };
    await page.goto(`${studio.origin}/projects/${project.id}?key=${studio.key}`);
    const video = page.locator('[data-block-kind="video"]').first();
    await video.waitFor();
    await video.click({ position: { x: 30, y: 10 } });
    const properties = page.locator('[data-inspector-workspace]').getByRole('tab', { name: 'Properties', exact: true });
    if (await properties.count()) await properties.click();
    const film = page.frameLocator('iframe[title="film"]:not([data-loading]):not([data-leaving])');
    const playing = () => film.locator('body').evaluate(() => document.querySelector('video')?.currentSrc ?? '');

    const on = page.getByRole('switch', { name: 'Stabilize shaky footage', exact: true });
    await on.waitFor();
    assert.equal(await on.getAttribute('aria-checked'), 'false');
    await on.click();
    await until(async () => /--of-stabilize:\s*50/.test(await style()), 'the switch steadies it at 50');
    const status = page.locator('[data-steady-status]');
    /* made, then the preview plays the steadied copy */
    await until(async () => (await status.getAttribute('data-steady-status').catch(() => null)) === 'ready', 'its copy is made', 900);
    await until(async () => (await playing()).includes('of-grade='), 'the preview plays it');
    const steadied = await playing();

    /* Auto crop off: another copy, played once made */
    await page.getByRole('switch', { name: 'Auto crop', exact: true }).click();
    await until(async () => /--of-stabilize-crop:\s*none/.test(await style()), 'uncropped');
    await until(async () => (await status.getAttribute('data-steady-status').catch(() => null)) === 'ready', 'the uncropped copy is made', 900);
    await until(async () => { const now = await playing(); return now.includes('of-grade=') && now !== steadied; }, 'the preview plays the uncropped one');

    /* off: its own file again */
    await on.click();
    await until(async () => !/--of-stabilize/.test(await style()), 'off takes it all away');
    await until(async () => { const now = await playing(); return now !== '' && !now.includes('of-grade='); }, 'the preview plays its own file');
    assert.equal(await status.count(), 0, 'nothing said of a copy');
    assert.deepEqual(errors, []);
  } finally {
    await browser?.close();
    await studio?.close();
    for (const [name, value] of saved) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
    await rm(scratch, { recursive: true, force: true });
  }
});
