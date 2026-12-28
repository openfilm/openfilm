// A file of the library shown in the film's place: the arrow keys step it, not the film behind it.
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

test('← and → step the file shown in the film\'s place a frame, ⇧ ten, held down too; the film behind it stays, and steps again once it is back', { timeout: 180_000, skip: !hasFfmpeg && 'no ffmpeg' }, async () => {
  const scratch = await mkdtemp(join(tmpdir(), 'of-source-steps-'));
  const names = ['HOME', 'SHARED_HOME', 'LIBRARY', 'SAVED', 'EXPORTS'];
  const saved = new Map(names.map((name) => [`OPENFILM_${name}`, process.env[`OPENFILM_${name}`]]));
  for (const name of names) process.env[`OPENFILM_${name}`] = join(scratch, name.toLowerCase());
  let studio, browser;
  try {
    const root = join(process.env.OPENFILM_LIBRARY, 'Source');
    await mkdir(join(root, 'assets'), { recursive: true });
    const make = (...args) => execFileSync('ffmpeg', ['-v', 'error', ...args]);
    make('-f', 'lavfi', '-i', 'testsrc2=size=160x90:rate=25:duration=10', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', join(root, 'assets/source.mp4'));
    make('-f', 'lavfi', '-i', 'sine=frequency=440:duration=10', '-c:a', 'aac', join(root, 'assets/tone.m4a'));
    await writeFile(join(root, 'assets/page.html'), '<!doctype html><html><head><meta name="viewport" content="width=160,height=90"></head><body><p id="at">0</p><script>window.film = { duration: 4, frame(t) { document.getElementById("at").textContent = t.toFixed(2); } };</script></body></html>');
    await writeFile(join(root, 'film.html'), filmHtml({ stage: { w: 640, h: 360 }, tracks: [{ clips: [{ id: 'footage', src: 'assets/source.mp4', at: 0, time: [0, 4] }] }] }));
    const project = await openProject(root);
    studio = await startStudio({ port: 0, openBrowser: () => {}, editorDir: process.env.OPENFILM_TEST_EDITOR_DIR });
    browser = await chromium.launch({ headless: true, args: ['--use-angle=swiftshader', '--autoplay-policy=no-user-gesture-required'] });
    const page = await browser.newPage({ viewport: { width: 1800, height: 1100 }, locale: 'en-US' });
    page.setDefaultTimeout(Number(process.env.OPENFILM_BROWSER_TIMEOUT_MS) || 20_000);
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.addInitScript(() => {
      localStorage.setItem('openfilm.language', 'en');
      localStorage.setItem('openfilm.workspace.page.v1', JSON.stringify({ assets: true, chat: true, libraryDock: 'chat', chatSide: 'left', assetsWidth: 320, libraryHeight: 280, chatWidth: 420 }));
      window.openfilmHost = { version: 1, refer: () => {}, onCommand: () => {} };
    });
    await page.goto(`${studio.origin}/projects/${project.id}?key=${studio.key}`);
    await page.locator('[data-block-id]').first().waitFor({ state: 'visible' });
    const until = async (is, want, what) => {
      let got;
      for (const end = Date.now() + 20_000; Date.now() < end; await page.waitForTimeout(50)) { got = await is(); if (JSON.stringify(got) === JSON.stringify(want)) return; }
      assert.deepEqual(got, want, what);
    };
    const film = async () => Number(await page.locator('[data-timeline] [role="slider"]').first().getAttribute('aria-valuenow'));
    /* the film steps, at the rate of its footage */
    for (const end = Date.now() + 30_000; await film() !== 40 && Date.now() < end; await page.waitForTimeout(200)) { await page.keyboard.press('Home'); await page.keyboard.press('ArrowRight'); await page.waitForTimeout(200); }
    assert.equal(await film(), 40);

    const viewer = page.locator('[data-source-preview]');
    /* the frame its line says it is at */
    const at = async () => Math.round(Number(await viewer.getByRole('slider', { name: 'Position', exact: true }).getAttribute('aria-valuenow')) * 25);
    const press = async (key, times = 1) => { for (let i = 0; i < times; i++) await page.keyboard.press(key); };
    const pick = async (name) => { await page.locator(`[data-media-path="assets/${name}"]`).first().click(); await viewer.waitFor(); };

    /* picked in the list, it plays: a step stops it there */
    await pick('source.mp4');
    const video = viewer.locator('video');
    await video.evaluate((v) => new Promise((done) => { if (v.readyState >= 2) done(); else v.addEventListener('loadeddata', () => done(), { once: true }); }));
    /* the picture drawn last, by its own time in the file */
    await video.evaluate((v) => { const next = (_, frame) => { window.drawn = Math.round(frame.mediaTime * 25); v.requestVideoFrameCallback(next); }; v.requestVideoFrameCallback(next); });
    const shown = () => page.evaluate(() => window.drawn);
    await press('Home');
    await until(at, 0, 'at its start');
    assert.equal(await video.evaluate((v) => v.paused), true, 'still');
    await press('ArrowRight', 3);
    await until(at, 3, 'three frames on');
    await until(shown, 3, 'and that picture is drawn');
    await press('ArrowLeft');
    await until(at, 2, 'one back');
    await until(shown, 2, 'drawn');
    await press('Shift+ArrowRight');
    await until(at, 12, 'ten on');
    await press('ArrowRight', 60);
    await until(at, 72, 'held down, every step counted');
    await until(shown, 72, 'and it comes to rest on the last of them');
    assert.equal(await film(), 40, 'the film behind it stays');

    /* its line and its button leave the keys its own */
    await viewer.getByRole('button', { name: 'Play', exact: true }).click();
    await page.waitForFunction(() => !document.querySelector('[data-source-preview] video').paused);
    await viewer.getByRole('button', { name: 'Pause', exact: true }).click();
    const rest = await until(async () => video.evaluate((v) => v.paused), true, 'paused').then(at);
    await press('ArrowRight');
    await until(at, rest + 1, 'a frame on from where it was paused');
    /* the part marked begins on the frame stepped to */
    await press('i');
    await viewer.locator('[data-source-marks]').waitFor({ state: 'attached' });
    assert.equal(Math.round(Number((await viewer.locator('[data-source-marks]').getAttribute('data-source-marks')).split('-')[0]) * 25), rest + 1);
    await press('End');
    await until(at, 250, 'at its end');
    assert.equal(await film(), 40);

    /* a sound, and a page that moves */
    await pick('tone.m4a');
    await viewer.locator('audio').waitFor({ state: 'attached' });
    await page.waitForFunction(() => document.querySelector('[data-source-preview] audio')?.readyState >= 2);
    await press('Home'); await press('ArrowRight', 5);
    await until(at, 5, 'a sound');
    await pick('page.html');
    await viewer.locator('iframe').waitFor();
    const words = () => page.frameLocator('[data-source-preview] iframe').locator('#at').innerText();
    await until(async () => Number(await words()) > 0, true, 'the page plays');
    await press('Home'); await press('ArrowRight', 4);
    await until(at, 4, 'a page');
    await until(words, '0.16', 'and it is drawn there');
    assert.equal(await film(), 40);

    /* the film again: the keys are its own */
    await page.keyboard.press('Escape');
    await viewer.waitFor({ state: 'detached' });
    await press('ArrowRight', 2);
    await until(film, 120, 'the film steps');
    assert.deepEqual(errors, []);
  } finally {
    await browser?.close();
    await studio?.close();
    for (const [name, value] of saved) { if (value === undefined) delete process.env[name]; else process.env[name] = value; }
    await rm(scratch, { recursive: true, force: true, maxRetries: 5 });
  }
});
