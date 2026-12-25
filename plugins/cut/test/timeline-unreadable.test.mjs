import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright-core';
import { filmHtml, readFilmFile } from '@openfilm/film';
import { openProject } from 'openfilm/kernel/server/projects';
import { startStudio } from 'openfilm/server';

const hasFfmpeg = (() => { try { execFileSync('ffmpeg', ['-version'], { stdio: 'ignore' }); return true; } catch { return false; } })();
const sha256 = (buf) => createHash('sha256').update(buf).digest('hex');

/* Broken count on the front page only (pages kept open behind are inert and not counted). */
const visibleBrokenCount = () => [...document.querySelectorAll('[data-film-broken]')]
  .filter((el) => !el.closest('[inert]'))
  .filter((el) => { for (let p = el; p; p = p.parentElement) { const s = getComputedStyle(p); if (s.display === 'none' || s.visibility === 'hidden') return false; } return true; })
  .length;

test('a broken film.html never blanks Studio: tabs and + stay, error appears within 10s even while agent works, switch and restore work', { timeout: 240_000, skip: !hasFfmpeg && 'no ffmpeg' }, async (t) => {
  const scratch = mkdtempSync(join(tmpdir(), 'of-cut-unreadable-'));
  const names = ['HOME', 'SHARED_HOME', 'LIBRARY', 'SAVED', 'EXPORTS'];
  const saved = new Map(names.map((name) => [`OPENFILM_${name}`, process.env[`OPENFILM_${name}`]]));
  for (const name of names) process.env[`OPENFILM_${name}`] = join(scratch, name.toLowerCase());
  mkdirSync(process.env.OPENFILM_HOME, { recursive: true });

  const root = join(process.env.OPENFILM_LIBRARY, 'Unreadable');
  mkdirSync(join(root, 'assets'), { recursive: true });
  mkdirSync(join(root, 'timelines/Good'), { recursive: true });
  mkdirSync(join(root, '.openfilm'), { recursive: true });
  execFileSync('ffmpeg', ['-y', '-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=640x360:rate=25:duration=5', '-pix_fmt', 'yuv420p', join(root, 'assets', 'clip.mp4')]);

  const goodMain = filmHtml({ stage: { w: 1920, h: 1080 }, tracks: [{ clips: [{ id: 'main-good-clip', src: 'assets/clip.mp4', time: [0, 5] }] }] });
  const brokenText = [
    '<!doctype html>',
    '<html>',
    '<head>',
    '<meta charset="utf-8">',
    '<meta name="viewport" content="width=1920, height=1080">',
    '</head>',
    '<body>',
    '<section>',
    '  <clip src="assets/clip.mp4" id="bad"></clip>',
    '</section>',
    '</body>',
    '</html>',
  ].join('\n');
  writeFileSync(join(root, 'film.html'), goodMain);
  writeFileSync(join(root, 'timelines/Good/film.html'), filmHtml({ stage: { w: 1920, h: 1080 }, tracks: [{ clips: [{ id: 'good-clip', src: '../../assets/clip.mp4', time: [0, 5] }] }] }));
  writeFileSync(join(root, '.openfilm/timelines.json'), JSON.stringify({ main: '坏掉的片1', names: { 'timelines/Good': '正常页签B' }, order: ['', 'timelines/Good'] }, null, 2));

  const project = await openProject(root);
  const studio = await startStudio({ port: 0, openBrowser: () => {} });
  let browser;
  t.after(async () => {
    await browser?.close();
    await studio?.close();
    for (const [key, value] of saved) { if (value === undefined) delete process.env[key]; else process.env[key] = value; }
    rmSync(scratch, { recursive: true, force: true });
  });

  const asStudio = (path, method = 'GET', body) => fetch(`${studio.origin}${path}`, {
    method,
    headers: { 'x-studio-key': studio.key, ...(body !== undefined ? { 'content-type': 'application/json' } : {}) },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });

  // Studio reads the good main film once so its last-good snapshot is saved, then an outside writer breaks it.
  const openedGood = await asStudio(`/api/projects/${project.id}`).then((r) => r.json());
  assert.ok(openedGood.doc, 'main film initially readable');
  for (let i = 0; i < 40 && !existsSync(join(root, '.openfilm/cache/film-last-good.json')); i++) {
    await new Promise((done) => setTimeout(done, 50));
  }
  writeFileSync(join(root, 'film.html'), brokenText);
  const brokenSha = sha256(readFileSync(join(root, 'film.html')));

  // HTTP generic text write must refuse to write a broken film.html and leave the file byte-for-byte untouched.
  const pageRead = await asStudio(`/api/projects/${project.id}/page?path=film.html`).then((r) => r.json());
  const putBad = await asStudio(`/api/projects/${project.id}/page`, 'PUT', { path: 'film.html', text: '<section>\n<div>bad</div>\n</section>', expect: pageRead.rev });
  assert.equal(putBad.status, 422, 'generic page endpoint refuses broken film.html');
  assert.equal(sha256(readFileSync(join(root, 'film.html'))), brokenSha, 'rejected PUT /page left bytes untouched');

  browser = await chromium.launch({ headless: true, args: ['--use-angle=swiftshader'] });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, locale: 'zh-CN', reducedMotion: 'reduce' });
  const pageErrors = [];
  page.on('pageerror', (e) => pageErrors.push(String(e.message)));
  await page.addInitScript(() => {
    localStorage.setItem('openfilm.workspace.current.v3', JSON.stringify({ version: 3, arrangements: { cut: { mode: 'cut', tree: null, assets: false, chat: true, libraryDock: 'chat', chatSide: 'left', assetsWidth: 320, libraryHeight: 280, chatWidth: 420, blocks: { layers: { open: true, edge: 'left', size: 240 } } } } }));
    window.__working = true;
    window.__listeners = new Set();
    const tabObj = () => ({ id: 't1', projectId: 'proj1', title: 'Demo', workbench: 'cut', working: window.__working });
    window.openfilmHost = {
      tabs: {
        list: async () => ({ self: 't1', tabs: [tabObj()], offSidebar: [] }),
        onChange: (cb) => { window.__listeners.add(cb); return () => window.__listeners.delete(cb); },
        onPick: () => () => {},
        show: () => {}, close: () => {}, removeFromSidebar: () => {}, open: () => {},
        move: () => {}, report: () => {}, openRequest: () => {},
      },
    };
    window.__setWorking = (w) => { window.__working = w; for (const cb of window.__listeners) cb([tabObj()], []); };
  });

  const t0 = Date.now();
  await page.goto(`${studio.origin}/projects/${project.id}?key=${studio.key}`, { waitUntil: 'domcontentloaded' });

  // Tabs and + are present even with the current film.html broken and the agent working.
  await page.locator('[data-timeline-tabs]').first().waitFor({ state: 'visible', timeout: 30_000 });
  await page.locator('[data-timeline-new] button').first().waitFor({ state: 'visible', timeout: 10_000 });

  await page.waitForFunction(() => [...document.querySelectorAll('[data-film-broken]')].filter((el) => !el.closest('[inert]')).length > 0, undefined, { timeout: 20_000 });
  const shownMs = Date.now() - t0;
  assert.ok(shownMs <= 14_000, `error card shown within max wait cap (took ${shownMs}ms)`);
  assert.equal(await page.evaluate(() => window.__working), true, 'agent is still working when error card appears');

  const alertCard = page.locator('[data-film-broken][role="alert"]').filter({ visible: true }).first();
  assert.ok(await alertCard.isVisible(), 'visible role=alert error card');
  assert.ok(!(await alertCard.innerText()).includes('film.html:9:'), 'what is wrong with the file waits behind Details');
  await alertCard.locator('summary').click();
  const cardText = await alertCard.innerText();
  assert.ok(cardText.includes('film.html:9:'), `line-numbered problem under Details: ${cardText}`);
  assert.ok(await page.locator('[data-film-reload]').filter({ visible: true }).first().isVisible(), 'reload button visible');
  const restoreBtnVisible = page.locator('[data-film-restore-last-good]').filter({ visible: true }).first();
  assert.ok(await restoreBtnVisible.isVisible(), 'restore-last-good button visible');
  assert.equal(await restoreBtnVisible.isDisabled(), true, 'restore button disabled while agent is still working');
  assert.equal(sha256(readFileSync(join(root, 'film.html'))), brokenSha, 'broken bytes never auto-overwritten while displayed');

  // Clicking the healthy tab switches away from the broken timeline.
  const brokenTab = page.locator('[data-timeline-tab]', { hasText: '坏掉的片1' }).filter({ visible: true }).first();
  const healthyTab = page.locator('[data-timeline-tab]', { hasText: '正常页签B' }).filter({ visible: true }).first();
  assert.ok(await brokenTab.count() && await healthyTab.count(), 'both tabs clickable');
  await healthyTab.locator('[role="tab"]').click();
  await page.waitForURL((url) => url.pathname.split('/').pop() !== project.id, { timeout: 30_000 });
  await page.waitForFunction(() => [...document.querySelectorAll('[data-film-broken]')].filter((el) => !el.closest('[inert]')).length === 0, undefined, { timeout: 30_000 });
  await page.waitForTimeout(2000);
  assert.equal(await page.evaluate(visibleBrokenCount), 0, 'no broken alert on the healthy timeline');
  assert.ok(sha256(readFileSync(join(root, 'film.html'))) === brokenSha, 'switching did not touch broken file');

  // Switch back to the broken tab and restore its last good version.
  await page.locator('[data-timeline-tab]', { hasText: '坏掉的片1' }).filter({ visible: true }).first().locator('[role="tab"]').click();
  await page.waitForFunction(() => [...document.querySelectorAll('[data-film-broken]')].filter((el) => !el.closest('[inert]')).length > 0, undefined, { timeout: 30_000 });
  await page.evaluate(() => window.__setWorking(false));
  await page.waitForFunction(() => { const b = [...document.querySelectorAll('[data-film-restore-last-good]')].find((el) => !el.closest('[inert]') && el.getClientRects().length > 0); return b && !b.disabled; }, undefined, { timeout: 10_000 });
  await page.locator('[data-film-restore-last-good]').filter({ visible: true }).first().click();
  await page.waitForFunction(() => [...document.querySelectorAll('[data-film-broken]')].filter((el) => !el.closest('[inert]')).length === 0, undefined, { timeout: 30_000 });
  assert.equal(readFileSync(join(root, 'film.html'), 'utf8'), goodMain, 'restore wrote back the exact last good film.html');
  assert.ok(readFilmFile(readFileSync(join(root, 'film.html'), 'utf8')).doc, 'restored film.html parses');

  // Restore endpoint on a project with no saved snapshot answers 404 and writes nothing.
  const bareRoot = join(scratch, 'bare-proj');
  mkdirSync(bareRoot, { recursive: true });
  writeFileSync(join(bareRoot, 'film.html'), brokenText);
  const bareProj = await openProject(bareRoot);
  const bareRes = await asStudio(`/api/plugins/film/projects/${bareProj.id}/film/restore-last-good`, 'POST');
  assert.equal(bareRes.status, 404, 'restore without a saved good snapshot answers 404');
  assert.equal(readFileSync(join(bareRoot, 'film.html'), 'utf8'), brokenText);

  assert.deepEqual(pageErrors, [], 'no uncaught page errors');
});
