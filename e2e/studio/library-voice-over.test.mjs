import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright-core';
import { filmHtml, readFilmFile } from '../../plugins/film/lib/film-doc.mjs';
import { editOwnPack } from '../../packages/openfilm/studio/server/own-packs.mjs';
import { openProject } from '../../packages/openfilm/studio/server/projects.mjs';
import { startStudio } from '../../packages/openfilm/studio/server/server.mjs';

test('voice-over is the library’s, captions the timeline’s: recording is a line of voice-over and goes on while another category is shown and captions are made', { timeout: 120_000 }, async () => {
  const scratch = await mkdtemp(join(tmpdir(), 'of-library-voice-over-'));
  const names = ['HOME', 'SHARED_HOME', 'LIBRARY', 'SAVED', 'EXPORTS'];
  const saved = new Map(names.map((name) => [`OPENFILM_${name}`, process.env[`OPENFILM_${name}`]]));
  for (const name of names) process.env[`OPENFILM_${name}`] = join(scratch, name.toLowerCase());
  let studio, browser;
  try {
    const root = join(process.env.OPENFILM_LIBRARY, 'Record');
    await mkdir(root, { recursive: true });
    await writeFile(join(root, 'card.html'), '<!doctype html><body style="margin:0;background:#123"><script>window.film={duration:8,width:640,height:360,frame(){}}</script>');
    await writeFile(join(root, 'film.html'), filmHtml({ stage: { w: 640, h: 360 }, tracks: [{ clips: [{ id: 'card', src: 'card.html', time: [0, 8] }] }] }));
    const project = await openProject(root);
    studio = await startStudio({ port: 0, openBrowser: () => {}, editorDir: process.env.OPENFILM_TEST_EDITOR_DIR });
    /* a microphone of Chromium's own (a tone), allowed without asking */
    browser = await chromium.launch({ headless: true, args: ['--use-angle=swiftshader', '--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream'] });
    const page = await browser.newPage({ viewport: { width: 1600, height: 1000 }, locale: 'en-US', reducedMotion: 'reduce' });
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await page.addInitScript(() => {
      localStorage.setItem('openfilm.workspace.current.v3', JSON.stringify({ version: 3, arrangements: { cut: { mode: 'cut', tree: null, assets: true, chat: true, libraryDock: 'chat', chatSide: 'left', assetsWidth: 320, libraryHeight: 280, chatWidth: 420, blocks: { timeline: { open: true, edge: 'bottom', size: 360 } } } } }));
      localStorage.setItem('openfilm.workspace.page.v1', JSON.stringify({ assets: true, chat: true, libraryDock: 'chat', chatSide: 'left', assetsWidth: 320, libraryHeight: 280, chatWidth: 420 }));
      localStorage.setItem('openfilm.language', 'en');
    });
    const film = async () => readFilmFile(await readFile(join(root, 'film.html'), 'utf8')).doc;
    const until = async (check, what) => {
      for (let i = 0; i < 100; i += 1) { if (await check()) return; await page.waitForTimeout(100); }
      assert.fail(what);
    };
    await page.goto(`${studio.origin}/projects/${project.id}?key=${studio.key}`);
    await page.locator('[data-block-id]').first().waitFor();
    const drawer = page.locator('[data-studio-library]');
    /* no voice-over on the timeline's toolbar: it is a category of the library; captions are not one (the timeline's) */
    assert.equal(await page.locator('[data-timeline]').getByRole('button', { name: /Record audio|Voice-over/ }).count(), 0);
    assert.equal(await drawer.getByRole('button', { name: 'Captions', exact: true }).count(), 0);
    const voices = drawer.getByRole('button', { name: 'Voices', exact: true });
    await voices.click();
    /* recording is a tab of Mine, beside the voices and cloning */
    assert.deepEqual(await drawer.locator('nav[data-studio-host-panel] [data-rail-section] > button[aria-expanded], nav[data-studio-host-panel] button[aria-pressed]').evaluateAll((rows) => rows.slice(0, 3).map((r) => r.textContent?.trim())), ['Favorites', 'Mine', 'Services']);
    await drawer.getByRole('button', { name: 'Mine', exact: true }).click();
    /* Mine: recording at the top, then cloning a voice */
    assert.deepEqual(await drawer.locator('[data-voice-mine] h3').allInnerTexts(), ['Record', 'Voice cloning']);
    await drawer.getByRole('button', { name: 'Record audio', exact: true }).click();
    await drawer.locator('[data-record-pane="recording"]').waitFor();
    /* another category shown: it still records, and voice-over says so */
    await drawer.getByRole('button', { name: 'Music', exact: true }).click();
    await drawer.locator('[data-record-pane]').waitFor({ state: 'detached' });
    await voices.locator('[data-recording]').waitFor();
    /* captions made from the timeline's Captions (at the toolbar's end), in the inspector, meanwhile: it still records */
    const tool = page.locator('[data-captions-tool] button');
    await tool.click();
    const captions = page.locator('[data-inspector-panel]:has([data-captions-maker])');
    await captions.waitFor();
    assert.equal(await tool.getAttribute('aria-pressed'), 'true', 'lit while captions are made');
    assert.deepEqual(await captions.getByRole('tab').allInnerTexts(), ['From speech', 'Subtitle file', 'By hand']);
    await captions.getByRole('tab', { name: 'By hand', exact: true }).click();
    await captions.locator('[data-captions-new-track]').waitFor();
    await voices.locator('[data-recording]').waitFor();
    await tool.click();
    await page.locator('[data-captions-maker]').waitFor({ state: 'detached' });
    await page.waitForTimeout(1200);
    /* back on voice-over: on the recording */
    await voices.click();
    await drawer.getByRole('button', { name: 'Stop and add to the timeline', exact: true }).click();
    await until(async () => (await film()).tracks.some((t) => t.clips.some((c) => /Recording .*\.wav$/.test(c.src))), 'the recording is put on the film');
    await drawer.locator('[data-record-pane="idle"]').waitFor();
    await voices.locator('[data-recording]').waitFor({ state: 'detached' });
    assert.deepEqual(errors, []);
  } finally {
    await browser?.close();
    await studio?.close();
    for (const [name, value] of saved) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
    /* Windows holds the recording a moment after Studio closes (EBUSY on the runner) */
    await rm(scratch, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
  }
});

test('a pack of the library’s side bar held and moved: the others make room as it goes, Esc puts it back, letting go keeps it', { timeout: 120_000 }, async () => {
  const scratch = await mkdtemp(join(tmpdir(), 'of-library-rail-'));
  const names = ['HOME', 'SHARED_HOME', 'LIBRARY', 'SAVED', 'EXPORTS'];
  const saved = new Map(names.map((name) => [`OPENFILM_${name}`, process.env[`OPENFILM_${name}`]]));
  for (const name of names) process.env[`OPENFILM_${name}`] = join(scratch, name.toLowerCase());
  let studio, browser;
  try {
    /* Three personal music packs. Keep the catalog empty so only these three rows can be reordered. */
    await mkdir(process.env.OPENFILM_SAVED, { recursive: true });
    for (const name of ['Alpha', 'Beta', 'Gamma']) await editOwnPack({ op: 'create', name, kind: 'music' });
    const root = join(process.env.OPENFILM_LIBRARY, 'Rail');
    await mkdir(root, { recursive: true });
    await writeFile(join(root, 'film.html'), filmHtml({ stage: { w: 640, h: 360 }, tracks: [] }));
    const project = await openProject(root);
    studio = await startStudio({ port: 0, openBrowser: () => {}, editorDir: process.env.OPENFILM_TEST_EDITOR_DIR });
    browser = await chromium.launch({ headless: true, args: ['--use-angle=swiftshader'] });
    const page = await browser.newPage({ viewport: { width: 1440, height: 960 }, locale: 'en-US', reducedMotion: 'reduce' });
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await page.addInitScript(() => {
      localStorage.setItem('openfilm.workspace.page.v1', JSON.stringify({ assets: true, chat: true, libraryDock: 'chat', chatSide: 'left', assetsWidth: 320, libraryHeight: 280, chatWidth: 420 }));
      localStorage.setItem('openfilm.language', 'en');
    });
    await page.route('**/api/examples', (route) => route.fulfill({ json: { examples: [] } }));
    await page.route('**/api/library', route => route.fulfill({ json: { items: [], groups: {} } }));
    await page.goto(`${studio.origin}/projects/${project.id}?key=${studio.key}`);
    const drawer = page.locator('[data-studio-library]');
    const line = (key) => drawer.locator(`[data-rail-line="${key}"]`);
    /* each pack's place in the side, by the key the shelf keeps it by */
    const row = (key) => drawer.locator(`[data-rail-pack="${key}"]`);
    const packs = () => drawer.locator('[data-rail-pack]').evaluateAll((rows) => rows.map((r) => r.getAttribute('data-rail-pack')));
    await drawer.locator('[data-library-tab="cat:music"]').click();
    await line('library:ownpack:Gamma').waitFor();
    await line('library:ownpack:Beta').click();
    assert.equal(await line('library:ownpack:Beta').getAttribute('aria-pressed'), 'true');
    const start = await packs();
    assert.equal(start.length, 3);
    const [first, second, third] = start;
    assert.equal(await row(first).locator('[data-rail-line]').getAttribute('data-rail-line'), 'library:ownpack:Alpha');
    const top = async (key) => (await row(key).boundingBox()).y;
    const a = await row(first).boundingBox();
    const yThird = await top(third);
    /* held and moved down past the others: it follows the pointer, lifted, they move up a line each, and nothing is written yet */
    await page.mouse.move(a.x + a.width / 2, a.y + a.height / 2);
    await page.mouse.down();
    await page.mouse.move(a.x + a.width / 2, a.y + a.height / 2 + 20, { steps: 4 });
    await page.mouse.move(a.x + a.width / 2, yThird + a.height / 2 + 6, { steps: 6 });
    for (let i = 0; i < 50 && Math.abs((await top(first)) - (yThird + 6)) > 2; i++) await page.waitForTimeout(50);
    assert.ok(Math.abs((await top(first)) - (yThird + 6)) <= 2, 'the pack held is under the pointer');
    assert.match(await row(first).evaluate((el) => el.style.transform), /scale\(/, 'the pack held is lifted');
    for (let i = 0; i < 50 && (await top(third)) >= yThird - 20; i++) await page.waitForTimeout(50);
    assert.ok((await top(third)) < yThird - 20, 'the pack passed has moved up to make room');
    /* Esc: back where it was */
    await page.keyboard.press('Escape');
    await page.mouse.up();
    for (let i = 0; i < 50 && (await row(first).evaluate((el) => el.style.transform)) !== ''; i++) await page.waitForTimeout(50);
    assert.equal(await row(first).evaluate((el) => el.style.transform), '', 'no longer held');
    assert.deepEqual(await packs(), start);
    /* again, let go: there at once, and kept */
    await page.mouse.move(a.x + a.width / 2, a.y + a.height / 2);
    await page.mouse.down();
    await page.mouse.move(a.x + a.width / 2, yThird + a.height / 2 + 6, { steps: 8 });
    await page.mouse.up();
    assert.deepEqual(await packs(), [second, third, first]);
    for (let i = 0; i < 50; i++) {
      const kept = JSON.parse(await readFile(join(process.env.OPENFILM_SAVED, '.openfilm-shelf.json'), 'utf8').catch(() => '{"shelf":[]}'));
      if (kept.shelf.indexOf(first) > kept.shelf.indexOf(third) && kept.shelf.indexOf(third) >= 0) break;
      assert.ok(i < 49, 'the order is kept in the library folder');
      await page.waitForTimeout(100);
    }
    /* a pack let go is not also clicked: the one shown stays */
    assert.equal(await line('library:ownpack:Alpha').getAttribute('aria-pressed'), 'false');
    assert.equal(await line('library:ownpack:Beta').getAttribute('aria-pressed'), 'true');
    assert.deepEqual(errors, []);
  } finally {
    await browser?.close();
    await studio?.close();
    for (const [name, value] of saved) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
    await rm(scratch, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
});
