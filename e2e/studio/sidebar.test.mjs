/**
 * The desktop app's sidebar across projects: every project's page draws its own, and one opened after another shows the
 * conversations from its first moment, before the app has answered (studio/ui lib/sidebar-state). Its edge puts it away
 * with a click and makes it wider with a drag.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright-core';
import { startStudio } from '../../packages/openfilm/studio/server/server.mjs';

test('another project\'s page has the conversations from the start, and the sidebar\'s edge folds it or resizes it', { timeout: 120_000 }, async () => {
  const scratch = await mkdtemp(join(tmpdir(), 'of-sidebar-'));
  const names = ['HOME', 'SHARED_HOME', 'LIBRARY', 'SAVED', 'EXPORTS', 'TRASH_DIR'];
  const saved = new Map(names.map((name) => [`OPENFILM_${name}`, process.env[`OPENFILM_${name}`]]));
  for (const name of names) process.env[`OPENFILM_${name}`] = join(scratch, name.toLowerCase());
  let studio, browser;
  try {
    studio = await startStudio({ port: 0, openBrowser: () => {}, editorDir: process.env.OPENFILM_TEST_EDITOR_DIR });
    const make = async (name) => {
      const made = await fetch(`${studio.origin}/api/projects`, {
        method: 'POST', headers: { 'content-type': 'application/json', 'x-studio-key': studio.key }, body: JSON.stringify({ name }),
      });
      assert.ok(made.ok);
      return (await made.json()).project.id;
    };
    const ids = [await make('First film'), await make('Second film')];
    browser = await chromium.launch({ headless: true, args: ['--use-angle=swiftshader'] });
    const context = await browser.newContext({ viewport: { width: 1400, height: 900 }, locale: 'en-US', reducedMotion: 'reduce' });
    context.setDefaultTimeout(Number(process.env.OPENFILM_BROWSER_TIMEOUT_MS) || 10_000);
    const errors = [];
    await context.addInitScript((open) => {
      if (window.top !== window) return;
      localStorage.setItem('openfilm.language', 'en');
      localStorage.setItem('openfilm.mode', 'studio');
      /* the sidebar out, both projects unfolded in it */
      localStorage.setItem('openfilm.project-sidebar.docked', '1');
      localStorage.setItem('openfilm.sidebar.open', JSON.stringify(open));
      /* the app answers when the test says so */
      const answer = new Promise((done) => { window.testAnswer = done; });
      const list = (id) => ({ current: `${id}-b`, sessions: [{ id: `${id}-a`, title: 'Draft' }, { id: `${id}-b`, title: 'Final' }] });
      window.openfilmHost = {
        version: 1,
        composer: ({ children, tools }) => [children, tools],
        conversations: {
          get: () => null, subscribe: () => () => {}, onChanged: () => () => {},
          list: async (id) => { await answer; return list(id); },
          listMany: async (all) => { await answer; return Object.fromEntries(all.map((id) => [id, list(id)])); },
          open: async () => {}, setTitleSlot: () => {}, setManagerSlot: () => {},
        },
        tabs: { list: async () => ({ self: null, tabs: [] }), onChange: () => () => {}, onPick: () => () => {}, report: () => {}, open: () => {}, openRequest: () => {}, show: () => {}, close: () => {}, move: () => {} },
      };
      /* what the tree held at every change of it, from its first */
      window.testSeen = [];
      new MutationObserver(() => {
        const rows = document.querySelectorAll('[data-navigation-project]').length;
        if (!rows) return;
        const now = `${rows}/${document.querySelectorAll('[data-navigation-session]').length}`;
        if (window.testSeen.at(-1) !== now) window.testSeen.push(now);
      }).observe(document, { subtree: true, childList: true });
    }, ids);
    const show = async (id) => {
      const page = await context.newPage();
      page.on('pageerror', (error) => errors.push(error.message));
      await page.goto(`${studio.origin}/projects/${id}?key=${studio.key}`);
      await page.locator(`[data-navigation-project="${id}"]`).waitFor();
      return page;
    };
    const chats = (page) => page.locator('[data-navigation-session]');

    /* the first ever has nothing to start from: the conversations come with the answer */
    const first = await show(ids[0]);
    assert.equal(await chats(first).count(), 0);
    await first.evaluate(() => window.testAnswer());
    await chats(first).nth(3).waitFor();
    assert.equal(await chats(first).count(), 4);

    /* the next has them at once, and the answer changes nothing */
    const second = await show(ids[1]);
    assert.equal(await chats(second).count(), 4);
    await second.evaluate(() => window.testAnswer());
    await second.waitForTimeout(400);
    assert.deepEqual(await second.evaluate(() => window.testSeen.filter((one) => one.startsWith('2/'))), ['2/4'], 'never seen empty, nor filled again');

    /* the edge: a drag is a width, a click puts the sidebar away */
    const edge = second.locator('[data-sidebar-edge]');
    const width = () => edge.getAttribute('aria-valuenow').then(Number);
    const before = await width();
    const box = await edge.boundingBox();
    const x = box.x + box.width / 2, y = box.y + box.height / 2;
    await second.mouse.move(x, y);
    await second.mouse.down();
    await second.mouse.move(x + 20, y, { steps: 4 });
    await second.mouse.move(x + 40, y, { steps: 4 });
    await second.mouse.up();
    assert.equal(await width(), before + 40);
    await second.mouse.down();
    await second.mouse.move(x + 42, y);
    await second.mouse.up();
    await edge.waitFor({ state: 'detached' });
    assert.equal(await second.locator('[data-project-sidebar][data-docked]').count(), 0);
    assert.deepEqual(errors, []);
  } finally {
    await browser?.close();
    await studio?.close?.();
    for (const [name, value] of saved) if (value === undefined) delete process.env[name]; else process.env[name] = value;
    await rm(scratch, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
});
