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

test('split follows the mouse preview without moving the playhead, and Shift+F freezes the selected video', { timeout: 60_000, skip: !hasFfmpeg && 'no ffmpeg' }, async () => {
  const scratch = await mkdtemp(join(tmpdir(), 'of-skim-split-'));
  const names = ['HOME', 'SHARED_HOME', 'LIBRARY', 'SAVED', 'EXPORTS', 'TRASH_DIR'];
  const saved = new Map(names.map((name) => [`OPENFILM_${name}`, process.env[`OPENFILM_${name}`]]));
  for (const name of names) process.env[`OPENFILM_${name}`] = join(scratch, name.toLowerCase());
  let studio, browser;
  try {
    const root = join(process.env.OPENFILM_LIBRARY, 'Editing');
    await mkdir(join(root, 'assets'), { recursive: true });
    execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=160x90:rate=25:duration=4', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', join(root, 'assets/clip.mp4')]);
    const path = join(root, 'film.html');
    await writeFile(path, filmHtml({ stage: { w: 640, h: 360 }, tracks: [{ clips: [{ id: 'clip', src: 'assets/clip.mp4', time: [0, 4] }] }] }));
    const film = async () => readFilmFile(await readFile(path, 'utf8')).value;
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
      assert.fail(why);
    };
    await page.goto(`${studio.origin}/projects/${project.id}?key=${studio.key}`);
    const timeline = page.locator('[data-timeline]');
    const ruler = timeline.getByRole('slider', { name: 'Drag the playhead' });
    const video = timeline.locator('[data-block-kind="video"]').first();
    await video.click({ position: { x: 28, y: 12 } });
    const b = await video.boundingBox();
    const bar = await ruler.boundingBox();
    await page.mouse.click(b.x + (b.width + 1) / 4, bar.y + 10);
    const head = Number(await ruler.getAttribute('aria-valuenow'));
    assert.ok(Math.abs(head - 1000) < 75);
    await page.keyboard.press('s');
    await page.mouse.move(b.x + (b.width + 1) / 2, b.y + 18);
    const line = timeline.locator('[data-timeline-skimmer]');
    await line.waitFor({ state: 'visible' });
    const skim = Number(await line.getAttribute('data-ms'));
    assert.ok(Math.abs(skim - 2000) < 75);
    await page.keyboard.press('ControlOrMeta+b');
    const clips = async () => (await film()).tracks[0].clips;
    await until(async () => (await clips()).length === 2, 'split at the mouse preview');
    assert.ok(Math.abs((await clips())[0].time[1] * 1000 - skim) < 40);
    assert.equal(Number(await ruler.getAttribute('aria-valuenow')), head);
    await page.mouse.move(10, 10);
    await page.keyboard.press('ControlOrMeta+z');
    await until(async () => (await clips()).length === 1, 'undo the split');
    await video.click({ position: { x: 28, y: 12 } });
    await page.keyboard.press('Shift+f');
    await until(async () => (await clips()).some(c => c.src.endsWith('.png')), 'freeze the selected video');
    const still = (await clips()).find(c => c.src.endsWith('.png'));
    assert.deepEqual(still.time, [0, 3]);
    await page.keyboard.press('ControlOrMeta+z');
    await until(async () => (await clips()).length === 1, 'undo the freeze');
    assert.equal((await clips())[0].src, 'assets/clip.mp4');
    assert.deepEqual(errors, []);
  } finally {
    await browser?.close();
    await studio?.close();
    for (const [name, value] of saved) { if (value === undefined) delete process.env[name]; else process.env[name] = value; }
    await rm(scratch, { recursive: true, force: true, maxRetries: 5 });
  }
});
