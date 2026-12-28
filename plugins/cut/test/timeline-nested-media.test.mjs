import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright-core';
import { filmHtml } from '@openfilm/film';
import { openProject } from 'openfilm/kernel/server/projects';
import { startStudio } from 'openfilm/server';

const PAGE = '<!doctype html><body style="margin:0;background:#246"><script>window.film = { duration: 2, frame() {} };</script></body>';

test('a timeline nested in another timeline is not marked missing; a page of its own that is gone still is', { timeout: 90_000 }, async (t) => {
  const scratch = mkdtempSync(join(tmpdir(), 'of-nested-media-'));
  const names = ['HOME', 'SHARED_HOME', 'LIBRARY', 'SAVED', 'EXPORTS'];
  const saved = new Map(names.map((name) => [`OPENFILM_${name}`, process.env[`OPENFILM_${name}`]]));
  for (const name of names) process.env[`OPENFILM_${name}`] = join(scratch, name.toLowerCase());
  const root = join(process.env.OPENFILM_LIBRARY, 'Nested');
  const film = (clips) => filmHtml({ stage: { w: 1280, h: 720 }, tracks: [{ clips }] });
  for (const name of ['One', 'Two']) mkdirSync(join(root, 'timelines', name), { recursive: true });
  writeFileSync(join(root, 'film.html'), film([]));
  writeFileSync(join(root, 'timelines/One/page.html'), PAGE);
  writeFileSync(join(root, 'timelines/One/film.html'), film([{ id: 'page', src: 'page.html', time: [0, 2] }]));
  writeFileSync(join(root, 'timelines/Two/film.html'), film([
    { id: 'nested', src: '../../timelines/One/film.html', time: [0, 2] },
    { id: 'gone', src: 'gone.html', at: 2, time: [0, 2] },
  ]));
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

  /* both are judged by the same listing: once the one that is gone is marked, the nested one has been judged too */
  const missing = page.locator('[data-block-id][data-media-trouble="missing"]');
  await missing.first().waitFor({ timeout: 45_000 });
  assert.equal(await page.locator('[data-block-id]').count(), 2);
  assert.deepEqual(await missing.evaluateAll((els) => els.map((el) => el.getAttribute('data-block-title'))), ['gone']);
});
