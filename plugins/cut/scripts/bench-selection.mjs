// Run after building Studio. OPENFILM_TEST_EDITOR_DIR can point to a second UI build for comparison.
// Includes the round trip through Playwright and the wait for the selection frames in the DOM.
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright-core';
import { filmHtml } from '@openfilm/film';
import { openProject } from 'openfilm/kernel/server/projects';
import { startStudio } from 'openfilm/server';

const count = Number(process.argv[2] ?? 1000);
assert.ok(Number.isInteger(count) && count >= 21);
const scratch = await mkdtemp(join(tmpdir(), 'of-select-bench-'));
for (const name of ['HOME', 'SHARED_HOME', 'LIBRARY', 'SAVED', 'EXPORTS', 'TRASH_DIR']) {
  process.env['OPENFILM_' + name] = join(scratch, name.toLowerCase());
}
let studio, browser;
try {
  const root = join(process.env.OPENFILM_LIBRARY, 'Benchmark');
  await mkdir(root, { recursive: true });
  await writeFile(join(root, 'card.svg'), '<svg xmlns="http://www.w3.org/2000/svg" width="320" height="180"><rect width="320" height="180" fill="green"/></svg>');
  const clips = Array.from({ length: count }, (_, i) => ({ id: 's' + i, src: 'card.svg', at: i * 0.5, time: [0, 0.5] }));
  await writeFile(join(root, 'film.html'), filmHtml({ stage: { w: 320, h: 180 }, tracks: [{ clips }] }));
  const project = await openProject(root);
  studio = await startStudio({ port: 0, openBrowser: () => {}, editorDir: process.env.OPENFILM_TEST_EDITOR_DIR || undefined });
  browser = await chromium.launch({ headless: true, args: ['--use-angle=swiftshader'] });
  const page = await browser.newPage({ viewport: { width: 1600, height: 1000 }, locale: 'en-US', reducedMotion: 'reduce' });
  page.setDefaultTimeout(20000);
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  // Listening to a large number of requests can itself affect the timings.
  const trace = process.argv.includes('--requests');
  let gradeReads = 0;
  if (trace) page.on('request', (request) => {
    const url = new URL(request.url());
    if (url.pathname.endsWith('/page') && url.searchParams.get('path')?.endsWith('.ctf')) gradeReads++;
  });
  await page.addInitScript(() => localStorage.setItem('openfilm.language', 'en'));
  await page.goto(studio.origin + '/projects/' + project.id + '?key=' + studio.key);
  await page.waitForFunction((n) => document.querySelectorAll('[data-timeline] [data-block-id]').length === n, count);
  const box = await page.locator('[data-timeline] [data-block-id]').nth(20).boundingBox();
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  await page.waitForFunction(() => !!document.activeElement?.closest('[data-timeline]'));
  await page.mouse.move(10, 10);
  const operations = [
    { key: 'ControlOrMeta+a', frames: count, times: [] },
    { key: 'Escape', frames: 0, times: [] },
  ];
  for (let i = 0; i < 6; i++) {
    for (const { key, frames, times } of operations) {
      await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
      const start = performance.now();
      await page.keyboard.press(key);
      await page.waitForFunction((n) => document.querySelectorAll('[data-timeline] [data-block-frame]').length === n, frames);
      times.push(Math.round(performance.now() - start));
    }
  }
  assert.deepEqual(errors, []);
  if (trace) console.log('Grade requests without opening Adjust:', gradeReads);
  console.table(operations.map(({ key, times }) => ({
    key, clips: count, firstMs: times[0], medianWarmMs: times.slice(1).sort((a, b) => a - b)[2], samplesMs: times.join(', '),
  })));
} finally {
  await browser?.close();
  await studio?.close();
  await rm(scratch, { recursive: true, force: true, maxRetries: 5 });
}
