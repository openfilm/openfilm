import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright-core';
import { filmHtml } from '@openfilm/film';
import { deleteTimeline } from '../../film/server/timelines.mjs';
import { openProject } from 'openfilm/kernel/server/projects';
import { startStudio } from 'openfilm/server';

const PAGE = '<!doctype html><body style="margin:0;background:#246"><script>window.film = { duration: 2, frame() {} };</script></body>';

test('a timeline nested in another timeline, and what it keeps, are not marked missing; a page that is gone and a deleted timeline are', { timeout: 90_000 }, async (t) => {
  const scratch = mkdtempSync(join(tmpdir(), 'of-nested-media-'));
  const names = ['HOME', 'SHARED_HOME', 'LIBRARY', 'SAVED', 'EXPORTS'];
  const saved = new Map(names.map((name) => [`OPENFILM_${name}`, process.env[`OPENFILM_${name}`]]));
  for (const name of names) process.env[`OPENFILM_${name}`] = join(scratch, name.toLowerCase());
  const root = join(process.env.OPENFILM_LIBRARY, 'Nested');
  const film = (clips) => filmHtml({ stage: { w: 1280, h: 720 }, tracks: [{ clips }] });
  for (const name of ['One', 'Two', 'Take #3']) mkdirSync(join(root, 'timelines', name), { recursive: true });
  writeFileSync(join(root, 'film.html'), film([]));
  writeFileSync(join(root, 'timelines/One/page.html'), PAGE);
  writeFileSync(join(root, 'timelines/One/film.html'), film([{ id: 'page', src: 'page.html', time: [0, 2] }]));
  writeFileSync(join(root, 'timelines/Two/film.html'), film([
    { id: 'nested', src: '../../timelines/One/film.html', time: [0, 2] },
    { id: 'gone', src: 'gone.html', at: 2, time: [0, 2] },
    { id: 'theirs', src: '../../timelines/One/page.html', at: 4, time: [0, 2] },
    { id: 'title', src: '../../title.html', at: 6, time: [0, 2] },
    { id: 'gone-title', src: '../../gone-title.html', at: 8, time: [0, 2] },
    { id: 'take', src: '../../timelines/Take #3/film.html', at: 10, time: [0, 2] },
  ]));
  writeFileSync(join(root, 'title.html'), PAGE);
  writeFileSync(join(root, 'timelines/Take #3/film.html'), film([{ id: 'title', src: '../../title.html', time: [0, 2] }]));
  await openProject(root);
  const two = await openProject(join(root, 'timelines/Two'));
  const studio = await startStudio({ port: 0, openBrowser: () => {}, editorDir: process.env.OPENFILM_TEST_EDITOR_DIR });
  const browser = await chromium.launch({ headless: true, args: ['--use-angle=swiftshader'] });
  t.after(async () => {
    await browser.close();
    await studio.close();
    for (const [key, value] of saved) { if (value === undefined) delete process.env[key]; else process.env[key] = value; }
    rmSync(scratch, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  });
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 }, locale: 'en-US', reducedMotion: 'reduce' });
  await page.goto(`${studio.origin}/projects/${two.id}?key=${studio.key}`);

  /* all are judged by the same listing: once those that are gone are marked, the others have been judged too */
  const missing = page.locator('[data-block-id][data-media-trouble="missing"]');
  const marked = (count) => page.waitForFunction((n) => document.querySelectorAll('[data-block-id][data-media-trouble="missing"]').length >= n, count, { timeout: 45_000 })
    .then(() => missing.evaluateAll((els) => els.map((el) => el.getAttribute('data-block-id')).sort()));
  const all = await page.locator('[data-block-id]').first().waitFor({ timeout: 45_000 }).then(() => page.locator('[data-block-id]').evaluateAll((els) => els.map((el) => [el.getAttribute('data-block-id'), el.getAttribute('data-block-title')])));
  assert.equal(all.length, 6);
  assert.equal((await marked(2)).length, 2);
  assert.deepEqual((await missing.evaluateAll((els) => els.map((el) => el.getAttribute('data-block-title')))).sort(), ['gone', 'gone-title']);

  await deleteTimeline(root, 'timelines/One');
  assert.equal((await marked(3)).length, 3, 'the timeline that was deleted is marked too');
});
