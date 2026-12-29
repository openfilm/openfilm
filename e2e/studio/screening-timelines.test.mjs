/**
 * A project of several timelines in Chat: one of them alone is on the page, and the switch in Screening's row of controls
 * goes to another and back, from an empty one too. The page in front alone has the keys and the top bar's buttons, and
 * how fast the film plays is the person's, whichever is shown. A project of one timeline has no switch.
 */
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { chromium } from 'playwright-core';
import { filmHtml } from '../../plugins/film/lib/film-doc.mjs';
import { openProject } from '../../packages/openfilm/studio/server/projects.mjs';
import { startStudio } from '../../packages/openfilm/studio/server/server.mjs';

test('Screening shows one timeline at a time, and its switch goes to another', { timeout: 120_000 }, async () => {
  const scratch = await mkdtemp(join(tmpdir(), 'of-screening-timelines-'));
  const names = ['HOME', 'SHARED_HOME', 'LIBRARY', 'SAVED', 'EXPORTS', 'TRASH_DIR', 'OFFICIAL_SKILLS'];
  const saved = new Map(names.map((name) => [`OPENFILM_${name}`, process.env[`OPENFILM_${name}`]]));
  for (const name of names) process.env[`OPENFILM_${name}`] = join(scratch, name.toLowerCase());
  let studio, browser;
  try {
    const film = async (folder, tracks) => {
      await mkdir(folder, { recursive: true });
      await writeFile(join(folder, 'one.html'), '<!doctype html><meta charset="utf-8"><style>html,body{margin:0;width:100%;height:100%;background:#0b6}</style><p>One</p><script>window.film={duration:60,frame(){}}</script>');
      await writeFile(join(folder, 'film.html'), filmHtml({ stage: { w: 1280, h: 720 }, tracks }));
    };
    const clips = (seconds) => [{ clips: [{ id: 'one', src: 'one.html', time: [0, seconds] }] }];
    const root = join(process.env.OPENFILM_LIBRARY, 'Film'), alone = join(process.env.OPENFILM_LIBRARY, 'Alone');
    await film(root, clips(60));
    await film(join(root, 'timelines', 'Teaser'), clips(15));
    await film(join(root, 'timelines', 'Vertical'), []);
    await film(alone, clips(60));
    const project = await openProject(root), other = await openProject(alone);
    studio = await startStudio({ port: 0, openBrowser: () => {}, editorDir: process.env.OPENFILM_TEST_EDITOR_DIR });
    browser = await chromium.launch({ headless: true, args: ['--use-angle=swiftshader', '--autoplay-policy=no-user-gesture-required'] });
    const page = await browser.newPage({ viewport: { width: 1600, height: 1000 }, locale: 'en-US', reducedMotion: 'reduce' });
    page.setDefaultTimeout(Number(process.env.OPENFILM_BROWSER_TIMEOUT_MS) || 15_000);
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await page.route('**/api/library', (route) => route.fulfill({ json: { items: [], groups: {} } }));
    await page.addInitScript(() => {
      if (window.top !== window) return;
      localStorage.setItem('openfilm.mode', 'chat');
      const state = { bounds: null, open: true, preferredWidth: 420, side: 'left', libraryDock: 'left', assetsTop: 0, assets: { open: false, bottom: 120 } };
      const listeners = new Set(), told = new Set();
      const width = () => (!state.open ? 0 : state.bounds ? state.bounds.width : state.preferredWidth);
      const tell = () => { for (const listener of listeners) listener({ ...state, width: width() }); };
      const conversations = { projectId: location.pathname.split('/')[2], current: 'c1', sessions: [] };
      window.openfilmHost = { version: 1, name: 'Test',
        panel: { label: 'Chat', get open() { return state.open; }, get width() { return width(); }, get preferredWidth() { return state.preferredWidth; }, get side() { return state.side; },
          get libraryDock() { return state.libraryDock; }, get assets() { return state.assets; }, get assetsTop() { return state.assetsTop; },
          setOpen: (open) => { state.open = open; tell(); }, setAssetsOpen: (open) => { state.assets = { ...state.assets, open }; tell(); }, setBounds: (bounds) => { state.bounds = bounds; tell(); },
          setAssetsTop: (height) => { state.assetsTop = height; tell(); }, setWidth: (next) => { state.preferredWidth = next; tell(); }, setPlacement: (next) => { Object.assign(state, next); tell(); },
          onChange: (listener) => { listeners.add(listener); return () => listeners.delete(listener); } },
        conversations: { get: () => conversations, subscribe: (listener) => { told.add(listener); return () => told.delete(listener); }, onChanged: () => () => {}, list: async () => conversations, open: async () => {}, setTitleSlot: () => {}, setManagerSlot: () => {} },
      };
    });
    const open = (id) => page.goto(`${studio.origin}/projects/${id}?key=${studio.key}`);
    const front = page.locator('[data-page-front]');
    const controls = front.locator('[data-screening-controls]');
    const pick = controls.getByRole('button', { name: 'Timelines' });
    const lasts = (length) => page.waitForFunction((said) => document.querySelector('[data-page-front] [data-screening-controls]')?.innerText.includes(`/ ${said}`), length);
    const goTo = async (name) => {
      await pick.click();
      await controls.getByRole('menuitemradio', { name }).click();
      await page.waitForFunction((said) => document.querySelector('[data-page-front] [data-screening-timelines]')?.innerText.trim() === said, name);
    };
    /* one room in the page in front, as high as its place, and no other to be seen */
    const alone1 = async () => {
      const rooms = await page.locator('[data-screening]').evaluateAll((all) => all.map((one) => ({
        front: Boolean(one.closest('[data-page-front]')), place: one.parentElement.closest('[data-block], [data-host-panel]')?.getBoundingClientRect().height ?? null, tall: one.getBoundingClientRect().height,
        siblings: one.parentElement.childElementCount,
      })));
      assert.equal(rooms.filter((one) => one.front).length, 1, JSON.stringify(rooms));
      assert.ok(rooms.every((one) => one.siblings === 1), `two rooms in one place: ${JSON.stringify(rooms)}`);
      assert.ok(rooms.find((one) => one.front).tall > 700, JSON.stringify(rooms));
    };

    await open(project.id);
    await lasts('1:00');
    assert.equal((await pick.innerText()).trim(), 'Timeline 01');
    /* every timeline's page is kept behind the one shown: the place is still one room's */
    await page.waitForFunction(() => document.querySelectorAll('[data-screening]').length === 3, null, { timeout: 45_000 });
    await alone1();

    /* the speed is set, and is the same on another timeline */
    await controls.getByRole('button', { name: 'Playback speed' }).click();
    await controls.getByRole('menuitemradio', { name: '1.5×' }).click();
    await goTo('Teaser');
    await lasts('0:15');
    await alone1();
    assert.match(await controls.innerText(), /1\.5×/);
    const exports = page.locator('[data-film-export]');
    await exports.waitFor();
    assert.equal(await exports.isEnabled(), true);
    /* the edit's window, with the timelines to pick from, the one shown chosen */
    await exports.click();
    const windowOf = page.getByRole('dialog', { name: 'Export' });
    await windowOf.getByText('Teaser').first().click();
    const listed = page.locator('[data-export-timelines]');
    await listed.waitFor();
    assert.match(await listed.innerText(), /Timeline 01[\s\S]*Teaser[\s\S]*Vertical/);
    await page.keyboard.press('Escape');
    if (await windowOf.isVisible()) await page.keyboard.press('Escape');
    await windowOf.waitFor({ state: 'detached' });

    /* Space plays the one in front alone; going to another stops it */
    await page.keyboard.press('Space');
    await controls.getByRole('button', { name: 'Pause' }).waitFor();
    assert.equal(await page.locator('[data-screening-controls] button[aria-label="Pause"]').count(), 1);
    await goTo('Vertical');
    await page.waitForFunction(() => !document.querySelector('[data-screening-controls] button[aria-label="Pause"]'));
    await alone1();
    /* nothing to play there: the switch is still in use */
    await front.getByText('Your film will play here', { exact: false }).first().waitFor().catch(() => {});
    await page.waitForFunction(() => document.querySelector('[data-film-export]')?.disabled === true);

    /* back to the first: its button on the top bar is there again, whichever page was drawn first */
    await goTo('Timeline 01');
    await lasts('1:00');
    await alone1();
    await exports.waitFor();
    assert.equal(await exports.isEnabled(), true);

    /* Esc closes the switch and changes nothing */
    await pick.click();
    assert.deepEqual((await controls.getByRole('menuitemradio').allInnerTexts()).map((one) => one.trim()), ['Timeline 01', 'Teaser', 'Vertical']);
    assert.equal(await controls.getByRole('menuitemradio', { name: 'Timeline 01' }).getAttribute('aria-checked'), 'true');
    await page.keyboard.press('Escape');
    assert.equal(await controls.getByRole('menuitemradio').count(), 0);

    /* one timeline alone: no switch */
    await open(other.id);
    await lasts('1:00');
    assert.equal(await pick.count(), 0);
    assert.deepEqual(errors, []);
  } finally {
    await browser?.close();
    await studio?.close();
    for (const [name, value] of saved) if (value === undefined) delete process.env[name]; else process.env[name] = value;
    await rm(scratch, { recursive: true, force: true, maxRetries: 5 });
  }
});
