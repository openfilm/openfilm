import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright-core';
import { filmHtml, readFilmFile } from '@openfilm/film';
import { openProject } from 'openfilm/kernel/server/projects';
import { startStudio } from 'openfilm/server';

const hasFfmpeg = (() => { try { execFileSync('ffmpeg', ['-version'], { stdio: 'ignore' }); return true; } catch { return false; } })();

test('split follows the mouse preview without moving the playhead, and Shift+F freezes the selected video', { timeout: 60_000, skip: !hasFfmpeg && 'no ffmpeg' }, async () => {
  const scratch = await mkdtemp(join(tmpdir(), 'of-skim-split-'));
  const names = ['HOME', 'SHARED_HOME', 'LIBRARY', 'SAVED', 'EXPORTS', 'TRASH_DIR'];
  const saved = new Map(names.map((name) => [`OPENFILM_${name}`, process.env[`OPENFILM_${name}`]]));
  for (const name of names) process.env[`OPENFILM_${name}`] = join(scratch, name.toLowerCase());
  let studio, browser;
  try {
    const root = join(process.env.OPENFILM_LIBRARY, 'Editing');
    await mkdir(join(root, 'assets'), { recursive: true });
    execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=160x90:rate=25:duration=4', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', join(root, 'assets/clip.mp4')]);
    const path = join(root, 'film.html');
    await writeFile(path, filmHtml({ stage: { w: 640, h: 360 }, tracks: [{ clips: [{ id: 'clip', src: 'assets/clip.mp4', time: [0, 4] }] }] }));
    const film = async () => readFilmFile(await readFile(path, 'utf8')).value;
    const project = await openProject(root);
    studio = await startStudio({ port: 0, openBrowser: () => {}, editorDir: process.env.OPENFILM_TEST_EDITOR_DIR });
    browser = await chromium.launch({ headless: true, args: ['--use-angle=swiftshader'] });
    const page = await browser.newPage({ viewport: { width: 1600, height: 1000 }, locale: 'en-US' });
    page.setDefaultTimeout(10_000);
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.addInitScript(() => { localStorage.setItem('openfilm.language', 'en'); });
    const until = async (check, why) => {
      for (let i = 0; i < 100; i++) { if (await check()) return; await page.waitForTimeout(50); }
      assert.fail(why);
    };
    await page.goto(`${studio.origin}/projects/${project.id}?key=${studio.key}`);
    const timeline = page.locator('[data-timeline]');
    const ruler = timeline.getByRole('slider', { name: 'Drag the playhead' });
    const video = timeline.locator('[data-block-kind="video"]').first();
    await video.click({ position: { x: 28, y: 12 } });
    const b = await video.boundingBox();
    const bar = await ruler.boundingBox();
    await page.mouse.click(b.x + (b.width + 1) / 4, bar.y + 10);
    const head = Number(await ruler.getAttribute('aria-valuenow'));
    assert.ok(Math.abs(head - 1000) < 75);
    await page.keyboard.press('s');
    await page.mouse.move(b.x + (b.width + 1) / 2, b.y + 18);
    const line = timeline.locator('[data-timeline-skimmer]');
    await line.waitFor({ state: 'visible' });
    const skim = Number(await line.getAttribute('data-ms'));
    assert.ok(Math.abs(skim - 2000) < 75);
    await page.keyboard.press('ControlOrMeta+b');
    const clips = async () => (await film()).tracks[0].clips;
    await until(async () => (await clips()).length === 2, 'split at the mouse preview');
    assert.ok(Math.abs((await clips())[0].time[1] * 1000 - skim) < 40);
    assert.equal(Number(await ruler.getAttribute('aria-valuenow')), head);
    await page.mouse.move(10, 10);
    await page.keyboard.press('ControlOrMeta+z');
    await until(async () => (await clips()).length === 1, 'undo the split');
    await video.click({ position: { x: 28, y: 12 } });
    await page.keyboard.press('Shift+f');
    await until(async () => (await clips()).some(c => c.src.endsWith('.png')), 'freeze the selected video');
    const still = (await clips()).find(c => c.src.endsWith('.png'));
    assert.deepEqual(still.time, [0, 3]);
    await page.keyboard.press('ControlOrMeta+z');
    await until(async () => (await clips()).length === 1, 'undo the freeze');
    assert.equal((await clips())[0].src, 'assets/clip.mp4');
    assert.deepEqual(errors, []);
  } finally {
    await browser?.close();
    await studio?.close();
    for (const [name, value] of saved) { if (value === undefined) delete process.env[name]; else process.env[name] = value; }
    await rm(scratch, { recursive: true, force: true, maxRetries: 5 });
  }
});

test('a modifier held does not let the mouse preview go: ⌘B cuts where it shows as the mouse moves, again with the key still down, and over the ruler', { timeout: 90_000 }, async () => {
  const scratch = await mkdtemp(join(tmpdir(), 'of-skim-held-'));
  const names = ['HOME', 'SHARED_HOME', 'LIBRARY', 'SAVED', 'EXPORTS', 'TRASH_DIR'];
  const saved = new Map(names.map((name) => [`OPENFILM_${name}`, process.env[`OPENFILM_${name}`]]));
  for (const name of names) process.env[`OPENFILM_${name}`] = join(scratch, name.toLowerCase());
  let studio, browser;
  try {
    const root = join(process.env.OPENFILM_LIBRARY, 'Held');
    await mkdir(root, { recursive: true });
    await writeFile(join(root, 'card.html'), '<!doctype html><body style="margin:0;background:#123"><script>window.film={duration:12,width:320,height:180,frame(){}}</script>');
    const path = join(root, 'film.html');
    await writeFile(path, filmHtml({ stage: { w: 320, h: 180 }, tracks: [{ clips: [{ id: 'main', src: 'card.html', time: [0, 12] }] }] }));
    const clips = async () => readFilmFile(await readFile(path, 'utf8')).value.tracks[0].clips;
    const project = await openProject(root);
    studio = await startStudio({ port: 0, openBrowser: () => {}, editorDir: process.env.OPENFILM_TEST_EDITOR_DIR });
    browser = await chromium.launch({ headless: true, args: ['--use-angle=swiftshader'] });
    const page = await browser.newPage({ viewport: { width: 1600, height: 1000 }, locale: 'en-US', reducedMotion: 'reduce' });
    page.setDefaultTimeout(10_000);
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.addInitScript(() => {
      /* with the app's chat, so the ruler has its own use for the key ⌘B is pressed with (a ⌘-click refers a moment) */
      window.referred = [];
      window.openfilmHost = {
        version: 1, refer: (ref) => window.referred.push(ref), onSelection: () => {},
        onCommand: (receive) => { window.studioCommand = receive; },
      };
      localStorage.setItem('openfilm.language', 'en');
      localStorage.setItem('openfilm.timeline.skimming', '1');
      localStorage.setItem('openfilm.timeline.snap', '0');
    });
    await page.goto(`${studio.origin}/projects/${project.id}?key=${studio.key}`);
    const timeline = page.locator('[data-timeline]');
    const ruler = timeline.locator('[role="slider"]').first();
    const line = timeline.locator('[data-timeline-skimmer]');
    const block = timeline.locator('[data-block-id="card#0.0"]');
    await block.waitFor();
    const box = await block.boundingBox();
    const bar = await ruler.boundingBox();
    const xAt = (ms) => box.x + (box.width + 1) * ms / 12000;
    const onClips = box.y + box.height / 2;
    const onRuler = bar.y + bar.height / 2;
    const mod = process.platform === 'darwin' ? 'Meta' : 'Control';
    const playhead = async () => Number(await ruler.getAttribute('aria-valuenow'));
    /* the moment the preview shows once it shows one `near` says is right (a move is drawn a frame later) */
    const shown = async (near, what) => {
      for (let i = 0; i < 100; i += 1) {
        const at = await line.evaluate((el) => (el.style.display === 'none' ? NaN : Number(el.dataset.ms)));
        if (Number.isFinite(at) && near(at)) return at;
        await page.waitForTimeout(30);
      }
      assert.fail(`the mouse preview never showed ${what}`);
    };
    const hover = async (ms, y) => {
      await page.mouse.move(xAt(ms) + 40, y);
      await page.mouse.move(xAt(ms), y);
      return shown((now) => Math.abs(now - ms) < 60, `a moment near ${ms} ms`);
    };
    /* the film on disk once the track has `count` clips */
    const written = async (count, tries = 100) => {
      for (let i = 0; i < tries; i += 1) {
        const now = await clips();
        if (now.length === count) return now;
        await page.waitForTimeout(50);
      }
      assert.fail(`film.html never had ${count} clips: ${JSON.stringify(await clips())}`);
    };
    /* the clips `now` are the 12 s clip cut at the moments `cuts` (ms) */
    const cutAt = (now, cuts, what) => {
      const edges = [0, ...cuts.map((ms) => ms / 1000), 12];
      now.forEach((clip, n) => {
        for (const [got, want] of [[clip.at ?? 0, edges[n]], [clip.time[0], edges[n]], [clip.time[1], edges[n + 1]]]) {
          assert.ok(Math.abs(got - want) < 1e-3, `${what}: clip ${n} of ${JSON.stringify(now)} against ${edges}`);
        }
      });
    };
    const undo = async (count) => { await page.keyboard.press('ControlOrMeta+z'); await written(count); };
    await page.evaluate(() => window.studioCommand({ type: 'seek', time: 3 }));
    await timeline.locator('[role="slider"][aria-valuenow="3000"]').first().waitFor();

    /* the key goes down and the mouse moves before B: the preview follows it, and the cut is where it shows (it was
       let go by the move, and the cut fell at the playhead) */
    const held = await hover(9000, onClips);
    await page.keyboard.down(mod);
    await page.mouse.move(xAt(9300), onClips);
    const moved = await shown((now) => now !== held && Math.abs(now - 9300) < 60, 'the moment the mouse moved to with the key held');
    await page.keyboard.press('b');
    cutAt(await written(2), [moved], 'the cut is where the preview went with the key held');
    /* with the key still down it shows the next cut's moment too. A press while the cut before it is still being
       saved is let go, and the film is on disk a moment before the page hears so: B is pressed until this cut is there */
    await page.mouse.move(xAt(10500), onClips);
    const next = await shown((now) => Math.abs(now - 10500) < 60, 'a moment again after a cut, with the key still held');
    let twice = null;
    for (let tries = 0; tries < 5 && !twice; tries += 1) {
      await page.keyboard.press('b');
      twice = await written(3, 30).catch(() => null);
    }
    await page.keyboard.up(mod);
    cutAt(twice ?? await written(3), [moved, next], 'a second cut with the key still held');
    assert.equal(await playhead(), 3000, 'the playhead stays');
    await undo(2);
    await undo(1);

    /* over the ruler the same key draws the moment a click would refer to the chat: the preview goes on beside it,
       its own time hidden so that moment's can be read, the cut is where it shows, and nothing is referred */
    await hover(7500, onRuler);
    await page.keyboard.down(mod);
    await page.mouse.move(xAt(7800), onRuler);
    const pointed = await shown((now) => Math.abs(now - 7800) < 60, 'the moment the mouse moved to on the ruler with the key held');
    await page.waitForFunction(() => getComputedStyle(document.querySelector('[data-timeline-skimmer] span')).visibility === 'hidden');
    await page.keyboard.press('b');
    await page.keyboard.up(mod);
    cutAt(await written(2), [pointed], 'the cut is where the preview is on the ruler with the key held');
    await page.waitForFunction(() => getComputedStyle(document.querySelector('[data-timeline-skimmer] span')).visibility === 'visible');
    assert.deepEqual(await page.evaluate(() => window.referred), [], 'a cut refers nothing');
    assert.equal(await playhead(), 3000);
    assert.deepEqual(errors, []);
  } finally {
    await browser?.close();
    await studio?.close();
    for (const [name, value] of saved) { if (value === undefined) delete process.env[name]; else process.env[name] = value; }
    await rm(scratch, { recursive: true, force: true, maxRetries: 5 });
  }
});
