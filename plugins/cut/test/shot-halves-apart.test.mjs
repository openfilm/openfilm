// The two halves of a clip cut by hand, the second made larger (a punch-in): both in hand, a place typed moves each and
// leaves the second its size.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright-core';
import { readFilmFile } from '@openfilm/film';
import { openProject } from 'openfilm/kernel/server/projects';
import { startStudio } from 'openfilm/server';

const hasFfmpeg = (() => { try { execFileSync('ffmpeg', ['-version'], { stdio: 'ignore' }); return true; } catch { return false; } })();

test('two halves of a clip placed apart keep their own place and size when moved together', { timeout: 90_000, skip: !hasFfmpeg && 'no ffmpeg' }, async () => {
  const scratch = await mkdtemp(join(tmpdir(), 'of-halves-'));
  const names = ['HOME', 'SHARED_HOME', 'LIBRARY', 'SAVED', 'EXPORTS', 'TRASH_DIR'];
  const saved = new Map(names.map((name) => [`OPENFILM_${name}`, process.env[`OPENFILM_${name}`]]));
  for (const name of names) process.env[`OPENFILM_${name}`] = join(scratch, name.toLowerCase());
  let studio, browser;
  try {
    const root = join(process.env.OPENFILM_LIBRARY, 'Punch in');
    await mkdir(join(root, 'assets'), { recursive: true });
    execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=s=640x360:r=30:d=4', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', join(root, 'assets', 'room.mp4')]);
    const path = join(root, 'film.html');
    await writeFile(path, `<!doctype html>
<html><head><meta charset="utf-8"><meta name="viewport" content="width=640, height=360"></head><body>
<section><video id="wide" src="assets/room.mp4#t=0,2" style="left: 0px; top: 0px; width: 640px; height: 360px"></video><video id="close" src="assets/room.mp4#t=2,4" at="2" style="left: -64px; top: -36px; width: 768px; height: 432px"></video></section>
</body></html>
`);
    const project = await openProject(root);
    studio = await startStudio({ port: 0, openBrowser: () => {}, editorDir: process.env.OPENFILM_TEST_EDITOR_DIR });
    browser = await chromium.launch({ headless: true, args: ['--use-angle=swiftshader'] });
    const page = await browser.newPage({ viewport: { width: 1600, height: 1000 }, locale: 'en-US', reducedMotion: 'reduce' });
    page.setDefaultTimeout(15_000);
    await page.addInitScript(() => { localStorage.setItem('openfilm.language', 'en'); });
    await page.goto(`${studio.origin}/projects/${project.id}?key=${studio.key}`);
    const all = page.locator('[data-timeline] [data-block-kind="video"]');
    await all.nth(1).waitFor();
    const at = (await Promise.all((await all.all()).map((b) => b.boundingBox()))).sort((a, b) => a.x - b.x);
    await page.mouse.click(at[0].x + at[0].width / 2, at[0].y + 10);
    await page.keyboard.down('Shift');
    await page.mouse.click(at[1].x + at[1].width / 2, at[1].y + 10);
    await page.keyboard.up('Shift');
    const position = page.locator('[data-section="position"]');
    await position.waitFor();
    const x = position.getByRole('textbox', { name: 'X', exact: true });
    await x.fill('+20');
    await x.press('Enter');
    const boxes = async () => Object.fromEntries(readFilmFile(await readFile(path, 'utf8')).value.tracks.flatMap((tr) => tr.clips).map((c) => [c.id, c.box]));
    let now;
    for (const end = Date.now() + 10_000; Date.now() < end;) { now = await boxes(); if (now.wide?.x === 20) break; await page.waitForTimeout(100); }
    assert.equal(now.wide.x, 20, JSON.stringify(now));
    assert.deepEqual([now.close.x, now.close.y, now.close.w], [-44, -36, 768], 'the closer half moved as far, as large as it was');
  } finally {
    await browser?.close();
    await studio?.close();
    for (const [name, value] of saved) { if (value === undefined) delete process.env[name]; else process.env[name] = value; }
    await rm(scratch, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
});
