import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright-core';
import { filmHtml, readFilmFile } from '@openfilm/film';
import { openProject } from 'openfilm/kernel/server/projects';
import { startStudio } from 'openfilm/server';

const hasFfmpeg = (() => { try { execFileSync('ffmpeg', ['-version'], { stdio: 'ignore' }); return true; } catch { return false; } })();

test('multi-selected media pane files dropped together all land on the timeline; single drop unchanged', { timeout: 180_000, skip: !hasFfmpeg && 'no ffmpeg' }, async () => {
  const scratch = await mkdtemp(join(tmpdir(), 'of-media-multi-drag-'));
  const names = ['HOME', 'SHARED_HOME', 'LIBRARY', 'SAVED', 'EXPORTS'];
  const saved = new Map(names.map((name) => [`OPENFILM_${name}`, process.env[`OPENFILM_${name}`]]));
  for (const name of names) process.env[`OPENFILM_${name}`] = join(scratch, name.toLowerCase());
  let studio, browser;
  try {
    const root = join(process.env.OPENFILM_LIBRARY, 'MultiDrag');
    await mkdir(join(root, 'assets/footage'), { recursive: true });
    const seed = join(scratch, 'seed.mp4');
    execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=160x90:rate=25:duration=2', '-an', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', seed]);
    const files = Array.from({ length: 10 }, (_, i) => `assets/footage/clip-${String(i + 1).padStart(2, '0')}.mp4`);
    for (const file of files) await copyFile(seed, join(root, file));
    const filmPath = join(root, 'film.html');
    await writeFile(filmPath, filmHtml({ stage: { w: 640, h: 360 }, tracks: [] }));
    const project = await openProject(root);
    studio = await startStudio({ port: 0, openBrowser: () => {}, editorDir: process.env.OPENFILM_TEST_EDITOR_DIR });
    browser = await chromium.launch({ headless: true, args: ['--use-angle=swiftshader'] });
    const page = await browser.newPage({ viewport: { width: 1800, height: 1100 }, locale: 'en-US' });
    page.setDefaultTimeout(15_000);
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.addInitScript(() => {
      localStorage.setItem('openfilm.language', 'en');
      localStorage.setItem('openfilm.workspace.page.v1', JSON.stringify({ assets: true, chat: false, libraryDock: 'chat', chatSide: 'left', assetsWidth: 360, libraryHeight: 320, chatWidth: 420 }));
    });
    const clips = async () => readFilmFile(await readFile(filmPath, 'utf8')).value.tracks.flatMap((tr) => tr.clips);
    const until = async (check, why) => {
      for (let i = 0; i < 200; i++) { if (await check()) return; await page.waitForTimeout(50); }
      assert.fail(`${why}; clips now: ${JSON.stringify((await clips()).map((c) => c.src))}`);
    };
    await page.goto(`${studio.origin}/projects/${project.id}?key=${studio.key}`);
    const dropzone = page.locator('[data-media-dropzone]:visible').first();
    await dropzone.locator('[data-media-folder]', { hasText: 'footage' }).dblclick();
    await dropzone.locator(`[data-media-path="${files[9]}"]`).waitFor();

    const dropPoint = async (inside) => {
      const timeline = page.locator('[data-timeline]');
      const tl = await timeline.boundingBox();
      const empty = page.locator('[data-timeline-empty]:visible');
      if (await empty.count()) {
        const b = await empty.first().boundingBox();
        return { target: timeline, position: { x: b.x + 20 - tl.x, y: b.y + b.height / 2 - tl.y } };
      }
      const blocks = page.locator('[data-block-kind="video"]');
      const b = await blocks.last().boundingBox();
      return { target: timeline, position: { x: b.x + (inside ? b.width * 0.45 : b.width + 40) - tl.x, y: b.y + b.height / 2 - tl.y } };
    };
    const dragPaths = async (paths, grabPath, inside = false) => {
      await dropzone.locator(`[data-media-path="${grabPath}"]`).waitFor({ state: 'visible' });
      for (const path of paths) await dropzone.locator(`[data-media-path="${path}"]`).scrollIntoViewIfNeeded();
      const { target, position } = await dropPoint(inside);
      await dropzone.locator(`[data-media-path="${grabPath}"]`).dragTo(target, { targetPosition: position });
    };
    const addedSrcs = async (before, n, label) => {
      await until(async () => (await clips()).length === before.length + n, `${label}: expected ${before.length + n} clips`);
      const all = (await clips()).map((c) => ({ src: c.src, at: c.at ?? 0 }));
      return all;
    };

    // 1. Single drag unchanged.
    let before = await clips();
    await dropzone.locator(`[data-media-path="${files[0]}"]`).click();
    await page.keyboard.press('Escape');
    await dragPaths([files[0]], files[0]);
    let after = await addedSrcs(before, 1, 'single drop');
    assert.deepEqual(after.map((c) => c.src), [files[0]]);

    // The magnet previews an insert before the first clip. Dropping inside it must not split it.
    assert.equal(await page.locator('[data-timeline-magnet]').first().getAttribute('data-timeline-magnet'), '1');
    await dropzone.locator(`[data-media-path="${files[1]}"]`).click();
    await dropzone.locator(`[data-media-path="${files[2]}"]`).click({ modifiers: ['ControlOrMeta'] });
    await dragPaths(files.slice(1, 3), files[2], true);
    await until(async () => (await clips()).length > 1, 'insert before the original');
    const placed = (await clips()).sort((a, b) => (a.at ?? 0) - (b.at ?? 0));
    assert.deepEqual(placed.map(c => [c.src, c.at ?? 0]), [[files[1], 0], [files[2], 2], [files[0], 4]], 'as the media pane shows them, whichever is held');
    assert.equal(placed[2].time, undefined, 'the original still plays its entire source');
    await page.locator('[data-block-kind="video"]').last().click({ position: { x: 10, y: 10 } });
    await page.keyboard.press('ControlOrMeta+z');
    await until(async () => (await clips()).length === 1, 'undo the insert');

    // 2. Two selected with click + Cmd/Ctrl-click, drag from the second.
    await dropzone.locator(`[data-media-path="${files[0]}"]`).click();
    await dropzone.locator(`[data-media-path="${files[1]}"]`).click({ modifiers: ['ControlOrMeta'] });
    assert.equal(await dropzone.locator('[data-media-path][data-selected]').count(), 2);
    before = await clips();
    await dragPaths(files.slice(0, 2), files[1]);
    after = await addedSrcs(before, 2, '2 selected drop');
    assert.deepEqual(after.slice(before.length).map((c) => c.src).sort(), files.slice(0, 2).sort());

    assert.deepEqual(after.map(c => c.at), [0, 2, 4], 'past the last clip the whole run snaps to its end');

    // 3. Three selected via shift range, drag from the first.
    await dropzone.locator(`[data-media-path="${files[2]}"]`).click();
    await dropzone.locator(`[data-media-path="${files[4]}"]`).click({ modifiers: ['Shift'] });
    assert.equal(await dropzone.locator('[data-media-path][data-selected]').count(), 3);
    before = await clips();
    await dragPaths(files.slice(2, 5), files[2]);
    after = await addedSrcs(before, 3, '3 selected drop');
    assert.deepEqual(after.slice(before.length).map((c) => c.src).sort(), files.slice(2, 5).sort());

    // 4. Select all 10 in the folder (Cmd/Ctrl+A), drag from the 10th card like the report.
    await dropzone.locator(`[data-media-path="${files[0]}"]`).click();
    await page.keyboard.press('ControlOrMeta+a');
    assert.equal(await dropzone.locator('[data-media-path][data-selected]').count(), 10);
    before = await clips();
    await dragPaths(files, files[9]);
    after = await addedSrcs(before, 10, '10 selected drop');
    const added = after.slice(before.length);
    assert.deepEqual(added.map((c) => c.src).sort(), [...files].sort());
    const sorted = [...added].sort((a, b) => a.at - b.at);
    for (let i = 1; i < sorted.length; i++) {
      assert.ok(sorted[i].at >= sorted[i - 1].at + 1.9, `clips do not overlap: ${sorted[i - 1].src} at ${sorted[i - 1].at} vs ${sorted[i].src} at ${sorted[i].at}`);
    }
    await page.locator('[data-block-kind="video"]').last().click({ position: { x: 10, y: 10 } });
    await page.keyboard.press('ControlOrMeta+z');
    await until(async () => (await clips()).length === before.length, 'one undo removes the whole 10-file drop');
    assert.deepEqual((await clips()).map((c) => [c.src, c.at ?? 0]), before.map((c) => [c.src, c.at ?? 0]));
    assert.deepEqual(errors, []);
  } finally {
    await browser?.close();
    await studio?.close();
    for (const [name, value] of saved) { if (value === undefined) delete process.env[name]; else process.env[name] = value; }
    await rm(scratch, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
  }
});
