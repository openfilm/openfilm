import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright-core';
import { filmHtml, readFilmFile } from '@openfilm/film';
import { openProject } from 'openfilm/kernel/server/projects';
import { startStudio } from 'openfilm/server';

import { execFileSync } from 'node:child_process';
const hasFfmpeg = (() => { try { execFileSync('ffmpeg', ['-version'], { stdio: 'ignore' }); return true; } catch { return false; } })();

test('Split by scene cuts the selected range in one edit and undo restores the trim', { timeout: 60_000, skip: !hasFfmpeg && 'no ffmpeg' }, async () => {
  const scratch = await mkdtemp(join(tmpdir(), 'of-scene-cuts-'));
  const names = ['HOME', 'SHARED_HOME', 'LIBRARY', 'SAVED', 'EXPORTS', 'TRASH_DIR'];
  const saved = new Map(names.map((name) => [`OPENFILM_${name}`, process.env[`OPENFILM_${name}`]]));
  for (const name of names) process.env[`OPENFILM_${name}`] = join(scratch, name.toLowerCase());
  let studio, browser;
  try {
    const root = join(process.env.OPENFILM_LIBRARY, 'Marked');
    await mkdir(join(root, 'assets'), { recursive: true });
    execFileSync('ffmpeg', ['-v', 'error', ...['red', 'blue', 'white'].flatMap(color =>
      ['-f', 'lavfi', '-i', `color=${color}:s=160x90:d=2:r=25`]),
      '-filter_complex', '[0][1][2]concat=n=3:v=1:a=0', '-pix_fmt', 'yuv420p', join(root, 'assets', 'shots.mp4')]);
    const film = join(root, 'film.html');
    await writeFile(film, filmHtml({ stage: { w: 320, h: 180 }, tracks: [
      { clips: [{ id: 'shots', src: 'assets/shots.mp4', time: [0.6, 5.6] }] },
    ] }));
    const project = await openProject(root);
    studio = await startStudio({ port: 0, openBrowser: () => {} });
    browser = await chromium.launch({ headless: true, args: ['--use-angle=swiftshader'] });
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 }, locale: 'en-US', reducedMotion: 'reduce' });
    /* 10 s, as most Cut tests: on GitHub's macOS runner Studio's page once took past 5 s to open (marker-sync, 2026-12-10) */
    page.setDefaultTimeout(10_000);
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto(`${studio.origin}/projects/${project.id}?key=${studio.key}`);
    const clip = page.locator('[data-block-kind="video"][data-block-id]');
    await clip.first().click({ button: 'right', position: { x: 45, y: 12 } });
    await page.getByRole('menuitem', { name: 'Split by scene', exact: true }).click();
    /* the timeline shows an edit at once, and writes it to the film right after: read until it says so */
    const written = async (want) => {
      let clips;
      for (let i = 0; i < 100; i++) {
        clips = readFilmFile(await readFile(film, 'utf8')).value?.tracks[0].clips.map(c => c.time);
        if (JSON.stringify(clips) === JSON.stringify(want)) break;
        await new Promise((r) => setTimeout(r, 50));
      }
      assert.deepEqual(clips, want);
    };
    await clip.nth(2).waitFor();
    await written([[0.6, 2], [2, 4], [4, 5.6]]);
    await page.keyboard.press('ControlOrMeta+z');
    await clip.nth(1).waitFor({ state: 'detached' });
    await written([[0.6, 5.6]]);
    assert.deepEqual(errors, []);
  } finally {
    await browser?.close();
    await studio?.close();
    for (const [name, value] of saved) { if (value === undefined) delete process.env[name]; else process.env[name] = value; }
    await rm(scratch, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
});
