import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright-core';
import { filmHtml } from '@openfilm/film';
import { openProject } from 'openfilm/kernel/server/projects';
import { startStudio } from 'openfilm/server';

test('a clip asked for as its timeline opens is shown once the film is read, the closed timelines are all in reach, and the project\'s files and boards are shown from a timeline', { timeout: 60_000 }, async (t) => {
  const scratch = await mkdtemp(join(tmpdir(), 'of-timeline-chat-'));
  const names = ['HOME', 'SHARED_HOME', 'LIBRARY', 'SAVED', 'EXPORTS'];
  const saved = new Map(names.map((n) => ['OPENFILM_' + n, process.env['OPENFILM_' + n]]));
  let studio, browser;
  t.after(async () => {
    await browser?.close();
    await studio?.close();
    for (const [n, v] of saved) { if (v === undefined) delete process.env[n]; else process.env[n] = v; }
    await rm(scratch, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  });
  for (const n of names) process.env['OPENFILM_' + n] = join(scratch, n.toLowerCase());
  const root = join(process.env.OPENFILM_LIBRARY, 'Many');
  const film = (up) => filmHtml({ stage: { w: 320, h: 180 }, tracks: [{ clips: [
    { id: 'one', src: `${up}page.html`, time: [0, 5] }, { id: 'two', src: `${up}page.html`, at: 5, time: [0, 5] },
  ] }] });
  await mkdir(root, { recursive: true });
  await writeFile(join(root, 'page.html'), '<!doctype html><script>window.film={frame(){}}</script>');
  await writeFile(join(root, 'film.html'), film(''));
  await mkdir(join(root, 'assets', 'stills'), { recursive: true });
  await writeFile(join(root, 'assets', 'stills', 'one.png'), Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64'));
  await mkdir(join(root, '.openfilm'), { recursive: true });
  await writeFile(join(root, '.openfilm', 'canvas.json'), JSON.stringify({ nodes: [{ id: 'n1', x: 0, y: 0, text: 'First' }], edges: [] }));
  for (let i = 2; i <= 25; i++) {
    const folder = join(root, 'timelines', `Cut ${String(i).padStart(2, '0')}`);
    await mkdir(folder, { recursive: true });
    await writeFile(join(folder, 'film.html'), film('../../'));
  }
  const project = await openProject(root);
  studio = await startStudio({ port: 0, openBrowser: () => {}, editorDir: process.env.OPENFILM_TEST_EDITOR_DIR });
  browser = await chromium.launch({ headless: true, args: ['--use-angle=swiftshader'] });
  const page = await browser.newPage({ viewport: { width: 1280, height: 600 }, locale: 'en-US', reducedMotion: 'reduce' });
  page.setDefaultTimeout(15_000);
  await page.addInitScript(() => {
    localStorage.setItem('openfilm.language', 'en');
    localStorage.setItem('openfilm.mode', 'studio');
    /* asked the moment the page takes the app's commands, before its film can have been read */
    window.openfilmHost = { version: 1, onCommand: (receive) => { window.command = receive; setTimeout(() => receive({ type: 'open', link: 'film.html#two' })); } };
  });
  await page.goto(`${studio.origin}/projects/${project.id}?key=${studio.key}`);
  await page.waitForFunction(() => document.querySelector('[data-page-front] [data-timeline] [role="slider"][aria-valuemax]')?.getAttribute('aria-valuenow') === '5000');

  const front = page.locator('[data-page-front]');
  await front.locator('[data-timeline-tab][data-on]').click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Close other timelines', exact: true }).click();
  await page.waitForFunction(() => document.querySelectorAll('[data-page-front] [data-timeline-tab]').length === 1);
  const reopen = async () => {
    await front.locator('[data-timeline-new] button').click();
    await page.getByRole('menuitem', { name: 'Reopen timeline', exact: true }).click();
    return page.getByRole('menu').last();
  };
  /* more of them than the window is high: the list stays in the window and scrolls, by the wheel and by the keys */
  const list = await reopen();
  await page.waitForFunction(() => getComputedStyle([...document.querySelectorAll('[role="menu"]')].at(-1)).visibility === 'visible');
  assert.equal(await list.getByRole('menuitem').count(), 24);
  const size = await list.evaluate((el) => { const box = el.getBoundingClientRect(); return { top: box.top, bottom: box.bottom, inside: el.clientHeight, whole: el.scrollHeight }; });
  assert.ok(size.top >= 0 && size.bottom <= 600, 'the list is in the window');
  assert.ok(size.whole > size.inside, 'and holds more than it shows');
  const box = await list.boundingBox();
  await page.mouse.move(box.x + 40, box.y + 60);
  await page.mouse.wheel(0, 2000);
  await page.waitForFunction(() => { const el = [...document.querySelectorAll('[role="menu"]')].at(-1); return el.scrollTop > 0 && el.scrollTop + el.clientHeight >= el.scrollHeight - 1; });
  await list.getByRole('menuitem', { name: 'Cut 25', exact: true }).click();
  await front.locator('[data-timeline-tab="timelines/Cut 25"][data-on]').waitFor();

  /* a file of the project's, as the timeline names it: pointed out in the library, in the folder it is in */
  await page.evaluate(() => window.command({ type: 'show-file', path: '../../assets/stills/one.png' }));
  await front.locator('[data-media-path="../../assets/stills/one.png"]').waitFor({ state: 'visible' });
  /* a board is the project's: shown over the timeline in front, and over the project's own with a timeline kept behind it */
  const boardShown = (shown) => page.waitForFunction((shown) => {
    const box = document.querySelector('[data-page-front] [data-workspace-kept="canvas"]');
    return shown === Boolean(box && getComputedStyle(box).visibility === 'visible' && box.querySelector('.react-flow__node[data-id="n1"].selected'));
  }, shown);
  const openBoard = () => page.evaluate(() => import('openfilm/studio').then((s) => s.open('.openfilm/canvas.json#n1')));
  await openBoard();
  await boardShown(true);
  await page.evaluate(() => import('openfilm/studio').then((s) => s.open('film.html#one')));
  await boardShown(false);
  await front.locator('[data-timeline-tab]:not([data-on])').first().click();
  await front.locator('[data-timeline-tab="timelines/Cut 25"]:not([data-on])').waitFor();
  await openBoard();
  await boardShown(true);
});
