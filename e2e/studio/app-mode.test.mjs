/**
 * The desktop app's two modes (studio/ui lib/app-mode). Someone new starts in Chat: New makes a film of theirs from a
 * card, and a project shows the film with nothing to edit it with. Studio, with the editors, is a click away at any
 * time, and so is the way back. The sidebar and New are the same in both.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright-core';
import { startStudio } from '../../packages/openfilm/studio/server/server.mjs';

const PHOTO = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');

test('someone new starts in Chat: an icon, a photo and a line make a film of theirs, and Studio is a click away and back', { timeout: 120_000 }, async () => {
  const scratch = await mkdtemp(join(tmpdir(), 'of-app-mode-'));
  const names = ['HOME', 'SHARED_HOME', 'LIBRARY', 'SAVED', 'EXPORTS', 'TRASH_DIR'];
  const saved = new Map(names.map((name) => [`OPENFILM_${name}`, process.env[`OPENFILM_${name}`]]));
  for (const name of names) process.env[`OPENFILM_${name}`] = join(scratch, name.toLowerCase());
  let studio, browser;
  try {
    const photo = join(scratch, 'photo.png');
    await writeFile(photo, PHOTO);
    studio = await startStudio({ port: 0, openBrowser: () => {}, editorDir: process.env.OPENFILM_TEST_EDITOR_DIR });
    browser = await chromium.launch({ headless: true, args: ['--use-angle=swiftshader'] });
    const page = await browser.newPage({ viewport: { width: 1400, height: 900 }, locale: 'en-US', reducedMotion: 'reduce' });
    page.setDefaultTimeout(Number(process.env.OPENFILM_BROWSER_TIMEOUT_MS) || 10_000);
    /* a day of no season: Christmas draws a scene on the home, which without a graphics chip takes seconds a picture */
    await page.clock.setSystemTime(new Date('2026-11-12T12:00:00'));
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));
    /* the app, as far as these pages ask of it: conversations it opens, and tabs (apps/desktop/shell/bridge.ts) */
    await page.addInitScript(() => {
      if (window.top !== window) return;
      window.testOpened = [];
      let current = null;
      const listeners = new Set();
      window.publishChats = next => { current = next; for (const listener of listeners) listener(); };
      window.openfilmHost = {
        version: 1,
        composer: ({ children }) => children ?? null,
        conversations: {
          get: () => current,
          subscribe: listener => { listeners.add(listener); return () => listeners.delete(listener); },
          list: async id => {
            if (current?.projectId === id) return current;
            if (location.pathname !== '/projects/' + id) return { current: null, sessions: [] };
            return { current: 'last', sessions: [
              { id: 'pinned', title: 'Pinned notes', pinned: true },
              { id: 'last', title: 'Last conversation' },
            ] };
          },
          open: async (...asked) => { window.testOpened.push(asked); }, setTitleSlot: () => {}, setManagerSlot: () => {},
        },
        tabs: { list: async () => ({ self: null, tabs: [] }), onChange: () => () => {}, onPick: () => () => {}, report: () => {}, open: () => {}, openRequest: () => {}, show: () => {}, close: () => {}, move: () => {} },
      };
    });
    await page.route('**/api/library', (route) => route.fulfill({ json: { items: [], groups: {} } }));
    const places = () => page.locator('[data-project-sidebar] [data-navigation-page]').evaluateAll((all) => all.map((one) => one.dataset.navigationPage));
    const PLACES = ['home', 'projects', 'community', 'library'];
    const to = (mode) => page.locator(`[data-app-mode-option="${mode}"]`).click();

    /* the window with no project: New, the app's places docked beside it */
    await page.goto(`${studio.origin}/?key=${studio.key}`);
    await page.locator('[data-chat-home-page]').waitFor();
    assert.equal(await page.locator('[data-app-mode]').first().getAttribute('data-app-mode'), 'chat');
    await page.locator('[data-project-sidebar][data-docked]').waitFor();
    assert.deepEqual(await places(), PLACES);
    assert.equal(await page.locator('[data-home-pad] [data-thing]').first().getAttribute('data-thing'), 'scene:follow-video');

    /* one more icon on it, and pressed it is what the next film is */
    await page.locator('[data-home-more]').click();
    await page.locator('[data-kind="skills"]').click();
    await page.locator('[data-tool="scene:birthday-wishes"]').hover();
    await page.locator('[data-pin="scene:birthday-wishes"]').click();
    await page.keyboard.press('Escape');
    await page.locator('[data-thing="scene:birthday-wishes"] [data-open]').click();

    /* it is seen over the page, from the drawer under the words; Escape puts it away */
    const card = page.locator('[data-scene-dialog="birthday-wishes"]');
    const see = () => page.locator('[data-tray-view]').click();
    await see();
    await card.waitFor();
    await page.keyboard.press('Escape');
    await card.waitFor({ state: 'detached' });

    /* a photo, a line, a look, and its one button makes the film */
    await see();
    const [chooser] = await Promise.all([page.waitForEvent('filechooser'), card.locator('[data-scene-pick="pictures"]').first().click()]);
    await chooser.setFiles(photo);
    await card.locator('[data-held-file="photo.png"]').waitFor();
    await card.locator('[data-scene-line]').fill('Mia is 25');
    await page.locator('[data-scene-looks="card"] label', { hasText: 'Elegant' }).click();
    await card.locator('[data-scene-make]').click();
    const [project, conversation, first] = await (await page.waitForFunction(() => window.testOpened[0])).jsonValue();
    assert.equal(conversation, null, 'a new conversation');
    assert.match(first.text, /Birthday/i);
    assert.match(first.text, /Mia is 25\./);
    assert.match(first.text, /this photo/);
    assert.match(first.text, /Elegant/, 'how it was to look');
    assert.deepEqual(first.refs.map((ref) => ref.id), ['assets/photo.png'], 'the photo is in the project, and pointed at');

    /* Make a newer project before returning to the first one, so recency differs from creation order. */
    const another = await fetch(`${studio.origin}/api/projects`, {
      method: 'POST', headers: { 'content-type': 'application/json', 'x-studio-key': studio.key },
      body: JSON.stringify({ name: 'Second film' }),
    });
    assert.ok(another.ok);
    const second = (await another.json()).project.id;
    /* the project: the film, and no editor to choose */
    await page.goto(`${studio.origin}/projects/${project}?key=${studio.key}`);
    await page.locator('[data-screening]').waitFor();
    const sidebar = page.locator('[data-project-navigator]');
    const projectsHeading = sidebar.locator('h2').getByRole('button', { name: 'Projects', exact: true });
    const projectName = sidebar.locator(`[data-navigation-project="${project}"]`);
    const secondName = sidebar.locator(`[data-navigation-project="${second}"]`);
    const projectOrder = () => sidebar.locator('[data-navigation-project]').evaluateAll(rows => rows.map(row => row.dataset.navigationProject));
    const projectMetrics = () => sidebar.locator('[data-navigation-project]').evaluateAll(([first, second]) => {
      const { fontSize, fontWeight, lineHeight } = getComputedStyle(second.querySelector('span'));
      const { top, height } = second.getBoundingClientRect();
      return { fontSize, fontWeight, lineHeight, height, gap: top - first.getBoundingClientRect().bottom };
    });
    await projectsHeading.waitFor();
    await projectName.waitFor();
    await secondName.waitFor();
    assert.deepEqual(await projectOrder(), [second, project], 'the newer project precedes the active one');
    const chatMetrics = await projectMetrics();
    assert.equal(chatMetrics.fontSize, '13.5px');
    assert.equal(chatMetrics.height, 32);
    assert.equal(chatMetrics.gap, 5);
    /* the projects with their conversations, and those pinned over them, in both modes */
    const group = sidebar.locator(`[data-navigation-project-group="${project}"]`);
    const tree = async () => {
      await sidebar.locator('[data-navigation-pinned] [data-navigation-session="pinned"]').waitFor();
      await group.locator('[data-navigation-session="last"]').waitFor();
      await projectsHeading.waitFor();
    };
    await tree();
    await group.locator('[data-navigation-session="last"]').click();
    assert.deepEqual(await (await page.waitForFunction(() => window.testOpened[0])).jsonValue(), [project, 'last']);
    assert.deepEqual(await projectOrder(), [second, project], 'opening a conversation preserves creation order');
    assert.equal(await page.locator('[data-workbench-tab]').count(), 0);
    assert.deepEqual(await places(), PLACES);
    await page.locator(`[data-navigation-project="${project}"]`).waitFor();
    await to('studio');
    await page.locator('[data-workbench-tab="cut"]').waitFor();
    assert.deepEqual(await places(), PLACES, 'the same in Studio');
    await tree();
    assert.deepEqual(await projectOrder(), [second, project], 'Studio shows the same project order');
    assert.deepEqual(await projectMetrics(), chatMetrics, 'project label typography and row spacing stay fixed across modes');
    assert.equal(await page.locator('[data-screening]').isVisible(), false, 'the film as Chat shows it is put away');

    /* Drafts are absent even when active. The first turn gives the project a conversation row. */
    const publish = (current, sessions) => page.evaluate(value => window.publishChats(value), { projectId: project, current, sessions });
    await publish(null, []);
    const empty = group.locator('[data-navigation-project]:not([aria-expanded])');
    await empty.click();
    assert.deepEqual(await (await page.waitForFunction(() => window.testOpened[1])).jsonValue(), [project, null]);
    await empty.locator('.lucide-folder-open').waitFor();
    await secondName.locator('.lucide-folder-closed').waitFor();
    assert.equal(await group.locator('[data-navigation-session]').count(), 0);
    await publish('draft', []);
    await empty.click();
    assert.deepEqual(await (await page.waitForFunction(() => window.testOpened[2])).jsonValue(), [project, 'draft']);
    assert.equal(await group.locator('[data-navigation-session]').count(), 0);
    const started = [{ id: 'draft', title: 'Cut the intro', state: 'running' }];
    await publish('draft', started);
    await group.locator('[data-navigation-session="draft"][aria-current="page"]').waitFor();
    await publish('next', started);
    await group.locator('[data-navigation-session="draft"]:not([aria-current])').waitFor();
    assert.deepEqual(await group.locator('[data-navigation-session]').allTextContents(), ['Cut the intro']);
    await projectsHeading.click();
    await to('chat');
    await page.locator('[data-screening]').waitFor();
    assert.equal(await projectsHeading.getAttribute('aria-expanded'), 'false');
    await projectsHeading.click();
    await projectName.waitFor();
    assert.deepEqual(await projectOrder(), [second, project], 'the order survives a round trip');
    assert.deepEqual(await group.locator('[data-navigation-session]').allTextContents(), ['Cut the intro'], 'its conversations in Chat too');
    assert.equal(await page.locator('[data-workbench-tab]').count(), 0);
    /* New over a project, in Studio as in Chat */
    await to('studio');
    await page.locator('[data-navigation-page="home"]').click();
    await page.locator('[data-chat-home-page]').waitFor();
    assert.deepEqual(errors, []);
  } finally {
    await browser?.close();
    await studio?.close?.();
    for (const [key, value] of saved) { if (value === undefined) delete process.env[key]; else process.env[key] = value; }
    await rm(scratch, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
});
