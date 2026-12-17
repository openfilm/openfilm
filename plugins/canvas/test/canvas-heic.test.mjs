import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright-core';
import { filmHtml } from '@openfilm/film';
import { openProject } from 'openfilm/kernel/server/projects';
import { startStudio } from 'openfilm/server';
import { showWorkbench } from 'openfilm/testing/show-workbench';

const hasFfmpeg = (() => { try { execFileSync('ffmpeg', ['-version'], { stdio: 'ignore' }); return true; } catch { return false; } })();

/* a browser draws no HEIC: the card draws the picture the film's server makes of one */
test('a HEIC photo put on the canvas is drawn on its card', {
  timeout: 60_000, skip: process.platform !== 'darwin' ? 'HEIC is read with macOS' : !hasFfmpeg && 'no ffmpeg',
}, async () => {
  const scratch = await mkdtemp(join(tmpdir(), 'of-canvas-heic-'));
  const names = ['HOME', 'SHARED_HOME', 'LIBRARY', 'SAVED', 'EXPORTS', 'TRASH_DIR'];
  const saved = new Map(names.map((name) => [`OPENFILM_${name}`, process.env[`OPENFILM_${name}`]]));
  for (const name of names) process.env[`OPENFILM_${name}`] = join(scratch, name.toLowerCase());
  let studio, browser;
  try {
    const photo = join(scratch, 'photo.HEIC');
    execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=320x240', '-frames:v', '1', join(scratch, 'photo.png')]);
    execFileSync('/usr/bin/sips', ['-s', 'format', 'heic', join(scratch, 'photo.png'), '--out', photo], { stdio: 'ignore' });
    const root = join(process.env.OPENFILM_LIBRARY, 'Photo');
    await mkdir(root, { recursive: true });
    await writeFile(join(root, 'film.html'), filmHtml({ stage: { w: 1280, h: 720 }, tracks: [] }));
    const project = await openProject(root);
    studio = await startStudio({ port: 0, openBrowser: () => {}, editorDir: process.env.OPENFILM_TEST_EDITOR_DIR });
    browser = await chromium.launch({ headless: true, args: ['--use-angle=swiftshader'] });
    const page = await browser.newPage({ viewport: { width: 1400, height: 900 }, locale: 'en-US', reducedMotion: 'reduce' });
    page.setDefaultTimeout(10_000);
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await page.goto(`${studio.origin}/projects/${project.id}?key=${studio.key}`);
    await page.locator('[data-work-mode="cut"]').waitFor();
    await showWorkbench(page, 'canvas');
    await page.locator('[data-studio-canvas][data-canvas-ready="1"]').waitFor();
    await page.locator('.react-flow__pane').dblclick({ position: { x: 600, y: 360 } });
    const chooser = page.waitForEvent('filechooser');
    await page.locator('[data-canvas-add-menu]').getByRole('button', { name: 'Upload', exact: true }).click();
    await (await chooser).setFiles(photo);
    await page.waitForFunction(() => [...document.querySelectorAll('.react-flow__node img')].some((img) => img.naturalWidth > 0));
    const drawn = await page.locator('.react-flow__node img').evaluateAll((all) => all.filter((img) => img.naturalWidth > 0).map((img) => [img.naturalWidth, img.naturalHeight]));
    assert.deepEqual(drawn, [[320, 240]]);
    assert.deepEqual(errors, []);
  } finally {
    await browser?.close();
    await studio?.close();
    for (const [key, value] of saved) { if (value === undefined) delete process.env[key]; else process.env[key] = value; }
    await rm(scratch, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
});
