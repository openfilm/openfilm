import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright-core';
import { filmHtml, readMarkers, writeMarkers } from '@openfilm/film';
import { openProject } from 'openfilm/kernel/server/projects';
import { startStudio } from 'openfilm/server';

import { execFileSync } from 'node:child_process';
const hasFfmpeg = (() => { try { execFileSync('ffmpeg', ['-version'], { stdio: 'ignore' }); return true; } catch { return false; } })();

test('detecting music beats adds clip markers and clearing them preserves manual markers and supports undo', { timeout: 60_000, skip: !hasFfmpeg && 'no ffmpeg' }, async () => {
  const scratch = await mkdtemp(join(tmpdir(), 'of-detect-beats-'));
  const names = ['HOME', 'SHARED_HOME', 'LIBRARY', 'SAVED', 'EXPORTS', 'TRASH_DIR'];
  const saved = new Map(names.map((name) => [`OPENFILM_${name}`, process.env[`OPENFILM_${name}`]]));
  for (const name of names) process.env[`OPENFILM_${name}`] = join(scratch, name.toLowerCase());
  let studio, browser;
  try {
    const root = join(process.env.OPENFILM_LIBRARY, 'Marked');
    await mkdir(join(root, 'assets'), { recursive: true });
    execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i',
      "aevalsrc=if(lt(mod(t+0.25\\,0.5)\\,0.05)\\,0.8*sin(2*PI*180*t)\\,0):d=4", join(root, 'assets', 'music.wav')]);
    await writeFile(join(root, 'film.html'), filmHtml({ stage: { w: 320, h: 180 }, tracks: [
      { clips: [{ id: 'song', src: 'assets/music.wav', time: [0.5, 3.5] }] },
    ] }));
    const manual = { id: 'manual', clip: 'song', t: 1, color: 'green' };
    await writeMarkers(root, [manual]);
    const project = await openProject(root);
    studio = await startStudio({ port: 0, openBrowser: () => {} });
    browser = await chromium.launch({ headless: true, args: ['--use-angle=swiftshader'] });
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 }, locale: 'en-US', reducedMotion: 'reduce' });
    /* 10 s, as most Cut tests: on GitHub's macOS runner Studio's page once took past 5 s to open (marker-sync, 2026-12-10) */
    page.setDefaultTimeout(10_000);
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto(`${studio.origin}/projects/${project.id}?key=${studio.key}`);
    const clip = page.locator('[data-block-id]').first();
    const menu = async (name) => {
      await clip.click({ button: 'right', position: { x: 45, y: 12 } });
      await page.getByRole('menuitem', { name, exact: true }).click();
    };
    const waitForCount = async (n) => {
      for (let i = 0; i < 100; i++) {
        const kept = await readMarkers(root);
        if (kept.length === n) return kept;
        await page.waitForTimeout(50);
      }
      assert.fail(JSON.stringify(await readMarkers(root)));
    };
    await menu('Detect beats');
    const kept = await waitForCount(7);
    assert.deepEqual(kept.slice(1).map(m => m.t), [0.75, 1.25, 1.75, 2.25, 2.75, 3.25]);
    assert.ok(kept.every(m => m.clip === 'song'));
    await page.locator('[data-clip-marker^="auto-beat-"]').first().waitFor();
    await menu('Clear detected beats');
    assert.deepEqual(await waitForCount(1), [manual]);
    await page.keyboard.press('ControlOrMeta+z');
    assert.deepEqual(await waitForCount(7), kept);
    assert.deepEqual(errors, []);
  } finally {
    await browser?.close();
    await studio?.close();
    for (const [name, value] of saved) { if (value === undefined) delete process.env[name]; else process.env[name] = value; }
    await rm(scratch, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
});
