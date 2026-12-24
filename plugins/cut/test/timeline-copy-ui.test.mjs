import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright-core';
import { filmHtml } from '@openfilm/film';
import { openProject } from 'openfilm/kernel/server/projects';
import { startStudio } from 'openfilm/server';

test('copy from a single timeline, import a chosen tab, and confirm a sidebar drop', { timeout: 60_000 }, async t => {
  const scratch = await mkdtemp(join(tmpdir(), 'of-timeline-picker-'));
  const names = ['HOME', 'SHARED_HOME', 'LIBRARY', 'SAVED', 'EXPORTS', 'TRASH_DIR', 'SKILLS_INDEX'];
  const saved = new Map(names.map(n => ['OPENFILM_' + n, process.env['OPENFILM_' + n]]));
  let studio, browser;
  t.after(async () => {
    await browser?.close();
    await studio?.close();
    for (const [n, v] of saved) { if (v === undefined) delete process.env[n]; else process.env[n] = v; }
    await rm(scratch, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  });
  for (const n of names) process.env['OPENFILM_' + n] = join(scratch, n.toLowerCase());
  await writeFile(process.env.OPENFILM_SKILLS_INDEX, '{"version":1,"skills":[]}');
  await mkdir(process.env.OPENFILM_TRASH_DIR, { recursive: true });
  const film = filmHtml({ stage: { w: 320, h: 180 }, tracks: [] });
  const make = async (folder, name) => {
    const root = join(scratch, folder, name);
    await mkdir(root, { recursive: true });
    await writeFile(join(root, 'film.html'), film);
    return openProject(root);
  };
  const home = await make('library', 'First');
  const other = await make('second-folder', 'Reel');
  await openProject(join(scratch, 'third-folder', 'Reel'));
  studio = await startStudio({ port: 0, openBrowser: () => {}, editorDir: process.env.OPENFILM_TEST_EDITOR_DIR });
  browser = await chromium.launch({ headless: true, args: ['--use-angle=swiftshader'] });
  const open = async (project, desktop) => {
    const page = await browser.newPage({ viewport: { width: 1440, height: 920 }, locale: 'en-US', reducedMotion: 'reduce' });
    page.setDefaultTimeout(10_000);
    await page.addInitScript(enabled => {
      localStorage.setItem('openfilm.language', 'en');
      /* the editor's timelines: someone new starts in Chat, which shows none (studio/ui lib/app-mode) */
      localStorage.setItem('openfilm.mode', 'studio');
      if (enabled) window.openfilmHost = { version: 1, conversations: {
        get: () => null, subscribe: () => () => {}, list: async () => ({ current: null, sessions: [] }),
        open: async () => {}, setTitleSlot: () => {}, setManagerSlot: () => {},
      } };
    }, desktop);
    await page.goto(studio.origin + '/projects/' + project.id + '?key=' + studio.key);
    await page.locator('[data-page-front] [data-timeline-new] button').waitFor();
    return page;
  };
  const target = await open(other, false);
  const page = await open(home, true);
  const front = page.locator('[data-page-front]');
  const plus = front.locator('[data-timeline-new] button');
  const dialog = page.locator('dialog[open]');
  const copy = page.getByRole('menuitem', { name: 'Copy to another project…', exact: true });
  const confirm = dialog.getByRole('button', { name: 'Copy timeline', exact: true });
  const targetRow = dialog.getByRole('radio', { name: /second-folder/ });
  const posted = [];
  page.on('request', request => { if (request.url().endsWith('/timelines/copy')) posted.push(request.postDataJSON()); });
  await plus.click();
  await copy.click();
  await targetRow.waitFor();
  assert.equal(await dialog.getByRole('radio').count(), 2);
  assert.ok(await confirm.isDisabled());
  await dialog.getByRole('searchbox').fill('SECOND-FOLDER');
  assert.equal(await dialog.getByRole('radio').count(), 1);
  await targetRow.check();
  assert.equal(posted.length, 0);
  await page.route('**/timelines/copy', route => route.fulfill({ status: 409, json: { error: 'Please try again.' } }), { times: 1 });
  await confirm.click();
  await dialog.getByRole('alert').getByText('Please try again.').waitFor();
  await confirm.click();
  await dialog.waitFor({ state: 'hidden' });
  assert.deepEqual(posted.at(-1), { sourceId: home.id, folder: '', name: 'First' });
  const created = target.locator('[data-page-front] [data-timeline-tab]:not([data-main])');
  await created.waitFor();
  const folder = await created.getAttribute('data-timeline-tab');
  assert.ok(folder);
  assert.equal(await front.locator('[data-timeline-tab]').count(), 0);

  await plus.click();
  await page.getByRole('menuitem', { name: 'Import from another project…', exact: true }).click();
  const importButton = dialog.getByRole('button', { name: 'Import timeline', exact: true });
  await dialog.getByRole('radio', { name: /third-folder/ }).check();
  await importButton.click();
  await dialog.getByRole('alert').waitFor();
  assert.ok(await dialog.getByRole('alert').textContent(), 'an empty project explains why it cannot be imported');
  await targetRow.check();
  await dialog.getByRole('radiogroup', { name: 'Timeline to import' }).getByRole('radio', { name: 'First', exact: true }).check();
  await importButton.click();
  await dialog.waitFor({ state: 'hidden' });
  const imported = front.locator('[data-timeline-tab][data-on]:not([data-main])');
  await imported.waitFor();
  assert.deepEqual(posted.at(-1), { sourceId: other.id, folder, name: 'First' });
  assert.equal(await readFile(join(home.path, 'film.html'), 'utf8'), film);
  assert.equal(await readFile(join(other.path, 'film.html'), 'utf8'), film);

  await front.locator('[data-timeline-tab][data-main]').click({ button: 'right' });
  await copy.click();
  await dialog.getByText(/Timeline 01/).waitFor();
  await page.keyboard.press('Escape');
  await dialog.waitFor({ state: 'hidden' });
  const sidebar = page.locator('[data-project-sidebar]');
  if (!await sidebar.isVisible()) await page.locator('[data-project-sidebar-trigger]').click();
  await imported.dragTo(sidebar.locator('[data-navigation-project="' + other.id + '"]'));
  await targetRow.waitFor();
  assert.ok(await targetRow.isChecked());
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  assert.equal(posted.length, 4, 'dropping a timeline asks before writing');
});
