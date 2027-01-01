import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright-core';
import { filmHtml } from '@openfilm/film';
import { bringIn } from 'openfilm/kernel/server/files';
import { openProject } from 'openfilm/kernel/server/projects';
import { startStudio } from 'openfilm/server';

/** Reference in chat's shortcut as the menu shows it on this computer */
const REFER_KEYS = process.platform === 'darwin' ? '⌘L' : 'Ctrl+L';

const hasFfmpeg = (() => { try { execFileSync('ffmpeg', ['-version'], { stdio: 'ignore' }); return true; } catch { return false; } })();

test('a click only selects; a right click gives the whole menu, Reference first, the same in Layers and on the picture', { timeout: 90_000, skip: !hasFfmpeg && 'no ffmpeg' }, async () => {
  const scratch = await mkdtemp(join(tmpdir(), 'of-context-menus-'));
  const names = ['HOME', 'SHARED_HOME', 'LIBRARY', 'SAVED', 'EXPORTS'];
  const saved = new Map(names.map((name) => [`OPENFILM_${name}`, process.env[`OPENFILM_${name}`]]));
  for (const name of names) process.env[`OPENFILM_${name}`] = join(scratch, name.toLowerCase());
  let studio, browser;
  try {
    const root = join(process.env.OPENFILM_LIBRARY, 'Menus');
    await mkdir(join(root, 'assets'), { recursive: true });
    const photo = 'assets/Scenes/照片 1.svg';
    const svg = (color) => `<svg xmlns="http://www.w3.org/2000/svg" width="80" height="50"><rect width="80" height="50" fill="${color}"/></svg>`;
    await writeFile(join(root, 'assets', '照片 1.svg'), svg('red'));
    const scenes = join(scratch, 'Scenes');
    await mkdir(scenes);
    await writeFile(join(scenes, '照片 1.svg'), svg('blue'));
    await bringIn(root, 'assets', [scenes], 'link');
    /* A background outside assets/, beyond the first batch of tiles. */
    await mkdir(join(root, 'photos'));
    await Promise.all(Array.from({ length: 165 }, (_, i) => writeFile(join(root, 'photos', `${i}.txt`), '')));
    await writeFile(join(root, 'photos', 'wall.svg'), svg('green'));
    execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc=size=320x180:rate=25:duration=4', '-f', 'lavfi', '-i', 'sine=frequency=220:duration=4', '-shortest', '-pix_fmt', 'yuv420p', join(root, 'assets', 'clip.mp4')]);
    await writeFile(join(root, 'card.html'), `<!doctype html><body style="margin:0">
  <h1 id="title" style="position:absolute;left:20px;top:15px;margin:0;font:700 24px sans-serif;color:#fff">Every parcel</h1>
  <p id="sub" style="position:absolute;left:20px;top:60px;margin:0;font:14px sans-serif;color:#fff">Arrives on time</p>
  <img id="photo" src="assets/照片 1.svg" style="position:absolute;left:20px;top:100px;width:80px;height:50px">
  <div id="wall" style="position:absolute;left:130px;top:100px;width:80px;height:50px;background:url(photos/wall.svg?v=2)"></div>
<script>window.film={duration:4,frame(){}}</script></body>`);
    await writeFile(join(root, 'film.html'), filmHtml({
      stage: { w: 320, h: 180 },
      tracks: [
        { clips: [{ id: 'card', src: 'card.html', time: [0, 4], overrides: [{ at: '#photo', style: { content: `url("${photo}")` } }] }] },
        { clips: [{ id: 'clip', src: 'assets/clip.mp4', time: [0, 4] }] },
      ],
    }));
    const project = await openProject(root);
    studio = await startStudio({ port: 0, openBrowser: () => {} });
    browser = await chromium.launch({ headless: true, args: ['--use-angle=swiftshader'] });
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 }, locale: 'en-US', reducedMotion: 'reduce' });
    /* the app's chat, so the menus have "Reference in chat"; the Layers panel open */
    await page.addInitScript(() => {
      localStorage.setItem('openfilm.workspace.current.v3', JSON.stringify({ version: 3, arrangements: { cut: { mode: 'cut', tree: null, assets: false, chat: true, libraryDock: 'chat', chatSide: 'left', assetsWidth: 320, libraryHeight: 280, chatWidth: 420, blocks: { layers: { open: true, edge: 'left', size: 240 } } } } }));
      window.referred = [];
      window.openfilmHost = { version: 1, refer: (ref) => window.referred.push(ref) };
    });
    await page.goto(`${studio.origin}/projects/${project.id}?key=${studio.key}`);
    /* the menu open now, as its rows read: `id|label` (`-` a line between groups), null for none */
    const menu = () => page.evaluate(() => {
      const el = document.querySelector('[role="menu"]');
      /* a checked row ends in the menu's tick (Lucide's check icon), written here as ✓ before its words */
      return el ? [...el.children].map((row) => (row.getAttribute('role') === 'menuitem' ? `${row.id.replace(/^ctxmenu-/, '')}|${row.querySelector('svg.lucide-check') ? '✓' : ''}${row.textContent}` : '-')) : null;
    });
    const until = async (check, what) => {
      for (let i = 0; i < 50; i += 1) { if (await check()) return; await page.waitForTimeout(100); }
      assert.fail(what);
    };

    /* a clip on the timeline: Reference, a line, then the rest, with what its bar had (Duplicate, Speed, Mute) */
    const video = page.locator('[data-block-id]').nth(1);
    await video.waitFor({ state: 'visible' });
    /* its sound known: the file is probed (ffprobe) after the clip is drawn, and Mute is in the menu only once it is */
    await video.locator('[data-audio-band="on"]').waitFor({ state: 'attached' });
    await video.click({ position: { x: 20, y: 10 } });
    await video.click({ button: 'right', position: { x: 20, y: 10 } });
    await until(async () => (await menu())?.length, 'the clip menu opens');
    const clipMenu = await menu();
    assert.deepEqual(clipMenu.slice(0, 2), [`refer|Reference in chat${REFER_KEYS}`, '-']);
    for (const id of ['duplicate', 'speed', 'mute', 'copy-attrs']) assert.ok(clipMenu.some((row) => row.startsWith(`${id}|`)), id);
    /* Speed is checked while on, and the clip's edges say so; it is in the menu (with its key, R), not in the timeline's
       toolbar */
    assert.ok(clipMenu.includes('speed|Change speed by dragging edgesR'), 'its key beside it');
    assert.equal(await page.locator('[data-timeline] button[aria-label^="Speed"]').count(), 0);
    await page.getByRole('menuitem', { name: /^Change speed by dragging edges/ }).click();
    await until(() => page.locator('[data-timeline][data-speed-mode]').count(), 'Speed turns the edges into speed handles');
    assert.ok(await video.locator('[data-speed-handle]').count() > 0, 'the clip\'s edges change its speed');
    /* said by the frame's color alone: no bars or dots on its edges */
    assert.equal(await video.locator('[data-block-frame="speed"]').count(), 1);
    assert.equal(await video.locator('[data-speed-handle] *, [data-trim] *, [data-fade-handle]').count(), 0, 'nothing drawn on its edges');
    await video.click({ button: 'right', position: { x: 20, y: 10 } });
    await until(async () => (await menu())?.some((row) => row.startsWith('speed|✓')), 'Speed is checked in the menu');
    await page.getByRole('menuitem', { name: /^Copy attributes/ }).click();
    await page.getByText(/^Attributes copied:/).waitFor({ state: 'visible' });
    /* R does what the entry does, without the menu: off, and on again for the selected clip */
    const speedMode = () => page.locator('[data-timeline][data-speed-mode]').count();
    await page.keyboard.press('r');
    await until(async () => !(await speedMode()), 'R turns speed by edges off');
    await page.keyboard.press('r');
    await until(speedMode, 'R turns it on again');
    /* with nothing selected (Esc ends the speed, Esc again lets the clip go): the clip under the playhead, selected */
    await page.keyboard.press('Escape');
    await until(async () => !(await speedMode()), 'Esc ends the speed');
    await page.keyboard.press('Escape');
    await until(async () => !(await video.locator('[data-block-frame]').count()), 'Esc again lets the clip go');
    await page.keyboard.press('r');
    await until(speedMode, 'R with nothing selected');
    assert.equal(await video.locator('[data-block-frame="speed"]').count(), 1, 'the video under the playhead, on the main track');
    await page.keyboard.press('Escape');
    await until(async () => !(await speedMode()), 'Esc ends it');

    /* a layer's row in the Layers panel and the layer on the picture: one menu, the layer selected */
    const row = page.locator('[data-layers-panel] [role="treeitem"]').filter({ hasText: 'Arrives on time' });
    await row.waitFor({ state: 'visible' });
    await row.click({ button: 'right' });
    await until(async () => (await menu())?.length, 'the Layers menu opens');
    const layersMenu = await menu();
    assert.deepEqual(layersMenu.slice(0, 2), [`refer|Reference in chat${REFER_KEYS}`, '-']);
    for (const id of ['edit-text', 'front', 'hide', 'lock', 'reset', 'copy-layers', 'delete']) assert.ok(layersMenu.some((row) => row.startsWith(`${id}|`)), id);
    assert.ok(!layersMenu.some((row) => /^show-in-(media|files)\|/.test(row)), 'a text layer has no picture to reveal');
    assert.equal(await row.getAttribute('aria-selected'), 'true');
    /* a press anywhere else closes it (the picture letting go re-rendered the panel under the press, 2026-10-29) */
    const timeline = await page.locator('[data-timeline]').boundingBox();
    await page.mouse.click(timeline.x + timeline.width - 40, timeline.y + timeline.height - 20);
    await until(async () => (await menu()) === null, 'a click outside closes the Layers menu');
    /* the film the viewer shows now: a frame still loading, or one leaving, may be gone before its box is read */
    const shownFilm = page.locator('[data-viewer-picture] iframe[title="film"]:not([data-loading]):not([data-leaving])');
    await shownFilm.waitFor({ state: 'visible' });
    const film = await shownFilm.boundingBox();
    const scale = film.width / 320;
    await page.mouse.click(film.x + 60 * scale, film.y + 68 * scale, { button: 'right' });
    await until(async () => (await menu())?.length, 'the picture menu opens');
    assert.deepEqual(await menu(), layersMenu, 'the Layers menu is the picture element\'s');
    await page.keyboard.press('Escape');
    await until(async () => (await menu()) === null, 'Esc closes the menu');

    /* a click only selects: no bar of buttons comes up beside what is selected */
    await row.click();
    await video.click({ position: { x: 20, y: 10 } });
    assert.equal(await page.locator('[role="toolbar"]').count(), 0);

    /* Both menus find the replacement, even when its name matches the original. Keep the layer selected. */
    const photoRow = page.locator('[data-layer-key="layer:card:#photo"]');
    let revealed;
    await page.route('**/api/projects/*/reveal', (route) => {
      revealed = route.request().postDataJSON();
      return route.fulfill({ json: { ok: true } });
    });
    await photoRow.click({ button: 'right' });
    await page.locator('#ctxmenu-replace-picture').waitFor();
    await page.locator('#ctxmenu-show-in-files').click();
    await until(() => revealed, 'the file manager is asked to show the picture');
    assert.deepEqual(revealed, { path: photo, original: true });
    revealed = null;
    await page.locator('[data-section="picture"]').getByRole('button', { name: /^Reveal in / }).click();
    await until(() => revealed, 'the Picture inspector can also reveal the linked original');
    assert.deepEqual(revealed, { path: photo, original: true });
    assert.equal(await photoRow.getAttribute('aria-selected'), 'true');
    await page.mouse.click(film.x + 60 * scale, film.y + 125 * scale, { button: 'right' });
    await page.locator('#ctxmenu-show-in-media').click();
    await page.locator(`[data-media-path="${photo}"][data-media-revealed]`).waitFor();
    assert.equal(await photoRow.getAttribute('aria-selected'), 'true');
    await page.locator('[data-layer-key="layer:card:#wall"]').click({ button: 'right' });
    await page.locator('#ctxmenu-show-in-media').click();
    await page.locator('[data-media-path="photos/wall.svg"][data-media-revealed]').waitFor();
  } finally {
    await browser?.close();
    await studio?.close();
    for (const [name, value] of saved) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
    await rm(scratch, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
});
