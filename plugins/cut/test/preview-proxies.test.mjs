import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { copyFile, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { chromium } from 'playwright-core';
import { filmHtml } from '@openfilm/film';
import { openProject } from 'openfilm/kernel/server/projects';
import { startStudio } from 'openfilm/server';

const hasFfmpeg = (() => { try { execFileSync('ffmpeg', ['-version'], { stdio: 'ignore' }); return true; } catch { return false; } })();

test('proxies made on separate polls during playback refresh the preview just once after pausing', {
  timeout: 60_000, skip: !hasFfmpeg && 'no ffmpeg',
}, async () => {
  const scratch = await mkdtemp(join(tmpdir(), 'of-preview-proxies-'));
  const names = ['HOME', 'SHARED_HOME', 'LIBRARY', 'SAVED', 'EXPORTS'];
  const saved = new Map(names.map((name) => [`OPENFILM_${name}`, process.env[`OPENFILM_${name}`]]));
  for (const name of names) process.env[`OPENFILM_${name}`] = join(scratch, name.toLowerCase());
  let studio, browser;
  try {
    const root = join(process.env.OPENFILM_LIBRARY, 'Proxy playback');
    const files = ['assets/first.mp4', 'assets/next.mp4'];
    await mkdir(join(root, 'assets'), { recursive: true });
    execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=size=320x180:rate=24:duration=20', '-pix_fmt', 'yuv420p', join(root, files[0])]);
    await copyFile(join(root, files[0]), join(root, files[1]));
    await writeFile(join(root, 'film.html'), filmHtml({ stage: { w: 320, h: 180 }, tracks: [{ clips: [
      { id: 'first', src: files[0], time: [0, 20] },
      { id: 'next', src: files[1], at: 20, time: [0, 20] },
    ] }] }));
    const project = await openProject(root);
    studio = await startStudio({ port: 0, openBrowser: () => {}, editorDir: process.env.OPENFILM_TEST_EDITOR_DIR });
    browser = await chromium.launch({ headless: true });
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 }, locale: 'en-US' });
    await page.addInitScript(() => {
      localStorage.setItem('openfilm.preview.fitPages', '0');
      localStorage.setItem('openfilm.preview.renders', '0');
    });
    let ready = 0;
    const proxies = `/api/projects/${project.id}/proxies`;
    await page.route((url) => url.pathname === proxies, (route) => {
      const states = Object.fromEntries(files.map((file, i) => [file, { state: i < ready ? 'ready' : 'waiting' }]));
      return route.fulfill({ json: { states, checks: {} } });
    });
    const poll = (file, state) => page.waitForResponse(async (response) =>
      new URL(response.url()).pathname === proxies && response.request().method() === 'POST' && (await response.json()).states[file].state === state);
    const waiting = poll(files[0], 'waiting');
    await page.goto(`${studio.origin}/projects/${project.id}?key=${studio.key}`);
    await waiting;
    const viewer = page.locator('[data-project-player]');
    const shown = page.locator('[data-viewer-picture] iframe[title="film"]:not([data-loading]):not([data-leaving])');
    await shown.waitFor();
    await viewer.getByRole('button', { name: 'Play', exact: true }).click();
    const ruler = '[data-timeline] [role="slider"][aria-valuemax]';
    const advance = (ms) => page.waitForFunction(({ ruler, ms }) => Number(document.querySelector(ruler)?.getAttribute('aria-valuenow')) > ms, { ruler, ms });
    await advance(200);
    const original = await shown.elementHandle();
    /* Count even a load replaced while still drawing behind the visible picture. */
    let loads = 0;
    page.on('request', (request) => {
      const url = new URL(request.url());
      if (request.resourceType() === 'document' && url.pathname.endsWith('/film.html') && url.searchParams.has('load')) loads++;
    });
    for (const file of files) {
      ready++;
      await poll(file, 'ready');
    }
    await advance(Number(await page.locator(ruler).first().getAttribute('aria-valuenow')) + 1000);
    assert.equal(loads, 0, 'neither proxy interrupted playback');
    await viewer.getByRole('button', { name: 'Pause', exact: true }).click();
    await page.waitForFunction((frame) => !frame.isConnected, original);
    await shown.waitFor();
    assert.equal(loads, 1, 'the two completions shared a single preview refresh');
  } finally {
    await browser?.close();
    await studio?.close();
    for (const [name, value] of saved) { if (value === undefined) delete process.env[name]; else process.env[name] = value; }
    await rm(scratch, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
});
