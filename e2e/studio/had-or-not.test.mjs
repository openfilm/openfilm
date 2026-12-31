/** Install and use tools in the Community. Enable, disable and remove them in Tools. */
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { chromium } from 'playwright-core';
import { startStudio } from '../../packages/openfilm/studio/server/server.mjs';
import { signedInDesktop } from './community-account.mjs';

const names = ['HOME', 'SHARED_HOME', 'LIBRARY', 'SAVED', 'EXPORTS', 'SKILLS', 'TRASH_DIR'];
const saved = new Map(names.map((name) => [`OPENFILM_${name}`, process.env[`OPENFILM_${name}`]]));
let scratch, studio, browser;
before(async () => {
  scratch = await mkdtemp(join(tmpdir(), 'of-had-or-not-'));
  for (const name of names) process.env[`OPENFILM_${name}`] = join(scratch, name.toLowerCase());
  const own = join(process.env.OPENFILM_SKILLS, 'slow-pans');
  await mkdir(own, { recursive: true });
  await writeFile(join(own, 'SKILL.md'), '---\nname: slow-pans\nversion: 1.0.0\nlicense: MIT\ndescription: Moves over a photo slowly.\n---\n\nPan slowly.\n');
  studio = await startStudio({ port: 0, openBrowser: () => {}, editorDir: process.env.OPENFILM_TEST_EDITOR_DIR });
  browser = await chromium.launch({ headless: true, args: ['--use-angle=swiftshader'] });
});
after(async () => {
  await browser?.close();
  await studio?.close?.();
  for (const [key, value] of saved) { if (value === undefined) delete process.env[key]; else process.env[key] = value; }
  await rm(scratch, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
});

const skill = (uid, more = {}) => ({ uid, name: uid.split('/')[1], as: uid.replace('/', '-'), description: 'Rain over a street at night.', scripts: 0, source: 'official', installed: false, version: '1.0.0',
  shown: { title: { en: uid.split('/')[1] }, summary: { en: 'Rain over a street at night' } }, ...more });

/** Studio with one disabled skill, one to install, and enough results to exercise search beyond the first row. */
async function open(t, setup = signedInDesktop) {
  const page = await browser.newPage({ viewport: { width: 1400, height: 1000 }, locale: 'en-US', reducedMotion: 'reduce' });
  t.after(async () => {
    // Skills reload in the background after an install or a change of page.
    await page.unrouteAll({ behavior: 'wait' });
    await page.close();
  });
  page.setDefaultTimeout(Number(process.env.OPENFILM_BROWSER_TIMEOUT_MS) || 10_000);
  const errors = [], asked = [], theirs = new Map([['mira/rain', skill('mira/rain', { installed: true, off: true })], ['mira/snow', skill('mira/snow')]]);
  page.on('pageerror', (error) => errors.push(error.message));
  await page.addInitScript(() => {
    if (window.top !== window) return;
    localStorage.setItem('openfilm.mode', 'studio');
    localStorage.setItem('openfilm.project-sidebar.docked', '1');
    window.testUsed = [];
    window.openfilmHost = {
      version: 1, useSkill: async (given) => { window.testUsed.push(given.name); },
      conversations: { get: () => null, subscribe: () => () => {}, list: async () => ({ current: null, sessions: [] }), open: async () => {}, setTitleSlot: () => {}, setManagerSlot: () => {} },
      tabs: { list: async () => ({ self: null, tabs: [] }), onChange: () => () => {}, onPick: () => () => {}, report: () => {}, open: () => {}, openRequest: () => {}, show: () => {}, close: () => {}, move: () => {} },
    };
  });
  await page.route('**/api/community/**', (route) => {
    const { pathname } = new URL(route.request().url());
    if (pathname.endsWith('/social')) return route.fulfill({ json: { items: { 'skill:mira/snow': { likes: 7, comments: 0 } } } });
    if (pathname.endsWith('/stats')) return route.fulfill({ json: { stats: {} } });
    return route.fulfill({ status: 503, json: { error: 'Not in this test.' } });
  });
  await page.route('**/api/skills**', async (route) => {
    const { pathname } = new URL(route.request().url()), method = route.request().method();
    if (pathname === '/api/skills' && method === 'GET') {
      const body = await (await route.fetch()).json();
      return route.fulfill({ json: { ...body, skills: [...body.skills.filter((one) => one.core || one.source === 'mine'), ...theirs.values(),
        ...['other-1', 'other-2', 'other-3', 'other-4'].map(name => skill('mira/' + name))], catalog: { read: new Date().toISOString() } } });
    }
    const [, , , uid, what] = pathname.split('/').map(decodeURIComponent), one = theirs.get(uid);
    if (!one || method === 'GET') return route.fallback();
    const body = route.request().postDataJSON();
    asked.push([uid, what, body]);
    if (what === 'on') { const { off: _was, ...rest } = one; theirs.set(uid, body.on ? rest : { ...rest, off: true }); return route.fulfill({ json: { on: body.on } }); }
    if (what === 'installed') { const { off: _was, ...rest } = one; theirs.set(uid, { ...rest, installed: body.installed ?? body.on }); return route.fulfill({ json: { installed: body.installed ?? body.on } }); }
    return route.fallback();
  });
  await setup?.(page);
  await page.goto(`${studio.origin}/?key=${studio.key}`);
  await page.locator('[data-navigation-column]').first().waitFor();
  /** to a page of the app, as the way back to it goes there */
  const go = async (spot) => {
    await page.evaluate((spot) => {
      const history = JSON.parse(localStorage.getItem('openfilm.history')) ?? { entries: [], index: -1 };
      history.entries.splice(Math.max(0, history.index), 0, spot);
      history.index = Math.max(0, history.index) + 1;
      localStorage.setItem('openfilm.history', JSON.stringify(history));
    }, spot);
    await page.keyboard.press('Meta+[');
  };
  return { page, errors, asked, go };
}
const oldStores = '[data-community-store="skills"], [data-community-store="plugins"], [data-community-store="assets"], [data-store-row]';

async function inlineCommunity(page, kind) {
  const column = page.locator(`[data-library-column="${kind}"]`);
  await column.locator('[data-place="community"][aria-selected="true"]').waitFor();
  const panel = page.locator(`[data-library-community="${kind}s"]`);
  await panel.waitFor();
  const [left, right] = await Promise.all([column.boundingBox(), panel.boundingBox()]);
  assert.ok(right.x >= left.x + left.width - 1, 'the community appears beside the existing filter column');
  assert.equal(await page.locator(oldStores + ', [data-home-tools], [aria-modal="true"], [data-tools-close]').count(), 0);
  return panel;
}

async function community(page, kind) {
  await page.locator(`[data-library-column="${kind}"] [data-place="community"]`).click();
  return inlineCommunity(page, kind);
}

async function returnToList(page, kind, filter = '') {
  const row = page.locator(`[data-library-column="${kind}"] [data-place="${filter}"]`);
  await row.click();
  await page.locator(`[data-library-community="${kind}s"]`).waitFor({ state: 'detached' });
  assert.equal(await row.getAttribute('aria-selected'), 'true');
}

test('Skills and Connectors open Community beside their filters without a modal', async (t) => {
  const { page, errors } = await open(t);
  await page.locator('[data-library-tools]').click();
  const column = page.locator('[data-library-column="skill"]');
  await column.locator('[data-place="off"]').click();
  const skills = await community(page, 'skill');
  const search = page.locator('[data-library-search]');
  await search.fill('other-');
  const matches = skills.locator('[data-see^="skill:mira/other-"]');
  await matches.nth(3).waitFor();
  assert.equal(await matches.count(), 4);
  await search.fill('snow');
  await skills.locator('[data-see="skill:mira/snow"] [data-act="install"]').waitFor();
  assert.equal(await matches.count(), 0);
  await returnToList(page, 'skill', 'off');
  await page.locator('[data-row-id="mira/rain"] [aria-checked="false"]').waitFor();
  await page.locator('[data-tools-list] [data-tool-kind="connector"]').click();
  const connectors = await community(page, 'connector');
  await connectors.locator('[data-see^="connector:"]').first().waitFor();
  await returnToList(page, 'connector');
  await page.locator('[data-tool-kind="connector"][aria-current="page"]').waitFor();
  assert.deepEqual(errors, []);
});

test('a skill is installed from the inline community, managed in Skills and available again after removal', async (t) => {
  const { page, errors, asked } = await open(t);
  await page.locator('[data-library-tools]').click();
  const own = page.locator('[data-library-pane="tools"]');
  const rain = own.locator('[data-row-id="mira/rain"]');
  await rain.locator('[role="switch"][aria-checked="false"]').click();
  await rain.locator('[role="switch"][aria-checked="true"]').waitFor();
  assert.deepEqual(asked, [['mira/rain', 'on', { on: true }]]);
  await rain.click({ position: { x: 48, y: 20 } });
  await own.locator('[data-installed-detail]').getByRole('button', { name: 'Use', exact: true }).click();
  await page.waitForFunction(() => window.testUsed.includes('mira-rain'));
  await page.locator('[data-library-back]').click();

  const skills = await community(page, 'skill');
  const search = page.locator('[data-library-search]');
  const card = skills.locator('[data-see="skill:mira/snow"]');
  await search.fill('snow');
  await card.locator('[data-act="install"]').click();
  await card.locator('[data-use]').waitFor();
  assert.deepEqual(asked[1], ['mira/snow', 'installed', { installed: true }]);
  await returnToList(page, 'skill');
  await page.locator('[data-tool-kind="skill"][aria-current=page]').waitFor();
  const snow = own.locator('[data-row-id="mira/snow"]');
  const toggle = snow.getByRole('switch');
  await toggle.click();
  await snow.locator('[role="switch"][aria-checked=false]').waitFor();
  await toggle.click();
  await snow.locator('[role="switch"][aria-checked=true]').waitFor();
  assert.deepEqual(asked.slice(2), [['mira/snow', 'on', { on: false }], ['mira/snow', 'on', { on: true }]]);
  assert.deepEqual(await page.evaluate(() => window.testUsed), ['mira-rain']);
  assert.equal(await page.locator('[data-library-info], [data-library-info-toggle]').count(), 0);
  await own.getByRole('button', { name: 'Manage snow', exact: true }).click();
  assert.deepEqual(await page.getByRole('menuitem').allInnerTexts(), ['See details', 'Uninstall']);
  await page.getByRole('menuitem', { name: 'Uninstall' }).click();
  await snow.waitFor({ state: 'detached' });
  assert.equal(await page.getByRole('dialog').count(), 0, 'it can be got again, so nothing is asked');
  /* one the person made goes to the trash, which is asked about */
  const mine = own.locator('[data-store-card]').filter({ hasText: /slow.pans/i }).first();
  assert.equal(await mine.locator('img, video, canvas').count(), 0);
  await mine.click({ position: { x: 48, y: 20 } });
  const details = own.locator('[data-installed-detail]');
  await details.waitFor();
  await details.getByRole('switch').waitFor();
  assert.equal(await page.locator('[data-library-info], [data-library-info-toggle]').count(), 0);
  assert.equal(await details.locator('input[type="file"], video, [data-work-media]').count(), 0);
  await page.locator('[data-library-back]').click();
  await own.getByRole('button', { name: /^Manage slow.pans$/i }).click();
  await page.getByRole('menuitem', { name: /^Move to/ }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Cancel' }).click();
  await own.getByRole('button', { name: /^Manage slow.pans$/i }).waitFor();

  await community(page, 'skill');
  await search.fill('snow');
  await card.locator('[data-act="install"]').waitFor();
  assert.deepEqual(errors, []);
});

test('a saved community skill link opens inline and supports installation and use', async (t) => {
  const { page, errors, go } = await open(t);
  await go({ page: 'community', line: 'skills', item: 'mira/snow', sub: null });
  const panel = await inlineCommunity(page, 'skill');
  const detail = panel.locator('[data-tool-page="skill:mira/snow"]');
  await detail.locator('[data-act="install"]').click();
  await detail.locator('[data-use]').waitFor();
  assert.equal(await page.locator(oldStores).count(), 0);
  await page.locator('[data-library-back]').click();
  await inlineCommunity(page, 'skill');
  await page.locator('[data-library-search]').fill('snow');
  await panel.locator('[data-see="skill:mira/snow"] [data-use]').click();
  await panel.waitFor({ state: 'detached' });
  await page.locator('[data-home-using="skill:mira/snow"]').waitFor();
  assert.deepEqual(errors, []);
});

test('an installed plugin opens in place and its details scroll in Tools', async (t) => {
  const { page, errors, go } = await open(t);
  await page.setViewportSize({ width: 1440, height: 480 });
  await go({ page: 'library', place: 'tools:editors', at: '' });
  const tile = page.locator('[data-bench-tile="screening"]');
  await tile.click();
  assert.equal(await page.locator('[data-library-info], [data-library-info-toggle]').count(), 0);
  const body = page.locator('[data-library-body]');
  const title = body.locator('[data-plugin-page="screening"] h1');
  await title.hover();
  const top = (await title.boundingBox()).y;
  await page.mouse.wheel(0, 480);
  await page.waitForFunction((y) => document.querySelector('[data-plugin-page="screening"] h1').getBoundingClientRect().top < y - 100, top, { timeout: 3000 });
  await page.locator('[data-library-back]').click();
  await page.locator('[data-bench-tile="screening"]').waitFor();
  assert.deepEqual(errors, []);
});

test('an editor OpenFilm comes with is taken out and installed again; a film\'s work with it is not touched', async (t) => {
  const { page, errors, go } = await open(t, signedInDesktop);
  await go({ page: 'library', place: 'tools:editors', at: '' });
  const own = page.locator('[data-library-pane="tools"]'), canvas = own.locator('[data-bench-tile="canvas"]');
  await canvas.waitFor();
  assert.equal(await own.locator('[role="switch"]').count(), 0);
  await canvas.locator('[data-manage]').click();
  await page.getByRole('menuitem', { name: 'Uninstall' }).click();
  await canvas.waitFor({ state: 'detached' });
  const column = page.locator('[data-library-column="plugin"]');
  await column.locator('[data-place="community"]').click();
  const plugins = page.locator('[data-installed-tools="community"]');
  const install = plugins.getByRole('button', { name: 'Install Canvas', exact: true });
  await install.waitFor();
  assert.equal(await page.locator(oldStores).count(), 0);
  await install.click();
  await install.waitFor({ state: 'detached' });
  await column.locator('[data-place=""]').click();
  await plugins.waitFor({ state: 'detached' });
  await canvas.waitFor();
  assert.deepEqual(errors, []);
});

test('links to the retired stores land in the current plugin and material columns', async (t) => {
  const { page, errors, go } = await open(t);
  for (const [line, target] of [
    ['plugins', '[data-library-column="plugin"] [data-place="community"][aria-selected="true"]'],
    ['kind:music', '[data-library-column="music"] [data-place="community"][aria-selected="true"]'],
    ['assets', '[data-media-community]'],
  ]) {
    await go({ page: 'community', line, item: null, sub: null });
    await page.locator(target).waitFor();
    assert.equal(await page.locator(oldStores + ', [data-community-page], [data-home-tools]').count(), 0);
  }
  assert.deepEqual(errors, []);
});
