// Music that goes down while someone speaks, as a person sets it in Cut: the switch in the inspector's Sound tab and the
// same one in the clip's menu; how far; Undo; and no tab of its own anywhere for a film's sound.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright-core';
import { clipAudio, filmHtml, readFilmFile } from '@openfilm/film';
import { openProject } from 'openfilm/kernel/server/projects';
import { startStudio } from 'openfilm/server';
import { mono, says } from './sound-made.mjs';

const ffmpeg = spawnSync('ffmpeg', ['-version'], { stdio: 'ignore', windowsHide: true }).status === 0;

test('music set to go down while someone speaks, in the inspector and in its menu', { timeout: 120_000, skip: !ffmpeg && 'no ffmpeg' }, async () => {
  const scratch = await mkdtemp(join(tmpdir(), 'of-sound-studio-'));
  const names = ['HOME', 'SHARED_HOME', 'LIBRARY', 'SAVED', 'EXPORTS', 'SKILLS', 'TRASH_DIR'].map((k) => 'OPENFILM_' + k);
  const saved = new Map(names.map((k) => [k, process.env[k]]));
  let studio, browser;
  try {
    for (const name of names) process.env[name] = join(scratch, name.toLowerCase());
    const root = join(process.env.OPENFILM_LIBRARY, 'Field Notes'), film = join(root, 'film.html');
    await mkdir(join(root, 'assets'), { recursive: true });
    await writeFile(join(root, 'assets', 'vo-hello.wav'), mono(9, says));
    await writeFile(join(root, 'assets', 'track 7.wav'), mono(14, (t) => 0.3 * Math.sin(2 * Math.PI * 110 * t)));
    await writeFile(film, filmHtml({ stage: { w: 640, h: 360 }, tracks: [
      { clips: [{ id: 'speech', src: 'assets/vo-hello.wav', at: 1 }] },
      { clips: [{ id: 'song', src: 'assets/track 7.wav' }] },
    ] }));
    const project = await openProject(root);
    studio = await startStudio({ port: 0, openBrowser: () => {}, editorDir: process.env.OPENFILM_TEST_EDITOR_DIR });
    browser = await chromium.launch({ headless: true, args: ['--use-angle=swiftshader'] });
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, locale: 'en-US', reducedMotion: 'reduce' });
    page.setDefaultTimeout(Number(process.env.OPENFILM_BROWSER_TIMEOUT_MS) || 15_000);
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    const clip = async (id) => readFilmFile(await readFile(film, 'utf8')).doc.tracks.flatMap((t) => t.clips).find((c) => c.id === id);
    const has = async (audio, why) => {
      let now;
      for (let i = 0; i < 100; i++) {
        now = clipAudio(await clip('song'));
        if (JSON.stringify(now) === JSON.stringify(audio)) return;
        await page.waitForTimeout(60);
      }
      assert.fail([why, JSON.stringify(now), ...errors].join('\n'));
    };
    await page.goto(studio.origin + '/projects/' + project.id + '?key=' + studio.key);
    const block = (name) => page.locator('[data-block-id]').filter({ hasText: name }).first();
    await block('track 7').waitFor();
    await page.locator('[data-draft-panel]').waitFor();
    assert.equal(await page.locator('[data-plugin-tab]').count(), 0, 'nothing in hand: the film\'s settings, and no tab beside them');

    await block('track 7').click({ position: { x: 30, y: 9 } });
    const duck = page.locator('[data-section="duck"]');
    await duck.getByRole('switch', { name: 'Lower while someone speaks' }).click();
    await has({ duck: 10 }, 'the switch wrote nothing');
    const by = duck.getByRole('slider', { name: 'Lower by' });
    await by.focus();
    await by.press('ArrowRight');
    await has({ duck: 11 }, 'how far was not kept');
    assert.equal((await clip('song')).overrides.length, 1, 'no volume points are drawn');
    /* heard so in the preview: the music is lower where the voice is */
    const levels = () => Promise.all(page.frames().map((frame) => frame.evaluate(() => window.__filmSounds?.().find((s) => s.clip === 'song')?.levels ?? null).catch(() => null))).then((all) => all.find(Boolean) ?? null);
    let line = null;
    for (let i = 0; i < 200 && !line; i++) { line = await levels(); if (!line) await page.waitForTimeout(75); }
    assert.ok(line?.some(([t, v]) => t > 1.5 && t < 2.6 && Math.abs(v - 10 ** (-11 / 20)) < 0.01), 'the preview does not lower it: ' + JSON.stringify(line));

    /* the same switch in the clip's menu, ticked */
    await block('track 7').click({ button: 'right', position: { x: 30, y: 9 } });
    await page.getByRole('menuitem', { name: 'Lower while someone speaks' }).click();
    await has(null, 'the menu did not turn it off');
    await page.keyboard.press('ControlOrMeta+z');
    await has({ duck: 11 }, 'one undo brings it back');

    /* a voice is not asked to give way to a voice */
    await block('vo-hello').click({ position: { x: 30, y: 9 } });
    await page.locator('[data-section="speech"]').waitFor({ state: 'attached' });
    assert.equal(await duck.count(), 0);
    assert.deepEqual(errors, []);
  } finally {
    await browser?.close();
    await studio?.close();
    for (const [key, value] of saved) { if (value === undefined) delete process.env[key]; else process.env[key] = value; }
    await rm(scratch, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
});
