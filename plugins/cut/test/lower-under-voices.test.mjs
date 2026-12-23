import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright-core';
import { clipVolumeKeys, filmHtml, readFilmFile } from '@openfilm/film';
import { openProject } from 'openfilm/kernel/server/projects';
import { startStudio } from 'openfilm/server';

import { execFileSync } from 'node:child_process';
const hasFfmpeg = (() => { try { execFileSync('ffmpeg', ['-version'], { stdio: 'ignore' }); return true; } catch { return false; } })();

test('music lowered under a voice gets volume points where it speaks, again at another depth, and none when they are removed', { timeout: 60_000, skip: !hasFfmpeg && 'no ffmpeg' }, async () => {
  const scratch = await mkdtemp(join(tmpdir(), 'of-lower-'));
  const names = ['HOME', 'SHARED_HOME', 'LIBRARY', 'SAVED', 'EXPORTS', 'TRASH_DIR'];
  const saved = new Map(names.map((name) => [`OPENFILM_${name}`, process.env[`OPENFILM_${name}`]]));
  for (const name of names) process.env[`OPENFILM_${name}`] = join(scratch, name.toLowerCase());
  let studio, browser;
  try {
    const root = join(process.env.OPENFILM_LIBRARY, 'Marked');
    await mkdir(join(root, 'assets'), { recursive: true });
    const sound = (expr, name) => execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', `aevalsrc=${expr}`, join(root, 'assets', name)]);
    sound('0.5*sin(2*PI*220*t):d=12', 'music.wav');
    /* it speaks from 1 s to 2 s of its file, over the hum of its room */
    sound("0.004*sin(2*PI*50*t)+if(between(t\\,1\\,2)\\,0.6*sin(2*PI*300*t)\\,0):d=4", 'voice.wav');
    await writeFile(join(root, 'film.html'), filmHtml({ stage: { w: 320, h: 180 }, tracks: [
      { clips: [{ id: 'talk', src: 'assets/voice.wav', at: 3, time: [0, 4] }] },
      { clips: [{ id: 'song', src: 'assets/music.wav', at: 0, time: [0, 12], volume: 0.8 }] },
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
    const song = page.locator('[data-block-id]').filter({ hasText: 'music' }).first();
    const lower = async (name) => {
      await song.click({ button: 'right', position: { x: 45, y: 12 } });
      await page.getByRole('menuitem', { name: 'Lower under voices' }).hover();
      await page.getByRole('menuitem', { name }).click();
    };
    const kept = async (is) => {
      let clip;
      for (let i = 0; i < 100; i++) {
        clip = readFilmFile(await readFile(join(root, 'film.html'), 'utf8')).doc.tracks.flatMap((tr) => tr.clips).find((c) => c.id === 'song');
        const keys = clipVolumeKeys(clip);
        if (is(keys, clip)) return { keys, clip };
        await page.waitForTimeout(50);
      }
      return assert.fail(JSON.stringify(clip));
    };
    /* the voice is at 3 s of the film, so it speaks from 4 s to 5 s: down before, back after, its own volume between */
    await lower(/Medium/);
    const { keys, clip } = await kept((k) => k?.length === 4);
    [3.75, 4, 5.2, 5.8].forEach((s, i) => assert.ok(Math.abs(keys[i][0] - s) < 0.06, JSON.stringify(keys)));
    assert.deepEqual(keys.map((k) => k[1]), [0.8, 0.2008, 0.2008, 0.8]);
    assert.equal(clip.volume ?? 1, 1);
    await page.getByText('Places lowered under speech: 1').waitFor();
    await lower(/Strong/);
    await kept((k) => k?.[1][1] === 0.1008);
    await lower('Remove volume points');
    await kept((k, c) => !k && c.volume === 0.8);
    await page.keyboard.press('ControlOrMeta+z');
    await kept((k) => k?.length === 4);
    assert.deepEqual(errors, []);
  } finally {
    await browser?.close();
    await studio?.close();
    for (const [name, value] of saved) { if (value === undefined) delete process.env[name]; else process.env[name] = value; }
    await rm(scratch, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
});
