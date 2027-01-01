import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright-core';
import { startStudio } from '../../packages/openfilm/studio/server/server.mjs';

test('signed-out Account offers agent, media and MCP setup without billing or a required sign-in', { timeout: 60_000 }, async () => {
  const scratch = await mkdtemp(join(tmpdir(), 'of-signed-out-'));
  const names = ['HOME', 'SHARED_HOME', 'LIBRARY', 'SAVED', 'SKILLS', 'EXPORTS', 'TRASH_DIR', 'LIBRARY_CACHE'];
  const kept = new Map([...names, 'API_KEY'].map(name => [`OPENFILM_${name}`, process.env[`OPENFILM_${name}`]]));
  for (const name of names) process.env[`OPENFILM_${name}`] = join(scratch, name.toLowerCase());
  delete process.env.OPENFILM_API_KEY;
  let studio, browser;
  try {
    studio = await startStudio({ port: 0, openBrowser: () => {}, editorDir: process.env.OPENFILM_TEST_EDITOR_DIR });
    browser = await chromium.launch({ headless: true, args: ['--use-angle=swiftshader'] });
    const page = await browser.newPage({ locale: 'en-US', reducedMotion: 'reduce' });
    page.setDefaultTimeout(Number(process.env.OPENFILM_BROWSER_TIMEOUT_MS) || 15_000);
    await page.addInitScript(() => {
      localStorage.setItem('openfilm.language', 'en');
      localStorage.setItem('openfilm.mode', 'studio');
      localStorage.setItem('openfilm.project-sidebar.docked', '1');
      window.openfilmHost = {
        version: 1,
        agents: { list: async () => [], onChange: () => () => {} },
        conversations: { get: () => null, subscribe: () => () => {}, list: async () => ({ current: null, sessions: [] }), open: async () => {}, setTitleSlot: () => {}, setManagerSlot: () => {} },
        tabs: { list: async () => ({ self: null, tabs: [] }), onChange: () => () => {}, onPick: () => () => {}, report: () => {}, open: () => {}, openRequest: () => {}, show: () => {}, close: () => {}, move: () => {} },
      };
    });
    // Exercise the optional browser handoff without starting a real sign-in.
    const signingIn = { provider: null, error: null, errorFor: null };
    const account = { id: 'openfilm', name: 'OpenFilm', verbs: [], models: {}, source: null };
    const providers = { providers: [account], signingIn };
    await page.route('**/api/providers', route => route.fulfill({ json: providers }));
    await page.route('**/api/providers/openfilm/account', route => route.fulfill({ json: { account, signingIn } }));
    await page.route(url => url.pathname.startsWith('/api/providers/openfilm/sign-in'), route => {
      signingIn.provider = route.request().url().endsWith('/cancel') ? null : 'openfilm';
      return route.fulfill({ json: providers });
    });
    await page.goto(`${studio.origin}/?key=${studio.key}`);
    await page.locator('[data-sidebar-account]').click();
    const menu = page.locator('[data-app-menu]');
    await menu.getByRole('menuitem', { name: 'Sign in to OpenFilm' }).waitFor();
    assert.equal(await menu.getByRole('menuitem', { name: 'Creator Studio' }).count(), 0);
    await menu.getByRole('menuitem', { name: 'Settings' }).click();
    const nav = page.getByRole('navigation', { name: 'Settings' });
    const settings = page.getByRole('dialog').filter({ has: nav });
    const search = nav.getByRole('textbox');
    await settings.getByRole('heading', { name: /OpenFilm is completely free/i }).waitFor();
    const signIn = settings.getByRole('button', { name: 'Sign in', exact: true });
    await signIn.click();
    await settings.getByText(/finish signing in in your browser/i).waitFor();
    await settings.getByRole('button', { name: 'Cancel', exact: true }).click();
    await signIn.waitFor();
    assert.equal(await settings.getByRole('link', { name: /View usage|Manage account/i }).count(), 0);
    assert.doesNotMatch(await settings.innerText(), /usage and billing|credits/i);

    await settings.getByRole('button', { name: /agent settings/i }).click();
    await settings.getByRole('heading', { name: 'Agents', exact: true }).waitFor();
    await search.fill('invoices');
    await nav.getByRole('button', { name: 'Account', exact: true }).waitFor({ state: 'detached' });
    await search.fill('completely free');
    await settings.getByRole('button', { name: /media services/i }).click();
    await settings.getByRole('heading', { name: 'Services', exact: true }).waitFor();
    assert.equal(await search.inputValue(), '');
    await nav.getByRole('button', { name: 'Account', exact: true }).click();
    await settings.getByRole('button', { name: /connect via MCP/i }).click();
    await settings.getByRole('heading', { name: 'MCP', level: 2, exact: true }).waitFor();
    await page.keyboard.press('Escape');
    await settings.waitFor({ state: 'detached' });

    /* what needs an account is there without one, and asks for a sign-in once it is pressed */
    const asks = async (reason) => {
      await page.locator(`[data-sign-in-ask="${reason}"] [data-sign-in-later]`).click();
      await page.locator('[data-sign-in-ask]').waitFor({ state: 'detached' });
    };
    await page.locator('[data-sidebar-account]').click();
    const groups = menu.locator('[data-account-row="community"]');
    await groups.hover();
    assert.equal(await page.locator('[data-community-menu]').count(), 0);
    await groups.click();
    await asks('group');
    await page.locator('[data-navigation-page="projects"]').click();
    await page.locator('[data-projects-new] [aria-haspopup="menu"]').click();
    await page.getByRole('menuitem', { name: 'Examples', exact: true }).click();
    await asks('community');
    assert.equal(await page.locator('[data-community-page]').count(), 0);
  } finally {
    await browser?.close();
    await studio?.close();
    for (const [name, value] of kept) { if (value === undefined) delete process.env[name]; else process.env[name] = value; }
    await rm(scratch, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
});
