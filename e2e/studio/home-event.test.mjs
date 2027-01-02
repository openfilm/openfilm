/** The first page of each desktop mode. Use an isolated Studio and fixture events only. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { chromium } from 'playwright-core';
import { startStudio } from '../../packages/openfilm/studio/server/server.mjs';
import { signedInDesktop } from './community-account.mjs';

const card = {
  id: '2026-12-01-demo', title: { en: 'After sunset' }, text: { en: 'Make a short film.' },
  image: null, from: '2026-12-01', until: '2026-12-31', link: 'openfilm://community/examples',
};

test('desktop events wait for a signed-in, quiet home without interrupting another dialog', { timeout: 90_000 }, async t => {
  const scratch = await mkdtemp(join(tmpdir(), 'of-home-event-'));
  const old = { ...process.env };
  let browser, studio;
  t.after(async () => {
    await browser?.close();
    await studio?.close();
    for (const key of Object.keys(process.env).filter(k => k.startsWith('OPENFILM_'))) {
      if (old[key] === undefined) delete process.env[key]; else process.env[key] = old[key];
    }
    await rm(scratch, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  });
  for (const key of ['HOME', 'SHARED_HOME', 'LIBRARY', 'SAVED', 'EXPORTS', 'TRASH_DIR']) process.env['OPENFILM_' + key] = join(scratch, key);
  process.env.OPENFILM_STUDIO_PORT = '0';
  process.env.OPENFILM_COMMUNITY_URL = 'http://127.0.0.1:1';
  delete process.env.OPENFILM_API_KEY;
  studio = await startStudio({ port: 0, openBrowser: () => {}, editorDir: process.env.OPENFILM_TEST_EDITOR_DIR });
  browser = await chromium.launch({ headless: true });
  for (const scenario of ['guest', 'modal', 'corner', 'live']) {
    const popup = scenario === 'corner' ? 'corner' : 'modal';
    const page = await browser.newPage({ viewport: { width: 1260, height: 850 }, locale: 'en-US' });
    page.setDefaultTimeout(12_000);
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    await page.clock.setFixedTime(new Date('2026-12-31T22:00:00Z'));
    await page.addInitScript(mode => {
      if (window.top !== window) return;
      localStorage.setItem('openfilm.mode', mode);
      localStorage.setItem('openfilm.language', 'en');
      window.openfilmHost = {
        version: 1,
        composer: ({ children, assets }) => children ?? assets,
        conversations: {
          get: () => null, subscribe: () => () => {}, list: async () => ({ current: null, sessions: [] }),
          open: async () => {}, setTitleSlot: () => {}, setManagerSlot: () => {},
        },
        tabs: {
          list: async () => ({ self: null, tabs: [] }), onChange: () => () => {}, onPick: () => () => {},
          openRequest: () => {}, report: () => {}, open: () => {}, show: () => {}, close: () => {}, move: () => {},
        },
      };
    }, popup === 'modal' ? 'chat' : 'studio');
    let checks = 0, claims = 0;
    let published = scenario !== 'live';
    let announce;
    if (scenario === 'live') await page.routeWebSocket('**/api/events*', socket => {
      announce = () => socket.send(JSON.stringify({ type: 'community', change: 'index' }));
    });
    const event = { ...card, popup };
    await page.route('**/api/news', r => r.fulfill({ json: { news: published ? [event] : [] } }));
    await page.route('**/api/news/events', r => {
      checks++;
      return r.fulfill({ json: { events: published ? [event] : [] } });
    });
    await page.route('**/api/news/events/*', r => {
      if (r.request().method() === 'GET') return r.fulfill({ json: { active: published } });
      assert.equal(r.request().method(), 'POST');
      assert.equal(new URL(r.request().url()).pathname, '/api/news/events/' + event.id);
      return r.fulfill({ json: { claimed: ++claims === 1 } });
    });
    if (scenario !== 'guest') await signedInDesktop(page);
    await page.goto(studio.origin + '/?key=' + studio.key);
    await page.locator('[data-desktop-home]').waitFor();
    if (scenario === 'guest') {
      const status = await page.evaluate(async () => (await fetch('/api/community/notifications/unread')).status);
      assert.equal(status, 403);
      await page.waitForTimeout(2300);
      assert.equal(checks, 0);
      assert.equal(claims, 0);
      assert.equal(await page.locator('[data-event-popup]').count(), 0);
      assert.deepEqual(errors, []);
      await page.close();
      continue;
    }
    if (scenario === 'live') {
      await page.waitForResponse(r => new URL(r.url()).pathname === '/api/news/events');
      assert.equal(claims, 0);
      published = true;
      announce();
    } else if (popup === 'modal') {
      await page.keyboard.press('Control+k');
      await page.getByRole('dialog').first().waitFor();
      await page.waitForTimeout(2300);
      assert.equal(claims, 0);
      await page.keyboard.press('Escape');
    }
    const notice = page.locator('[data-event-popup="' + popup + '"]');
    await notice.waitFor();
    assert.equal(claims, 1);
    assert.equal(await notice.locator('h2').innerText(), card.title.en);
    assert.equal(await notice.getByRole('checkbox').count(), 0);
    assert.equal(await notice.evaluate(node => node.contains(document.activeElement)), popup === 'modal');
    if (scenario === 'live') {
      published = false;
      announce();
    } else if (popup === 'modal') {
      assert.ok(await notice.evaluate(node => node.matches(':modal')));
      await page.keyboard.press('Escape');
    } else {
      const bounds = await notice.boundingBox();
      assert.ok(bounds.x < 32 && bounds.y > 500 && bounds.y + bounds.height < 800);
      await notice.getByRole('button', { name: 'View event' }).click();
      await page.locator('[data-side-page-host="community"]').waitFor();
    }
    await notice.waitFor({ state: 'detached' });
    if (scenario === 'modal') {
      // Closing a popup leaves the public event in the member's notification center.
      if (!await page.locator('[data-project-sidebar]').isVisible()) await page.locator('[data-project-sidebar-trigger]').click();
      await page.getByRole('button', { name: /^Notifications/ }).click();
      await page.locator('[data-notifications-tab="updates"]').click();
      const update = page.locator('[data-notification="news"]').filter({ hasText: card.title.en });
      await update.waitFor();
      assert.ok((await update.innerText()).includes(card.text.en));
      await update.click();
      await page.locator('[data-side-page-host="community"]').waitFor();
      assert.equal(claims, 1);
    }
    assert.deepEqual(errors, []);
    await page.close();
  }
});
