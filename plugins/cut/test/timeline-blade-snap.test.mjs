import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright-core';
import { filmHtml, readFilmFile } from '@openfilm/film';
import { openProject } from 'openfilm/kernel/server/projects';
import { startStudio } from 'openfilm/server';

test('blade previews and cuts follow live snapping, including across unlocked tracks', { timeout: 90_000 }, async () => {
  const scratch = await mkdtemp(join(tmpdir(), 'of-blade-snap-'));
  const names = ['HOME', 'SHARED_HOME', 'LIBRARY', 'SAVED', 'EXPORTS', 'TRASH_DIR'];
  const saved = new Map(names.map((name) => [`OPENFILM_${name}`, process.env[`OPENFILM_${name}`]]));
  for (const name of names) process.env[`OPENFILM_${name}`] = join(scratch, name.toLowerCase());
  let studio, browser;
  try {
    const root = join(process.env.OPENFILM_LIBRARY, 'Blade snap');
    await mkdir(root, { recursive: true });
    await writeFile(join(root, 'card.html'), '<!doctype html><body style="margin:0;background:#123"><script>window.film={duration:12,width:320,height:180,frame(){}}</script>');
    const path = join(root, 'film.html');
    await writeFile(path, filmHtml({ stage: { w: 320, h: 180 }, tracks: [
      { clips: [{ id: 'a', src: 'card.html', time: [0, 12] }] },
      { clips: [{ id: 'b', src: 'card.html', at: 1.51, time: [1.51, 5.01] }] },
      { locked: true, clips: [{ id: 'c', src: 'card.html', time: [0, 12] }] },
      { clips: [{ id: 'd', src: 'card.html', at: 6.92, time: [6.92, 7.08] }] },
    ] }));
    const tracks = async () => readFilmFile(await readFile(path, 'utf8')).value.tracks;
    const initial = await tracks();
    const project = await openProject(root);
    studio = await startStudio({ port: 0, openBrowser: () => {}, editorDir: process.env.OPENFILM_TEST_EDITOR_DIR });
    browser = await chromium.launch({ headless: true, args: ['--use-angle=swiftshader'] });
    const page = await browser.newPage({ viewport: { width: 1600, height: 1200 }, locale: 'en-US', reducedMotion: 'reduce' });
    page.setDefaultTimeout(10_000);
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    await page.addInitScript(() => {
      window.openfilmHost = {
        version: 1,
        onSelection: () => {},
        onCommand: (receive) => { window.studioCommand = receive; },
      };
      localStorage.setItem('openfilm.language', 'en');
      localStorage.setItem('openfilm.timeline.snap', '1');
      localStorage.setItem('openfilm.timeline.mainTrackMagnet', '0');
      localStorage.setItem('openfilm.timeline.mainTrackLinkage', '0');
    });
    await page.goto(`${studio.origin}/projects/${project.id}?key=${studio.key}`);
    const timeline = page.locator('[data-timeline]');
    const a = timeline.locator('[data-block-id="card#0.0"]');
    const c = timeline.locator('[data-block-id="card#2.0"]');
    const d = timeline.locator('[data-block-id="card#3.0"]');
    const blade = timeline.locator('[data-timeline-blade]');
    const guide = timeline.locator('[data-blade-snap-guide]');
    await d.waitFor();
    await a.scrollIntoViewIfNeeded();
    const box = await a.boundingBox();
    const xAt = ms => box.x + (box.width + 1) * ms / 12000;
    const hover = ms => a.hover({ position: { x: xAt(ms) + 5 - box.x, y: box.height / 2 } });
    const hidden = async () => {
      await blade.waitFor({ state: 'hidden' });
      await guide.waitFor({ state: 'hidden' });
    };
    const seek = async (sec) => {
      await page.evaluate((time) => window.studioCommand({ type: 'seek', time }), sec);
      await timeline.locator(`[role="slider"][aria-valuenow="${Math.round(sec * 1000)}"]`).waitFor();
    };
    const aim = async (ms, kind = 'edge') => {
      await hover(ms);
      await page.waitForFunction(({ expected, snapKind }) => {
        const b = document.querySelector('[data-timeline-blade]');
        const g = document.querySelector('[data-blade-snap-guide]');
        return b && g && b.style.display !== 'none' && g.style.display !== 'none'
          && b.getAttribute('data-ms') === expected && g.getAttribute('data-ms') === expected
          && g.getAttribute('data-snap-kind') === snapKind;
      }, { expected: String(ms), snapKind: kind });
      for (const line of [blade, guide]) {
        assert.ok(Math.abs((await line.boundingBox()).x - xAt(ms)) < 1, `line aligns with ${ms} ms`);
      }
    };
    const written = async count => {
      for (let i = 0; i < 200; i++) {
        const rows = await tracks();
        if (rows[0].clips.length === count) return rows;
        await new Promise(resolve => setTimeout(resolve, 50));
      }
      assert.fail(`expected ${count} clips on track A in film.html`);
    };
    const undo = async () => {
      await page.locator('button[aria-label^="Undo"]').click();
      assert.deepEqual(await written(1), initial);
      await page.waitForFunction(width => {
        const el = document.querySelector('[data-block-id="card#0.0"]');
        return el != null && Math.abs(el.getBoundingClientRect().width - width) < 1;
      }, box.width);
    };
    const click = async () => {
      await page.mouse.down();
      await page.mouse.up();
      return written(2);
    };

    await page.keyboard.press('b');
    await timeline.locator('.tl-blade').waitFor();
    await aim(5010);
    const snapped = await click();
    assert.deepEqual(snapped[0].clips.map(clip => [clip.at ?? 0, clip.time]), [[0, [0, 5.01]], [5.01, [5.01, 12]]]);
    assert.deepEqual(snapped.slice(1), initial.slice(1));
    await undo();

    // Keep the same rendered clip and blade mode while toggling snap.
    await aim(1510);
    await page.locator('[data-timeline-snap="1"] button').click();
    await page.locator('[data-timeline-snap="0"] button').waitFor();
    await hover(1510);
    await blade.waitFor();
    await guide.waitFor({ state: 'hidden' });
    const freeMs = Number(await blade.getAttribute('data-ms'));
    assert.ok(freeMs > 1510 && Math.abs(xAt(freeMs) - xAt(1510) - 5) < 3, 'the blade follows the pointer past the edge');
    // Clear the cached preview so pointerdown must use the updated snap setting.
    await page.evaluate(() => window.dispatchEvent(new Event('blur')));
    await hidden();
    const free = await click();
    assert.ok(Math.abs(free[0].clips[1].at * 1000 - freeMs) < 0.01, 'the free cut matches the preview');
    await undo();
    await page.locator('[data-timeline-snap="0"] button').click();
    await aim(1510);

    await page.mouse.move(10, 10);
    await hidden();
    await aim(5010);
    // A fit-to-window timeline may have no scroll range.
    await timeline.locator('.tl-scroll').dispatchEvent('scroll');
    await hidden();
    await aim(1510);
    await page.keyboard.press('v');
    await hidden();

    // Moving the playhead while the pointer stays still must invalidate the cached playhead snap.
    await seek(3);
    await page.keyboard.press('b');
    await timeline.locator('.tl-blade').waitFor();
    await aim(3000, 'playhead');
    await seek(8);
    const afterPlayheadMoved = await click();
    assert.ok(afterPlayheadMoved[0].clips[1].at > 3.01, 'click does not reuse a stale playhead snap');
    await undo();

    await seek(3);
    await aim(3000, 'playhead');
    await c.hover({ position: { x: xAt(3000) + 5 - box.x, y: 20 } });
    await hidden();
    await aim(3000, 'playhead');
    await page.keyboard.down('Shift');
    const split = await click();
    await page.keyboard.up('Shift');
    assert.deepEqual(split[0].clips.map(clip => [clip.at ?? 0, clip.time]), [[0, [0, 3]], [3, [3, 12]]]);
    assert.deepEqual(split[1].clips.map(clip => [clip.at, clip.time]), [[1.51, [1.51, 3]], [3, [3, 5.01]]]);
    assert.deepEqual(split[2], initial[2], 'the locked track stays intact');
    await undo();

    // Shift+click on a short clip (< 2 * MIN_BLOCK_MS) still cuts unlocked tracks cleanly at the snapped playhead.
    await seek(7);
    const shortBox = await d.boundingBox();
    await page.mouse.move(xAt(7000) + 2, shortBox.y + shortBox.height / 2);
    await hidden();
    await page.keyboard.down('Shift');
    const shiftShort = await click();
    await page.keyboard.up('Shift');
    assert.deepEqual(shiftShort[0].clips.map(clip => [clip.at ?? 0, clip.time]), [[0, [0, 7]], [7, [7, 12]]]);
    assert.deepEqual(shiftShort[2], initial[2], 'the locked track stays intact');
    assert.deepEqual(shiftShort[3], initial[3], 'the short clip stays intact');
    await undo();
    assert.deepEqual(errors, []);
  } finally {
    await browser?.close();
    await studio?.close();
    for (const [name, value] of saved) { if (value === undefined) delete process.env[name]; else process.env[name] = value; }
    await rm(scratch, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
});
