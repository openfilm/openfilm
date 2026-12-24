/**
 * The desktop app's two modes (studio/ui lib/app-mode). Someone new starts in Chat: its home makes a film of theirs
 * from a card, and a project shows the film with nothing to edit it with. Studio, with the editors, is a click away at
 * any time, and so is the way back.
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
      window.openfilmHost = {
        version: 1,
        composer: ({ children }) => children ?? null,
        conversations: {
          get: () => null, subscribe: () => () => {}, list: async () => ({ current: null, sessions: [] }),
          open: async (...asked) => { window.testOpened.push(asked); }, setTitleSlot: () => {}, setManagerSlot: () => {},
        },
        tabs: { list: async () => ({ self: null, tabs: [] }), onChange: () => () => {}, onPick: () => () => {}, report: () => {}, open: () => {}, openRequest: () => {}, show: () => {}, close: () => {}, move: () => {} },
      };
    });
    await page.route('**/api/library', (route) => route.fulfill({ json: { items: [], groups: {} } }));
    const to = (mode) => page.locator(`[data-app-mode-option="${mode}"]`).click();

    /* the window with no project: Chat's home, its places docked beside it */
    await page.goto(`${studio.origin}/?key=${studio.key}`);
    await page.locator('[data-chat-home-page]').waitFor();
    assert.equal(await page.locator('[data-app-mode]').first().getAttribute('data-app-mode'), 'chat');
    await page.locator('[data-project-sidebar][data-docked]').waitFor();
    assert.equal(await page.locator('[data-popular]').first().getAttribute('data-popular'), 'scene:follow-video');

    /* one more icon on it, and pressed it is what the next film is */
    await page.locator('[data-home-add]').click();
    await page.locator('[data-kind="skills"]').click();
    await page.locator('[data-add="scene:birthday-wishes"]').click();
    await page.keyboard.press('Escape');
    await page.locator('[data-thing="scene:birthday-wishes"] [data-open]').click();

    /* it is seen over the page, from its chip; Escape puts it away */
    const card = page.locator('[data-scene-dialog="birthday-wishes"]');
    const see = async () => { await page.locator('[data-home-using="scene:birthday-wishes"] [data-chip]').click(); await page.locator('.of-menu button').filter({ hasText: 'About' }).click(); };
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

    /* the project: the film, and no editor to choose */
    await page.goto(`${studio.origin}/projects/${project}?key=${studio.key}`);
    await page.locator('[data-screening]').waitFor();
    assert.equal(await page.locator('[data-workbench-tab]').count(), 0);
    await to('studio');
    await page.locator('[data-workbench-tab="cut"]').waitFor();
    assert.equal(await page.locator('[data-screening]').isVisible(), false, 'the film as Chat shows it is put away');
    await to('chat');
    await page.locator('[data-screening]').waitFor();
    assert.equal(await page.locator('[data-workbench-tab]').count(), 0);
    assert.deepEqual(errors, []);
  } finally {
    await browser?.close();
    await studio?.close?.();
    for (const [key, value] of saved) { if (value === undefined) delete process.env[key]; else process.env[key] = value; }
    await rm(scratch, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
});
