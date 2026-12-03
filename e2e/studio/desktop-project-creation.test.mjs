/** The desktop sidebar and search against Studio, with the desktop host supplied by the test. */
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { chromium } from 'playwright-core';
import { navigationSessions } from '../../apps/desktop/src/session-navigation.mjs';
import { startStudio } from '../../packages/openfilm/studio/server/server.mjs';

test('desktop project creation keeps drafts hidden until a first turn', async () => {
  const scratch = await mkdtemp(join(tmpdir(), 'of-desktop-project-'));
  const saved = new Map(['HOME', 'SHARED_HOME', 'LIBRARY', 'SAVED', 'EXPORTS', 'TRASH_DIR']
    .map(name => [`OPENFILM_${name}`, process.env[`OPENFILM_${name}`]]));
  for (const name of saved.keys()) process.env[name] = join(scratch, name.toLowerCase());
  let studio, browser;
  try {
    studio = await startStudio({ port: 0, openBrowser: () => {}, editorDir: process.env.OPENFILM_TEST_EDITOR_DIR });
    const projects = async (name) => {
      const response = await fetch(`${studio.origin}/api/projects`, {
        headers: { 'x-studio-key': studio.key, 'content-type': 'application/json' },
        ...(name ? { method: 'POST', body: JSON.stringify({ name }) } : {}),
      });
      assert.ok(response.ok);
      return response.json();
    };
    const { project: earlier } = await projects('Earlier project');

    browser = await chromium.launch({ headless: true, args: ['--use-angle=swiftshader'] });
    const page = await browser.newPage({ viewport: { width: 1440, height: 960 }, locale: 'en-US', reducedMotion: 'reduce' });
    page.setDefaultTimeout(Number(process.env.OPENFILM_BROWSER_TIMEOUT_MS) || 8000);
    await page.addInitScript(() => {
      localStorage.setItem('openfilm.language', 'en');
      const listeners = new Set();
      let conversations = null;
      window.testOpenedProjects = [];
      window.testPublishConversations = (next) => {
        conversations = next;
        for (const listener of listeners) listener();
      };
      window.openfilmHost = {
        version: 1,
        conversations: {
          get: () => conversations,
          subscribe: (listener) => { listeners.add(listener); return () => listeners.delete(listener); },
          list: async () => ({ current: null, sessions: [] }),
          open: async () => true,
          setTitleSlot: () => {},
          setManagerSlot: () => {},
        },
        tabs: {
          list: async () => ({ self: null, tabs: [] }),
          onChange: () => () => {},
          onPick: () => () => {},
          report: () => {},
          open: (id) => window.testOpenedProjects.push(id),
        },
      };
    });

    const search = page.locator('[data-search-palette]');
    const dialog = page.getByRole('dialog', { name: 'New project' });
    const name = dialog.getByRole('textbox', { name: 'Project name' });
    const sidebar = page.locator('[data-project-sidebar]');
    const trigger = page.locator('[data-project-sidebar-trigger]').first();
    const openSidebar = async () => {
      if (!await sidebar.isVisible()) await trigger.click();
      await sidebar.waitFor();
    };

    await page.goto(`${studio.origin}/?key=${studio.key}`);
    await openSidebar();
    await sidebar.locator('[data-navigation-new-project]').click();
    await name.fill('   ');
    assert.equal(await dialog.getByRole('button', { name: 'Create' }).isDisabled(), true);
    await name.fill('Discard this project');
    await name.press('Control+k');
    assert.equal(await search.count(), 0, 'the window search shortcut stays inactive while naming a project');
    await dialog.getByRole('button', { name: 'Cancel' }).click();
    await dialog.waitFor({ state: 'detached' });
    assert.deepEqual((await projects()).projects.map(project => project.id), [earlier.id]);

    await page.keyboard.press('Control+k');
    await search.getByText('New project', { exact: true }).click();
    await name.fill('Preview edit');
    await name.press('Enter');
    await dialog.waitFor({ state: 'detached' });
    const { projects: listed } = await projects();
    assert.equal(listed.length, 2);
    const created = listed.find(project => project.name === 'Preview edit');
    assert.ok(created);
    assert.deepEqual(await page.evaluate(() => window.testOpenedProjects), [created.id]);

    await page.goto(`${studio.origin}/projects/${created.id}?key=${studio.key}`);
    await openSidebar();
    const group = (id) => sidebar.locator(`[data-navigation-project-group="${id}"]`);
    const current = group(created.id);
    const other = group(earlier.id);
    const disclosure = (row) => row.locator('[data-navigation-disclosure]');
    const sessions = (row) => row.locator('[data-navigation-session]');
    const draft = { id: 'first-chat', title: '', turns: 0 };
    const publish = (session) => page.evaluate(next => window.testPublishConversations(next), {
      projectId: created.id, ...navigationSessions([session], session.id),
    });

    await current.locator('[data-current-project] svg.lucide-folder-open').waitFor({ state: 'attached' });
    assert.equal(await disclosure(current).getAttribute('aria-expanded'), 'true');
    await disclosure(other).click();
    assert.equal(await disclosure(other).getAttribute('aria-expanded'), 'true');
    assert.equal(await other.locator('svg.lucide-folder').count(), 1);
    assert.equal(await other.locator('[data-current-project]').count(), 0);

    await publish(draft);
    await current.getByRole('button', { name: 'Preview edit', exact: true }).waitFor();
    assert.equal(await sessions(current).count(), 0, 'the active draft has no sidebar row');
    await publish({ ...draft, turns: 1, title: 'Cut the intro' });
    await current.getByRole('button', { name: 'Cut the intro', exact: true }).waitFor();
    assert.equal(await sessions(current).count(), 1);
    assert.equal(await sessions(other).count(), 0, 'the first turn appears only in its own project');
  } finally {
    await browser?.close();
    await studio?.close();
    for (const [name, value] of saved) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
    await rm(scratch, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
});
