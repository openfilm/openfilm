import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright-core';
import { filmHtml } from '@openfilm/film';
import { previewPressure } from 'openfilm/plugin-server';
import { openProject } from 'openfilm/kernel/server/projects';
import { startStudio } from 'openfilm/server';

const hasFfmpeg = (() => { try { execFileSync('ffmpeg', ['-version'], { stdio: 'ignore' }); return true; } catch { return false; } })();

test('desktop recovery opens an editable timeline without decoding the film until preview is enabled', { timeout: 60_000, skip: !hasFfmpeg && 'no ffmpeg' }, async (t) => {
  const scratch = await mkdtemp(join(tmpdir(), 'of-preview-paused-'));
  const names = ['HOME', 'SHARED_HOME', 'LIBRARY', 'SAVED', 'EXPORTS', 'TRASH_DIR'];
  const saved = new Map(names.map((name) => [`OPENFILM_${name}`, process.env[`OPENFILM_${name}`]]));
  for (const name of names) process.env[`OPENFILM_${name}`] = join(scratch, name.toLowerCase());
  const listeners = new Set();
  let low = false;
  t.mock.method(previewPressure, 'low', () => low);
  t.mock.method(previewPressure, 'subscribe', (listener) => {
    listeners.add(listener);
    if (low) listener(low);
    return () => listeners.delete(listener);
  });
  const pressure = (value) => { low = value; for (const listener of listeners) listener(low); };
  let studio, browser;
  try {
    const root = join(process.env.OPENFILM_LIBRARY, 'Recovery');
    await mkdir(root, { recursive: true });
    execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=320x180:rate=25:duration=8',
      '-f', 'lavfi', '-i', 'sine=duration=8', '-pix_fmt', 'yuv420p', join(root, 'clip.mp4')]);
    await writeFile(join(root, 'film.html'), filmHtml({ stage: { w: 320, h: 180 }, tracks: [{ clips: [
      { id: 'first', src: 'clip.mp4', time: [0, 4] },
      { id: 'last', src: 'clip.mp4', at: 4, time: [4, 8] },
    ] }] }));
    const project = await openProject(root);
    studio = await startStudio({ port: 0, openBrowser: () => {}, editorDir: process.env.OPENFILM_TEST_EDITOR_DIR });
    browser = await chromium.launch({ headless: true, args: ['--use-angle=swiftshader'] });
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 }, locale: 'en-US', reducedMotion: 'reduce' });
    page.setDefaultTimeout(15_000);
    await page.addInitScript(() => {
      if (window !== window.top) return;
      const mark = () => {
        if (!document.documentElement) return;
        observer.disconnect();
        document.documentElement.setAttribute('data-openfilm-preview-paused', '');
      };
      const observer = new MutationObserver(mark);
      observer.observe(document, { childList: true });
      mark();
      window.resumes = 0;
      window.addEventListener('openfilm:preview-resumed', () => { window.resumes++; });
    });
    const hidden = (value) => page.evaluate((hidden) => {
      Object.defineProperty(document, 'hidden', { configurable: true, value: hidden });
      document.dispatchEvent(new Event('visibilitychange'));
    }, value);
    const asked = [];
    page.on('request', (request) => {
      const url = new URL(request.url());
      const what = url.searchParams.get('what');
      if (['strip', 'frame', 'wave'].includes(what) || request.resourceType() === 'media') asked.push(what ?? 'media');
    });
    await page.goto(`${studio.origin}/projects/${project.id}?key=${studio.key}`);
    const clips = page.locator('[data-timeline] [data-block-kind="video"]');
    const ruler = page.locator('[data-timeline] [role="slider"][aria-valuemax]').first();
    await page.locator('[data-preview-paused]').waitFor();
    await clips.nth(1).click();
    await page.keyboard.press('Backspace');
    await clips.nth(1).waitFor({ state: 'detached' });
    assert.equal(await clips.count(), 1);
    assert.equal(await ruler.getAttribute('aria-valuemax'), '4000');
    await page.keyboard.press('Space');
    await page.waitForTimeout(300);
    assert.equal(await ruler.getAttribute('aria-valuenow'), '0');
    assert.equal(await page.locator('[data-viewer-picture] iframe').count(), 0);
    assert.deepEqual(asked, []);

    await page.locator('[data-resume-preview]').click();
    await page.locator('[data-viewer-picture] iframe[title="film"]:not([data-loading])').waitFor();
    assert.equal(await page.locator('[data-openfilm-preview-paused], [data-preview-paused]').count(), 0);
    assert.equal(await page.evaluate(() => window.resumes), 1);
    assert.equal(await clips.count(), 1);
    assert.equal(await ruler.getAttribute('aria-valuemax'), '4000');
    await page.waitForFunction(() => document.querySelector('[data-timeline] [data-block-kind="video"] :is(img, [data-thumb-cell])'));
    assert.ok(asked.includes('strip'));

    /* The library can also reopen an existing editor in recovery. Its own undo history should survive. */
    await page.locator('[data-project-player]').getByRole('button', { name: 'Play', exact: true }).click();
    await page.waitForFunction(() => Number(document.querySelector('[data-timeline] [role="slider"][aria-valuemax]')?.getAttribute('aria-valuenow')) > 100);
    await page.evaluate(() => {
      document.documentElement.setAttribute('data-openfilm-preview-paused', '');
      window.dispatchEvent(new CustomEvent('openfilm:preview-paused'));
    });
    await page.locator('[data-preview-paused]').waitFor();
    assert.equal(await page.locator('[data-viewer-picture] iframe').count(), 0);
    const paused = await ruler.getAttribute('aria-valuenow');
    /* A round trip to the foreground must never override explicit recovery. */
    await hidden(true);
    pressure(true);
    await hidden(false);
    await page.keyboard.press('ControlOrMeta+z');
    await clips.nth(1).waitFor();
    await page.waitForTimeout(300);
    assert.equal(await ruler.getAttribute('aria-valuenow'), paused);
    await page.locator('[data-resume-preview]').click();
    await page.locator('[data-viewer-picture] iframe[title="film"]:not([data-loading])').waitFor();
    assert.equal(await page.evaluate(() => window.resumes), 2);
    assert.equal(await ruler.getAttribute('aria-valuemax'), '8000');

    /* A visible editor can resume even under pressure. On leaving, only the viewer is retired. */
    await hidden(true);
    await page.locator('[data-preview-paused]').waitFor();
    assert.equal(await page.locator('[data-viewer-picture] iframe').count(), 0);
    pressure(false);
    await hidden(false);
    await page.locator('[data-viewer-picture] iframe[title="film"]:not([data-loading])').waitFor();
    assert.equal(await ruler.getAttribute('aria-valuenow'), paused);
    assert.equal(await page.evaluate(() => window.resumes), 2);
    await hidden(true);
    assert.equal(await page.locator('[data-preview-paused]').count(), 0);
    pressure(true);
    await page.locator('[data-preview-paused]').waitFor();
  } finally {
    await browser?.close();
    await studio?.close();
    for (const [name, value] of saved) { if (value === undefined) delete process.env[name]; else process.env[name] = value; }
    await rm(scratch, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});
