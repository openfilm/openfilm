// The film's own panel, shown with nothing selected: each value is changed where it stands, and the film (or the
// project) is what changes. The film's speed is one of them: put at 2× and back at 1×, film.html is as it was.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { chromium } from 'playwright-core';
import { readFilmFile } from '@openfilm/film';
import { openProject } from 'openfilm/kernel/server/projects';
import { startStudio } from 'openfilm/server';

const hasFfmpeg = (() => { try { execFileSync('ffmpeg', ['-version'], { stdio: 'ignore' }); return true; } catch { return false; } })();

test('the film’s values are changed where they stand', { timeout: 120_000, skip: !hasFfmpeg && 'no ffmpeg' }, async () => {
  const scratch = await mkdtemp(join(tmpdir(), 'of-draft-panel-'));
  const names = ['HOME', 'SHARED_HOME', 'LIBRARY', 'SAVED', 'EXPORTS', 'TRASH_DIR'];
  const saved = new Map(names.map((name) => [`OPENFILM_${name}`, process.env[`OPENFILM_${name}`]]));
  for (const name of names) process.env[`OPENFILM_${name}`] = join(scratch, name.toLowerCase());
  let studio, browser;
  try {
    let root = join(process.env.OPENFILM_LIBRARY, 'Night walk');
    await mkdir(join(root, 'assets'), { recursive: true });
    execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=s=320x180:r=30:d=6', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', join(root, 'assets', 'room.mp4')]);
    await writeFile(join(root, 'film.html'), `<!doctype html>
<html><head><meta charset="utf-8"><meta name="viewport" content="width=1920, height=1080"></head><body>
<section><video id="a" src="assets/room.mp4#t=0,4"></video><video id="b" src="assets/room.mp4#t=0,1" at="4" speed="0.5"></video></section>
</body></html>
`);
    const project = await openProject(root);
    studio = await startStudio({ port: 0, openBrowser: () => {}, editorDir: process.env.OPENFILM_TEST_EDITOR_DIR });
    browser = await chromium.launch({ headless: true, args: ['--use-angle=swiftshader'] });
    const page = await browser.newPage({ viewport: { width: 1600, height: 1000 }, locale: 'en-US', reducedMotion: 'reduce' });
    page.setDefaultTimeout(15_000);
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.addInitScript(() => { localStorage.setItem('openfilm.language', 'en'); });
    const film = async () => readFilmFile(await readFile(join(root, 'film.html'), 'utf8')).value;
    const clips = async () => Object.fromEntries((await film()).tracks.flatMap((tr) => tr.clips).map((c) => [c.id, [c.at ?? 0, c.speed ?? 1]]));
    const until = async (read, wanted, why) => {
      let now;
      for (const end = Date.now() + 15_000; Date.now() < end;) { now = await read(); try { assert.deepEqual(now, wanted); return; } catch { await page.waitForTimeout(100); } }
      assert.deepEqual(now, wanted, why);
    };
    await page.goto(`${studio.origin}/projects/${project.id}?key=${studio.key}`);
    await page.locator('[data-timeline] [data-block-kind="video"]').nth(1).waitFor();
    const panel = page.locator('[data-draft-panel]');
    if (!await panel.isVisible()) await page.locator('[data-viewer-pane]').getByRole('button', { name: 'Show inspector', exact: true }).click();
    await panel.waitFor();
    const value = (name) => panel.locator('dt', { hasText: new RegExp(`^${name}$`) }).locator('xpath=following-sibling::dd[1]');
    const pick = async (name, choice) => {
      await value(name).getByRole('button', { name, exact: true }).click();
      await page.getByRole('option', { name: choice }).click();
    };

    /* two lists, what matters and no more */
    const lists = await panel.locator('dl').evaluateAll((all) => all.map((dl) => [...dl.querySelectorAll('dt')].map((dt) => dt.textContent)));
    assert.deepEqual(lists, [['Name', 'Ratio', 'Resolution', 'Frame rate', 'Film speed'], ['Location', 'Proxies', 'Color space']]);

    /* the film's speed: most of it plays at 1×; at 2× and back, each clip is as it was */
    const before = await clips();
    assert.deepEqual(before, { a: [0, 1], b: [4, 0.5] });
    assert.match(await value('Film speed').textContent(), /1×/);
    await pick('Film speed', /^2×/);
    await until(clips, { a: [0, 2], b: [2, 1] }, 'every clip twice as fast');
    await value('Film speed').getByText('2×').waitFor();
    await pick('Film speed', /^1×/);
    await until(clips, before, 'back as it was');
    /* one of its own, typed */
    await pick('Film speed', /^Custom/);
    await value('Film speed').getByRole('textbox').fill('1.6');
    await page.keyboard.press('Enter');
    await until(async () => (await clips()).a[1], 1.6, 'a speed of its own');
    await pick('Film speed', /^1×/);
    await until(clips, before, 'back from it too');

    /* the canvas and the rate */
    const stage = async () => { const s = (await film()).stage; return [s.w, s.h]; };
    /* the footage's own first, one's own next, then the shapes and sizes by name */
    for (const [name, third] of [['Ratio', '16:9'], ['Resolution', /^720P/]]) {
      await value(name).getByText(/^Fit \(original\)|^1080P/).waitFor();
      await value(name).getByRole('button', { name, exact: true }).click();
      const offered = await page.getByRole('option').allTextContents();
      assert.match(offered[0], /^Fit \(original\)/);
      assert.equal(offered[1], 'Custom');
      assert.match(offered[2], new RegExp(third));
      await page.keyboard.press('Escape');
    }
    await pick('Ratio', /^Custom/);
    const sides = value('Ratio').getByRole('textbox');
    await sides.nth(0).fill('5');
    await sides.nth(1).click();
    await sides.nth(1).fill('4');
    assert.deepEqual(await stage(), [1920, 1080], 'not turned halfway');
    await page.keyboard.press('Enter');
    await until(stage, [1350, 1080], 'a shape of its own');
    assert.deepEqual(await sides.evaluateAll((all) => all.map((input) => input.value)), ['5', '4']);
    await pick('Ratio', /^Fit/);
    await until(stage, [1920, 1080], 'the footage’s shape again');
    await pick('Resolution', /^Fit/);
    await until(stage, [320, 180], 'the footage’s own size');
    await pick('Resolution', /^4K/);
    await until(stage, [3840, 2160], 'a bigger canvas of the same shape');
    await pick('Ratio', /9:16/);
    await until(async () => { const [w, h] = await stage(); return Math.round((w / h) * 100); }, 56, 'an upright canvas');
    await pick('Frame rate', /^25 fps/);
    await until(async () => /25/.test(await value('Frame rate').textContent()), true, 'the rate');

    /* its proxies: Studio's own setting */
    await pick('Proxies', /^Off/);
    await until(async () => (await (await fetch(`${studio.origin}/api/prefs`, { headers: { 'x-openfilm-key': studio.key, cookie: (await page.context().cookies()).map((c) => `${c.name}=${c.value}`).join('; ') } })).json()).proxies?.on, false, 'proxies off');

    /* its name: Esc puts it back, Enter keeps it; the project's folder and its name at the top follow */
    const name = value('Name').getByRole('textbox');
    await name.fill('Something else');
    await page.keyboard.press('Escape');
    assert.equal(await name.inputValue(), 'Night walk');
    await name.fill('Day walk');
    await page.keyboard.press('Enter');
    await until(async () => existsSync(join(dirname(root), 'Day walk', 'film.html')), true, 'the folder has the new name');
    root = join(dirname(root), 'Day walk');
    await value('Location').getByText(/Day walk$/).waitFor();
    await page.locator('[data-titlebar]').getByText('Day walk', { exact: true }).waitFor();
    assert.equal((await openProject(root)).name, 'Day walk', 'it is the project that has the name');
    assert.deepEqual(errors, []);
  } finally {
    await browser?.close();
    await studio?.close();
    for (const [name, value] of saved) { if (value === undefined) delete process.env[name]; else process.env[name] = value; }
    await rm(scratch, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
});
