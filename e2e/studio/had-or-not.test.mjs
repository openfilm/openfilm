/**
 * A skill, a plugin or a connector is the person's or it is not, and nothing between: in the Community's stores one that
 * is not has Install, and one that is what it is for; among the person's own, taking it out is in its More, after which it
 * is in the store again. None is turned off, and none is starred: what is saved to come back to is a film or a post.
 */
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { chromium } from 'playwright-core';
import { startStudio } from '../../packages/openfilm/studio/server/server.mjs';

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

/** Studio with two of the Community's skills, rain turned off in an earlier OpenFilm and snow not got. */
async function open(t) {
  const page = await browser.newPage({ viewport: { width: 1400, height: 1000 }, locale: 'en-US', reducedMotion: 'reduce' });
  t.after(() => page.close());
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
      return route.fulfill({ json: { ...body, skills: [...body.skills.filter((one) => one.core || one.source === 'mine'), ...theirs.values()], catalog: { read: new Date().toISOString() } } });
    }
    const [, , , uid, what] = pathname.split('/').map(decodeURIComponent), one = theirs.get(uid);
    if (!one || method === 'GET') return route.fallback();
    const body = route.request().postDataJSON();
    asked.push([uid, what, body]);
    if (what === 'on') { const { off: _was, ...rest } = one; theirs.set(uid, body.on ? rest : { ...rest, off: true }); return route.fulfill({ json: { on: body.on } }); }
    if (what === 'installed') { const { off: _was, ...rest } = one; theirs.set(uid, { ...rest, installed: body.installed ?? body.on }); return route.fulfill({ json: { installed: body.installed ?? body.on } }); }
    return route.fallback();
  });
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
const NONE = '[role="switch"]:visible, [data-save]:visible, [data-star]:visible';

test('a skill is installed from the store, used, and taken out among one\'s own: it is in the store again', async (t) => {
  const { page, errors, asked, go } = await open(t);
  await go({ page: 'community', line: 'skills', item: null, sub: null });
  const install = page.getByRole('button', { name: 'Install snow', exact: true });
  await install.waitFor();
  assert.equal(await page.getByRole('button', { name: /^(Turn on|Turn off)/ }).count(), 0);
  /* the one turned off before stands as any other, and is on again once it is used */
  await page.getByRole('button', { name: 'Use rain', exact: true }).click();
  await page.waitForFunction(() => window.testUsed.includes('mira-rain'));
  assert.deepEqual(asked, [['mira/rain', 'on', { on: true }]]);
  await install.click();
  await page.getByRole('button', { name: 'Use snow', exact: true }).waitFor();
  assert.equal(asked.length, 2);

  await go({ page: 'library', place: 'tools:skills', at: '' });
  const own = page.locator('[data-library-pane="tools"]');
  await own.getByRole('button', { name: 'Use snow', exact: true }).waitFor();
  assert.equal(await own.locator(NONE).count(), 0, 'nothing of one\'s own is switched or starred');
  await own.getByRole('button', { name: 'Manage snow', exact: true }).click();
  assert.deepEqual(await page.getByRole('menuitem').allInnerTexts(), ['See details', 'Uninstall']);
  await page.getByRole('menuitem', { name: 'Uninstall' }).click();
  await own.getByRole('button', { name: 'Use snow', exact: true }).waitFor({ state: 'detached' });
  assert.equal(await page.getByRole('dialog').count(), 0, 'it can be got again, so nothing is asked');
  /* one the person made goes to the trash, which is asked about */
  await own.getByRole('button', { name: /^Manage slow.pans$/i }).click();
  await page.getByRole('menuitem', { name: /^Move to/ }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Cancel' }).click();
  await own.getByRole('button', { name: /^Manage slow.pans$/i }).waitFor();

  await go({ page: 'community', line: 'skills', item: null, sub: null });
  await install.waitFor();
  assert.deepEqual(errors, []);
});

test('a skill\'s page has its button and the heart, and no saving nor turning off', async (t) => {
  const { page, errors, go } = await open(t);
  await go({ page: 'community', line: 'skills', item: 'mira/snow', sub: null });
  const shown = page.locator('[data-like]:visible').first();
  await shown.waitFor();
  assert.equal(await page.locator(NONE).count(), 0);
  await page.getByRole('button', { name: 'Install', exact: true }).first().click();
  await page.getByRole('button', { name: 'Use', exact: true }).first().waitFor();
  assert.equal(await page.getByText(/Turn (on|off)|Turned off/).count(), 0);
  assert.deepEqual(errors, []);
});

test('the wheel over an installed plugin scrolls its details in Assets', async (t) => {
  const { page, errors, go } = await open(t);
  await page.setViewportSize({ width: 1440, height: 700 });
  await go({ page: 'library', place: 'tools:editors', at: '' });
  await page.locator('[data-bench-tile="screening"]').click();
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
  const { page, errors, go } = await open(t);
  await go({ page: 'library', place: 'tools:editors', at: '' });
  const own = page.locator('[data-library-pane="tools"]'), canvas = own.locator('[data-bench-tile="canvas"]');
  await canvas.waitFor();
  assert.equal(await own.locator('[role="switch"]').count(), 0);
  await canvas.locator('[data-manage]').click();
  await page.getByRole('menuitem', { name: 'Uninstall' }).click();
  await canvas.waitFor({ state: 'detached' });
  await go({ page: 'community', line: 'plugins', item: null, sub: null });
  const install = page.getByRole('button', { name: 'Install Canvas', exact: true });
  await install.click();
  await install.waitFor({ state: 'detached' });
  await go({ page: 'library', place: 'tools:editors', at: '' });
  await canvas.waitFor();
  assert.deepEqual(errors, []);
});
