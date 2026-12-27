/**
 * The desktop window's top line drags the window (`-webkit-app-region: drag`) and what can be pressed on it does not.
 * Electron reaches that from the page's regions in tree order, each drag added and each no-drag taken away, so a strip
 * that comes later in the page and lies over a button takes its clicks. On Windows the title bar kept 138 px at its
 * right for the window's buttons even when it was narrowed to the docked sidebar for a page shown beside it, and that
 * room lay over the page's own bar: the way's first words (社区, 帖子) took no click there (people, 2026-12-02).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright-core';
import { filmHtml } from '../../plugins/film/lib/film-doc.mjs';
import { openProject } from '../../packages/openfilm/studio/server/projects.mjs';
import { startStudio } from '../../packages/openfilm/studio/server/server.mjs';

/** What Electron makes of the page's regions at each button of a side page's way: 'drag', 'no-drag' or 'none'. */
function wayRegions() {
  const regions = [];
  for (const el of document.querySelectorAll('*')) {
    const style = getComputedStyle(el);
    const mode = style.appRegion || style.webkitAppRegion;
    if (mode !== 'drag' && mode !== 'no-drag') continue;
    if (style.display === 'none' || style.visibility === 'hidden') continue;
    const box = el.getBoundingClientRect();
    if (box.width && box.height) regions.push({ el, mode, box });
  }
  return [...document.querySelectorAll('.side-page-way > button')].map((button) => {
    const at = button.getBoundingClientRect();
    const x = at.left + at.width / 2;
    const y = at.top + at.height / 2;
    let last = null;
    for (const region of regions) {
      if (x >= region.box.left && x < region.box.right && y >= region.box.top && y < region.box.bottom) last = region;
    }
    return { name: button.textContent.trim(), mode: last?.mode ?? 'none', by: last ? `${last.el.tagName.toLowerCase()}.${String(last.el.className).split(' ')[0]}` : '' };
  });
}

test('the way on a page beside the docked sidebar takes its clicks, on Windows and on macOS', { timeout: 120_000 }, async () => {
  const scratch = await mkdtemp(join(tmpdir(), 'of-titlebar-regions-'));
  const names = ['HOME', 'SHARED_HOME', 'LIBRARY', 'SAVED', 'EXPORTS', 'TRASH_DIR'];
  const saved = new Map(names.map((name) => [`OPENFILM_${name}`, process.env[`OPENFILM_${name}`]]));
  for (const name of names) process.env[`OPENFILM_${name}`] = join(scratch, name.toLowerCase());
  let studio, browser;
  try {
    await mkdir(process.env.OPENFILM_TRASH_DIR, { recursive: true });
    const root = join(process.env.OPENFILM_LIBRARY, 'Alpine launch');
    await mkdir(root, { recursive: true });
    await writeFile(join(root, 'film.html'), filmHtml({ stage: { w: 1280, h: 720 }, tracks: [] }));
    const project = await openProject(root);
    studio = await startStudio({ port: 0, openBrowser: () => {}, editorDir: process.env.OPENFILM_TEST_EDITOR_DIR });
    const api = async (path, method = 'GET', body) => {
      const response = await fetch(`${studio.origin}/api/${path}`, {
        method, headers: { 'x-studio-key': studio.key, ...(body ? { 'content-type': 'application/json' } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}),
      });
      assert.ok(response.ok, `${method} ${path}: ${response.status}`);
      return response.json();
    };
    const { folder } = await api('projects/folders', 'POST', { name: 'Clients' });
    await api(`projects/${project.id}/folder`, 'PUT', { folderId: folder.id });
    browser = await chromium.launch({ headless: true, args: ['--use-angle=swiftshader'] });
    /* the desktop app's title bars (apps/desktop/shell/bridge.ts): Windows draws its buttons at the right, macOS at the left */
    for (const [system, titlebar] of [['Windows', { inset: 0, insetRight: 138 }], ['macOS', { inset: 72 }]]) {
      const page = await browser.newPage({ viewport: { width: 1400, height: 860 }, locale: 'en-US', reducedMotion: 'reduce' });
      page.setDefaultTimeout(Number(process.env.OPENFILM_BROWSER_TIMEOUT_MS) || 10_000);
      await page.addInitScript((bar) => {
        localStorage.setItem('openfilm.language', 'en');
        /* Studio's windows: someone new starts in Chat, whose sidebar is docked from the start (studio/ui lib/app-mode) */
        if (!localStorage.getItem('openfilm.mode')) localStorage.setItem('openfilm.mode', 'studio');
        window.openfilmHost = {
          version: 1,
          titlebar: bar,
          conversations: { get: () => null, subscribe: () => () => {}, list: async () => ({ current: null, sessions: [] }), open: async () => {}, setTitleSlot: () => {}, setManagerSlot: () => {} },
          tabs: { list: async () => ({ self: null, tabs: [] }), onChange: () => () => {}, onPick: () => () => {}, report: () => {}, open: () => {}, openRequest: () => {}, show: () => {}, close: () => {}, move: () => {} },
        };
      }, titlebar);
      await page.route('**/api/projects/*/poster*', (route) => route.fulfill({ status: 404, body: '' }));
      await page.goto(`${studio.origin}/?key=${studio.key}`);
      /* the sidebar docked, its Projects shown beside it, and a folder of them opened: the way is Projects › Clients */
      await page.locator('[data-project-sidebar-trigger]').click();
      await page.locator('[data-project-sidebar][data-docked]').waitFor();
      await page.locator('[data-project-sidebar]').getByRole('button', { name: /^Projects$/ }).first().click();
      /* on its tile: twice on its name is a new name for it */
      await page.locator('[data-browser-folder]', { hasText: 'Clients' }).dblclick({ position: { x: 60, y: 60 } });
      await page.locator('.side-page-way > button').first().waitFor();
      const way = await page.evaluate(wayRegions);
      assert.ok(way.length >= 1, `${system}: the way has a level to go back up to`);
      for (const step of way) assert.equal(step.mode, 'no-drag', `${system}: "${step.name}" is under ${step.by}'s drag`);
      await page.close();
    }
  } finally {
    await browser?.close();
    await studio?.close?.();
    for (const [key, value] of saved) { if (value === undefined) delete process.env[key]; else process.env[key] = value; }
    await rm(scratch, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
});
