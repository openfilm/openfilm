// The arrow keys held down on a busy computer: every step is counted, and none goes wrong, whatever is in hand.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright-core';
import { filmHtml } from '@openfilm/film';
import { openProject } from 'openfilm/kernel/server/projects';
import { startStudio } from 'openfilm/server';

test('the arrow keys held down step a frame each, all of them counted, with a clip picked and without', { timeout: 120_000 }, async () => {
  const scratch = await mkdtemp(join(tmpdir(), 'of-step-keys-'));
  const names = ['HOME', 'SHARED_HOME', 'LIBRARY', 'SAVED', 'EXPORTS'];
  const saved = new Map(names.map((name) => [`OPENFILM_${name}`, process.env[`OPENFILM_${name}`]]));
  for (const name of names) process.env[`OPENFILM_${name}`] = join(scratch, name.toLowerCase());
  let studio, browser;
  try {
    const root = join(process.env.OPENFILM_LIBRARY, 'Steps');
    await mkdir(root, { recursive: true });
    await writeFile(join(root, 'card.svg'), '<svg xmlns="http://www.w3.org/2000/svg" width="320" height="180"><rect width="320" height="180" fill="#486b8e"/></svg>');
    await writeFile(join(root, 'film.html'), filmHtml({ stage: { w: 320, h: 180 }, tracks: [{ clips: [{ id: 'card', src: 'card.svg', time: [0, 6] }] }] }));
    const project = await openProject(root);
    studio = await startStudio({ port: 0, openBrowser: () => {}, editorDir: process.env.OPENFILM_TEST_EDITOR_DIR });
    browser = await chromium.launch({ headless: true, args: ['--use-angle=swiftshader'] });
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 }, locale: 'en-US', reducedMotion: 'reduce' });
    page.setDefaultTimeout(30_000);
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto(`${studio.origin}/projects/${project.id}?key=${studio.key}`);
    const block = page.locator('[data-block-id]').first();
    await block.waitFor();
    const playhead = async () => Number(await page.locator('[data-timeline] [role="slider"]').first().getAttribute('aria-valuenow'));
    /* thirty frames a second: once the picture takes a step, one press is one of them */
    for (const end = Date.now() + 30_000; await playhead() !== 33 && Date.now() < end; await page.waitForTimeout(200)) { await page.keyboard.press('Home'); await page.keyboard.press('ArrowRight'); await page.waitForTimeout(200); }
    assert.equal(await playhead(), 33);

    /* after a press on the picture too: the film steps, and the clip taken in hand stays where it is */
    const film = () => readFile(join(root, 'film.html'), 'utf8');
    const before = await film();
    const reach = async (ms, what) => {
      for (const end = Date.now() + 15_000; await playhead() !== ms && Date.now() < end;) await page.waitForTimeout(50);
      assert.equal(await playhead(), ms, what);
    };
    const picture = await page.locator('iframe[title="film"]:not([data-loading]):not([data-leaving])').first().boundingBox();
    await page.mouse.click(picture.x + picture.width / 2, picture.y + picture.height / 2);
    await page.locator('[data-viewer-focus="1"]').waitFor();
    await page.locator('[data-inspector-workspace]').waitFor();
    for (let i = 0; i < 4; i++) await page.keyboard.press('ArrowRight');
    await reach(167, 'four frames on');
    await page.keyboard.press('ArrowLeft');
    await reach(133, 'and one back');
    await page.keyboard.press('Shift+ArrowRight');
    await reach(467, 'ten on');
    await page.waitForTimeout(700);
    assert.equal(await film(), before, 'nothing moved on the picture');
    /* moved with ⌘ (Ctrl) held: a pixel each, ten with ⇧, the playhead where it is */
    for (const key of ['ArrowRight', 'ArrowRight', 'ArrowRight', 'Shift+ArrowDown']) await page.keyboard.press(`ControlOrMeta+${key}`);
    for (const end = Date.now() + 15_000; !/left: 3px; top: 10px/.test(await film()) && Date.now() < end;) await page.waitForTimeout(50);
    assert.match(await film(), /left: 3px; top: 10px/);
    assert.equal(await playhead(), 467);
    /* a step right after a move: the move is kept, the film steps */
    await page.keyboard.press('ControlOrMeta+ArrowRight');
    await page.keyboard.press('ArrowRight');
    await reach(500, 'a frame on');
    for (const end = Date.now() + 15_000; !/left: 4px; top: 10px/.test(await film()) && Date.now() < end;) await page.waitForTimeout(50);
    assert.match(await film(), /left: 4px; top: 10px/);
    await page.keyboard.press('ControlOrMeta+z');
    await page.keyboard.press('ControlOrMeta+z');
    for (const end = Date.now() + 15_000; await film() !== before && Date.now() < end;) await page.waitForTimeout(50);
    assert.equal(await film(), before, 'undone');
    await page.keyboard.press('Escape');
    /* as slow as a busy computer */
    await (await page.context().newCDPSession(page)).send('Emulation.setCPUThrottlingRate', { rate: 6 });
    const held = async (what) => {
      await page.keyboard.press('Home');
      for (let i = 0; i < 120; i++) await page.keyboard.press('ArrowRight');
      let at = await playhead();
      for (const end = Date.now() + 15_000; at !== 4000 && Date.now() < end; await page.waitForTimeout(100)) at = await playhead();
      assert.equal(at, 4000, `${what}: 120 frames on`);
      assert.deepEqual(errors, [], what);
    };
    await held('nothing picked');
    await block.click({ position: { x: 20, y: 10 } });
    await page.locator('[data-inspector-workspace]').waitFor();
    await held('a clip picked');

    /* another place pressed while a step still waits to be drawn: there it stays */
    for (let i = 0; i < 40; i++) await page.keyboard.press('ArrowRight');
    await page.keyboard.press('Home');
    await page.waitForTimeout(1000);
    assert.equal(await playhead(), 0, 'at the start');
    /* cut at once after the last step: there, not a step before */
    for (let i = 0; i < 45; i++) await page.keyboard.press('ArrowRight');
    await page.keyboard.press('ControlOrMeta+b');
    const times = async () => [...(await readFile(join(root, 'film.html'), 'utf8')).matchAll(/card\.svg#t=([\d.]+),([\d.]+)/g)].map((m) => [Number(m[1]), Number(m[2])]);
    for (const end = Date.now() + 15_000; (await times()).length < 2 && Date.now() < end;) await page.waitForTimeout(100);
    assert.deepEqual(await times(), [[0, 1.5], [1.5, 6]]);
    assert.deepEqual(errors, []);
  } finally {
    await browser?.close();
    await studio?.close();
    for (const [name, value] of saved) { if (value === undefined) delete process.env[name]; else process.env[name] = value; }
    await rm(scratch, { recursive: true, force: true, maxRetries: 5 });
  }
});
