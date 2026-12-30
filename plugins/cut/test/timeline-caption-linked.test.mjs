import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright-core';
import { filmHtml } from '@openfilm/film';
import { addLinkedPlaces, changeMediaReferences } from 'openfilm/kernel/media-links';
import { openProject } from 'openfilm/kernel/server/projects';
import { startStudio } from 'openfilm/server';

test('a wide edit shows a linked caption track even if its first request fails (#934)', { timeout: 60_000 }, async t => {
  const scratch = await realpath(await mkdtemp(join(tmpdir(), 'of-wide-captions-')));
  const names = ['HOME', 'SHARED_HOME', 'LIBRARY', 'SAVED', 'EXPORTS', 'TRASH_DIR'];
  const saved = names.map(name => [`OPENFILM_${name}`, process.env[`OPENFILM_${name}`]]);
  for (const name of names) process.env[`OPENFILM_${name}`] = join(scratch, name.toLowerCase());
  let studio, browser;
  t.after(async () => {
    await browser?.close();
    await studio?.close();
    for (const [key, value] of saved) { if (value == null) delete process.env[key]; else process.env[key] = value; }
    await rm(scratch, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  });

  const root = join(process.env.OPENFILM_LIBRARY, 'Wide'), external = join(scratch, '字幕.vtt');
  const src = 'assets/字幕.vtt';
  await mkdir(root, { recursive: true });
  await writeFile(external, 'WEBVTT\n\nfirst\n00:00:00.000 --> 00:00:03.700\n一碗面条\n');
  addLinkedPlaces([external]);
  changeMediaReferences(root, () => [{ name: src, to: external, directory: false, added: 1 }]);
  await writeFile(join(root, 'shot.html'), '<!doctype html><script>window.film={duration:4,width:7424,height:1280,frame(){}}</script>');
  await writeFile(join(root, 'film.html'), filmHtml({ stage: { w: 7424, h: 1280 }, tracks: [
    { clips: [], captions: { src, kind: 'subtitles' } },
    { clips: Array.from({ length: 64 }, (_, i) => ({ id: 'shot' + i, src: 'shot.html', at: i * 4, time: [0, 4] })) },
  ] }));
  const project = await openProject(root);
  studio = await startStudio({ port: 0, openBrowser: () => {}, editorDir: process.env.OPENFILM_TEST_EDITOR_DIR });
  browser = await chromium.launch({ headless: true, args: ['--use-angle=swiftshader'] });
  const page = await browser.newPage({ viewport: { width: 1600, height: 1000 } });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  let reads = 0;
  await page.route('**/caption-tracks/file?*', route => {
    if (++reads === 1) return route.fulfill({ status: 503, json: {} });
    return route.continue();
  });
  await page.goto(`${studio.origin}/projects/${project.id}?key=${studio.key}`);
  const cue = page.locator('[data-block-kind="caption"][data-block-id="cue:assets/字幕.vtt#first"]');
  await cue.waitFor({ timeout: 25_000 });
  assert.equal(await cue.getAttribute('data-block-title'), '一碗面条');
  assert.ok(reads >= 2);
  assert.deepEqual(errors, []);
});
