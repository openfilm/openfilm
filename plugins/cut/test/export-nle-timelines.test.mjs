import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright-core';
import { filmHtml } from '@openfilm/film';
import { openProject } from 'openfilm/kernel/server/projects';
import { startStudio } from 'openfilm/server';

/* #689: an editing project of a project with many timelines listed them all at their full height, so past 17 or so the
   last ones were cut off below the dialog, where they could not be ticked */
test('an editing project of many timelines: the list scrolls in itself, and its last timeline can be reached and ticked in a large window and a small one', { timeout: 90_000 }, async () => {
  const scratch = await mkdtemp(join(tmpdir(), 'of-export-nle-timelines-'));
  const names = ['HOME', 'SHARED_HOME', 'LIBRARY', 'SAVED', 'EXPORTS', 'TRASH_DIR'];
  const saved = new Map(names.map((name) => [`OPENFILM_${name}`, process.env[`OPENFILM_${name}`]]));
  for (const name of names) process.env[`OPENFILM_${name}`] = join(scratch, name.toLowerCase());
  let studio, browser;
  try {
    const card = '<svg xmlns="http://www.w3.org/2000/svg" width="320" height="180"><rect width="320" height="180" fill="#486b8e"/></svg>';
    const root = join(process.env.OPENFILM_LIBRARY, 'Many');
    await mkdir(join(root, 'assets'), { recursive: true });
    await writeFile(join(root, 'assets', 'card.svg'), card);
    await writeFile(join(root, 'film.html'), filmHtml({ stage: { w: 320, h: 180 }, tracks: [{ clips: [{ id: 'card', src: 'assets/card.svg', time: [0, 2] }] }] }));
    /* the project's own timeline and 23 more */
    for (let n = 2; n <= 24; n++) {
      const folder = join(root, 'timelines', `T${String(n).padStart(2, '0')}`);
      await mkdir(folder, { recursive: true });
      await writeFile(join(folder, 'film.html'), filmHtml({ stage: { w: 320, h: 180 }, tracks: [{ clips: [{ id: 'card', src: '../../assets/card.svg', time: [0, 2] }] }] }));
    }
    const project = await openProject(root);
    studio = await startStudio({ port: 0, openBrowser: () => {}, editorDir: process.env.OPENFILM_TEST_EDITOR_DIR });
    browser = await chromium.launch({ headless: true, args: ['--use-angle=swiftshader'] });
    const page = await browser.newPage({ viewport: { width: 1440, height: 1000 }, locale: 'en-US', reducedMotion: 'reduce' });
    page.setDefaultTimeout(8000);
    await page.addInitScript(() => {
      if (!localStorage.getItem('openfilm.exportCenter.v1')) localStorage.setItem('openfilm.exportCenter.v1', JSON.stringify({ dest: 'nle', nle: { app: 'premiere' } }));
    });
    await page.goto(`${studio.origin}/projects/${project.id}?key=${studio.key}`);
    await page.locator('[data-block-id]').first().waitFor({ state: 'visible' });
    await page.getByRole('button', { name: 'Export', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'Export', exact: true });
    await dialog.waitFor({ state: 'visible' });
    await dialog.getByRole('group', { name: 'Timelines', exact: true }).getByRole('button', { name: 'Choose', exact: true }).click();
    const list = dialog.locator('[data-export-nle-timelines]');
    const boxes = list.getByRole('checkbox');
    await list.waitFor({ state: 'visible' });
    assert.equal(await boxes.count(), 24);

    /* the list inside the dialog, scrolling in itself; the editors above it still in view; the wheel over it takes it
       to its end, and the last timeline is where a click lands, and ticks it (or clears it) */
    const reach = async () => {
      const at = await list.evaluate((el) => {
        const edge = /** @type {HTMLElement} */ (el.closest('[role="dialog"]')).getBoundingClientRect();
        const r = el.getBoundingClientRect();
        const editors = /** @type {HTMLElement} */ (el.closest('[role="dialog"]')?.querySelector('[role="group"][aria-label="For"]')).getBoundingClientRect();
        return { scrolls: el.scrollHeight > el.clientHeight + 1, inside: r.top >= edge.top && r.bottom <= edge.bottom + 0.5, editors: editors.top >= edge.top && editors.bottom <= r.top };
      });
      assert.deepEqual(at, { scrolls: true, inside: true, editors: true });
      /* the rows keep their height: the list scrolls, it does not squeeze them */
      const heights = await list.locator('label').evaluateAll((rows) => rows.map((row) => row.getBoundingClientRect().height));
      assert.ok(heights.every((h) => h === heights[0] && h >= 30), `rows ${heights.join(', ')}`);
      const box = await list.boundingBox();
      await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
      await page.mouse.wheel(0, 5000);
      await page.waitForFunction((el) => el.scrollTop > 0 && Math.abs(el.scrollTop + el.clientHeight - el.scrollHeight) < 2, await list.elementHandle());
      const last = list.locator('label').last();
      const hit = await last.evaluate((label) => {
        const r = label.getBoundingClientRect();
        return label.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2));
      });
      assert.equal(hit, true, 'the last timeline is not covered or cut off');
      const was = await boxes.last().isChecked();
      const row = await last.boundingBox();
      await page.mouse.click(row.x + 24, row.y + row.height / 2);
      assert.equal(await boxes.last().isChecked(), !was);
    };
    await reach();
    await page.setViewportSize({ width: 1200, height: 640 });
    await reach();
  } finally {
    await browser?.close();
    await studio?.close();
    for (const [name, value] of saved) { if (value === undefined) delete process.env[name]; else process.env[name] = value; }
    await rm(scratch, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
});
