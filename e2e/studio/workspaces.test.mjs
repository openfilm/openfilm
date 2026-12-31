/** Real Studio page: docks, persisted mode profiles, portable layouts and media on the canvas. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright-core';
import { filmHtml } from '../../plugins/film/lib/film-doc.mjs';
import { openProject } from '../../packages/openfilm/studio/server/projects.mjs';
import { startStudio } from '../../packages/openfilm/studio/server/server.mjs';
import { showWorkbench } from '../../packages/openfilm/studio/show-workbench.mjs';

const output = process.env.OPENFILM_WORKSPACE_SCREENSHOTS;
/* `plugins`: the person's choices of plugins before Studio starts (prefs.json), Screening got for one; `start`: the
   default startup editor they set (prefs.json), where a new conversation opens (none set: the new tab) */
/* `conversations`: the app's chat as the desktop's is, showing conversation c1 of the project, another shown with
   window.testConversation(id); `timelines`: the project's other timelines, each an empty film */
async function withWorkspace(run, {hasChat=true, clips=[], plugins=null, start=null, launcher=false, conversations=false, timelines=[]}={}) {
  const scratch = await mkdtemp(join(tmpdir(), 'of-workspaces-'));
  const names = ['HOME', 'SHARED_HOME', 'LIBRARY', 'SAVED', 'EXPORTS', 'TRASH_DIR'];
  const saved = new Map(names.map(name => [`OPENFILM_${name}`, process.env[`OPENFILM_${name}`]]));
  for (const name of names) process.env[`OPENFILM_${name}`] = join(scratch, name.toLowerCase());
  let studio, browser;
  try {
    const root = join(process.env.OPENFILM_LIBRARY, 'Workspace');
    await mkdir(join(root, '.openfilm'), { recursive: true });
    await mkdir(join(root, 'assets'), { recursive: true });
    await writeFile(join(root, 'film.html'), filmHtml({ stage: { w: 1280, h: 720 }, tracks: clips.length ? [{ clips }] : [] }));
    for (const name of timelines) {
      await mkdir(join(root, 'timelines', name), { recursive: true });
      await writeFile(join(root, 'timelines', name, 'film.html'), filmHtml({ stage: { w: 1080, h: 1920 }, tracks: [] }));
    }
    await writeFile(join(root, 'assets', 'sample.svg'), '<svg xmlns="http://www.w3.org/2000/svg" width="640" height="360"><rect width="640" height="360" fill="#13b9b2"/></svg>');
    await writeFile(join(root, '.openfilm', 'canvas.json'), JSON.stringify({ nodes: [{ id: 'note', x: 0, y: 0, w: 350, h: 200, text: 'Keep this canvas' }], edges: [] }));
    await mkdir(process.env.OPENFILM_SAVED, { recursive: true });
    await writeFile(join(process.env.OPENFILM_SAVED, 'saved.svg'), '<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20"><rect width="20" height="20" fill="red"/></svg>');
    if (plugins || start) {
      await mkdir(process.env.OPENFILM_SHARED_HOME, { recursive: true });
      await writeFile(join(process.env.OPENFILM_SHARED_HOME, 'prefs.json'), JSON.stringify({ ...(plugins ? { plugins } : {}), ...(start ? { workbenchStart: start } : {}) }));
    }
    const project = await openProject(root);
    studio = await startStudio({ port: 0, openBrowser: () => {}, editorDir: process.env.OPENFILM_TEST_EDITOR_DIR });
    browser = await chromium.launch({ headless: true, args: ['--use-angle=swiftshader'] });
    const page = await browser.newPage({ viewport: { width: 1800, height: 1100 }, locale: 'en-US', reducedMotion: 'reduce' });
    page.setDefaultTimeout(8000);
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.route('**/api/library', route => route.fulfill({ json: { items: [], groups: {} } }));
    if(hasChat)await page.addInitScript(({ launcher, conversations, start }) => {
      if (window.top !== window) return;
      /* Studio's editors: someone new starts in Chat, which shows none (studio/ui lib/app-mode) */
      if (!localStorage.getItem('openfilm.mode')) localStorage.setItem('openfilm.mode', 'studio');
      /* the startup editor as the page kept it the last time it was told (lib/plugins.ts) */
      if (start) localStorage.setItem('openfilm.workbenchStart', start);
      const state = { bounds: null, open: true, preferredWidth: 420, side: 'left', libraryDock: 'left', assetsTop: 0, assets: { open: false, bottom: 120 } };
      const listeners = new Set();
      const width = () => state.open && state.bounds ? state.bounds.width : state.open ? Math.max(340, Math.min(state.preferredWidth, innerWidth - 640)) : 0;
      const snapshot = () => ({ ...state, width: width(), assets: { ...state.assets } });
      const place = () => {
        let column = document.getElementById('test-chat');
        if (!column && document.body) { column = document.createElement('aside'); column.id = 'test-chat'; column.dataset.studioHostPanel = ''; column.textContent = 'Conversation stays visible'; document.body.append(column); }
        if (column) { column.hidden = !state.open; column.style.cssText = `position:fixed;${state.bounds ? `left:${state.bounds.left}px;top:${state.bounds.top}px;height:${state.bounds.height}px` : `top:${32 + (state.libraryDock === 'top' && state.assets.open ? state.assetsTop : 0)}px;bottom:0;${state.side}:0`};width:${width()}px;background:#1c2024;color:#ddd;z-index:40;padding:20px;box-sizing:border-box`; }
        for (const listener of listeners) listener(snapshot());
      };
      window.openfilmHost = { version: 1, name: 'Test', panel: {
        label: 'Chat', get open() { return state.open; }, get width() { return width(); }, get preferredWidth() { return state.preferredWidth; }, get side() { return state.side; }, get libraryDock() { return state.libraryDock; }, get assets() { return state.assets; },
        setOpen: open => { state.open = open; place(); }, setAssetsOpen: open => { state.assets = { ...state.assets, open }; place(); },
        setBounds: bounds => { state.bounds=bounds;place(); }, setAssetsTop: height => { state.assetsTop = height; place(); },
        setWidth: width => { state.preferredWidth = width; place(); }, setPlacement: next => { Object.assign(state,next); place(); },
        onChange: listener => { listeners.add(listener); return () => listeners.delete(listener); },
      } };
      if (launcher) {
        window.testOpenedUrls = [];
        window.openfilmHost.conversations = {
          get: () => null, subscribe: () => () => {}, list: async () => ({ current: null, sessions: [] }),
          open: async () => {}, setTitleSlot: () => {}, setManagerSlot: () => {},
        };
        window.openfilmHost.browser = {
          address: (text) => text === 'example.test' ? 'https://example.test/' : null,
          open: async (url) => { window.testOpenedUrls.push(url); return 'web-tab'; },
        };
      }
      if (conversations) {
        let current = 'c1', shown = null;
        const told = new Set();
        window.openfilmHost.conversations = {
          get: () => (shown ??= { projectId: location.pathname.split('/')[2], current, sessions: [] }),
          subscribe: listener => { told.add(listener); return () => told.delete(listener); },
          list: async () => ({ current, sessions: [] }), open: async () => {}, setTitleSlot: () => {}, setManagerSlot: () => {},
        };
        window.testConversation = id => { current = id; shown = null; for (const listener of [...told]) listener(); };
      }
      addEventListener('DOMContentLoaded', place); addEventListener('resize', place);
    }, { launcher, conversations, start });
    await page.goto(`${studio.origin}/projects/${project.id}?key=${studio.key}`);
    await page.locator(launcher || conversations ? '[data-workbench-tab="cut"][aria-selected="true"]' : '[data-work-mode="cut"]').waitFor();
    await waitForEditDock(page);
    try { await run(page); assert.deepEqual(errors, []); }
    catch (error) {
      console.error('Workspace failure:', await page.evaluate(() => ({ text: document.body.innerText.slice(-2200), profile: localStorage.getItem('openfilm.workspace.current.v3') })), errors);
      if (output) await page.screenshot({ path: join(output, 'workspace-failure.png') });
      throw error;
    }
  } finally {
    await browser?.close(); await studio?.close();
    for (const [name,value] of saved) { if (value === undefined) delete process.env[name]; else process.env[name] = value; }
    await rm(scratch, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
}
const library = page => page.locator('[data-workspace-library]');
const menu = page => page.locator('[data-layout-menu]');
async function waitForEditDock(page) {
  /* The shell and viewer mount before the first film frame makes the timeline available. */
  await page.waitForFunction(() => {
    const view = document.querySelector('[data-viewer-pane]')?.getBoundingClientRect();
    const timeline = document.querySelector('[data-workspace-timeline]')?.getBoundingClientRect();
    return view && timeline && timeline.height > 0 && view.bottom <= timeline.top;
  });
}
async function openLayout(page) {
  const layout = menu(page);
  if (!await layout.count()) await page.getByRole('button', { name: 'Layout', exact: true }).click();
  await layout.waitFor();
  return layout;
}
async function closeLayout(page) {
  const layout = menu(page);
  if (await layout.count()) {
    await page.keyboard.press('Escape');
    await layout.waitFor({ state: 'detached' });
  }
}
async function rect(locator) { const value = await locator.boundingBox(); assert.ok(value); return value; }
async function profile(page, mode = 'cut', { hasTree } = {}) {
  await page.waitForFunction(({ mode, hasTree }) => {
    const value = JSON.parse(localStorage.getItem('openfilm.workspace.current.v3') ?? 'null')?.arrangements?.[mode];
    return value && (hasTree === undefined || Boolean(value.tree) === hasTree);
  }, { mode, hasTree });
  return page.evaluate(mode => JSON.parse(localStorage.getItem('openfilm.workspace.current.v3')).arrangements[mode], mode);
}
/* the page's own fields (the chat's column, the library), kept once for every workbench */
const pageLayout = page => page.evaluate(() => JSON.parse(localStorage.getItem('openfilm.workspace.page.v1') ?? 'null'));
/* the chat's … menu: the column's side and the library in it or beside it, through the app's panel */
const place = (page, side, libraryDock) => page.evaluate(placement => window.openfilmHost.panel.setPlacement(placement), { side, libraryDock });
async function shot(page, name) { if (output) await page.screenshot({ path: join(output,name) }); }

const editor = page => page.locator('[data-workspace-editor]');
test('the viewer can show the inspector without a selection beside the chat', { timeout: 45_000 }, async () => {
  await withWorkspace(async page => {
    await page.setViewportSize({ width: 1200, height: 850 });
    const viewer = page.locator('[data-viewer-pane]');
    const inspector = page.locator('[data-workspace-inspector]');
    const filmSettings = inspector.locator('[data-section="film-stage"]');
    const show = viewer.getByRole('button', { name: 'Show inspector', exact: true });
    const hide = viewer.getByRole('button', { name: 'Hide inspector', exact: true });
    const clip = page.locator('[data-block-id]').first();

    await clip.click({ position: { x: 20, y: 10 } });
    await inspector.waitFor();
    await page.keyboard.press('Escape');
    await inspector.waitFor({ state: 'hidden' });

    await show.click();
    await filmSettings.waitFor();
    await clip.click({ position: { x: 20, y: 10 } });
    await filmSettings.waitFor({ state: 'hidden' });
    await page.keyboard.press('Escape');
    await filmSettings.waitFor();

    await hide.click();
    await inspector.waitFor({ state: 'hidden' });
    await show.waitFor();
  }, { clips: [{ id: 'shot', src: 'assets/sample.svg', time: [0, 4] }] });
});

test('the clip inspector scrolls within its pane while its tabs stay in place', { timeout: 45_000 }, async () => {
  await withWorkspace(async page => {
    await page.setViewportSize({ width: 1440, height: 620 });
    await page.locator('[data-block-id]').first().click({ position: { x: 20, y: 10 } });
    const inspector = page.locator('[data-workspace-inspector]');
    const tabs = inspector.getByRole('tablist').first();
    const properties = inspector.getByRole('tabpanel');
    await properties.locator('[data-section="crop"]').waitFor();
    const height = await inspector.evaluate(pane => {
      const body = pane.querySelector('[role="tabpanel"]');
      return { pane: pane.clientHeight, body: body.clientHeight, content: body.scrollHeight };
    });
    assert.ok(height.body < height.pane, `the tabs and scrollable body fit inside the pane: ${JSON.stringify(height)}`);
    assert.ok(height.content > height.body, 'the clip has properties below the visible area');
    const tabBounds = await rect(tabs);
    const bodyBounds = await rect(properties);
    await page.mouse.move(bodyBounds.x + bodyBounds.width / 2, bodyBounds.y + 30);
    await page.mouse.wheel(0, 440);
    await page.waitForFunction(() => document.querySelector('[data-workspace-inspector] [role="tabpanel"]').scrollTop > 50);
    assert.deepEqual(await rect(tabs), tabBounds);
    await page.mouse.wheel(0, -440);
    await page.waitForFunction(() => document.querySelector('[data-workspace-inspector] [role="tabpanel"]').scrollTop === 0);
  }, { hasChat: false, clips: [{ id: 'shot', src: 'assets/sample.svg', time: [0, 4] }] });
});

test('the browser switches directly between Cut and Canvas and leaves the desktop editors alone', { timeout: 60_000 }, async () => {
  await withWorkspace(async (page) => {
    /* An old browser preference must never turn off desktop editors in the shared preferences. */
    await page.evaluate(() => localStorage.setItem('openfilm.workModes', 'cut,canvas'));
    await page.reload();
    await page.waitForFunction(() => localStorage.getItem('openfilm.workModes') === null);
    await page.locator('[data-work-mode="cut"]').click();
    await page.locator('[data-work-mode="canvas"]').click();
    await page.locator('[data-work-mode="cut"]').waitFor();
    assert.equal(await page.locator('[data-workspace-kept="avatar"]').count(), 0);
    assert.deepEqual(await page.evaluate(() => performance.getEntriesByType('resource')
      .map(item => new URL(item.name).pathname).filter(path => path.includes('/workbench-avatar-'))), []);
    const prefs = await page.evaluate(async () => (await fetch('/api/plugins')).json());
    assert.equal(prefs.start, 'avatar');
    const enabled = prefs.plugins.filter((p) => p.on && p.workbench);
    assert.deepEqual(enabled.map((p) => p.workbench).sort(), ['avatar', 'browser', 'canvas', 'cut', 'screening']);
    await page.locator('[data-project-title-arrow]').click();
    await page.getByRole('button', { name: 'All projects…' }).click();
    const starts = page.locator('[data-projects-start]');
    await starts.first().waitFor();
    assert.deepEqual(await starts.evaluateAll(items => items.map(el => el.dataset.projectsStart).sort()), ['canvas', 'cut']);
  }, { hasChat: false, start: 'avatar', plugins: { browser: true } });
});

test('the desktop launcher opens editors and URLs, and keeps the startup editor and card order', { timeout: 60_000 }, async () => {
  await withWorkspace(async (page) => {
    const add = page.locator('[data-add-workbench]');
    const launcher = page.locator('[data-new-workbench-page]');
    const search = launcher.getByRole('searchbox');
    const options = launcher.locator('[data-mode-option]');
    const modes = () => options.evaluateAll(rows => rows.map(row => row.getAttribute('data-mode-option')));
    const selectedTab = (mode) => page.locator(`[data-workbench-tab="${mode}"][aria-selected="true"]`);
    const history = page.getByRole('button', { name: 'Version history', exact: true });
    await history.waitFor();

    await add.click();
    await launcher.waitFor();
    assert.equal(await history.count(), 0);
    assert.deepEqual(await modes(), ['cut', 'canvas', 'avatar', 'screening', 'browser']);
    await search.fill('can');
    assert.deepEqual(await modes(), ['canvas']);
    await search.press('Enter');
    await selectedTab('canvas').waitFor();
    assert.equal(await history.count(), 0);

    await add.click();
    await search.fill('example.test');
    await launcher.getByRole('button', { name: /Open in Browser/ }).waitFor();
    await search.press('Enter');
    await selectedTab('browser').waitFor();
    assert.deepEqual(await page.evaluate(() => window.testOpenedUrls), ['https://example.test/']);
    assert.equal(await history.count(), 0);

    await add.click();
    await launcher.locator('[data-new-workbench-more]').click();
    const prefs = page.getByRole('dialog', { name: 'Editor preferences' });
    /* the editors to start on are a menu beside the line, Studio's own (never the system's list: unreadable on Windows) */
    assert.equal(await prefs.locator('select').count(), 0);
    const start = prefs.locator('[data-editor-start]');
    const startSaved = page.waitForResponse((res) => res.url().endsWith('/api/plugin-start'));
    await start.click();
    const startMenu = prefs.getByRole('menu', { name: 'Default startup editor' });
    await startMenu.getByRole('menuitemradio', { name: 'Canvas', exact: true }).click();
    assert.ok((await startSaved).ok());
    await startMenu.waitFor({ state: 'detached' });
    assert.match(await start.innerText(), /Canvas/);
    /* from the keys: → opens it on the one chosen, Esc closes it alone */
    await start.press('ArrowRight');
    assert.equal(await startMenu.getByRole('menuitemradio', { name: 'Canvas', exact: true }).evaluate((el) => el === document.activeElement), true);
    await page.keyboard.press('Escape');
    await startMenu.waitFor({ state: 'detached' });
    assert.equal(await prefs.isVisible(), true);
    const orderSaved = page.waitForResponse((res) => res.url().endsWith('/api/plugin-order'));
    await prefs.getByRole('button', { name: 'Reorder Canvas' }).press('ArrowUp');
    assert.ok((await orderSaved).ok());
    assert.deepEqual(await modes(), ['canvas', 'cut', 'avatar', 'screening', 'browser']);
    await page.keyboard.press('Escape');
    await launcher.waitFor();

    const id = await page.evaluate(async () => {
      const response = await fetch('/api/projects', {
        method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: 'Fresh startup' }),
      });
      return (await response.json()).project.id;
    });
    const destination = new URL(page.url());
    destination.pathname = `/projects/${id}`;
    await page.goto(destination.href);
    await selectedTab('canvas').waitFor();
    assert.equal(await page.locator('[data-workbench-tab]').count(), 1);
    await add.click();
    await launcher.waitFor();
    assert.deepEqual(await modes(), ['canvas', 'cut', 'avatar', 'screening', 'browser']);
    await launcher.locator('[data-mode-option="cut"]').click();
    await history.waitFor();
  }, { launcher: true, plugins: { browser: true } });
});

test('Browser fits beside the chat without split handles from Cut or another timeline', { timeout: 60_000 }, async () => {
  await withWorkspace(async page => {
    const front = page.locator('[data-page-front]');
    const layout = await openLayout(page);
    await layout.locator('[data-layout-preset="vertical"]').click();
    await closeLayout(page);
    const splits = page.locator('[data-workspace-seam]');
    await splits.first().waitFor();
    const count = await splits.count();
    await front.locator('[data-timeline-tabs]').getByRole('tab', { name: 'Second', exact: true }).click();
    await front.locator('[data-timeline-tabs]').getByRole('tab', { name: 'Second', selected: true }).waitFor();
    await page.setViewportSize({ width: 1100, height: 810 });
    await page.locator('[data-add-workbench]').click();
    const chat = page.locator('#test-chat');
    const left = await rect(chat);
    assert.equal((await rect(front.locator('[data-new-workbench-page]'))).x, left.x + left.width);
    await front.locator('[data-mode-option="browser"]').click();
    const browser = front.locator('[plugin="browser"]');
    assert.equal((await rect(browser)).x, left.x + left.width);
    assert.equal(await splits.count(), 0);
    await place(page, 'right', 'chat');
    await page.waitForFunction(() => document.querySelector('[data-page-front] [plugin="browser"]').getBoundingClientRect().left === 0);
    const right = await rect(browser);
    assert.equal(right.x + right.width, (await rect(chat)).x);
    await page.locator('[data-workbench-tab="cut"]').click();
    await splits.first().waitFor();
    assert.equal(await splits.count(), count);
  }, { launcher: true, conversations: true, start: 'cut', plugins: { browser: true }, timelines: ['Second'] });
});

test('workbench tab menus close to either side or keep only the clicked tab', { timeout: 60_000 }, async () => {
  await withWorkspace(async (page) => {
    const tab = (name) => page.locator(`[data-workbench-tab="${name}"]`);
    const open = async (name) => {
      await page.locator('[data-add-workbench]').click();
      await page.locator(`[data-new-workbench-page] [data-mode-option="${name}"]`).click();
      await tab(name).waitFor();
    };
    const close = async (name, action) => {
      await tab(name).click({ button: 'right' });
      await page.getByRole('menuitem', { name: action, exact: true }).click();
    };
    await open('canvas');
    await open('browser');
    await close('canvas', 'Close tabs to the right');
    await tab('browser').waitFor({ state: 'detached' });
    assert.equal(await tab('canvas').getAttribute('aria-selected'), 'true');
    await close('canvas', 'Close tabs to the left');
    await tab('cut').waitFor({ state: 'detached' });
    await open('cut');
    await open('browser');
    await close('cut', 'Close other tabs');
    await tab('canvas').waitFor({ state: 'detached' });
    await tab('browser').waitFor({ state: 'detached' });
    assert.equal(await tab('cut').getAttribute('aria-selected'), 'true');
    assert.equal(await page.locator('[data-new-workbench-tab]').count(), 0);
  }, { launcher: true, plugins: { browser: true } });
});

test('dragging the chat edge with its library open keeps the library and active workspace aligned, the chat as wide in every workbench', { timeout: 45_000 }, async () => {
  await withWorkspace(async page => {
    let width = 0;
    for (const [mode, panel, delta] of [['cut', '[data-viewer-pane]', 120], ['canvas', '[data-studio-canvas]', 160]]) {
      if (mode === 'canvas') await showWorkbench(page, 'canvas');
      await page.evaluate(() => window.openfilmHost.panel.setAssetsOpen(true));
      await library(page).waitFor();
      await page.waitForFunction(() => JSON.parse(localStorage.getItem('openfilm.workspace.page.v1'))?.assets);
      const chat = page.locator('#test-chat');
      const start = await rect(chat);
      const seam = await rect(page.getByRole('separator', { name: 'Chat', exact: true }));
      const y = seam.y + 20;
      const x = seam.x + seam.width - 2;
      await page.mouse.move(x, y);
      await page.mouse.down();
      await page.mouse.move(x + delta, y, { steps: 6 });
      const aligned = () => page.waitForFunction(({ width, panel }) => {
        const edge = document.querySelector('#test-chat').getBoundingClientRect().right;
        return Math.abs(edge - width) <= 1
          && Math.abs(document.querySelector('[data-workspace-library]').getBoundingClientRect().right - edge) <= 1
          && Math.abs(document.querySelector(panel).getBoundingClientRect().left - edge) <= 1;
      }, { width: start.width + delta, panel }, { timeout: 3500 });
      await aligned();
      await page.mouse.up();
      await aligned();
      width = start.width + delta;
      await page.waitForFunction(width => JSON.parse(localStorage.getItem('openfilm.workspace.page.v1'))?.chatWidth === width, width);
    }
    await showWorkbench(page, 'cut');
    await page.waitForFunction(width => document.querySelector('#test-chat').getBoundingClientRect().width === width
      && document.querySelector('[data-workspace-library]').getBoundingClientRect().width === width, width);
  });
});

async function beginEdit(page) { await openLayout(page); await menu(page).getByRole('button',{name:'Edit layout',exact:true}).click(); await editor(page).waitFor(); }
/* River, 2026-12-12: "Cut's custom layout is badly broken, it can't be customised at all; I built a custom layout feature before" */
test('Cut\'s panels are rearranged by hand again: an older custom layout is used, and Edit layout moves a panel and keeps it', { timeout: 60_000 }, async () => {
  await withWorkspace(async (page) => {
    const cut = await profile(page);
    /* as an earlier OpenFilm kept it, before layouts were each conversation's: put there once, before the next load */
    await page.addInitScript((cut) => {
      if (window.top !== window || sessionStorage.getItem('older-layout')) return;
      sessionStorage.setItem('older-layout', '1');
      localStorage.removeItem('openfilm.workspace.contexts.v1');
      cut.blocks.timeline.edge = 'left';
      cut.tree = { axis: 'x', ratio: 0.5, first: { panel: 'timeline' }, second: { panel: 'viewer' } };
      localStorage.setItem('openfilm.workspace.current.v3', JSON.stringify({ version: 3, arrangements: { cut } }));
    }, cut);
    await page.reload();
    /* the tree it kept is the layout: the timeline beside the viewer, on its left, a seam between them */
    await page.waitForFunction(() => {
      const timeline = document.querySelector('[data-workspace-timeline]')?.getBoundingClientRect(), viewer = document.querySelector('[data-viewer-pane]')?.getBoundingClientRect();
      return timeline && viewer && timeline.width > 0 && timeline.right <= viewer.left + 1;
    });
    assert.ok(await page.locator('[data-workspace-seam]').count() > 0);
    /* its three presets (with the inspector, without it, vertical), Edit layout and the saved ones */
    const layout = await openLayout(page);
    assert.deepEqual(await layout.locator('[data-layout-preset]').evaluateAll(cards => cards.map(card => `${card.dataset.layoutPreset}: ${card.textContent}`)), ['standard: With Inspector', 'without: No Inspector', 'vertical: Vertical']);
    assert.equal(await layout.locator('[data-saved-layouts]').count(), 1);
    await layout.locator('[data-layout-preset="standard"]').click();
    await closeLayout(page);
    /* the inspector dragged to the viewer's left */
    await beginEdit(page);
    const from = await editor(page).locator('[data-layout-panel="inspector"]').boundingBox();
    const to = await editor(page).locator('[data-layout-panel="viewer"]').boundingBox();
    await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
    await page.mouse.down();
    await page.mouse.move(from.x + from.width / 2 - 20, from.y + from.height / 2, { steps: 4 });
    await page.mouse.move(to.x + 20, to.y + to.height / 2, { steps: 10 });
    await page.locator('[data-layout-drop="viewer:left"]').waitFor();
    await page.mouse.up();
    await editor(page).getByRole('button', { name: 'Done', exact: true }).click();
    await editor(page).waitFor({ state: 'hidden' });
    const leftOfViewer = () => page.waitForFunction(() => {
      const inspector = document.querySelector('[data-workspace-inspector]')?.getBoundingClientRect(), viewer = document.querySelector('[data-viewer-pane]')?.getBoundingClientRect();
      return inspector && viewer && inspector.width > 0 && inspector.right <= viewer.left + 1;
    });
    await leftOfViewer();
    /* kept through a reload */
    await page.reload();
    await page.locator('[data-viewer-pane]').waitFor();
    await leftOfViewer();
  });
});

/* River, 2026-12-07: "剪辑布局是每个会话每个时间线独立的，而不是全局共享的。然后恢复之前自定义布局的功能，避免每次新建都是默认的" */
test('each conversation keeps its own Cut layout, and a new one opens in the saved layout marked for new ones', { timeout: 60_000 }, async () => {
  await withWorkspace(async (page) => {
    const shape = async (expected) => {
      const layout = await openLayout(page);
      await page.waitForFunction(id => document.querySelector(`[data-layout-menu] [data-layout-preset="${id}"]`)?.getAttribute('aria-pressed') === 'true', expected);
      await closeLayout(page);
      return layout;
    };
    const pick = async (id) => { const layout = await openLayout(page); await layout.locator(`[data-layout-preset="${id}"]`).click(); await closeLayout(page); await shape(id); };
    const talk = (id) => page.evaluate(id => window.testConversation(id), id);
    await shape('standard');
    await pick('vertical');
    /* a conversation never shown opens as the layout just in front, then keeps its own */
    await talk('c2');
    await shape('vertical');
    await pick('standard');
    await talk('c1');
    await shape('vertical');
    /* a layout saved is the one new ones open in, the first one marked so */
    let layout = await openLayout(page);
    await layout.getByRole('button', { name: 'Save current layout', exact: true }).click();
    await layout.getByRole('textbox', { name: 'Layout name' }).fill('Vertical');
    await layout.getByRole('button', { name: 'Save', exact: true }).click();
    assert.equal(await layout.locator('[data-saved-layout="Vertical"] [data-start-layout]').count(), 1);
    assert.equal(await layout.locator('[data-saved-layout="Vertical"]').getByRole('button', { name: 'Vertical', exact: true }).getAttribute('aria-pressed'), 'true');
    await closeLayout(page);
    await talk('c2');
    await shape('standard');
    await talk('c3');
    await shape('vertical');
    /* not marked: a new one opens as the one in front */
    await talk('c2');
    layout = await openLayout(page);
    await layout.getByRole('button', { name: 'Options for Vertical' }).click();
    await page.getByRole('menuitem', { name: "Don't use for new ones", exact: true }).click();
    assert.equal(await layout.locator('[data-start-layout]').count(), 0);
    await closeLayout(page);
    await talk('c4');
    await shape('standard');
    /* a saved one put on the conversation shown */
    layout = await openLayout(page);
    await layout.locator('[data-saved-layout="Vertical"]').getByRole('button', { name: 'Vertical', exact: true }).click();
    await closeLayout(page);
    await shape('vertical');
    /* kept: the page opened again shows c1 as it was left, and c2 */
    await page.reload();
    await page.locator('[data-workbench-tab="cut"][aria-selected="true"]').waitFor();
    /* the viewer a full-height column beside the timeline, not above it */
    await page.waitForFunction(() => document.querySelector('[data-workspace-timeline]')?.getBoundingClientRect().height > 0);
    await shape('vertical');
    await talk('c2');
    await shape('standard');
    const kept = await page.evaluate(() => JSON.parse(localStorage.getItem('openfilm.workspace.contexts.v1')));
    assert.deepEqual(Object.keys(kept.contexts).map(key => key.split('#')[1]).sort(), ['c1', 'c2', 'c3', 'c4']);
  /* Cut the person's startup editor: each new conversation opens on it (none set, on the new tab) */
  }, { conversations: true, start: 'cut' });
});

test('Chat shows one screening room when multiple timelines are kept in the window', { timeout: 60_000 }, async () => {
  await withWorkspace(async (page) => {
    const front = page.locator('[data-page-front]');
    await front.locator('[data-timeline-tabs]').getByRole('tab', { name: 'Vertical', exact: true }).click();
    await front.locator('[data-timeline-tabs]').getByRole('tab', { name: 'Vertical', selected: true }).waitFor();
    /* The mode is switched in another tab, as it is when the desktop sidebar is there. */
    await page.evaluate(() => {
      localStorage.setItem('openfilm.mode', 'chat');
      window.dispatchEvent(new StorageEvent('storage', { key: 'openfilm.mode', newValue: 'chat' }));
    });
    await front.locator('[data-screening-brand]').waitFor();
    await page.waitForFunction(() => document.querySelectorAll('[data-page-layer] [data-screening]').length >= 2);
    assert.equal(await front.locator('[data-screening]').count(), 1);
    assert.equal(await front.locator('[data-screening-controls]').count(), 1);
    assert.equal(await front.locator('[data-screening-brand]').innerText(), 'OpenFilm');
    assert.equal(await page.locator('[data-page-layer]:not([data-page-front]) [data-screening-brand]').count(), 0, 'no logo over the main timeline’s footage');
  }, { conversations: true, start: 'cut', timelines: ['Vertical'], clips: [{ id: 'one', src: 'assets/sample.svg', time: [0, 5] }] });
});

test('each timeline keeps its own Cut layout, one never shown opening as the one in front', { timeout: 60_000 }, async () => {
  await withWorkspace(async (page) => {
    const tabs = page.locator('[data-page-front] [data-timeline-tabs]');
    const shape = async (expected) => {
      await openLayout(page);
      await page.waitForFunction(id => document.querySelector(`[data-layout-menu] [data-layout-preset="${id}"]`)?.getAttribute('aria-pressed') === 'true', expected);
      await closeLayout(page);
    };
    const pick = async (id) => { const layout = await openLayout(page); await layout.locator(`[data-layout-preset="${id}"]`).click(); await closeLayout(page); await shape(id); };
    const show = async (name) => { await tabs.getByRole('tab', { name, exact: true }).click(); await tabs.getByRole('tab', { name, selected: true }).waitFor(); };
    await shape('standard');
    await pick('vertical');
    await show('Vertical');
    await shape('vertical');
    await pick('standard');
    await show('Timeline 01');
    await shape('vertical');
    await show('Vertical');
    await shape('standard');
  }, { timelines: ['Vertical'] });
});

test('Cut playback statistics are configured in Developer and visible only while playing', { timeout: 60_000 }, async () => {
  await withWorkspace(async (page) => {
    await page.locator('[data-plugin-settings="cut"]').click();
    const settings = page.getByRole('dialog', { name: 'Cut settings' });
    const nav = settings.getByRole('navigation');
    const search = nav.getByRole('textbox', { name: 'Search' });
    const general = nav.getByRole('button', { name: 'General', exact: true });
    const developer = nav.getByRole('button', { name: 'Developer', exact: true });
    const stats = settings.getByRole('switch', { name: 'Show playback stats' });
    await nav.getByRole('button', { name: 'Keyboard shortcuts', exact: true }).waitFor();
    await developer.waitFor();
    await nav.locator('input:focus').waitFor();
    assert.equal(await nav.getByRole('button', { name: 'Layout', exact: true }).count(), 0);
    assert.equal(await stats.count(), 0);
    await search.fill('Render what plays late');
    await general.waitFor();
    assert.equal(await developer.count(), 0);
    await search.fill('no-such-setting');
    await nav.getByText('No settings match', { exact: true }).waitFor();
    /* no place of Cut's is left, and OpenFilm's own settings stay a click away (what was looked for may be there) */
    assert.equal(await nav.locator('button:not([data-openfilm-settings])').count(), 0);
    assert.equal(await nav.locator('[data-openfilm-settings]').count(), 1);
    await search.fill('show playback stats');
    await settings.getByRole('heading', { name: 'Developer', exact: true }).waitFor();
    assert.equal(await general.count(), 0);
    await developer.click();
    await search.clear();
    assert.equal(await developer.getAttribute('aria-current'), 'page');
    assert.equal(await stats.getAttribute('aria-checked'), 'false');
    await stats.click();
    assert.equal(await stats.getAttribute('aria-checked'), 'true');
    await page.keyboard.press('Escape');
    await settings.waitFor({ state: 'detached' });

    const viewer = page.locator('[data-viewer-pane]');
    const overlay = viewer.locator('[data-playback-stats]');
    assert.equal(await overlay.count(), 0);
    await viewer.getByRole('button', { name: 'Play', exact: true }).click();
    await overlay.waitFor();
    assert.match(await overlay.innerText(), /^[1-9]\d* frames\/s · \d+ missed refreshes\/s · Live playback$/);
    await viewer.getByRole('button', { name: 'Pause', exact: true }).click();
    await overlay.waitFor({ state: 'detached' });
  }, { clips: [{ id: 'preview', src: 'assets/sample.svg', time: [0, 6] }] });
});

test('auto-save is set from version history and persists when it is reopened', { timeout: 60_000 }, async () => {
  await withWorkspace(async (page) => {
    const button = page.getByRole('button', { name: 'Version history', exact: true }).first();
    const history = page.getByRole('dialog', { name: 'Version history', exact: true });
    const autoSave = history.getByRole('switch', { name: 'Auto-save versions' });
    const ready = () => history.locator('button[role="switch"]:not(:disabled)').waitFor();
    await button.click();
    await ready();
    assert.equal(await autoSave.getAttribute('aria-checked'), 'false');
    await autoSave.click();
    await history.locator('button[role="switch"][aria-checked="true"]:not(:disabled)').waitFor();
    await page.keyboard.press('Escape');
    await history.waitFor({ state: 'detached' });
    await button.click();
    await ready();
    assert.equal(await autoSave.getAttribute('aria-checked'), 'true');
    await autoSave.click();
    await history.locator('button[role="switch"][aria-checked="false"]:not(:disabled)').waitFor();
  });
});

test('export progress stays in the title bar as the workspace changes', { timeout: 60_000 }, async () => {
  await withWorkspace(async page => {
    await page.route('**/api/plugins/film/projects/*/exports?view=history', route => route.fulfill({ json: { exports: [{
      id: 'active', label: 'Wide export', kind: 'video', at: Date.now(), status: 'running', phase: 'rendering',
      progress: 0.42, phaseProgress: 0.42, framesDone: 42, framesTotal: 100, rate: 30, etaMs: 2000, encoder: 'h264', outputs: [],
    }] } }));
    await page.reload();
    const badge = page.locator('[data-titlebar] [data-export-queue-trigger]');
    const queue = page.locator('[data-export-queue]');
    await badge.waitFor();
    assert.match(await badge.innerText(), /42%/);
    assert.equal(await queue.count(), 0, 'progress does not open an overlay by itself');

    await place(page, 'right', 'chat');
    for (const mode of ['cut', 'canvas']) {
      await page.locator(`[data-work-mode="${mode}"]`).waitFor();
      await badge.click();
      await queue.getByText('Wide export').waitFor();
      const card = await rect(queue), anchor = await rect(badge);
      assert.ok(card.y >= anchor.y + anchor.height && card.y < 60);
      assert.ok(card.x >= 12 && card.x + card.width <= page.viewportSize().width - 12);
      assert.equal(await queue.getByRole('button', { name: 'Cancel' }).evaluate(el => {
        const r = el.getBoundingClientRect();
        return el.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2));
      }), true, 'the chat pane cannot cover the export actions');
      await page.keyboard.press('Escape');
      await queue.waitFor({ state: 'detached' });
      if (mode === 'cut') {
        await page.setViewportSize({ width: 900, height: 640 });
        await showWorkbench(page, 'canvas');
      }
    }
  });
});

test('Canvas hides layout and version history while keeping saved layouts', { timeout: 60_000 }, async () => {
  await withWorkspace(async (page) => {
    const toolbar = page.locator('[data-titlebar]');
    const history = toolbar.getByRole('button', { name: 'Version history', exact: true });
    await history.waitFor();
    await showWorkbench(page, 'canvas');
    const canvas = { ...await profile(page, 'canvas'), tree: { panel: 'canvas' } };
    await page.addInitScript(layout => {
      if (window.top !== window) return;
      const key = 'openfilm.workspace.current.v3';
      const stored = JSON.parse(localStorage.getItem(key));
      stored.arrangements.canvas = layout;
      localStorage.setItem(key, JSON.stringify(stored));
    }, canvas);
    await page.reload();
    await page.locator('[data-work-mode="canvas"]').waitFor();
    await page.locator('[data-studio-canvas][data-canvas-ready="1"]').waitFor();
    assert.equal(await toolbar.locator('[data-layout-trigger], [data-plugin-settings="canvas"]').count(), 0);
    assert.equal(await history.count(), 0);
    assert.deepEqual(await profile(page, 'canvas'), canvas);
    await showWorkbench(page, 'cut');
    await waitForEditDock(page);
    assert.deepEqual(await profile(page, 'canvas'), canvas);
    await history.waitFor();
  });
});

test('named layouts keep split trees through updates, rename, undo deletion, import and export', { timeout:60_000 },async()=>{
  await withWorkspace(async page=>{
    await beginEdit(page);
    await editor(page).getByRole('button',{name:'Done',exact:true}).click();
    const layout=await openLayout(page);
    await layout.getByRole('button',{name:'Save current layout',exact:true}).click();
    await layout.getByRole('textbox',{name:'Layout name'}).fill('My edit');await layout.getByRole('button',{name:'Save',exact:true}).click();
    assert.equal(await layout.getByRole('button',{name:'My edit',exact:true}).getAttribute('aria-pressed'),'true');
    /* each one's own (rename, delete) behind its ⋯ or a right click, the list's (import, export) behind the list's */
    await layout.getByRole('button',{name:'Options for My edit'}).click();await page.getByRole('menuitem',{name:'Rename',exact:true}).click();
    await layout.getByRole('textbox',{name:'Layout name'}).fill('Cutting');await layout.getByRole('button',{name:'Save',exact:true}).click();
    await layout.getByRole('button',{name:'Import or export layouts'}).click();
    const download=page.waitForEvent('download');await page.getByRole('menuitem',{name:'Export layouts…',exact:true}).click();const exported=await download;
    await layout.locator('[data-saved-layout="Cutting"]').click({button:'right'});await page.getByRole('menuitem',{name:'Delete',exact:true}).click();
    await layout.getByRole('button',{name:'Undo delete',exact:true}).click();
    await layout.locator('[data-layout-preset="standard"]').click();await layout.getByRole('button',{name:'Cutting',exact:true}).click();
    assert.equal(await layout.getByRole('button',{name:'Cutting',exact:true}).getAttribute('aria-pressed'),'true');
    await layout.locator('input[type=file]').setInputFiles(await exported.path());
    assert.equal(await layout.getByRole('button',{name:'Cutting',exact:true}).count(),1);
    await shot(page,'workspace-menu-redesign.png');
    await closeLayout(page);
    assert.ok((await profile(page, 'cut', { hasTree: true })).tree);
  });
});

test('the library\'s place is the app\'s: over the chat or above it, set from the chat\'s menu, the same in every workbench, kept', {timeout:60_000},async()=>{
  await withWorkspace(async page=>{
    await page.evaluate(()=>window.openfilmHost.panel.setAssetsOpen(true));
    await library(page).waitFor();
    const chat=await rect(page.locator('#test-chat'));
    const over=await rect(library(page));
    assert.ok(Math.abs(over.x-chat.x)<=1&&Math.abs(over.width-chat.width)<=1,'in the chat: over its column');
    await place(page,'left','top');
    const split=()=>page.waitForFunction(()=>{const chat=document.querySelector('#test-chat').getBoundingClientRect(),lib=document.querySelector('[data-workspace-library]')?.getBoundingClientRect(),view=document.querySelector('[data-viewer-pane],[data-studio-canvas]')?.getBoundingClientRect();
      return lib&&lib.width>0&&Math.abs(lib.left-chat.left)<=1&&Math.abs(lib.width-chat.width)<=1&&Math.abs(lib.bottom-chat.top)<=4&&chat.bottom===innerHeight&&view&&view.left>=chat.right-1;});
    await split();
    const above=await rect(library(page));
    await page.waitForFunction(()=>JSON.parse(localStorage.getItem('openfilm.workspace.page.v1')??'null')?.libraryDock==='top');
    /* sized from its foot: the chat below follows */
    const seam=library(page).getByRole('separator',{name:'Resize library',exact:true});
    await seam.focus();await page.keyboard.press('ArrowDown');
    await page.waitForFunction(height=>document.querySelector('[data-workspace-library]').getBoundingClientRect().height>height,above.height);
    await split();
    const taller=await rect(library(page));
    await showWorkbench(page,'canvas');
    await page.waitForFunction(()=>document.querySelector('[data-studio-canvas]')?.dataset.canvasReady==='1');
    assert.deepEqual(await rect(library(page)),taller,'every workbench has it in the same place');
    for(let i=0;i<2;i++){
      await page.evaluate(()=>window.openfilmHost.panel.setAssetsOpen(false));
      await library(page).waitFor({state:'hidden'});
      await page.waitForFunction(()=>document.querySelector('#test-chat').getBoundingClientRect().top<=33,null,{timeout:3500});
      await page.evaluate(()=>window.openfilmHost.panel.setAssetsOpen(true));
      await split();
      assert.deepEqual(await rect(library(page)),taller,'opening it again never moves it');
    }
    await page.reload();await page.locator('[data-work-mode]').first().waitFor();
    assert.equal((await pageLayout(page)).libraryDock,'top','kept');
    assert.equal(await page.evaluate(()=>window.openfilmHost.panel.libraryDock),'top','told to the app as it starts');
    /* one kept beside the work by an earlier version is above the chat */
    await place(page,'left','left');
    await page.waitForFunction(()=>JSON.parse(localStorage.getItem('openfilm.workspace.page.v1')??'null')?.libraryDock==='top');
    await place(page,'left','chat');
    await page.evaluate(()=>window.openfilmHost.panel.setAssetsOpen(true));
    await page.waitForFunction(()=>{const chat=document.querySelector('#test-chat').getBoundingClientRect(),lib=document.querySelector('[data-workspace-library]')?.getBoundingClientRect();return lib&&Math.abs(lib.left-chat.left)<=1&&Math.abs(lib.width-chat.width)<=1&&lib.height>chat.height-40;});
  });
});
