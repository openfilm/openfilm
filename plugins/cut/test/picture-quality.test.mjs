// What is done to a video's picture, from the inspector: steadied (#674), its noise taken out, its flicker evened,
// smeared by its motion, and, slowed down, given the frames in between. Each switch writes its property, the inspector
// says how far along the copy is, the preview plays that copy once it is made; several clips at once; undone; off, the
// clip plays its own file again.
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

test('a video\'s picture is steadied, cleaned, evened, smeared and slowed smoothly from the inspector, the preview playing each copy once made (#674)', { timeout: 240_000, skip: !hasFfmpeg && 'no ffmpeg' }, async () => {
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
    await writeFile(path, filmHtml({ stage: { w: 640, h: 360 }, tracks: [{ clips: [{ id: 'shot', src: 'shaky.mp4', time: [0, 1.5] }, { id: 'next', src: 'shaky.mp4', time: [1.5, 3] }] }] }));
    const project = await openProject(root);
    studio = await startStudio({ port: 0, openBrowser: () => {}, editorDir: process.env.OPENFILM_TEST_EDITOR_DIR });
    browser = await chromium.launch({ headless: true, args: ['--use-angle=swiftshader'] });
    const page = await browser.newPage({ viewport: { width: 1600, height: 1000 }, locale: 'en-US', reducedMotion: 'reduce' });
    page.setDefaultTimeout(15_000);
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.addInitScript(() => { localStorage.setItem('openfilm.language', 'en'); });
    const clips = async () => readFilmFile(await readFile(path, 'utf8')).value.tracks[0].clips;
    const style = async (i = 0) => (await clips())[i].style ?? '';
    const until = async (check, why, tries = 400) => {
      for (let i = 0; i < tries; i++) { if (await check()) return; await page.waitForTimeout(100); }
      assert.fail(`${why}: ${JSON.stringify(await style())}`);
    };
    await page.goto(`${studio.origin}/projects/${project.id}?key=${studio.key}`);
    const video = page.locator('[data-block-kind="video"]').first();
    await video.waitFor();
    await video.click({ position: { x: 30, y: 10 } });
    const properties = page.locator('[data-inspector-workspace]').getByRole('tab', { name: 'Picture', exact: true });
    if (await properties.count()) await properties.click();
    const film = page.frameLocator('iframe[title="film"]:not([data-loading]):not([data-leaving])');
    const playing = () => film.locator('body').evaluate(() => document.querySelector('video')?.currentSrc ?? '');

    const inspector = page.locator('[data-film-inspector]');
    const tab = async (name) => { const one = page.locator('[data-inspector-workspace]').getByRole('tab', { name, exact: true }); if (await one.count()) await one.click(); };
    const toggle = (name) => inspector.getByRole('switch', { name, exact: true });
    const status = inspector.locator('[data-section="quality"] [data-processed]');
    /** The copy asked for now is made, and is what the preview plays; another one than `was`. */
    const made = async (why, was, at = status) => {
      await until(async () => (await at.getAttribute('data-processed').catch(() => null)) === 'ready', `${why}: made`, 900);
      await until(async () => { const now = await playing(); return now.includes('of-grade=') && now !== was; }, `${why}: played`);
      return playing();
    };

    /* steadied: at 50, its steps, its strength typed, its crop */
    const on = toggle('Stabilize shaky footage');
    await on.waitFor();
    assert.equal(await on.getAttribute('aria-checked'), 'false');
    const own = await playing();
    await on.click();
    await until(async () => /--of-stabilize:\s*50/.test(await style()), 'the switch steadies it at 50');
    const steadied = await made('steadied', own);
    const steps = inspector.getByRole('radiogroup', { name: 'Stabilize', exact: true });
    assert.equal(await steps.getByRole('radio', { name: 'Balanced', exact: true }).getAttribute('aria-checked'), 'true');
    await steps.getByRole('radio', { name: 'Steadiest', exact: true }).click();
    await until(async () => /--of-stabilize:\s*100/.test(await style()), 'steadiest');
    const steadiest = await made('steadiest', steadied);
    await toggle('Auto crop').click();
    await until(async () => /--of-stabilize-crop:\s*none/.test(await style()), 'uncropped');
    await made('uncropped', steadiest);

    /* off: its own file again */
    await on.click();
    await until(async () => !/--of-stabilize/.test(await style()), 'off takes it all away');
    await until(async () => { const now = await playing(); return now !== '' && !now.includes('of-grade='); }, 'the preview plays its own file');
    assert.equal(await status.count(), 0, 'nothing said of a copy');

    /* its noise, its flicker, its motion: one after another, one copy with all of them */
    await toggle('Reduce noise').click();
    await until(async () => /--of-denoise:\s*50/.test(await style()), 'noise at 50');
    const cleaned = await made('cleaned', own);
    await inspector.getByRole('radiogroup', { name: 'Reduce noise', exact: true }).getByRole('radio', { name: 'Strong', exact: true }).click();
    await until(async () => /--of-denoise:\s*85/.test(await style()), 'strongly');
    await toggle('Remove flicker').click();
    await until(async () => /--of-deflicker:\s*on/.test(await style()), 'evened');
    await toggle('Motion blur').click();
    await until(async () => /--of-motion-blur:\s*50/.test(await style()), 'smeared');
    const all = await made('all three', cleaned);
    /* the number typed, and the slider's keys */
    const blur = inspector.locator('[data-section="quality"]').getByRole('slider', { name: 'Strength', exact: true }).last();
    await blur.focus();
    await page.keyboard.press('ArrowRight');
    await until(async () => /--of-motion-blur:\s*51/.test(await style()), 'a little more');
    await made('51', all);
    /* undone, one step at a time */
    await page.keyboard.press(process.platform === 'darwin' ? 'Meta+z' : 'Control+z');
    await until(async () => /--of-motion-blur:\s*50/.test(await style()), 'one step back');
    await page.keyboard.press(process.platform === 'darwin' ? 'Meta+z' : 'Control+z');
    await until(async () => !/--of-motion-blur/.test(await style()) && /--of-deflicker/.test(await style()), 'two steps back');
    for (const name of ['Reduce noise', 'Remove flicker']) await toggle(name).click();
    await until(async () => (await style()) === '', 'all off: nothing left of them');

    /* the frames in between: offered once it is slower than it was shot */
    await tab('Speed');
    const smooth = toggle('Smooth slow motion');
    await smooth.waitFor();
    assert.equal(await smooth.isDisabled(), true, 'at 1× there is nothing in between');
    await inspector.locator('[data-chip="0.5"]').click();
    await until(async () => (await clips())[0].speed === 0.5, 'half as fast');
    await until(async () => smooth.isEnabled(), 'now there is');
    await smooth.click();
    await until(async () => /--of-slow-motion:\s*flow/.test(await style()), 'by its motion');
    const slowStatus = inspector.locator('[data-section="speed"] [data-processed]');
    const flowed = await made('flow', own, slowStatus);
    await inspector.getByRole('radiogroup', { name: 'Smooth slow motion', exact: true }).getByRole('radio', { name: 'Blend', exact: true }).click();
    await until(async () => /--of-slow-motion:\s*blend/.test(await style()), 'by fading');
    await made('blend', flowed, slowStatus);
    await smooth.click();
    await until(async () => !/--of-slow-motion/.test(await style()), 'off');

    /* both clips at once: what they do not share is said to be mixed, and set on both */
    await video.click({ position: { x: 30, y: 10 } });
    await page.locator('[data-block-kind="video"]').nth(1).click({ position: { x: 20, y: 10 }, modifiers: ['Shift'] });
    await tab('Picture');
    await toggle('Reduce noise').click();
    await until(async () => /--of-denoise:\s*50/.test(await style(0)) && /--of-denoise:\s*50/.test(await style(1)), 'both cleaned');
    await until(async () => (await status.getAttribute('data-processed').catch(() => null)) === 'ready', 'both made', 900);
    await toggle('Reduce noise').click();
    await until(async () => (await style(0)) === '' && (await style(1)) === '', 'both off');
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
