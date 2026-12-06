import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright-core';
import { clipVolumeKeys, filmHtml, readFilmFile } from '@openfilm/film';
import { openProject } from 'openfilm/kernel/server/projects';
import { startStudio } from 'openfilm/server';

const hasFfmpeg = (() => { try { execFileSync('ffmpeg', ['-version'], { stdio: 'ignore' }); return true; } catch { return false; } })();

test('a sound\'s volume over its time on the timeline: ⌘-click on its line adds a point, a point dragged down lowers it, ⌫ takes a picked one away, Undo brings it back; the inspector\'s stopwatch takes them all and keeps the level at the playhead', { timeout: 120_000, skip: !hasFfmpeg && 'no ffmpeg' }, async () => {
  const scratch = await mkdtemp(join(tmpdir(), 'of-volume-keys-'));
  const names = ['HOME', 'SHARED_HOME', 'LIBRARY', 'SAVED', 'EXPORTS'];
  const saved = new Map(names.map((name) => [`OPENFILM_${name}`, process.env[`OPENFILM_${name}`]]));
  for (const name of names) process.env[`OPENFILM_${name}`] = join(scratch, name.toLowerCase());
  let studio, browser;
  try {
    const root = join(process.env.OPENFILM_LIBRARY, 'Levels');
    await mkdir(join(root, 'assets'), { recursive: true });
    execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', "aevalsrc='0.3*sin(2*PI*330*t)':d=8", join(root, 'assets', 'tune.wav')]);
    /* a sound at -6 dB: its first point takes that level, its volume back to as is */
    await writeFile(join(root, 'film.html'), filmHtml({ stage: { w: 320, h: 180 }, tracks: [
      { clips: [{ id: 'tune', src: 'assets/tune.wav', at: 0, time: [1, 7], volume: 0.5 }] },
    ] }));
    const project = await openProject(root);
    studio = await startStudio({ port: 0, openBrowser: () => {}, editorDir: process.env.OPENFILM_TEST_EDITOR_DIR });
    browser = await chromium.launch({ headless: true, args: ['--use-angle=swiftshader'] });
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 }, locale: 'en-US', reducedMotion: 'reduce' });
    await page.addInitScript(() => { localStorage.setItem('openfilm.workspace.current.v3', JSON.stringify({ version: 3, arrangements: { cut: { mode: 'cut', tree: null, assets: false, chat: true, libraryDock: 'chat', chatSide: 'left', assetsWidth: 320, libraryHeight: 280, chatWidth: 420, blocks: { timeline: { open: true, edge: 'bottom', size: 420 } } } } })); });
    await page.goto(`${studio.origin}/projects/${project.id}?key=${studio.key}`);
    const until = async (check, what) => {
      for (let i = 0; i < 60; i += 1) { if (await check()) return; await page.waitForTimeout(100); }
      assert.fail(what);
    };
    const clipOf = async () => readFilmFile(await readFile(join(root, 'film.html'), 'utf8')).doc.tracks.flatMap((tr) => tr.clips).find((c) => c.id === 'tune');
    const keysOf = async () => clipVolumeKeys(await clipOf());
    const sound = page.locator('[data-block-id]').first();
    await sound.waitFor({ state: 'visible' });
    const box = await sound.boundingBox();
    /* 6 s across the clip: the file's second at a fraction of it */
    const xAt = (f) => box.x + box.width * f;
    const hover = async () => { await page.mouse.move(xAt(0.5), box.y + box.height / 2); await page.waitForTimeout(150); };

    /* the line, hovered; ⌘-click on it: a point there, at its level (the clip's volume taken into it) */
    await hover();
    const line = sound.locator('[data-volume-line]');
    await until(async () => (await line.count()) === 1, 'the hovered sound shows its line');
    const lineY = (await line.boundingBox()).y + 3.5;
    await page.keyboard.down('Meta');
    await page.mouse.click(xAt(0.25), lineY);
    await page.keyboard.up('Meta');
    await until(async () => (await keysOf())?.length === 1, 'a point is added');
    const [[s1, v1]] = await keysOf();
    assert.ok(Math.abs(s1 - 2.5) < 0.1, `at the file's 2.5 s: ${s1}`);
    assert.equal(v1, 0.5, 'at the level the line had');
    assert.equal((await clipOf()).volume, undefined, 'its volume back to as is: the point has it');

    /* the line through its points, always drawn; another point with ⌘ further on */
    await until(async () => (await sound.locator('[data-volume-keys]').count()) === 1, 'the points are drawn');
    await hover();
    const keysLine = sound.locator('path[data-volume-line]');
    await until(async () => (await keysLine.count()) === 1, 'its line takes the hand');
    const y = (await sound.locator('[data-volume-key="0"] circle').first().boundingBox());
    const pointY = y.y + y.height / 2;
    await page.keyboard.down('Meta');
    await page.mouse.click(xAt(0.75), pointY);
    await page.keyboard.up('Meta');
    await until(async () => (await keysOf())?.length === 2, 'a second point');
    const two = await keysOf();
    assert.ok(Math.abs(two[1][0] - 5.5) < 0.1 && two[1][1] === 0.5, JSON.stringify(two));

    /* the second dragged down: quieter, at the same time */
    await hover();
    const second = sound.locator('[data-volume-key="1"] circle').nth(1);
    const at = await second.boundingBox();
    await page.mouse.move(at.x + at.width / 2, at.y + at.height / 2);
    await page.mouse.down();
    await page.mouse.move(at.x + at.width / 2, at.y + at.height / 2 + 6, { steps: 4 });
    await page.mouse.move(at.x + at.width / 2, at.y + at.height / 2 + 12, { steps: 4 });
    await until(async () => (await page.locator('[data-volume-keys-tip]').count()) === 1, 'its level beside the hand');
    assert.match(await page.locator('[data-volume-keys-tip]').innerText(), /dB · 00:00:04/);
    await page.mouse.up();
    await until(async () => (await keysOf())?.[1][1] < 0.4, 'the point is quieter');
    const lowered = await keysOf();
    assert.equal(lowered[1][0], two[1][0], 'at the same second of the file');
    assert.equal(lowered[0][1], 0.5, 'the other point stays');

    /* the first picked; ⌫ takes it away, not the clip */
    await hover();
    const first = sound.locator('[data-volume-key="0"] circle').nth(1);
    await first.click();
    await until(async () => (await sound.locator('[data-volume-key-picked]').count()) === 1, 'the point is picked');
    await page.keyboard.press('Backspace');
    await until(async () => (await keysOf())?.length === 1, 'the point is taken away');
    assert.ok(await clipOf(), 'the clip stays');
    await page.locator('button[aria-label^="Undo"]').click();
    await until(async () => (await keysOf())?.length === 2, 'Undo brings it back');

    /* the inspector: Volume at the playhead with its stopwatch lit; clicked off, no points, the level heard there kept */
    await sound.click({ position: { x: 10, y: 8 } });
    await page.locator('[role="tab"][id$="-sound"]').click();
    const field = page.locator('[data-volume-keys-field="2"]');
    await until(async () => (await field.count()) === 1, 'the inspector shows its points');
    await field.getByRole('button', { name: /Stop animating volume/ }).click();
    await until(async () => (await keysOf()) == null, 'the stopwatch takes the points away');
    const after = await clipOf();
    assert.ok(after.volume > 0 && after.volume <= 0.5, `the level heard at the playhead kept: ${after.volume}`);
  } finally {
    await browser?.close();
    await studio?.close();
    for (const [name, value] of saved) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
    await rm(scratch, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
});
