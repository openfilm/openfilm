/**
 * Screening is the project's, not a conversation's: a new conversation begun, or another shown, leaves it as it is, playing
 * on. Its strip is as wide as its place whatever the film's shape. Full screen is the film alone, as any video player's:
 * nothing of the strip, the cover or the marks, a bar that comes and goes over the picture, and a player's keys.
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

test('Screening stays through a new conversation, its strip fills its place, and full screen is a player', { timeout: 120_000 }, async () => {
  const scratch = await mkdtemp(join(tmpdir(), 'of-screening-player-'));
  const names = ['HOME', 'SHARED_HOME', 'LIBRARY', 'SAVED', 'EXPORTS', 'TRASH_DIR', 'OFFICIAL_SKILLS'];
  const saved = new Map(names.map((name) => [`OPENFILM_${name}`, process.env[`OPENFILM_${name}`]]));
  for (const name of names) process.env[`OPENFILM_${name}`] = join(scratch, name.toLowerCase());
  let studio, browser;
  try {
    const root = join(process.env.OPENFILM_LIBRARY, 'Film');
    await mkdir(root, { recursive: true });
    await writeFile(join(root, 'one.html'), '<!doctype html><meta charset="utf-8"><style>html,body{margin:0;width:100%;height:100%;background:#0b6}</style><p>One</p><script>window.film={duration:60,frame(){}}</script>');
    /* taller than wide: its picture is a narrow one in the middle of the place */
    await writeFile(join(root, 'film.html'), filmHtml({ stage: { w: 720, h: 1280 }, tracks: [{ clips: [{ id: 'one', src: 'one.html', time: [0, 60] }] }] }));
    const project = await openProject(root);
    studio = await startStudio({ port: 0, openBrowser: () => {}, editorDir: process.env.OPENFILM_TEST_EDITOR_DIR });
    browser = await chromium.launch({ headless: true, args: ['--use-angle=swiftshader', '--autoplay-policy=no-user-gesture-required'] });
    const page = await browser.newPage({ viewport: { width: 1600, height: 1000 }, locale: 'en-US', reducedMotion: 'reduce' });
    page.setDefaultTimeout(Number(process.env.OPENFILM_BROWSER_TIMEOUT_MS) || 15_000);
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await page.route('**/api/library', (route) => route.fulfill({ json: { items: [], groups: {} } }));
    await page.addInitScript(({ id }) => {
      if (window.top !== window) return;
      localStorage.setItem('openfilm.mode', 'chat');
      const state = { bounds: null, open: true, preferredWidth: 420, side: 'left', libraryDock: 'left', assetsTop: 0, assets: { open: false, bottom: 120 } };
      const listeners = new Set(), told = new Set();
      const width = () => (!state.open ? 0 : state.bounds ? state.bounds.width : state.preferredWidth);
      const tell = () => { for (const listener of listeners) listener({ ...state, width: width() }); };
      let conversations = { projectId: id, current: 'c1', sessions: [] };
      window.testConversation = (current) => { conversations = { projectId: id, current, sessions: [] }; for (const listener of [...told]) listener(); };
      window.openfilmHost = { version: 1, name: 'Test',
        panel: { label: 'Chat', get open() { return state.open; }, get width() { return width(); }, get preferredWidth() { return state.preferredWidth; }, get side() { return state.side; },
          get libraryDock() { return state.libraryDock; }, get assets() { return state.assets; }, get assetsTop() { return state.assetsTop; },
          setOpen: (open) => { state.open = open; tell(); }, setAssetsOpen: (open) => { state.assets = { ...state.assets, open }; tell(); }, setBounds: (bounds) => { state.bounds = bounds; tell(); },
          setAssetsTop: (height) => { state.assetsTop = height; tell(); }, setWidth: (next) => { state.preferredWidth = next; tell(); }, setPlacement: (next) => { Object.assign(state, next); tell(); },
          onChange: (listener) => { listeners.add(listener); return () => listeners.delete(listener); } },
        conversations: { get: () => conversations, subscribe: (listener) => { told.add(listener); return () => told.delete(listener); }, onChanged: () => () => {}, list: async () => conversations, open: async () => {}, setTitleSlot: () => {}, setManagerSlot: () => {} },
      };
    }, { id: project.id });

    await page.goto(`${studio.origin}/projects/${project.id}?key=${studio.key}`);
    const controls = page.locator('[data-screening-controls]');
    await page.waitForFunction(() => /\/ 1:00/.test(document.querySelector('[data-screening-controls]')?.innerText ?? ''));
    await page.locator('[data-strip-picture=""]').first().waitFor();
    /* the picture is loaded once more when the size it is shown at is known: only after that is it the one that has to stay */
    await page.waitForFunction(() => { const all = document.querySelectorAll('[data-screening] iframe'); return all.length === 1 && all[0].src.includes('film-dpr='); });
    /* what is on the page now is told apart from anything put there later; how often it was not all there, looked at each frame */
    await page.evaluate(() => {
      const room = document.querySelector('[data-screening]'), frame = room.querySelector('iframe');
      window.__changed = [];
      const look = () => {
        if (!room.isConnected) window.__changed.push('the room');
        if (!frame.isConnected) window.__changed.push('the picture');
        if (!room.querySelector('iframe')) window.__changed.push('no picture');
        if (!document.querySelector('[data-strip-picture=""]')) window.__changed.push('the strip');
        requestAnimationFrame(look);
      };
      look();
      window.__tag = document.querySelector('[plugin="screening"]');
    });
    const changed = () => page.evaluate(() => [...new Set(window.__changed)]);
    const seconds = async () => { const [m, s] = /(\d+):(\d+)/.exec(await controls.innerText()).slice(1); return Number(m) * 60 + Number(s); };

    /* ── a new conversation: nothing of it changes, and it plays on ── */
    await controls.getByRole('button', { name: 'Play', exact: true }).click();
    await controls.getByRole('button', { name: 'Pause' }).waitFor();
    for (const id of ['c2', 'c1', 'c3']) {
      await page.evaluate((to) => window.testConversation(to), id);
      await page.waitForFunction((to) => window.__tag.getAttribute('conversation') === to, id);
      await page.waitForTimeout(150);
    }
    assert.deepEqual(await changed(), [], 'made again for another conversation');
    const played = await seconds();
    await page.waitForFunction((was) => { const [, m, s] = /(\d+):(\d+)/.exec(document.querySelector('[data-screening-controls]').innerText); return Number(m) * 60 + Number(s) > was; }, played);

    /* ── the strip as wide as its place, not as the picture ── */
    const box = (selector) => page.locator(selector).first().boundingBox();
    const strip = page.locator('[data-screening] [role=slider][aria-label=film]');
    const room = await box('[data-screening]'), picture = await box('[data-film-picture]'), line = await strip.boundingBox(), tile = await box('[data-screening] [data-cover-tile]');
    assert.ok(picture.width < room.width / 2, 'a tall film');
    assert.ok(Math.abs(tile.x - room.x - 24) < 1 && Math.abs(room.x + room.width - line.x - line.width - 24) < 1, JSON.stringify({ room, tile, line }));

    /* ── full screen: the film alone ── */
    await controls.getByRole('button', { name: 'Pause' }).click();
    await page.mouse.move(line.x + line.width / 2, line.y + line.height / 2);
    await page.keyboard.press('0');
    await page.keyboard.press('+');
    await page.waitForTimeout(100);
    const pictures = () => page.locator('[data-strip-picture]').evaluateAll((all) => all.map((one) => one.style.left));
    const closer = await pictures();
    await page.keyboard.press('f');
    const bar = page.locator('[data-screening] [data-vp-controls]');
    await bar.waitFor();
    assert.equal(await page.evaluate(() => document.fullscreenElement === document.querySelector('[data-screening]')), true);
    assert.equal(await strip.isVisible() || await controls.isVisible() || await page.locator('[data-screening] [data-cover-tile]').isVisible(), false, 'the strip is there in full screen');
    const screen = await box('[data-screening]');
    await page.waitForFunction((tall) => document.querySelector('[data-film-picture]').getBoundingClientRect().height === tall, screen.height);
    const over = await bar.boundingBox();
    assert.ok(Math.abs(over.y + over.height - screen.y - screen.height) < 1 && over.width === screen.width, 'the bar lies over the foot of the picture');

    /* a drag circles nothing; a press plays, wherever it is, and pauses again; two go back to the window */
    const playing = () => bar.getByRole('button', { name: 'Pause' }).count().then(Boolean);
    const middle = { x: screen.x + screen.width / 2, y: screen.y + screen.height / 2 };
    await page.keyboard.press('m');
    await bar.getByRole('button', { name: /unmute/i }).waitFor();
    assert.equal(await page.locator('[data-film-box]').count(), 0);
    await page.mouse.click(screen.x + 40, middle.y);
    await bar.getByRole('button', { name: 'Pause' }).waitFor();
    /* → goes on, and plays on */
    const now = () => bar.innerText().then((said) => { const [, m, s] = /(\d+):(\d+)/.exec(said); return Number(m) * 60 + Number(s); });
    const was = await now();
    await page.keyboard.press('ArrowRight');
    assert.ok(await now() >= was + 4, 'five seconds on');
    assert.equal(await playing(), true);
    /* left alone the bar goes, and the pointer with it; moved, both are back */
    await page.waitForFunction(() => document.querySelector('[data-vp-controls]').style.opacity === '0' && document.querySelector('[data-screening]').style.cursor === 'none');
    await page.mouse.move(middle.x, middle.y);
    await page.waitForFunction(() => document.querySelector('[data-vp-controls]').style.opacity === '1' && document.querySelector('[data-screening]').style.cursor === '');
    /* drawn along its bar, a film that played plays on from there */
    const seek = await bar.evaluate((el) => { const r = el.firstElementChild.getBoundingClientRect(); return { x: r.x, y: r.y + r.height / 2, width: r.width }; });
    await page.mouse.move(seek.x + seek.width * 0.4, seek.y);
    await page.mouse.down();
    await page.mouse.move(seek.x + seek.width * 0.5, seek.y, { steps: 3 });
    await page.mouse.up();
    await bar.getByRole('button', { name: 'Pause' }).waitFor();
    assert.ok(Math.abs(await now() - 30) <= 3, `at ${await now()} s`);
    await page.keyboard.press('Space');
    await bar.getByRole('button', { name: 'Play', exact: true }).waitFor();
    await page.mouse.move(middle.x - 100, middle.y - 100);
    await page.mouse.down();
    await page.mouse.move(middle.x + 100, middle.y + 100, { steps: 4 });
    await page.mouse.up();
    assert.equal(await page.locator('[data-film-box]').count(), 0, 'a box was drawn in full screen');
    if (await playing()) await page.keyboard.press('Space');
    await page.mouse.dblclick(middle.x, middle.y);
    await bar.waitFor({ state: 'detached' });
    await controls.waitFor();
    assert.equal(await page.evaluate(() => document.fullscreenElement), null);
    assert.deepEqual(await pictures(), closer, 'the strip is as close as it was');
    /* a larger picture is drawn behind the one shown, and takes its place whole: never none */
    assert.deepEqual((await changed()).filter((what) => what !== 'the picture'), [], 'made again for full screen');
    assert.deepEqual(errors, []);
  } finally {
    await browser?.close();
    await studio?.close?.();
    for (const [key, value] of saved) { if (value === undefined) delete process.env[key]; else process.env[key] = value; }
    await rm(scratch, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
});
