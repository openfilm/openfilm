import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright-core';
import { filmHtml, readMarkers, writeMarkers } from '@openfilm/film';
import { openProject } from 'openfilm/kernel/server/projects';
import { startStudio } from 'openfilm/server';

/* #580: markers another workbench writes show on the open timeline, and M and ⌘Z there keep them */
test('markers written by another page show on the open timeline at once, and the editor\'s own steps keep them', { timeout: 60_000 }, async () => {
  const scratch = await mkdtemp(join(tmpdir(), 'of-marker-sync-'));
  const names = ['HOME', 'SHARED_HOME', 'LIBRARY', 'SAVED', 'EXPORTS', 'TRASH_DIR'];
  const saved = new Map(names.map((name) => [`OPENFILM_${name}`, process.env[`OPENFILM_${name}`]]));
  for (const name of names) process.env[`OPENFILM_${name}`] = join(scratch, name.toLowerCase());
  let studio, browser;
  try {
    const root = join(process.env.OPENFILM_LIBRARY, 'Marked');
    await mkdir(join(root, 'assets'), { recursive: true });
    await writeFile(join(root, 'assets', 'card.svg'), '<svg xmlns="http://www.w3.org/2000/svg" width="320" height="180"><rect width="320" height="180" fill="#486b8e"/></svg>');
    await writeFile(join(root, 'film.html'), filmHtml({ stage: { w: 320, h: 180 }, tracks: [{ clips: [{ id: 'card', src: 'assets/card.svg', time: [0, 4] }] }] }));
    await writeMarkers(root, [{ id: 'beat', t: 1, color: 'green', name: 'Beat' }]);
    const project = await openProject(root);
    studio = await startStudio({ port: 0, openBrowser: () => {} });
    browser = await chromium.launch({ headless: true, args: ['--use-angle=swiftshader'] });
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 }, locale: 'en-US', reducedMotion: 'reduce' });
    /* 10 s, as most Cut tests: on GitHub's macOS runner Studio's page once took past 5 s to open (marker-sync, 2026-12-10) */
    page.setDefaultTimeout(10_000);
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto(`${studio.origin}/projects/${project.id}?key=${studio.key}`);
    await page.locator('[data-marker="beat"]').waitFor({ state: 'visible' });

    /* another page writes the whole list, as a workbench does: the timeline shows it without opening the project again */
    const elsewhere = (markers) => fetch(`${studio.origin}/api/plugins/film/projects/${project.id}/markers`, {
      method: 'PUT', headers: { 'x-studio-key': studio.key, 'content-type': 'application/json' }, body: JSON.stringify({ markers }),
    }).then((r) => assert.equal(r.status, 200));
    const beat = { id: 'beat', t: 1, color: 'green', name: 'Beat' };
    const line = { id: 'line', t: 2, color: 'red', name: 'Line 2' };
    await elsewhere([beat, line]);
    await page.locator('[data-marker="line"]').waitFor({ state: 'visible' });
    await elsewhere([beat]);
    await page.locator('[data-marker="line"]').waitFor({ state: 'detached' });
    await elsewhere([beat, line]);
    await page.locator('[data-marker="line"]').waitFor({ state: 'visible' });

    /* M in the editor adds its marker to them; ⌘Z takes away that one alone */
    const clip = page.locator('[data-block-id]').first();
    await clip.click();
    await page.waitForFunction(() => Boolean(document.activeElement?.closest('[data-timeline]')));
    await page.keyboard.press('m');
    const ids = async () => (await readMarkers(root)).map((m) => m.id).sort();
    const until = async (want, what) => {
      for (const end = Date.now() + 5000; Date.now() < end; await new Promise((r) => setTimeout(r, 50))) {
        if (JSON.stringify(await ids()) === JSON.stringify(want)) return;
      }
      assert.deepEqual(await ids(), want, what);
    };
    await until(['beat', 'line', 'm3'], 'M keeps the markers another page wrote');
    await page.keyboard.press('ControlOrMeta+z');
    await until(['beat', 'line'], '⌘Z takes away the marker M added, and only it');
    await page.locator('[data-marker="line"]').waitFor({ state: 'visible' });
    assert.deepEqual(errors, []);
  } finally {
    await browser?.close();
    await studio?.close();
    for (const [name, value] of saved) { if (value === undefined) delete process.env[name]; else process.env[name] = value; }
    await rm(scratch, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
});
