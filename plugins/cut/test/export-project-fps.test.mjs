import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright-core';
import { filmHtml } from '@openfilm/film';
import { openProject } from 'openfilm/kernel/server/projects';
import { startStudio } from 'openfilm/server';

const STORE = 'openfilm.exportCenter.v1';

test('Export uses the current project FPS unless this project explicitly chose another', { timeout: 120_000 }, async () => {
  const scratch = await mkdtemp(join(tmpdir(), 'of-export-project-fps-'));
  const names = ['HOME', 'SHARED_HOME', 'LIBRARY', 'SAVED', 'EXPORTS', 'TRASH_DIR'];
  const saved = new Map(names.map((name) => [`OPENFILM_${name}`, process.env[`OPENFILM_${name}`]]));
  for (const name of names) process.env[`OPENFILM_${name}`] = join(scratch, name.toLowerCase());
  let studio, browser;
  try {
    const makeProject = async (name, fps) => {
      const root = join(process.env.OPENFILM_LIBRARY, name);
      await mkdir(join(root, 'assets'), { recursive: true });
      await writeFile(join(root, 'assets', 'card.svg'), '<svg xmlns="http://www.w3.org/2000/svg" width="320" height="180"><rect width="320" height="180" fill="#486b8e"/></svg>');
      await writeFile(join(root, 'film.html'), filmHtml({ stage: { w: 320, h: 180 }, tracks: [{ clips: [{ id: 'card', src: 'assets/card.svg', time: [0, 1] }] }] }));
      if (fps !== undefined) {
        await mkdir(join(root, '.openfilm'), { recursive: true });
        await writeFile(join(root, '.openfilm', 'settings.json'), JSON.stringify({ fps }));
      }
      return openProject(root);
    };
    const first = await makeProject('Twenty five', 25);
    const second = await makeProject('Fifty', 50);
    const fallback = await makeProject('No project rate');
    studio = await startStudio({ port: 0, openBrowser: () => {}, editorDir: process.env.OPENFILM_TEST_EDITOR_DIR });
    browser = await chromium.launch({ headless: true, args: ['--use-angle=swiftshader'] });
    const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, locale: 'en-US', reducedMotion: 'reduce' });
    const page = await context.newPage();
    page.setDefaultTimeout(10_000);
    /* An old save has no project marker. It must not decide the rate for either project. */
    await page.addInitScript((key) => {
      if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify({ dest: 'video', video: { preset: 'custom', fps: 30 }, advanced: true }));
    }, STORE);
    const queued = [];
    await page.route((url) => url.pathname.startsWith('/api/plugins/film/projects/') && url.pathname.endsWith('/exports'), async (route) => {
      if (route.request().method() !== 'POST') return route.fallback();
      queued.push(route.request().postDataJSON().jobs[0]);
      await route.fulfill({ json: { exports: [] } });
    });
    const dialog = page.getByRole('dialog', { name: 'Export', exact: true });
    const visit = async (project) => {
      await page.goto(`${studio.origin}/projects/${project.id}?key=${studio.key}`);
      await page.locator('[data-block-id]').first().waitFor({ state: 'visible' });
    };
    const open = async () => {
      await page.getByRole('button', { name: 'Export', exact: true }).click();
      await dialog.waitFor({ state: 'visible' });
      const advanced = dialog.getByRole('button', { name: /^Advanced/ });
      if (await advanced.getAttribute('aria-expanded') !== 'true') await advanced.click();
      return dialog.getByRole('button', { name: 'Frame rate', exact: true });
    };
    const send = async () => {
      await dialog.getByRole('button', { name: 'Export', exact: true }).click();
      await dialog.waitFor({ state: 'detached' });
      return queued.at(-1);
    };

    await visit(first);
    let fps = await open();
    assert.equal((await fps.innerText()).trim(), '25 fps · project');
    assert.equal((await send()).fps, 25);

    fps = await open();
    await fps.click();
    await page.getByRole('option', { name: '30 fps', exact: true }).click();
    assert.equal((await fps.innerText()).trim(), '30 fps');
    assert.equal((await send()).fps, 30, 'the explicit 30 fps choice reaches the export request');

    fps = await open();
    assert.equal((await fps.innerText()).trim(), '30 fps', 'the same project keeps its explicit choice');

    await visit(second);
    fps = await open();
    assert.equal((await fps.innerText()).trim(), '50 fps · project');
    assert.equal((await send()).fps, 50, 'another project does not inherit the first project’s 30 fps');

    await visit(fallback);
    fps = await open();
    assert.equal((await fps.innerText()).trim(), '30 fps · project', 'no valid project rate keeps the existing 30 fps fallback');

    await visit(first);
    fps = await open();
    assert.equal((await fps.innerText()).trim(), '30 fps', 'returning to the first project restores its explicit choice');
  } finally {
    await browser?.close();
    await studio?.close();
    for (const [name, value] of saved) { if (value === undefined) delete process.env[`OPENFILM_${name}`]; else process.env[`OPENFILM_${name}`] = value; }
    await rm(scratch, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
});
