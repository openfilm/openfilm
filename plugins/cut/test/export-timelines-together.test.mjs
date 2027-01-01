import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright-core';
import { filmHtml } from '@openfilm/film';
import { openProject } from 'openfilm/kernel/server/projects';
import { startStudio } from 'openfilm/server';

/* Someone who cuts many videos in one project: every timeline ticked at once in Export, and how far they have got
   shown on whichever timeline is in front. The exports themselves are answered here, not made. */
test('every timeline is exported in one go, one refused stays ticked, and their progress is on every timeline', { timeout: 120_000 }, async (t) => {
  const scratch = await mkdtemp(join(tmpdir(), 'of-export-together-'));
  const names = ['HOME', 'SHARED_HOME', 'LIBRARY', 'SAVED', 'EXPORTS', 'TRASH_DIR', 'SKILLS_INDEX'];
  const saved = new Map(names.map((name) => [`OPENFILM_${name}`, process.env[`OPENFILM_${name}`]]));
  let studio, browser;
  t.after(async () => {
    await browser?.close();
    await studio?.close();
    for (const [name, value] of saved) { if (value === undefined) delete process.env[name]; else process.env[name] = value; }
    await rm(scratch, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  });
  for (const name of names) process.env[`OPENFILM_${name}`] = join(scratch, name.toLowerCase());
  await writeFile(process.env.OPENFILM_SKILLS_INDEX, '{"version":1,"skills":[]}');
  const root = join(process.env.OPENFILM_LIBRARY, 'Batch');
  const film = (src) => filmHtml({ stage: { w: 320, h: 180 }, tracks: [{ clips: [{ id: 'card', src, time: [0, 2] }] }] });
  await mkdir(join(root, 'assets'), { recursive: true });
  await writeFile(join(root, 'assets', 'card.svg'), '<svg xmlns="http://www.w3.org/2000/svg" width="320" height="180"><rect width="320" height="180" fill="#486b8e"/></svg>');
  await writeFile(join(root, 'film.html'), film('assets/card.svg'));
  /* the project's own timeline and 19 more */
  for (let n = 2; n <= 20; n++) {
    const folder = join(root, 'timelines', `T${String(n).padStart(2, '0')}`);
    await mkdir(folder, { recursive: true });
    await writeFile(join(folder, 'film.html'), film('../../assets/card.svg'));
  }
  const project = await openProject(root);
  studio = await startStudio({ port: 0, openBrowser: () => {}, editorDir: process.env.OPENFILM_TEST_EDITOR_DIR });
  const { timelines } = await (await fetch(`${studio.origin}/api/plugins/film/projects/${project.id}/timelines`, { headers: { 'x-studio-key': studio.key } })).json();
  assert.equal(timelines.length, 20);
  const idOf = (name) => timelines.find((x) => x.folder === `timelines/${name}`).id;

  browser = await chromium.launch({ headless: true, args: ['--use-angle=swiftshader'] });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, locale: 'en-US', reducedMotion: 'reduce' });
  page.setDefaultTimeout(Number(process.env.OPENFILM_BROWSER_TIMEOUT_MS) || 15_000);
  await page.addInitScript(() => {
    localStorage.setItem('openfilm.language', 'en');
    localStorage.setItem('openfilm.mode', 'studio');
    localStorage.setItem('openfilm.exportCenter.v1', JSON.stringify({ dest: 'video' }));
  });

  /* the queue, as the film library keeps it: the last asked first */
  const jobs = [], asked = [];
  let refuse = idOf('T07');
  const listed = (of) => jobs.filter((job) => of(job.project)).reverse();
  await page.route((url) => /^\/api\/plugins\/film\/projects\/[^/]+\/exports$/.test(url.pathname), async (route) => {
    const url = new URL(route.request().url()), id = url.pathname.split('/')[5], view = url.searchParams.get('view');
    if (route.request().method() === 'POST') {
      asked.push(id);
      if (id === refuse) return route.fulfill({ status: 409, json: { error: 'This project has no film yet.' } });
      const body = route.request().postDataJSON();
      const made = body.jobs.map((ask) => ({ id: `job-${jobs.length + 1}`, project: id, name: ask.name, label: 'H.264', kind: ask.kind, ask, timelineCaptured: true,
        status: jobs.length ? 'waiting' : 'running', phase: jobs.length ? null : 'rendering', progress: jobs.length ? 0 : 0.42, framesDone: 0, framesTotal: 0, rate: 0,
        etaMs: null, encoder: null, outputs: [], bytes: null, alpha: null, at: 1000 + jobs.length, startedAt: jobs.length ? null : Date.now(), finishedAt: null }));
      jobs.push(...made);
      return route.fulfill({ json: { exports: made } });
    }
    if (view === 'history' || view === 'queue') return route.fulfill({ json: { exports: listed((of) => of === id) } });
    if (view === 'timelines') return route.fulfill({ json: { exports: listed((of) => of !== id) } });
    return route.continue();
  });
  const at = (id) => `${studio.origin}/projects/${id}?key=${studio.key}`;
  const front = page.locator('[data-page-front]');
  const trigger = page.locator('[data-export-queue-trigger]:visible');
  const tray = page.locator('[data-export-queue]');
  await page.goto(at(project.id));
  await page.locator('[data-block-id]').first().waitFor({ state: 'visible' });

  await page.getByRole('button', { name: 'Export', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Export', exact: true });
  const picker = dialog.getByRole('button', { name: /^Timelines: / });
  await picker.click();
  const list = page.locator('[data-export-timelines]');
  const all = list.getByRole('checkbox', { name: 'All (20)', exact: true });
  const ticked = () => list.locator('label:not([data-export-timelines-all]) input:checked').count();
  assert.equal(await ticked(), 1, 'the timeline shown, to begin with');
  assert.equal(await all.evaluate((box) => box.indeterminate), true);
  await all.click();
  assert.equal(await ticked(), 20);
  await all.click();
  assert.equal(await ticked(), 0);
  await all.click();
  /* the list keeps inside the window and scrolls under the row for all */
  const last = list.locator('label').last();
  await last.scrollIntoViewIfNeeded();
  assert.equal(await last.evaluate((row) => { const r = row.getBoundingClientRect(); return row.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)); }), true);
  assert.equal(await all.evaluate((box) => { const r = box.getBoundingClientRect(); return document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2) === box; }), true);
  await picker.click();
  await list.waitFor({ state: 'detached' });

  const name = dialog.getByRole('textbox', { name: 'Name', exact: true });
  await name.fill('Final');
  const submit = dialog.locator('button').filter({ hasText: /^Export/ }).last();
  await submit.click();
  await dialog.getByText('"T07" was not exported: This project has no film yet.', { exact: true }).waitFor();
  assert.equal(asked.length, 20, 'one refused keeps no other from going out');
  assert.equal(jobs.length, 19);
  assert.deepEqual(jobs.slice(0, 2).map(job => job.ask.name), ['Final - Timeline 01', 'Final - T02']);
  refuse = null;
  /* the tray opened with those that went out: Escape closes it alone, the dialog stays for the one refused */
  await tray.waitFor();
  await page.keyboard.press('Escape');
  await tray.waitFor({ state: 'detached' });
  assert.equal(await dialog.isVisible(), true);
  assert.equal(await name.inputValue(), 'Final - T07');
  await submit.click();
  await dialog.waitFor({ state: 'detached' });
  assert.deepEqual(asked.slice(20), [idOf('T07')], 'only the one refused is asked again');
  assert.equal(jobs.at(-1).ask.name, 'Final - T07', 'retry keeps the original batch name');

  /* in their turn: the one running first, then those waiting as they were asked */
  const cards = () => tray.locator('[data-export-job]').evaluateAll((rows) => rows.map((row) => row.getAttribute('data-export-job')));
  if (!await tray.isVisible()) await trigger.click();
  assert.deepEqual(await cards(), jobs.map((job) => job.id));
  await tray.locator('[data-export-job="job-2"]').getByText('T02 · H.264', { exact: true }).waitFor();
  await page.keyboard.press('Escape');

  /* another timeline, gone to from its tab, then opened by itself: the same exports there */
  await front.getByRole('tab', { name: 'T03', exact: true }).click();
  await page.waitForURL((url) => url.pathname === `/projects/${idOf('T03')}`);
  await trigger.getByText('42%', { exact: true }).waitFor();
  await page.goto(at(idOf('T12')));
  await trigger.getByText('42%', { exact: true }).waitFor();
  await trigger.click();
  assert.deepEqual(await cards(), jobs.map((job) => job.id));

  /* all ended and closed on one timeline: closed on the others too */
  for (const job of jobs) Object.assign(job, { status: 'done', phase: null, progress: 1, finishedAt: Date.now(), outputs: [join(scratch, `${job.name}.mp4`)] });
  await page.goto(at(idOf('T03')));
  await trigger.click();
  await tray.getByRole('button', { name: 'Close', exact: true }).click();
  await trigger.waitFor({ state: 'detached' });
  await page.goto(at(idOf('T12')));
  await page.locator('[data-block-id]').first().waitFor({ state: 'visible' });
  await page.waitForTimeout(500);
  assert.equal(await trigger.count(), 0);
});
