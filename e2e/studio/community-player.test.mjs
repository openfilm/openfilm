import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright-core';
import { filmHtml } from '../../plugins/film/lib/film-doc.mjs';
import { openProject } from '../../packages/openfilm/studio/server/projects.mjs';
import { startStudio } from '../../packages/openfilm/studio/server/server.mjs';
import { signedInDesktop } from './community-account.mjs';

const ffmpeg = spawnSync('ffmpeg', ['-version'], { stdio: 'ignore' }).status === 0;

test('Space plays the Community film once inside its dialog and leaves typing and other dialogs alone', { skip: !ffmpeg, timeout: 45_000 }, async () => {
  const scratch = await mkdtemp(join(tmpdir(), 'of-film-keys-'));
  const names = ['HOME', 'SHARED_HOME', 'LIBRARY', 'SAVED', 'EXPORTS'].map(k => 'OPENFILM_' + k);
  const saved = new Map(names.map(k => [k, process.env[k]]));
  for (const k of names) process.env[k] = join(scratch, k);
  let studio, browser;
  try {
    const root = join(process.env.OPENFILM_LIBRARY, 'Test');
    await mkdir(root, { recursive: true });
    await writeFile(join(root, 'film.html'), filmHtml({ stage: { w: 320, h: 180 }, tracks: [] }));
    const project = await openProject(root);
    const movie = execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=c=blue:s=160x90:r=5:d=30', '-c:v', 'libvpx-vp9', '-f', 'webm', 'pipe:1']);
    studio = await startStudio({ port: 0, openBrowser: () => {}, editorDir: process.env.OPENFILM_TEST_EDITOR_DIR });
    browser = await chromium.launch({ headless: true });
    const page = await browser.newPage({ viewport: { width: 1360, height: 900 }, reducedMotion: 'reduce' });
    page.setDefaultTimeout(8000);
    await page.addInitScript(() => {
      localStorage.setItem('openfilm.filmPlayer', JSON.stringify({ autoplay: false }));
      window.openfilmHost = { version: 1, onCommand: send => { window.studioCommand = send; } };
    });
    const film = { id: 'test.film', title: 'Test film', owner: 'test', shared: true, videoOnly: true, video: '/sample.webm', duration: 30, segments: [] };
    await page.route('**/api/examples', route => route.fulfill({ json: { examples: [film] } }));
    await page.route('**/sample.webm', route => route.fulfill({ contentType: 'video/webm', body: movie }));
    await signedInDesktop(page);
    await page.goto(`${studio.origin}/projects/${project.id}?key=${studio.key}`);
    await page.waitForFunction(() => window.studioCommand && document.querySelector('[data-timeline]'));
    await page.evaluate(id => window.studioCommand({ type: 'show-examples', open: { kind: 'example', id } }), film.id);
    const video = page.locator('[role="dialog"] [data-film-player] video');
    await video.waitFor();
    const paused = () => video.evaluate(v => v.paused);
    assert.equal(await paused(), true);
    await page.keyboard.down('Space');
    await page.keyboard.down('Space');
    await page.keyboard.up('Space');
    assert.equal(await paused(), false, 'holding Space starts playback only once');
    await page.keyboard.press('Space');
    assert.equal(await paused(), true);
    /* a field of the test's own: a film's page has one only once its comments are there */
    await page.locator('[role="dialog"]').last().evaluate((dialog) => { const field = document.createElement('input'); field.id = 'typed-in'; dialog.append(field); });
    const field = page.locator('[role="dialog"] #typed-in');
    await field.focus();
    await page.keyboard.press('Space');
    assert.equal(await field.inputValue(), ' ');
    assert.equal(await paused(), true);
    await page.evaluate(() => {
      document.activeElement.blur();
      const overlay = document.createElement('div');
      overlay.setAttribute('aria-modal', 'true');
      overlay.textContent = 'Another dialog';
      document.body.append(overlay);
    });
    await page.keyboard.press('Space');
    assert.equal(await paused(), true);
  } finally {
    await browser?.close();
    await studio?.close();
    for (const [k, v] of saved) if (v === undefined) delete process.env[k]; else process.env[k] = v;
    await rm(scratch, { recursive: true, force: true });
  }
});
