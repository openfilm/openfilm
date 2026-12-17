import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright-core';
import { filmHtml } from '@openfilm/film';
import { openProject } from 'openfilm/kernel/server/projects';
import { startStudio } from 'openfilm/server';

const hasFfmpeg = (() => { try { execFileSync('ffmpeg', ['-version'], { stdio: 'ignore' }); return true; } catch { return false; } })();

/* a browser draws no HEIC: the tiles and the viewers draw the pictures the film's server makes of one */
test('a HEIC photo is drawn small and opens large in the project, another project and the library; what is downloaded is the photo itself', {
  timeout: 120_000, skip: process.platform !== 'darwin' ? 'HEIC is read with macOS' : !hasFfmpeg && 'no ffmpeg',
}, async () => {
  const scratch = await mkdtemp(join(tmpdir(), 'of-heic-viewer-'));
  const names = ['HOME', 'SHARED_HOME', 'LIBRARY', 'SAVED', 'EXPORTS'];
  const saved = new Map(names.map((name) => [`OPENFILM_${name}`, process.env[`OPENFILM_${name}`]]));
  for (const name of names) process.env[`OPENFILM_${name}`] = join(scratch, name.toLowerCase());
  let studio, browser;
  try {
    const photo = join(scratch, 'photo.HEIC');
    execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=320x240', '-frames:v', '1', join(scratch, 'photo.png')]);
    execFileSync('/usr/bin/sips', ['-s', 'format', 'heic', join(scratch, 'photo.png'), '--out', photo], { stdio: 'ignore' });
    const project = async (name) => {
      const root = join(process.env.OPENFILM_LIBRARY, name);
      await mkdir(join(root, 'assets'), { recursive: true });
      await copyFile(photo, join(root, 'assets', `${name}.HEIC`));
      await writeFile(join(root, 'film.html'), filmHtml({ stage: { w: 640, h: 360 }, tracks: [] }));
      return openProject(root);
    };
    const other = await project('Other');
    const open = await project('Open');
    await mkdir(process.env.OPENFILM_SAVED, { recursive: true });
    await copyFile(photo, join(process.env.OPENFILM_SAVED, 'Kept.HEIC'));
    studio = await startStudio({ port: 0, openBrowser: () => {}, editorDir: process.env.OPENFILM_TEST_EDITOR_DIR });
    browser = await chromium.launch({ headless: true, args: ['--use-angle=swiftshader'] });
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, locale: 'en-US' });
    page.setDefaultTimeout(10_000);
    await page.addInitScript(() => {
      localStorage.setItem('openfilm.language', 'en');
      localStorage.setItem('openfilm.workspace.page.v1', JSON.stringify({ assets: true, chat: true, libraryDock: 'chat', chatSide: 'left', assetsWidth: 320, libraryHeight: 280, chatWidth: 420 }));
    });
    await page.goto(`${studio.origin}/projects/${open.id}?key=${studio.key}`);
    const drawer = page.locator('[data-studio-library]');
    const line = (key) => drawer.locator(`[data-rail-line="${key}"]`);
    /* the photo's tile drawn, then the photo opened, and the size it is drawn at in the viewer (none: the viewer could not draw it) */
    const opens = async (name, viewer) => {
      const tile = `[data-studio-library] [data-media-path$="${name}.HEIC"]`;
      await page.waitForFunction((at) => [...document.querySelectorAll(`${at} img`)].some((img) => img.naturalWidth > 0), tile);
      await page.locator(tile).dblclick();
      await page.waitForFunction((at) => document.querySelector(at)?.naturalWidth > 0, viewer);
      assert.deepEqual(await page.locator(viewer).evaluate((img) => [img.naturalWidth, img.naturalHeight]), [320, 240], name);
    };
    const inCut = 'img[data-asset-preview-control]';

    await line('project').waitFor();
    await opens('Open', inCut);
    const bytes = await (await page.request.get(await page.locator('a[download="Open.HEIC"]').getAttribute('href'))).body();
    assert.deepEqual(bytes, await readFile(photo));

    await drawer.locator('[data-rail-section="other-projects"] > button[aria-expanded]').click();
    await line(`other:${other.id}`).click();
    await opens('Other', '[data-asset-viewer] main img');
    await page.locator('[data-viewer-bar] button').click();

    await line('library:all').click();
    await opens('Kept', inCut);
  } finally {
    await browser?.close();
    await studio?.close();
    for (const [key, value] of saved) { if (value === undefined) delete process.env[key]; else process.env[key] = value; }
    await rm(scratch, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
});
