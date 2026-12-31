/**
 * Screening (plugins/screening) is one of OpenFilm's own editors: what Chat shows of a project (studio/ui lib/app-mode),
 * and in Studio a tab among the others. Its top bar is the same in both, full screen and export and nothing else, each
 * where Cut has it and drawn as Cut's; its export opens the window Cut's opens. The copy of it the Community had, installed before, is nowhere any more.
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

const WAS = 'riverisbuilding/screening';

test('Screening is Chat\'s page of a project and a tab of Studio\'s, with its help, full screen and export alone on its bar', { timeout: 120_000 }, async () => {
  const scratch = await mkdtemp(join(tmpdir(), 'of-screening-'));
  const names = ['HOME', 'SHARED_HOME', 'LIBRARY', 'SAVED', 'EXPORTS', 'TRASH_DIR', 'OFFICIAL_SKILLS'];
  const saved = new Map(names.map((name) => [`OPENFILM_${name}`, process.env[`OPENFILM_${name}`]]));
  for (const name of names) process.env[`OPENFILM_${name}`] = join(scratch, name.toLowerCase());
  let studio, browser;
  try {
    const root = join(process.env.OPENFILM_LIBRARY, 'Film');
    await mkdir(join(root, 'assets'), { recursive: true });
    await writeFile(join(root, 'film.html'), filmHtml({ stage: { w: 1280, h: 720 }, tracks: [{ clips: [{ id: 'shot', src: 'assets/sample.svg', time: [0, 4] }] }] }));
    await writeFile(join(root, 'assets', 'sample.svg'), '<svg xmlns="http://www.w3.org/2000/svg" width="640" height="360"><rect width="640" height="360" fill="#13b9b2"/></svg>');
    /* the Community's copy, installed before, on and let run */
    const copy = join(process.env.OPENFILM_OFFICIAL_SKILLS, 'riverisbuilding-screening');
    await mkdir(copy, { recursive: true });
    await writeFile(join(copy, 'plugin.json'), JSON.stringify({ name: 'screening', version: '1.0.2', description: 'Watch the film.', extensions: { 'dev.openfilm': { title: { en: 'Screening' }, workbench: 'screening', opens: ['film.html'] } } }));
    await writeFile(join(copy, 'package.json'), JSON.stringify({ browser: 'ui.js' }));
    await writeFile(join(copy, 'ui.js'), 'export default class extends HTMLElement {}');
    await writeFile(join(copy, '.source.json'), JSON.stringify({ via: 'openfilm', owner: 'riverisbuilding', commit: 'e'.repeat(40), version: '1.0.2' }));
    await mkdir(process.env.OPENFILM_SHARED_HOME, { recursive: true });
    await writeFile(join(process.env.OPENFILM_SHARED_HOME, 'prefs.json'), JSON.stringify({ pluginRuns: [WAS] }));
    const project = await openProject(root);
    studio = await startStudio({ port: 0, openBrowser: () => {}, editorDir: process.env.OPENFILM_TEST_EDITOR_DIR });
    browser = await chromium.launch({ headless: true, args: ['--use-angle=swiftshader'] });
    const page = await browser.newPage({ viewport: { width: 1600, height: 1000 }, locale: 'en-US', reducedMotion: 'reduce' });
    page.setDefaultTimeout(Number(process.env.OPENFILM_BROWSER_TIMEOUT_MS) || 15_000);
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await page.route('**/api/library', (route) => route.fulfill({ json: { items: [], groups: {} } }));
    /* the app, as far as this page asks of it: its chat beside the work, and one conversation, left in Studio on the
       Community's copy with Cut's tab open too */
    await page.addInitScript(({ id, was }) => {
      if (window.top !== window) return;
      if (!localStorage.getItem('openfilm.mode')) {
        localStorage.setItem('openfilm.mode', 'chat');
        localStorage.setItem('openfilm.project-sidebar.docked', '1');
        localStorage.setItem(`openfilm.workbench:${id}:c1`, was);
        localStorage.setItem(`openfilm.workbench-tabs:${id}:c1`, JSON.stringify(['cut', was]));
      }
      const state = { bounds: null, open: true, preferredWidth: 420, side: 'left', libraryDock: 'left', assetsTop: 0, assets: { open: false, bottom: 120 } };
      const listeners = new Set();
      const width = () => (!state.open ? 0 : state.bounds ? state.bounds.width : state.preferredWidth);
      const tell = () => { for (const listener of listeners) listener({ ...state, width: width() }); };
      const conversations = { projectId: id, current: 'c1', sessions: [] };
      window.openfilmHost = { version: 1, name: 'Test',
        panel: { label: 'Chat', get open() { return state.open; }, get width() { return width(); }, get preferredWidth() { return state.preferredWidth; }, get side() { return state.side; },
          get libraryDock() { return state.libraryDock; }, get assets() { return state.assets; }, get assetsTop() { return state.assetsTop; },
          setOpen: (open) => { state.open = open; tell(); }, setAssetsOpen: (open) => { state.assets = { ...state.assets, open }; tell(); }, setBounds: (bounds) => { state.bounds = bounds; tell(); },
          setAssetsTop: (height) => { state.assetsTop = height; tell(); }, setWidth: (next) => { state.preferredWidth = next; tell(); }, setPlacement: (next) => { Object.assign(state, next); tell(); },
          onChange: (listener) => { listeners.add(listener); return () => listeners.delete(listener); } },
        conversations: { get: () => conversations, subscribe: () => () => {}, onChanged: () => () => {}, list: async () => conversations, open: async () => {}, setTitleSlot: () => {}, setManagerSlot: () => {} },
      };
    }, { id: project.id, was: WAS });

    const toggleSidebar = page.locator('[data-project-sidebar-trigger]');
    const screening = page.locator('[data-screening]');
    const tabs = () => page.locator('[data-workbench-tab]').evaluateAll((all) => all.map((one) => one.dataset.workbenchTab));
    /* what is on the bar, in its order, and how each is drawn */
    const bar = () => page.locator('[data-workbench-actions]').evaluate((el) => [...el.querySelectorAll('button')].map((button) => ({
      what: button.hasAttribute('data-workbench-help') ? 'help' : button.hasAttribute('data-editor-fullscreen') ? 'fullscreen' : button.hasAttribute('data-film-export') ? 'export' : button.dataset.pluginTool ?? button.getAttribute('aria-label'),
      icon: button.querySelector('svg')?.classList.value.match(/lucide-[a-z0-9-]+/)?.[0], says: button.textContent, size: `${button.offsetWidth}x${button.offsetHeight}`,
    })));
    const ALL = [
      { what: 'help', icon: 'lucide-circle-help', says: '', size: '26x26' },
      { what: 'fullscreen', icon: 'lucide-maximize2', says: '', size: '26x26' },
      { what: 'export', icon: 'lucide-upload', says: '', size: '26x26' },
    ];
    const settled = () => page.waitForFunction(() => document.querySelector('[data-workbench-actions] [data-film-export]')?.disabled === false);

    await page.goto(`${studio.origin}/projects/${project.id}?key=${studio.key}`);
    await screening.waitFor();
    await settled();
    assert.deepEqual(await tabs(), [], 'Chat has no tabs');
    await toggleSidebar.click();
    await page.locator('[data-project-sidebar]').waitFor({ state: 'detached' });
    await page.locator('[data-chat-project]').waitFor();
    assert.equal(await page.locator('[data-app-mode]').count(), 0, 'the mode switch stays out of the bar when the sidebar is folded');
    assert.deepEqual(await bar(), ALL, 'in Chat');

    /* a drag gives the window its cursor while the button is down, and no longer, heard or not that it was let go */
    const held = await page.evaluate(() => {
      document.body.style.cursor = 'col-resize';
      document.body.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, buttons: 1 }));
      return document.body.style.cursor;
    });
    assert.equal(held, 'col-resize');
    await page.mouse.move(430, 300);
    assert.equal(await page.evaluate(() => document.body.style.cursor), '', 'the pointer is itself again');

    /* its export: the edit's window, on this film; nothing is exported until it is asked for there, and the keys are the
       window's while it is open */
    const started = [];
    page.on('request', (request) => { if (request.method() === 'POST' && /\/exports?(\b|$)/.test(new URL(request.url()).pathname)) started.push(request.url()); });
    const windowOf = page.getByRole('dialog', { name: 'Export' });
    await page.locator('[data-film-export]').click();
    await windowOf.waitFor();
    assert.equal(await page.locator('[data-film-export]').getAttribute('aria-expanded'), 'true');
    assert.deepEqual(started, [], 'nothing is exported by opening it');
    await page.keyboard.press('Escape');
    await windowOf.waitFor({ state: 'detached' });
    assert.deepEqual(await bar(), ALL, 'closed, the bar as it was');
    /* asked for there, it goes out as chosen, and is followed beside the button; put away, the bar is as it was */
    let asked = null;
    await page.route(/\/exports$/, (route) => {
      if (route.request().method() !== 'POST') return route.fallback();
      asked = route.request().postDataJSON();
      return route.fulfill({ json: { exports: [{ id: 'job-1', project: project.id, kind: 'video', status: 'done', phase: null, progress: 1, etaMs: null, outputs: [join(scratch, 'Film.mp4')], bytes: 1, at: Date.now(), finishedAt: Date.now(), ask: asked.jobs[0] }] } });
    });
    await page.locator('[data-film-export]').click();
    await windowOf.getByRole('button', { name: 'Export', exact: true }).last().click();
    await windowOf.waitFor({ state: 'detached' });
    assert.deepEqual(asked.jobs.map((job) => job.kind), ['video']);
    assert.equal(typeof asked.filmRev, 'string', 'the film as it is seen here');
    const tray = page.locator('[data-export-queue]');
    await tray.locator('[data-export-job="job-1"]').waitFor();
    await page.locator('[data-workbench-actions] [data-export-queue-trigger]').waitFor();
    await tray.getByRole('button', { name: 'Close', exact: true }).click();
    await page.locator('[data-export-queue-trigger]').waitFor({ state: 'detached' });
    assert.deepEqual(await bar(), ALL, 'put away, the bar as it was');

    /* its help: how it is used, step by step, and its keys; in Chat nothing of going between editors */
    const guide = page.locator('[data-workbench-guide="screening"]');
    await page.locator('[data-workbench-help]').click();
    await guide.getByText('Point at a time', { exact: false }).first().waitFor();
    const told = await guide.innerText();
    assert.match(told, /drag an end of the bar below it/);
    assert.match(told, /move left \/ right/);
    assert.equal(/\{\w+\}/.test(told), false, 'a word left unfilled');
    assert.equal(/switch/i.test(told), false, told);
    await page.keyboard.press('Escape');
    await guide.waitFor({ state: 'detached' });

    /* full screen: the conversation put away, and back */
    const full = page.locator('[data-editor-fullscreen]');
    const wide = () => screening.evaluate((el) => el.getBoundingClientRect().width);
    const before = await wide();
    await full.click();
    await page.waitForFunction((was) => document.querySelector('[data-screening]').getBoundingClientRect().width > was + 300, before);
    assert.equal((await bar())[1].icon, 'lucide-minimize2');
    await full.click();
    await page.waitForFunction((was) => Math.abs(document.querySelector('[data-screening]').getBoundingClientRect().width - was) < 2, before);

    /* in Studio, the conversation's tabs as they were: the Community's copy is OpenFilm's own there */
    await toggleSidebar.click();
    await page.locator('[data-project-sidebar] [data-app-mode-option="studio"]').click();
    await toggleSidebar.click();
    await page.locator('[data-workbench-tab="screening"][aria-selected="true"]').waitFor();
    assert.deepEqual(await tabs(), ['cut', 'screening']);
    await screening.waitFor();
    await settled();
    assert.deepEqual(await bar(), ALL, 'in Studio');
    assert.deepEqual(await page.evaluate(async () => (await (await fetch('/api/skills')).json()).skills.filter((k) => k.name === 'screening').map((k) => k.uid)), []);
    await page.locator('[data-add-workbench]').click();
    const offered = page.locator('[data-new-workbench-page] [data-mode-option]');
    await offered.first().waitFor();
    assert.deepEqual(await offered.evaluateAll((all) => all.map((one) => one.dataset.modeOption)), ['cut', 'canvas', 'avatar', 'screening']);

    /* Cut's own bar is Cut's still, with the same full screen and an export drawn the same */
    await offered.first().click();
    await page.locator('[data-workbench-tab="cut"][aria-selected="true"]').waitFor();
    await page.locator('[data-film-export]').waitFor();
    const cut = await bar();
    assert.deepEqual(cut.find((one) => one.what === 'fullscreen'), ALL[1]);
    assert.deepEqual(cut.filter((one) => one.what === 'export'), [ALL[2]]);
    assert.equal(cut.some((one) => one.what === 'Version history'), true);

    /* turned off, Studio offers it no more, and Chat shows the film as before */
    assert.equal(await page.evaluate(async () => (await fetch('/api/plugins/screening', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ on: false }) })).ok), true);
    await page.reload();
    await page.locator('[data-workbench-tab="cut"]').waitFor();
    await page.waitForFunction(() => document.querySelectorAll('[data-workbench-tab]').length === 1);
    /* (Studio's switch is in the sidebar, put away here: kept as it keeps it, and read as the page opens) */
    await page.evaluate(() => localStorage.setItem('openfilm.mode', 'chat'));
    await page.reload();
    await screening.waitFor();
    await settled();
    assert.deepEqual(await bar(), ALL, 'in Chat, turned off in Studio');
    assert.deepEqual(errors, []);
  } finally {
    await browser?.close();
    await studio?.close?.();
    for (const [key, value] of saved) { if (value === undefined) delete process.env[key]; else process.env[key] = value; }
    await rm(scratch, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
});
