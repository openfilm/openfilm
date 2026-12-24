/* The app shown round (studio/ui components/first): what someone new is asked as it opens for the first time, and the
   first steps that stand in the sidebar after it, ticked by doing them. In a browser, with what the app would give the
   page made up: no agent is started, nothing is signed in to. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdir, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright-core';
import { filmHtml } from '../../plugins/film/lib/film-doc.mjs';
import { openProject } from '../../packages/openfilm/studio/server/projects.mjs';
import { startStudio } from '../../packages/openfilm/studio/server/server.mjs';

const skip = spawnSync('ffmpeg', ['-version']).status === 0 ? false : 'no ffmpeg';
const DIRS = ['HOME', 'SHARED_HOME', 'LIBRARY', 'SAVED', 'EXPORTS', 'TRASH_DIR', 'LIBRARY_CACHE'];
const PATIENCE = Number(process.env.OPENFILM_BROWSER_TIMEOUT_MS) || 15_000;

async function until(is, what) {
  const end = Date.now() + PATIENCE;
  do {
    if (await Promise.resolve(is()).catch(() => false)) return;
    await new Promise((done) => setTimeout(done, 60));
  } while (Date.now() < end);
  assert.fail(`not so: ${what}`);
}

/** A project with nothing in it, open in the app: for the first time, or by someone who used it before (`used`). */
async function withApp({ used = false }, run) {
  const scratch = await mkdtemp(join(tmpdir(), 'of-first-time-'));
  const at = (...path) => join(scratch, ...path);
  const kept = new Map(DIRS.map((name) => [`OPENFILM_${name}`, process.env[`OPENFILM_${name}`]]));
  for (const name of DIRS) process.env[`OPENFILM_${name}`] = at(name.toLowerCase());
  let studio, browser;
  try {
    const root = at('library/First film');
    await mkdir(join(root, 'assets'), { recursive: true });
    execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=size=640x360', '-frames:v', '1', '-update', '1', join(root, 'assets/one.jpg')]);
    const project = await openProject(root);
    studio = await startStudio({ port: 0, openBrowser: () => {}, editorDir: process.env.OPENFILM_TEST_EDITOR_DIR });
    browser = await chromium.launch({ headless: true, args: ['--use-angle=swiftshader', '--ignore-connections-limit=127.0.0.1'] });
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 }, locale: 'en-US', reducedMotion: 'reduce' });
    page.setDefaultTimeout(PATIENCE);
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await page.addInitScript(({ used }) => {
      if (window.top !== window) return;
      Object.defineProperty(navigator, 'platform', { get: () => 'MacIntel' });
      if (!sessionStorage.getItem('begun')) {
        sessionStorage.setItem('begun', '1');
        localStorage.setItem('openfilm.language', 'en');
        localStorage.setItem('openfilm.project-sidebar.docked', '1');
        if (used) localStorage.setItem('openfilm.plugins', '{}');
      }
      const none = { current: null, sessions: [] };
      const heard = new Set();
      window.agents = [{ id: 'codex', name: 'Codex', shown: true, status: 'sign-in' }, { id: 'claude', name: 'Claude Code', shown: true, status: 'ready' }, { id: 'cursor', name: 'Cursor', shown: true, status: 'missing' }, { id: 'byok', name: 'BYOK', shown: true, status: 'key', byok: { models: [] } }];
      window.agentIs = (id, status) => { window.agents = window.agents.map((one) => (one.id === id ? { ...one, status } : one)); for (const fn of heard) fn(window.agents); };
      window.worksWith = [];
      window.signIns = [];
      window.openfilmHost = {
        version: 1, name: 'Test', manyConnections: true, ask: () => {}, folders: { pick: async () => null, pathOf: () => '' },
        firstTime: { agent: () => window.worksWith.at(-1) ?? 'openfilm', pick: (id) => window.worksWith.push(id) },
        agents: {
          list: async () => window.agents, onChange: (fn) => { heard.add(fn); return () => heard.delete(fn); },
          connect: async (id) => { window.signIns.push(id); window.agentIs(id, 'waiting'); return { ok: true }; },
          cancelSignIn: async (id) => { window.signIns.push(`not ${id}`); window.agentIs(id, 'sign-in'); },
        },
        conversations: { get: () => null, subscribe: () => () => {}, list: async () => none, listMany: async (ids) => Object.fromEntries(ids.map((id) => [id, none])), open: async () => {}, setTitleSlot: () => {}, newChat: () => {} },
        tabs: { list: async () => ({ self: null, tabs: [] }), onChange: () => () => {}, onPick: () => () => {}, report: () => {}, open: () => {}, openRequest: () => {}, show: () => {}, close: () => {} },
      };
    }, { used });
    await page.goto(`${studio.origin}/projects/${project.id}?key=${studio.key}`);
    await page.locator('[data-navigation-page="library"]').waitFor();
    const step = (name) => page.locator(`[data-first="${name}"]`).waitFor();
    const line = (deed) => page.locator(`[data-first-do="${deed}"]`);
    await run({ page, root, at, project, step, line, scene: page.locator('[data-first]'), list: page.locator('[data-first-list]') });
    assert.deepEqual(errors, []);
  } finally {
    await browser?.close();
    await studio?.close();
    for (const [name, value] of kept) { if (value === undefined) delete process.env[name]; else process.env[name] = value; }
    await rm(scratch, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
}

test('someone new is shown round with Return alone: what is picked is so at once, nothing under it can be reached, and it is shown once', { skip, timeout: 120_000 }, async () => {
  await withApp({}, async ({ page, step, scene, list }) => {
    await step('welcome');
    assert.equal(await page.evaluate(() => document.activeElement?.hasAttribute('data-first-go')), true, 'Return goes on');
    assert.equal(await page.evaluate(() => document.getElementById('root').inert), true, 'the app under it is out of reach');
    assert.match(await page.locator('[data-first] a').first().getAttribute('href'), /^https:\/\/openfilm\.dev\/terms\/$/);
    await page.keyboard.press('Enter');
    await step('way');
    assert.equal(await page.locator('[data-first-way="chat"]').getAttribute('aria-checked'), 'true', 'Chat, until one says otherwise');
    await page.keyboard.press('ArrowRight');
    assert.equal(await page.locator('[data-first-way="studio"]').getAttribute('aria-checked'), 'true');
    assert.equal(await page.evaluate(() => localStorage.getItem('openfilm.mode')), 'studio');
    await page.locator('[data-first-look="light"]').click();
    await until(() => page.evaluate(() => document.documentElement.dataset.theme === 'light'), 'it is light at once');
    await page.locator('[data-first-go]').focus();
    await page.keyboard.press('Enter');
    await step('agent');
    /* found here and ready: that one; what is not on this computer is not offered */
    assert.equal(await page.locator('[data-first-agent="claude"]').getAttribute('aria-checked'), 'true');
    assert.deepEqual(await page.locator('[data-first-agent]').evaluateAll((all) => all.map((one) => one.dataset.firstAgent)), ['openfilm', 'codex', 'claude', 'byok']);
    await page.keyboard.press('Enter');
    await step('media');
    assert.deepEqual(await page.evaluate(() => window.worksWith), ['claude']);
    /* back, and on again */
    await page.locator('[data-first-back]').click();
    await step('agent');
    await page.keyboard.press('Enter');
    await step('media');
    await page.keyboard.press('Enter');
    await scene.waitFor({ state: 'detached' });
    assert.equal(await page.evaluate(() => document.getElementById('root').inert), false);
    assert.equal(await list.locator('[data-first-do]').count(), 4);
    await page.reload();
    await list.waitFor();
    assert.equal(await scene.count(), 0, 'shown once');
  });
});

test('an agent that needs a sign-in is waited for and goes on by itself; stopped or refused, one can pick again', { skip, timeout: 120_000 }, async () => {
  await withApp({}, async ({ page, step, scene }) => {
    await step('welcome');
    await page.keyboard.press('Enter');
    await step('way');
    await page.keyboard.press('Enter');
    await step('agent');
    await page.locator('[data-first-agent="codex"]').click();
    await page.locator('[data-first-go]').click();
    await page.locator('[data-first-stop]').click();
    await page.locator('[data-first-later]').waitFor();
    assert.deepEqual(await page.evaluate(() => window.signIns), ['codex', 'not codex']);
    /* over without a sign-in: said */
    await page.locator('[data-first-go]').click();
    await page.locator('[data-first-stop]').waitFor();
    await page.evaluate(() => window.agentIs('codex', 'sign-in'));
    await page.locator('[data-first] [role="alert"]').waitFor();
    /* and with one: on by itself, with the one signed in to */
    await page.locator('[data-first-go]').click();
    await page.locator('[data-first-stop]').waitFor();
    await page.evaluate(() => window.agentIs('codex', 'ready'));
    await step('media');
    assert.deepEqual(await page.evaluate(() => window.worksWith), ['codex']);
    await page.keyboard.press('Escape');
    await scene.waitFor({ state: 'detached' });
  });
});

test('the sample photos are there in a folder of their own; each first step is ticked by doing it, and points at where it is done', { skip, timeout: 120_000 }, async () => {
  await withApp({}, async ({ page, root, at, step, scene, list, line }) => {
    await step('welcome');
    for (const next of ['way', 'agent', 'media']) { await page.keyboard.press('Enter'); await step(next); }
    await page.locator('[data-first-from="samples"]').click();
    await scene.waitFor({ state: 'detached' });
    await page.locator('[data-library-body] [data-thing]').nth(11).waitFor();
    assert.equal((await readdir(at('saved/Sample photos'))).filter((name) => name.endsWith('.jpg')).length, 12);
    await page.locator('[data-first-do="put"][data-done]').waitFor();
    /* no film yet: what is to come first is pointed at, and a press anywhere takes the words away */
    await line('save').click();
    const tip = page.locator('[data-first-tip]');
    await page.locator('[data-first-tip="before"]').waitFor();
    await page.locator('[data-library-head], [data-library-body]').first().click({ position: { x: 40, y: 4 } });
    await tip.waitFor({ state: 'detached' });
    /* a film with something in it, however that came about */
    await writeFile(join(root, 'film.html'), filmHtml({ stage: { w: 1280, h: 720 }, tracks: [{ clips: [{ id: 'one', src: 'assets/one.jpg', at: 0, time: [0, 3] }] }] }));
    await page.locator('[data-first-do="make"][data-done]').waitFor();
    await line('save').click();
    await page.locator('[data-first-tip="save"]').waitFor();
    await page.keyboard.press('Escape');
    await tip.waitFor({ state: 'detached' });
    /* folded, and put away for good */
    await page.locator('[data-first-fold]').click();
    await page.locator('[data-first-list][data-shut]').waitFor();
    await page.locator('[data-first-fold]').hover();
    await page.locator('[data-first-away]').click();
    await list.waitFor({ state: 'detached' });
  });
});

test('whoever used the app before is not shown round, unless they ask', { skip, timeout: 120_000 }, async () => {
  await withApp({ used: true }, async ({ page, step, scene, list }) => {
    await page.waitForTimeout(400);
    assert.equal(await scene.count() + await list.count(), 0);
    await page.locator('[data-sidebar-account]').click();
    await page.locator('[data-account-row="first"]').click();
    await step('welcome');
    await page.keyboard.press('Escape');
    await scene.waitFor({ state: 'detached' });
    await list.waitFor();
  });
});
