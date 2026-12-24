import { test } from 'node:test';
import assert from 'node:assert/strict';
import { copyFile, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { studioHomeDir } from 'openfilm/kernel/locations';
import { VISION_MODELS } from 'openfilm/kernel/vision-models';
import { chromium } from 'playwright-core';
import { filmHtml, readFilmFile } from '@openfilm/film';
import { openProject } from 'openfilm/kernel/server/projects';
import { startStudio } from 'openfilm/server';

const source = fileURLToPath(new URL('../../plugins/canvas/src/components/moves/follow.webm', import.meta.url));
const folder = join(studioHomeDir(), 'cache/vision/1');
const models = Object.keys(VISION_MODELS).filter(name => name.startsWith('sam2-'));
const cached = models.every(name => existsSync(join(folder, name)));
test('track a video in Cut, review and reopen the saved masks offline', {
  timeout: 240000, skip: !cached && 'requires the optional SAM 2.1 cache',
}, async t => {
  const scratch = await mkdtemp(join(tmpdir(), 'of-cutout-ui-'));
  let studio, browser, page;
  const saved = new Map();
  for (const name of ['HOME', 'SHARED_HOME', 'LIBRARY', 'SAVED', 'EXPORTS']) {
    const key = 'OPENFILM_' + name;
    saved.set(key, process.env[key]);
    process.env[key] = join(scratch, name.toLowerCase());
  }
  t.after(async () => {
    await browser?.close();
    await studio?.close();
    for (const [name, value] of saved) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
    await rm(scratch, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  });
  const local = join(studioHomeDir(), 'cache/vision/1');
  await mkdir(local, { recursive: true });
  for (const file of models) await copyFile(join(folder, file), join(local, file));
  const root = join(process.env.OPENFILM_LIBRARY, 'Tracking');
  await mkdir(root, { recursive: true });
  await copyFile(source, join(root, 'v.webm'));
  const html = join(root, 'film.html');
  await writeFile(html, filmHtml({ stage: { w: 320, h: 400 }, tracks: [{ clips: [{ id: 'v', src: 'v.webm', time: [0, 0.5] }] }] }));
  const project = await openProject(root);
  studio = await startStudio({ port: 0, openBrowser: () => {} });
  browser = await chromium.launch({ headless: true });
  page = await browser.newPage({ viewport: { width: 1440, height: 1000 }, locale: 'en-US', reducedMotion: 'reduce' });
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.addInitScript(() => {
    localStorage.setItem('openfilm.language', 'en');
    localStorage.setItem('openfilm.workspace.current.v3', JSON.stringify({ version: 3, arrangements: { cut: { mode: 'cut', tree: null, assets: {} } } }));
  });
  await page.goto(`${studio.origin}/projects/${project.id}?key=${studio.key}`);
  await page.locator('[data-block-kind="video"][data-block-title="v.webm"]').click({ position: { x: 24, y: 10 } });
  await page.locator('[data-inspector-pages]').getByRole('tab', { name: 'Cutout', exact: true }).click();
  await page.locator('[data-cutout="track"] > button').click();
  const dialog = page.locator('[data-track-dialog]');
  const picture = dialog.locator('[data-track-picture]');
  const button = name => dialog.getByRole('button', { name, exact: true });
  await picture.waitFor();
  await dialog.locator('video').evaluate(v => v.readyState >= 2 || new Promise(resolve => v.onloadeddata = resolve));
  const rect = await picture.boundingBox();
  await picture.click({ position: { x: rect.width * .39, y: rect.height * .58 } });
  await picture.click({ position: { x: rect.width * .49, y: rect.height * .57 } });
  await picture.click({ position: { x: rect.width * .39, y: rect.height * .43 } });
  await button('Exclude').click();
  await picture.click({ position: { x: 12, y: 14 } });
  await button('Preview selection').click();
  await dialog.locator('[data-track-mask]').waitFor({ timeout: 60000 });
  await button('Next frame').click();
  await button('Box').click();
  await page.mouse.move(rect.x + rect.width * .25, rect.y + rect.height * .2);
  await page.mouse.down();
  await page.mouse.move(rect.x + rect.width * .75, rect.y + rect.height * .84);
  await page.mouse.up();
  await dialog.locator('[data-track-start]').click();
  await dialog.locator('[data-track-apply]').waitFor({ timeout: 130000 });
  await button('Previous frame').click();
  await dialog.locator('[data-track-mask]').waitFor();
  assert.doesNotMatch(await readFile(html, 'utf8'), /--of-cutout-track/);
  await dialog.locator('[data-track-apply]').click();
  await page.locator('[data-vision-status="ready"]').waitFor({ timeout: 30000 });
  const readStyle = async () => readFilmFile(await readFile(html, 'utf8')).doc.tracks[0].clips[0].style ?? '';
  for (let i = 0; i < 60 && !(await readStyle()).includes('--of-cutout-track'); i++) await page.waitForTimeout(100);
  assert.match(await readStyle(), /--of-cutout-mode:\s*5/);
  const [mask] = await readdir(join(root, 'cutouts'));
  assert.ok((await readStyle()).includes(mask.split('.')[0]));
  for (const name of models) await rm(join(local, name));
  await page.locator('[data-open-track]').click();
  await dialog.locator('[data-track-mask]').waitFor();
  await button('Cancel').click();
  assert.deepEqual(await readdir(local), []);
  assert.deepEqual(errors, []);
});
