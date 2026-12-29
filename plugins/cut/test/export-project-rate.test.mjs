import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright-core';
import { filmHtml } from '@openfilm/film';
import { openProject } from 'openfilm/kernel/server/projects';
import { startStudio } from 'openfilm/server';

/* a rate of 30 kept from an earlier project made every 25 fps project's file 30, one frame in five shown twice */
test('an export starts at its project\'s rate; one picked is kept for that project alone', { timeout: 90_000 }, async () => {
  const scratch = await mkdtemp(join(tmpdir(), 'of-export-rate-'));
  const names = ['HOME', 'SHARED_HOME', 'LIBRARY', 'SAVED', 'EXPORTS', 'TRASH_DIR'];
  const saved = new Map(names.map((name) => [`OPENFILM_${name}`, process.env[`OPENFILM_${name}`]]));
  for (const name of names) process.env[`OPENFILM_${name}`] = join(scratch, name.toLowerCase());
  let studio, browser;
  try {
    const project = async (name, fps) => {
      const root = join(process.env.OPENFILM_LIBRARY, name);
      await mkdir(join(root, 'assets'), { recursive: true });
      await mkdir(join(root, '.openfilm'), { recursive: true });
      await writeFile(join(root, '.openfilm', 'settings.json'), JSON.stringify({ fps }));
      await writeFile(join(root, 'assets', 'card.svg'), '<svg xmlns="http://www.w3.org/2000/svg" width="320" height="180"><rect width="320" height="180" fill="#486b8e"/></svg>');
      await writeFile(join(root, 'film.html'), filmHtml({ stage: { w: 320, h: 180 }, tracks: [{ clips: [{ id: 'card', src: 'assets/card.svg', time: [0, 4] }] }] }));
      return openProject(root);
    };
    const pal = await project('Pal', 25), cinema = await project('Cinema', 24);
    studio = await startStudio({ port: 0, openBrowser: () => {}, editorDir: process.env.OPENFILM_TEST_EDITOR_DIR });
    browser = await chromium.launch({ headless: true, args: ['--use-angle=swiftshader'] });
    const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, locale: 'en-US', reducedMotion: 'reduce' });
    /* as an earlier version left it: 30 everywhere, and the codec picked with it */
    await context.addInitScript(() => {
      if (!localStorage.getItem('openfilm.exportCenter.v1')) localStorage.setItem('openfilm.exportCenter.v1', JSON.stringify({
        dest: 'video', advanced: true, video: { preset: 'custom', codec: 'hevc', fps: 30 }, alpha: { codec: 'prores4444', source: '__film__', fps: 30 }, nle: { app: 'otio', fps: 30 } }));
    });
    const queued = [];
    const visit = async (id, dest) => {
      const page = await context.newPage();
      page.setDefaultTimeout(8000);
      await page.route(`**/api/plugins/film/projects/${id}/exports`, async (route) => {
        if (route.request().method() !== 'POST') return route.fallback();
        queued.push(route.request().postDataJSON().jobs[0]);
        await route.fulfill({ json: { exports: [] } });
      });
      // A fast click must not open an export at the fallback rate while the saved rate is in flight.
      const pending = id === pal.id && !dest ? Promise.withResolvers() : null;
      if (pending) await page.route(`**/api/plugins/film/projects/${id}/settings`, async route => {
        if (route.request().method() === 'GET') await pending.promise;
        await route.fallback();
      });
      await page.goto(`${studio.origin}/projects/${id}?key=${studio.key}`);
      await page.locator('[data-block-id]').first().waitFor({ state: 'visible' });
      if (dest) await page.evaluate((to) => { const key = 'openfilm.exportCenter.v1'; localStorage.setItem(key, JSON.stringify({ ...JSON.parse(localStorage.getItem(key)), dest: to })); }, dest);
      const dialog = page.getByRole('dialog', { name: 'Export', exact: true });
      const open = async (loading = null) => {
        await page.getByRole('button', { name: 'Export', exact: true }).click();
        if (loading) {
          const visible = await dialog.isVisible();
          loading.resolve();
          assert.equal(visible, false, 'export waits for project settings');
        }
        await dialog.waitFor({ state: 'visible' });
      };
      await open(pending);
      const rate = dialog.getByRole('button', { name: 'Frame rate', exact: true });
      return {
        open, shown: () => rate.innerText(),
        pick: async (name) => { await rate.click(); await page.getByRole('option', { name, exact: true }).click(); },
        send: async () => { await dialog.getByRole('button', { name: 'Export', exact: true }).click(); await dialog.waitFor({ state: 'detached' }); return queued.at(-1); },
        close: () => page.close(),
      };
    };

    let at = await visit(pal.id);
    assert.match(await at.shown(), /^25 fps/);
    let job = await at.send();
    assert.deepEqual([job.fps, job.codec], [25, 'hevc'], 'the rest of what was kept stays');
    await at.open();
    await at.pick('30 fps');
    assert.equal((await at.send()).fps, 30);
    await at.open();
    assert.match(await at.shown(), /^30 fps/, 'kept for this project');
    await at.close();

    at = await visit(cinema.id);
    assert.match(await at.shown(), /^24 fps/);
    assert.equal((await at.send()).fps, 24);
    await at.close();

    for (const dest of ['alpha', 'nle']) {
      at = await visit(pal.id, dest);
      assert.match(await at.shown(), /^25 fps/, dest);
      assert.equal((await at.send()).fps, 25, dest);
      await at.close();
    }
  } finally {
    await browser?.close();
    await studio?.close();
    for (const [name, value] of saved) { if (value === undefined) delete process.env[name]; else process.env[name] = value; }
    await rm(scratch, { recursive: true, force: true });
  }
});
