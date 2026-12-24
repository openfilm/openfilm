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

/* where a speed sits along the slider (clip-speed speedPosition: a log scale, 0.1× to 100×) */
const along = (speed) => (Math.log10(speed) + 1) / 3;

test('the speed slider is set by a click as by a drag, one undo step each; its knob pressed moves nothing, a double-click puts it back to 1×', { timeout: 120_000, skip: !hasFfmpeg && 'no ffmpeg' }, async (t) => {
  const scratch = await mkdtemp(join(tmpdir(), 'of-speed-slider-'));
  const names = ['HOME', 'SHARED_HOME', 'LIBRARY', 'SAVED', 'EXPORTS'];
  const saved = new Map(names.map((name) => [`OPENFILM_${name}`, process.env[`OPENFILM_${name}`]]));
  for (const name of names) process.env[`OPENFILM_${name}`] = join(scratch, name.toLowerCase());
  let studio, browser;
  try {
    const root = join(process.env.OPENFILM_LIBRARY, 'Speed');
    await mkdir(join(root, 'assets'), { recursive: true });
    execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=160x90:rate=25:duration=12', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=12', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', join(root, 'assets/clip.mp4')]);
    const path = join(root, 'film.html');
    /* a video with its sound taken off it, linked: clicked, both are picked; and a video alone after it */
    await writeFile(path, filmHtml({ stage: { w: 640, h: 360 }, tracks: [
      { clips: [
        { id: 'shot', src: 'assets/clip.mp4', time: [0, 10], volume: 0, attrs: { 'data-link': 'shot' } },
        { id: 'alone', src: 'assets/clip.mp4', at: 10, time: [0, 10] },
      ] },
      { clips: [{ id: 'sound', src: 'assets/clip.mp4', sound: true, time: [0, 10], attrs: { 'data-link': 'shot' } }] },
    ] }));
    const project = await openProject(root);
    studio = await startStudio({ port: 0, openBrowser: () => {}, editorDir: process.env.OPENFILM_TEST_EDITOR_DIR });
    browser = await chromium.launch({ headless: true, args: ['--use-angle=swiftshader'] });
    const page = await browser.newPage({ viewport: { width: 1600, height: 1000 }, locale: 'en-US' });
    page.setDefaultTimeout(10_000);
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.addInitScript(() => { localStorage.setItem('openfilm.language', 'en'); });
    const until = async (check, why) => {
      for (let i = 0; i < 100; i++) { if (await check()) return; await page.waitForTimeout(50); }
      assert.fail(typeof why === 'function' ? await why() : why);
    };
    const speeds = async () => Object.fromEntries(readFilmFile(await readFile(path, 'utf8')).value.tracks.flatMap((tr) => tr.clips).map((c) => [c.id, c.speed ?? 1]));
    const is = (want, why) => until(async () => {
      const now = await speeds();
      return Object.entries(want).every(([id, speed]) => Math.abs(now[id] - speed) < 1e-9);
    }, async () => `${why}: ${JSON.stringify(await speeds())}, not ${JSON.stringify(want)}`);
    const mod = process.platform === 'darwin' ? 'Meta' : 'Control';
    await page.goto(`${studio.origin}/projects/${project.id}?key=${studio.key}`);
    const videos = page.locator('[data-block-kind="video"]');
    await until(async () => (await videos.count()) === 2, 'the videos are on the timeline');

    const slider = page.locator('[data-speed-field] input[type="range"]');
    /* a place on the slider (the inspector scrolls to it), its knob 12 px wide and inside it */
    const placeOf = async (speed) => {
      await slider.scrollIntoViewIfNeeded();
      const b = await slider.boundingBox();
      return { x: b.x + 6 + along(speed) * (b.width - 12), y: b.y + b.height / 2 };
    };
    const press = async (speed, options) => { const at = await placeOf(speed); await page.mouse.click(at.x, at.y, options); };

    await t.test('several clips: a click on the slider sets them all', async () => {
      await videos.first().click({ position: { x: 20, y: 10 } });
      await page.locator('[role="tab"][id$="-speed"]').click();
      await page.locator('[data-speed-count]').filter({ hasText: /^2 clips/ }).waitFor();
      await press(5);
      await is({ shot: 5, sound: 5, alone: 1 }, 'clicked at 5×');
      /* between two stops, the speed there */
      await press(3.5);
      await until(async () => { const { shot, sound } = await speeds(); return shot === sound && Math.abs(shot - 3.5) < 0.1; }, async () => `clicked at 3.5×: ${JSON.stringify(await speeds())}`);
      /* each click is one step to undo */
      await page.keyboard.press(`${mod}+z`);
      await is({ shot: 5, sound: 5 }, 'undone once');
      await page.keyboard.press(`${mod}+z`);
      await is({ shot: 1, sound: 1 }, 'undone twice');
    });

    await t.test('one clip: a click on the slider sets it, a drag too', async () => {
      await videos.nth(1).click({ position: { x: 20, y: 10 } });
      await page.locator('[data-speed-count]').filter({ hasText: /^2 clips/ }).waitFor({ state: 'detached' });
      await press(2);
      await is({ alone: 2, shot: 1 }, 'clicked at 2×');
      const from = await placeOf(2), to = await placeOf(10);
      await page.mouse.move(from.x, from.y);
      await page.mouse.down();
      await page.mouse.move(to.x, to.y, { steps: 8 });
      assert.equal((await speeds()).alone, 2, 'in the hand, nothing is written');
      await page.mouse.up();
      await is({ alone: 10 }, 'dragged to 10×');
    });

    await t.test('how long it lasts, typed: the speed that takes, one clip and several', async () => {
      const lasts = page.locator('[data-inspector-workspace]').getByRole('textbox', { name: 'Lasts', exact: true });
      const type = async (text) => { await lasts.click(); await lasts.fill(text); await lasts.press('Enter'); };
      const had = await speeds();
      const clip = readFilmFile(await readFile(path, 'utf8')).value.tracks.flatMap((tr) => tr.clips).find((c) => c.id === 'alone');
      const source = clip.time[1] - clip.time[0];
      await type(`${source / 4}s`);
      await is({ alone: 4, shot: had.shot }, 'a quarter of its source: 4×');
      await page.evaluate(() => { if (document.activeElement instanceof HTMLElement) document.activeElement.blur(); });
      await page.keyboard.press(`${mod}+z`);
      await is({ alone: 10 }, 'undone once');
    });

    await t.test('the knob pressed, a hand that shakes a little on it, moves nothing; a double-click puts it back to 1× in one step', async () => {
      const knob = await placeOf(10);
      await page.mouse.move(knob.x + 3, knob.y);
      await page.mouse.down();
      await page.mouse.move(knob.x + 4, knob.y);
      await page.mouse.up();
      await page.waitForTimeout(600);
      assert.equal((await speeds()).alone, 10, 'pressed on its knob, it stays');
      await page.mouse.dblclick(knob.x, knob.y);
      await is({ alone: 1 }, 'double-clicked');
      await page.keyboard.press(`${mod}+z`);
      await is({ alone: 10 }, 'undone once');
      /* on the slider beside its knob too */
      const beside = await placeOf(0.5);
      await page.mouse.dblclick(beside.x, beside.y);
      await page.waitForTimeout(600);
      await is({ alone: 1 }, 'double-clicked beside its knob');
    });
    assert.deepEqual(errors, []);
  } finally {
    await browser?.close();
    await studio?.close();
    for (const [name, value] of saved) { if (value === undefined) delete process.env[name]; else process.env[name] = value; }
    /* on Windows a file Studio's processes just let go of can still be held a moment (EBUSY) */
    await rm(scratch, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
  }
});
