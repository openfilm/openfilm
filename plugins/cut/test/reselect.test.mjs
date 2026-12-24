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

test('Reselect part (重选时段): a clip plays another part of its file from its menu or the inspector, in place and as long, one step to undo', { timeout: 180_000, skip: !hasFfmpeg && 'no ffmpeg' }, async () => {
  const scratch = await mkdtemp(join(tmpdir(), 'of-reselect-'));
  const names = ['HOME', 'SHARED_HOME', 'LIBRARY', 'SAVED', 'EXPORTS'];
  const saved = new Map(names.map((name) => [`OPENFILM_${name}`, process.env[`OPENFILM_${name}`]]));
  for (const name of names) process.env[`OPENFILM_${name}`] = join(scratch, name.toLowerCase());
  let studio, browser;
  try {
    const root = join(process.env.OPENFILM_LIBRARY, 'Reselect');
    await mkdir(join(root, 'assets'), { recursive: true });
    execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc=size=320x180:rate=25:duration=8', '-f', 'lavfi', '-i', 'sine=frequency=330:duration=8', '-shortest', '-pix_fmt', 'yuv420p', join(root, 'assets', 'face.mp4')]);
    execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'sine=frequency=220:duration=10', join(root, 'assets', 'song.wav')]);
    await writeFile(join(root, 'film.html'), filmHtml({
      stage: { w: 320, h: 180 },
      tracks: [
        { clips: [{ id: 'face', src: 'assets/face.mp4', time: [2, 4] }, { id: 'tail', src: 'assets/face.mp4', at: 2, time: [6, 7] }] },
        { clips: [{ id: 'song', src: 'assets/song.wav', at: 0.5, time: [1, 3] }] },
      ],
    }));
    const project = await openProject(root);
    studio = await startStudio({ port: 0, openBrowser: () => {}, editorDir: process.env.OPENFILM_TEST_EDITOR_DIR });
    browser = await chromium.launch({ headless: true, args: ['--use-angle=swiftshader', '--autoplay-policy=no-user-gesture-required'] });
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 }, locale: 'en-US', reducedMotion: 'reduce' });
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await page.addInitScript(() => { localStorage.setItem('openfilm.workspace.current.v3', JSON.stringify({ version: 3, arrangements: { cut: { mode: 'cut', tree: null, assets: false, chat: true, libraryDock: 'chat', chatSide: 'left', assetsWidth: 320, libraryHeight: 280, chatWidth: 420, blocks: { timeline: { open: true, edge: 'bottom', size: 420 } } } } })); });
    await page.goto(`${studio.origin}/projects/${project.id}?key=${studio.key}`);
    const clip = async (id) => readFilmFile(await readFile(join(root, 'film.html'), 'utf8')).doc.tracks.flatMap((tr) => tr.clips).find((c) => c.id === id);
    const until = async (check, what) => {
      for (let i = 0; i < 150; i += 1) { if (await check()) return; await page.waitForTimeout(100); }
      assert.fail(what);
    };
    const dialog = page.locator('[data-reselect]');
    /* the clip's menu has it once its file's length is known (the listing probes it) */
    const openFromMenu = async (block) => {
      await until(async () => {
        await block.click({ button: 'right', position: { x: 12, y: 10 } });
        const item = page.getByRole('menuitem', { name: /^Reselect part/ });
        if (await item.count()) { await item.click(); return true; }
        await page.keyboard.press('Escape');
        return false;
      }, 'the clip\'s menu offers Reselect part');
      await dialog.waitFor();
    };

    /* the video: two seconds later in its file, by keys (⇧→ a second), its place and length kept */
    const video = page.locator('[data-block-id][data-block-kind="video"]').first();
    await video.waitFor({ timeout: 30_000 });
    await openFromMenu(video);
    await dialog.getByText('00:00:02:00 – 00:00:04:00').waitFor();
    await page.keyboard.press('Shift+ArrowRight');
    await page.keyboard.press('Shift+ArrowRight');
    await dialog.getByText('00:00:04:00 – 00:00:06:00').waitFor();
    assert.deepEqual((await clip('face')).time, [2, 4], 'nothing is written before OK');
    await dialog.locator('[data-reselect-ok]').click();
    await dialog.waitFor({ state: 'detached' });
    await until(async () => (await clip('face'))?.time?.[0] === 4, 'the clip plays from 4 s of its file');
    const face = await clip('face');
    assert.deepEqual([face.at ?? 0, face.time], [0, [4, 6]]);
    assert.deepEqual([(await clip('tail')).at, (await clip('tail')).time], [2, [6, 7]], 'the next clip does not move');

    /* one step to undo */
    await page.keyboard.press(process.platform === 'darwin' ? 'Meta+z' : 'Control+z');
    await until(async () => (await clip('face'))?.time?.[0] === 2, 'undo puts the part back');

    /* it closes by Cancel or ×, never by the backdrop; Esc only while no other part is picked; nothing is written */
    await openFromMenu(video);
    await page.keyboard.press('Shift+ArrowRight');
    await page.mouse.click(8, 8);
    await page.keyboard.press('Escape');
    await page.waitForTimeout(200);
    assert.equal(await dialog.count(), 1, 'a part picked: the backdrop and Esc leave it open');
    await dialog.getByRole('button', { name: 'Cancel' }).click();
    await dialog.waitFor({ state: 'detached' });
    await openFromMenu(video);
    await page.keyboard.press('Escape');
    await dialog.waitFor({ state: 'detached' });
    await page.waitForTimeout(300);
    assert.deepEqual((await clip('face')).time, [2, 4]);

    /* the sound, from the inspector's Speed tab: its window dragged along its waveform */
    const sound = page.locator('[data-block-id][data-block-kind="music"], [data-block-id][data-block-kind="sfx"], [data-block-id][data-block-kind="voice"]').first();
    await sound.click({ position: { x: 12, y: 10 } });
    await page.locator('[role="tab"][id$="-speed"]').click();
    const open = page.locator('[data-reselect-open]');
    await open.waitFor({ timeout: 20_000 });
    await open.click();
    await dialog.waitFor();
    const strip = await dialog.locator('[data-reselect-strip]').boundingBox();
    const win = await dialog.locator('[data-reselect-window]').boundingBox();
    /* 10 s of file across the strip: a fifth of it is two seconds */
    const y = win.y + win.height / 2;
    await page.mouse.move(win.x + win.width / 2, y);
    await page.mouse.down();
    await page.mouse.move(win.x + win.width / 2 + strip.width / 10, y, { steps: 4 });
    await page.mouse.move(win.x + win.width / 2 + strip.width / 5, y, { steps: 4 });
    await page.mouse.up();
    await dialog.locator('[data-reselect-ok]').click();
    await dialog.waitFor({ state: 'detached' });
    await until(async () => (await clip('song'))?.time?.[0] > 2.5, 'the sound plays a later part');
    const song = await clip('song');
    assert.equal(song.at, 0.5);
    assert.ok(Math.abs(song.time[0] - 3) < 0.15, `about two seconds later: ${song.time}`);
    assert.ok(Math.abs(song.time[1] - song.time[0] - 2) < 1e-6, `as long as before: ${song.time}`);
    assert.deepEqual(errors, []);
  } finally {
    await browser?.close();
    await studio?.close();
    for (const [key, value] of saved) { if (value === undefined) delete process.env[key]; else process.env[key] = value; }
    await rm(scratch, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
});
