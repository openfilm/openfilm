// A video's bars filled with itself blurred (#674, a survey's "模糊背景填充"): the inspector's fit control has a Blur
// fill beside Fit, Fill and Stretch; picked, the clip says `--of-fill: blur` and the preview draws its bars so; Fit
// again takes it off, and one undo puts it back.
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

test('a video\'s bars are filled with it blurred from the inspector\'s fit control, shown in the preview, undone in one step (#674)', { timeout: 120_000, skip: !hasFfmpeg && 'no ffmpeg' }, async () => {
  const scratch = await mkdtemp(join(tmpdir(), 'of-blur-fill-'));
  const names = ['HOME', 'SHARED_HOME', 'LIBRARY', 'SAVED', 'EXPORTS', 'TRASH_DIR'];
  const saved = new Map(names.map((name) => [`OPENFILM_${name}`, process.env[`OPENFILM_${name}`]]));
  for (const name of names) process.env[`OPENFILM_${name}`] = join(scratch, name.toLowerCase());
  let studio, browser;
  try {
    const root = join(process.env.OPENFILM_LIBRARY, 'Tall');
    await mkdir(root, { recursive: true });
    execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=0x00c000:s=180x320:r=25:d=3', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', join(root, 'tall.mp4')]);
    const path = join(root, 'film.html');
    await writeFile(path, filmHtml({ stage: { w: 640, h: 360 }, tracks: [{ clips: [{ id: 'tall', src: 'tall.mp4', time: [0, 3] }] }] }));
    const project = await openProject(root);
    studio = await startStudio({ port: 0, openBrowser: () => {}, editorDir: process.env.OPENFILM_TEST_EDITOR_DIR });
    browser = await chromium.launch({ headless: true, args: ['--use-angle=swiftshader'] });
    const page = await browser.newPage({ viewport: { width: 1600, height: 1000 }, locale: 'en-US', reducedMotion: 'reduce' });
    page.setDefaultTimeout(15_000);
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.addInitScript(() => { localStorage.setItem('openfilm.language', 'en'); });
    const style = async () => readFilmFile(await readFile(path, 'utf8')).value.tracks[0].clips[0].style ?? '';
    const until = async (check, why) => {
      for (let i = 0; i < 200; i++) { if (await check()) return; await page.waitForTimeout(50); }
      assert.fail(`${why}: ${JSON.stringify(await style())}`);
    };
    await page.goto(`${studio.origin}/projects/${project.id}?key=${studio.key}`);
    const video = page.locator('[data-block-kind="video"]').first();
    await video.waitFor();
    await video.click({ position: { x: 30, y: 10 } });
    const properties = page.locator('[data-inspector-workspace]').getByRole('tab', { name: 'Properties', exact: true });
    if (await properties.count()) await properties.click();
    const fits = page.getByRole('radiogroup', { name: 'How the picture fills its box' });
    await fits.waitFor();
    assert.deepEqual(await fits.getByRole('radio').allTextContents(), ['Fit', 'Fill', 'Stretch', 'Blur fill']);

    await fits.getByRole('radio', { name: 'Blur fill', exact: true }).click();
    /* contain, as a video is unless it says otherwise: nothing more written for it */
    await until(async () => /--of-fill:\s*blur/.test(await style()) && !/object-fit:\s*(cover|fill)/.test(await style()), 'the clip says it is filled');
    assert.equal(await fits.getByRole('radio', { name: 'Blur fill', exact: true }).getAttribute('aria-checked'), 'true');
    /* the preview: a canvas under the video, its bars painted */
    const film = page.frameLocator('iframe[title="film"]:not([data-loading]):not([data-leaving])');
    const painted = () => film.locator('body').evaluate(() => {
      const canvas = /** @type {HTMLCanvasElement | null} */ (document.querySelector('canvas[data-film-fill]'));
      if (!canvas || getComputedStyle(canvas).visibility !== 'visible' || !canvas.nextElementSibling?.matches('video')) return false;
      const [r, g, b, a] = /** @type {CanvasRenderingContext2D} */ (canvas.getContext('2d')).getImageData(2, canvas.height >> 1, 1, 1).data;
      return a === 255 && g > 140 && r < 60 && b < 60;
    });
    await until(painted, 'the preview fills the bars');

    /* Fit again: plain, the canvas gone */
    await fits.getByRole('radio', { name: 'Fit', exact: true }).click();
    await until(async () => !/--of-fill/.test(await style()), 'Fit takes the fill off');
    await until(() => film.locator('body').evaluate(() => !document.querySelector('canvas[data-film-fill]')), 'no fill in the preview');

    /* one undo: filled again */
    await page.locator('[data-timeline]').click({ position: { x: 5, y: 5 } }).catch(() => {});
    await page.keyboard.press('ControlOrMeta+z');
    await until(async () => /--of-fill:\s*blur/.test(await style()), 'one undo fills it again');
    await until(painted, 'and the preview with it');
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
