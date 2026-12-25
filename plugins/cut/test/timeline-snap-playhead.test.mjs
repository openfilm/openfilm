import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright-core';
import { filmHtml, readFilmFile } from '@openfilm/film';
import { openProject } from 'openfilm/kernel/server/projects';
import { startStudio } from 'openfilm/server';

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/*
 * #846: a clip dragged onto a neighbor (or its edge) on the same track lost its snap to the playhead: the hovered
 * clip turned a plain drop into an insert beside it or a replace. A clip snapped to the playhead keeps that moment
 * on tracks the main-track magnet does not arrange; overlapping what is there still follows the edit rules. A
 * locked track, ⌥ during the drag and snapping off keep their existing behaviour.
 */
test('a clip snapped to the playhead keeps that moment over a neighbor, and locked, Alt, magnet and snap-off controls stay as they are', { timeout: 120_000 }, async () => {
  const scratch = await mkdtemp(join(tmpdir(), 'of-snap-playhead-'));
  const names = ['HOME', 'SHARED_HOME', 'LIBRARY', 'SAVED', 'EXPORTS', 'TRASH_DIR'];
  const saved = new Map(names.map((name) => [`OPENFILM_${name}`, process.env[`OPENFILM_${name}`]]));
  for (const name of names) process.env[`OPENFILM_${name}`] = join(scratch, name.toLowerCase());
  let studio, browser;
  try {
    await mkdir(join(process.env.OPENFILM_TRASH_DIR), { recursive: true });
    studio = await startStudio({ port: 0, openBrowser: () => {}, editorDir: process.env.OPENFILM_TEST_EDITOR_DIR });
    browser = await chromium.launch({ headless: true, args: ['--use-angle=swiftshader'] });
    const openCase = async (label, tracks, magnet, snap = true) => {
      const root = join(process.env.OPENFILM_LIBRARY, label);
      await mkdir(root, { recursive: true });
      await writeFile(join(root, 'card.html'), '<!doctype html><body style="margin:0;background:#123"><script>window.film={duration:12000,width:320,height:180,frame(){}}</script>');
      const path = join(root, 'film.html');
      await writeFile(path, filmHtml({ stage: { w: 320, h: 180 }, tracks }));
      const project = await openProject(root);
      const page = await browser.newPage({ viewport: { width: 1500, height: 950 }, locale: 'en-US', reducedMotion: 'reduce' });
      page.setDefaultTimeout(15_000);
      const errors = [];
      page.on('pageerror', (error) => errors.push(error.message));
      await page.addInitScript(({ magnet: on, snap: snapping }) => {
        window.openfilmHost = { version: 1, onSelection: () => {}, onCommand: (receive) => { window.studioCommand = receive; } };
        localStorage.setItem('openfilm.language', 'en');
        localStorage.setItem('openfilm.timeline.snap', snapping ? '1' : '0');
        localStorage.setItem('openfilm.timeline.mainTrackMagnet', on);
        localStorage.setItem('openfilm.timeline.mainTrackLinkage', '0');
      }, { magnet: magnet ? '1' : '0', snap });
      await page.goto(`${studio.origin}/projects/${project.id}?key=${studio.key}`);
      const timeline = page.locator('[data-timeline]');
      const want = tracks.reduce((count, track) => count + track.clips.length, 0);
      await page.waitForFunction((count) => document.querySelectorAll('[data-timeline] [data-block-id]').length >= count, want);
      await sleep(600);
      const rows = async () => readFilmFile(await readFile(path, 'utf8')).value.tracks;
      const close = async () => {
        assert.deepEqual(errors, []);
        await page.close();
      };
      return { page, timeline, path, rows, close };
    };
    const drag = async (page, timeline, { playheadSec, blockId, refBlockId, clipStartMs, grabMs, targetLeftMs, altDuringDrag = false, toBlockId = null }) => {
      await page.evaluate((time) => window.studioCommand({ type: 'seek', time }), playheadSec);
      await timeline.locator(`[role="slider"][aria-valuenow="${Math.round(playheadSec * 1000)}"]`).waitFor();
      await sleep(150);
      const box = await timeline.locator(`[data-block-id="${blockId}"]`).boundingBox();
      const refBox = await timeline.locator(`[data-block-id="${refBlockId}"]`).boundingBox();
      const px = refBox.width / 4000;
      const fromX = box.x + grabMs * px;
      const fromY = box.y + box.height / 2;
      const toBox = toBlockId ? await timeline.locator(`[data-block-id="${toBlockId}"]`).boundingBox() : null;
      const toY = toBox ? toBox.y + toBox.height / 2 : fromY;
      const toX = fromX + (targetLeftMs - clipStartMs) * px;
      await page.mouse.move(fromX, fromY);
      await page.mouse.down();
      if (altDuringDrag) await page.keyboard.down('Alt');
      for (let step = 1; step <= 16; step += 1) {
        await page.mouse.move(fromX + (toX - fromX) * step / 16, fromY + (toY - fromY) * step / 16);
        await sleep(25);
      }
      await sleep(250);
      await page.mouse.up();
      await sleep(900);
      const dialogs = await page.locator('[role="dialog"]').count();
      if (altDuringDrag) await page.keyboard.up('Alt');
      if (dialogs) { await page.keyboard.press('Escape'); await sleep(300); }
      return { dialogs };
    };
    const waitFor = async (check, why) => {
      for (let i = 0; i < 200; i += 1) {
        if (await check()) return;
        await sleep(50);
      }
      assert.fail(why);
    };
    const clipOf = (rows, id) => rows.flatMap((track, index) => track.clips.map((clip) => ({ ...clip, track: index }))).find((clip) => clip.id === id);
    const mainClips = [{ clips: [{ id: 'a', src: 'card.html', time: [0, 4] }, { id: 'b', src: 'card.html', at: 4, time: [4, 8] }, { id: 'c', src: 'card.html', at: 8, time: [8, 12] }] }];
    const overlayClips = (clips) => [
      { clips },
      { clips: [{ id: 'a', src: 'card.html', time: [0, 4] }, { id: 'b', src: 'card.html', at: 4, time: [4, 8] }, { id: 'c', src: 'card.html', at: 8, time: [8, 12] }] },
    ];

    // 1. A clean track with no neighbor already snaps to the playhead and keeps doing so.
    {
      const { page, timeline, rows, close } = await openCase('Clean overlay', overlayClips([{ id: 'ov', src: 'card.html', at: 5, time: [5, 7] }]), true);
      await drag(page, timeline, { playheadSec: 2, blockId: 'card#0.0', refBlockId: 'card#1.0', clipStartMs: 5000, grabMs: 200, targetLeftMs: 2050 });
      let placed;
      await waitFor(async () => { placed = clipOf(await rows(), 'ov'); return placed && placed.at === 2; }, 'the clip snapped to the playhead at 2.0s on a clean track');
      assert.equal(placed.at, 2, 'clean track snaps the clip head to the playhead');
      await close();
    }

    // 2. With a neighbor at 0-2.3s and the playhead at 2.0s, a drag to 2.05s lands on 2.0s, not on the neighbor's 2.3s edge.
    {
      const { page, timeline, rows, close } = await openCase('Neighbor edge', overlayClips([
        { id: 'ov0', src: 'card.html', time: [0, 2.3] },
        { id: 'ov', src: 'card.html', at: 5, time: [5, 7] },
      ]), true);
      await drag(page, timeline, { playheadSec: 2, blockId: 'card#0.1', refBlockId: 'card#1.0', clipStartMs: 5000, grabMs: 200, targetLeftMs: 2050 });
      let placed;
      await waitFor(async () => { placed = clipOf(await rows(), 'ov'); return placed && placed.at !== 5; }, 'the clip was written after release');
      assert.equal(placed.at, 2, 'the snapped head stays at the playhead (2.0s), not the neighbor edge (2.3s)');
      const after = await rows();
      const neighbor = clipOf(after, 'ov0');
      assert.deepEqual(neighbor.time, [0, 2.3], 'the neighbor under the pointer is left as it was');
      assert.notEqual(placed.track, neighbor.track, 'the overlap follows the existing rule: the clip opens a track beside it');
      for (const track of after) {
        const clips = [...track.clips].sort((x, y) => (x.at ?? 0) - (y.at ?? 0));
        for (let i = 1; i < clips.length; i += 1) {
          const prev = clips[i - 1];
          const next = clips[i];
          const prevEnd = (prev.at ?? 0) + (prev.time[1] - prev.time[0]) * (prev.speed ?? 1);
          assert.ok(prevEnd <= (next.at ?? 0) + 1e-6, 'clips on one track never overlap');
        }
      }
      await close();
    }

    // 2b. A pointer over the neighbor's body (the replace zone) does not replace it either: the playhead snap wins.
    {
      const { page, timeline, rows, close } = await openCase('Neighbor body', overlayClips([
        { id: 'ov0', src: 'card.html', time: [0, 4] },
        { id: 'ov', src: 'card.html', at: 5, time: [5, 7] },
      ]), true);
      await drag(page, timeline, { playheadSec: 2, blockId: 'card#0.1', refBlockId: 'card#1.0', clipStartMs: 5000, grabMs: 200, targetLeftMs: 2050 });
      let placed;
      await waitFor(async () => { placed = clipOf(await rows(), 'ov'); return placed && placed.at !== 5; }, 'the clip was written instead of opening a replace confirmation');
      assert.equal(placed.at, 2, 'the snapped head stays at the playhead (2.0s) rather than replacing the neighbor');
      const after = await rows();
      const neighbor = clipOf(after, 'ov0');
      assert.deepEqual(neighbor.time, [0, 4], 'the neighbor is not replaced');
      assert.notEqual(placed.track, neighbor.track, 'the overlap opens a track beside it');
      assert.equal(await page.locator('[role="dialog"]').count(), 0, 'no replace confirmation is opened');
      await close();
    }

    // 2c. A locked track under the pointer is still refused: nothing is written and the locked neighbor stays.
    {
      const { page, timeline, rows, close } = await openCase('Locked target', [
        { clips: [{ id: 'ov', src: 'card.html', at: 5, time: [5, 7] }] },
        { locked: true, clips: [{ id: 'ov0', src: 'card.html', time: [0, 2.3] }] },
        { clips: [{ id: 'a', src: 'card.html', time: [0, 4] }, { id: 'b', src: 'card.html', at: 4, time: [4, 8] }, { id: 'c', src: 'card.html', at: 8, time: [8, 12] }] },
      ], true);
      const { dialogs } = await drag(page, timeline, { playheadSec: 2, blockId: 'card#0.0', refBlockId: 'card#2.0', clipStartMs: 5000, grabMs: 200, targetLeftMs: 2050, toBlockId: 'card#1.0' });
      assert.equal(dialogs, 0);
      const after = await rows();
      const placed = clipOf(after, 'ov');
      assert.equal(placed.at, 5, 'a drop on a locked track writes nothing');
      assert.equal(placed.track, 0);
      const locked = clipOf(after, 'ov0');
      assert.equal(locked.track, 1);
      assert.deepEqual(locked.time, [0, 2.3]);
      await close();
    }

    // 2d. ⌥ during the drag keeps its own behaviour: over the neighbor's edge it inserts as before, and over the
    // neighbor's body it still asks before replacing.
    {
      const edgeCase = await openCase('Alt edge', overlayClips([
        { id: 'ov0', src: 'card.html', time: [0, 2.3] },
        { id: 'ov', src: 'card.html', at: 5, time: [5, 7] },
      ]), true);
      const { dialogs } = await drag(edgeCase.page, edgeCase.timeline, { playheadSec: 2, blockId: 'card#0.1', refBlockId: 'card#1.0', clipStartMs: 5000, grabMs: 200, targetLeftMs: 2050, altDuringDrag: true });
      assert.equal(dialogs, 0);
      let placed;
      await waitFor(async () => { placed = clipOf(await edgeCase.rows(), 'ov'); return placed && placed.at === 2.3; }, '⌥ over the edge still inserts at the neighbor edge (2.3s)');
      assert.equal(placed.at, 2.3);
      await edgeCase.close();

      const bodyCase = await openCase('Alt body', overlayClips([
        { id: 'ov0', src: 'card.html', time: [0, 4] },
        { id: 'ov', src: 'card.html', at: 5, time: [5, 7] },
      ]), true);
      const body = await drag(bodyCase.page, bodyCase.timeline, { playheadSec: 2, blockId: 'card#0.1', refBlockId: 'card#1.0', clipStartMs: 5000, grabMs: 200, targetLeftMs: 2050, altDuringDrag: true });
      assert.equal(body.dialogs, 1, '⌥ over the body still opens the replace confirmation');
      const after = await bodyCase.rows();
      assert.equal(clipOf(after, 'ov').at, 5, 'nothing is written before the replace is confirmed');
      assert.deepEqual(clipOf(after, 'ov0').time, [0, 4]);
      await bodyCase.close();
    }

    // 2e. Snapping off is untouched: the hover still inserts after the neighbor (no playhead snap involved).
    {
      const { page, timeline, rows, close } = await openCase('Snap off', overlayClips([
        { id: 'ov0', src: 'card.html', time: [0, 2.3] },
        { id: 'ov', src: 'card.html', at: 5, time: [5, 7] },
      ]), true, false);
      const { dialogs } = await drag(page, timeline, { playheadSec: 2, blockId: 'card#0.1', refBlockId: 'card#1.0', clipStartMs: 5000, grabMs: 200, targetLeftMs: 2050 });
      assert.equal(dialogs, 0);
      let placed;
      await waitFor(async () => { placed = clipOf(await rows(), 'ov'); return placed && placed.at !== 5; }, 'with snapping off the drag is written');
      assert.equal(placed.at, 2.3, 'snapping off keeps the hover insert at the neighbor edge');
      await close();
    }

    // 3. Main-track magnet ON: the same drag a right edge toward the playhead stays as the magnet arranges it.
    {
      const { page, timeline, rows, close } = await openCase('Main magnet on', mainClips, true);
      await drag(page, timeline, { playheadSec: 5, blockId: 'card#0.0', refBlockId: 'card#0.0', clipStartMs: 0, grabMs: 100, targetLeftMs: 1050 });
      const after = await rows();
      assert.deepEqual(after.flatMap((track) => track.clips.map((clip) => [clip.id, clip.at ?? 0, clip.time])), [
        ['a', 0, [0, 4]], ['b', 4, [4, 8]], ['c', 8, [8, 12]],
      ], 'magnet ON keeps its existing insert/reorder result');
      await close();
    }

    // 4. Main-track magnet OFF: the same drag still snaps the clip tail to the playhead and opens a track on overlap.
    {
      const { page, timeline, rows, close } = await openCase('Main magnet off', mainClips, false);
      await drag(page, timeline, { playheadSec: 5, blockId: 'card#0.0', refBlockId: 'card#0.0', clipStartMs: 0, grabMs: 100, targetLeftMs: 1050 });
      let placed;
      await waitFor(async () => { placed = clipOf(await rows(), 'a'); return placed && placed.at === 1; }, 'magnet OFF snaps the tail to the playhead (clip at 1.0s)');
      const after = await rows();
      assert.equal(placed.at, 1, 'the tail snapped to the playhead at 5.0s');
      const b = clipOf(after, 'b');
      assert.equal(b.at, 4);
      assert.notEqual(placed.track, b.track, 'the overlap opens a track beside it');
      await close();
    }
  } finally {
    await browser?.close().catch(() => {});
    await studio?.close().catch(() => {});
    for (const [name, value] of saved) { if (value === undefined) delete process.env[name]; else process.env[name] = value; }
    await rm(scratch, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
});
