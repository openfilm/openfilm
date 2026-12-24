import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright-core';
import { filmHtml, readFilmFile } from '@openfilm/film';
import { writeVtt } from 'openfilm/kernel/webvtt';
import { openProject } from 'openfilm/kernel/server/projects';
import { startStudio } from 'openfilm/server';

test('undo waits for the speech caption color change instead of reverting the previous clip move', { timeout: 60_000 }, async () => {
  const release = Promise.withResolvers();
  const scratch = await mkdtemp(join(tmpdir(), 'of-caption-undo-'));
  const names = ['HOME', 'SHARED_HOME', 'LIBRARY', 'SAVED', 'EXPORTS'];
  const saved = new Map(names.map(n => [`OPENFILM_${n}`, process.env[`OPENFILM_${n}`]]));
  for (const n of names) process.env[`OPENFILM_${n}`] = join(scratch, n.toLowerCase());
  let studio, browser;
  try {
    const root = join(process.env.OPENFILM_LIBRARY, 'Caption history');
    await mkdir(root, { recursive: true });
    await writeFile(join(root, 'card.html'), '<!doctype html><body style="margin:0;background:#234"><script>window.film={duration:8,width:640,height:360,frame(){}}</script>');
    const file = join(root, 'captions.vtt');
    const original = writeVtt({ header: 'WEBVTT', notes: ['NOTE Captions of what is said in the film, made again of it after cuts.'],
      regions: [], styles: [], cues: [{ id: 'c1', start: 1, end: 4, settings: '', text: 'Speech' }] });
    await writeFile(file, original);
    await writeFile(join(root, 'film.html'), filmHtml({ stage: { w: 640, h: 360 }, tracks: [
      { clips: [], captions: { src: 'captions.vtt', kind: 'captions' } },
      { clips: [{ id: 'one', src: 'card.html', at: 1, time: [0, 4] }] },
    ] }));
    const project = await openProject(root);
    studio = await startStudio({ port: 0, openBrowser: () => {}, editorDir: process.env.OPENFILM_TEST_EDITOR_DIR });
    browser = await chromium.launch({ headless: true, args: ['--use-angle=swiftshader'] });
    const page = await browser.newPage({ viewport: { width: 1600, height: 1000 }, locale: 'en-US' });
    page.setDefaultTimeout(10_000);
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    await page.addInitScript(() => {
      localStorage.setItem('openfilm.language', 'en');
      localStorage.setItem('openfilm.timeline.snap', '0');
      localStorage.setItem('openfilm.timeline.mainTrackMagnet', '0');
      localStorage.setItem('openfilm.timeline.mainTrackLinkage', '0');
      localStorage.setItem('openfilm.workspace.current.v3', JSON.stringify({ version: 3, arrangements: { cut: { mode: 'cut', tree: null, assets: false, chat: true, libraryDock: 'chat', chatSide: 'left', assetsWidth: 320, libraryHeight: 280, chatWidth: 420, blocks: { timeline: { open: true, edge: 'bottom', size: 400 } } } } }));
    });
    const film = async () => readFilmFile(await readFile(join(root, 'film.html'), 'utf8')).value;
    const shots = async () => (await film()).tracks.find(t => t.clips.some(c => c.id === 'one')).clips;
    const until = async (check, why) => {
      for (let i = 0; i < 100; i++) { if (await check()) return; await page.waitForTimeout(50); }
      assert.fail(why);
    };
    const hasColor = async () => /#ff3366/i.test(await readFile(file, 'utf8'));
    const at = async () => (await shots())[0].at;
    await page.goto(`${studio.origin}/projects/${project.id}?key=${studio.key}`);
    const clip = page.locator('[data-block-kind="mg"][data-can-move="1"]').first();
    const cue = page.locator('[data-block-id="cue:captions.vtt#c1"]');
    await cue.waitFor();
    const b = await clip.boundingBox();
    await page.mouse.move(b.x + 30, b.y + 10);
    await page.mouse.down();
    await page.mouse.move(b.x + 110, b.y + 10, { steps: 12 });
    await page.mouse.up();
    await until(async () => await at() > 1.1, 'the shot moved');
    const moved = await at();
    await cue.click({ position: { x: 40, y: 10 } });
    await page.locator('[data-caption-apply-all]').waitFor();
    const color = page.getByRole('textbox', { name: 'Color', exact: true });
    // Hold the response after the color reached the file, just as a slow write would.
    const firstWrite = Promise.withResolvers();
    await page.route('**/caption-tracks/file', async route => {
      if (route.request().method() !== 'PUT') return route.continue();
      const response = await route.fetch();
      firstWrite.resolve();
      await release.promise;
      await route.fulfill({ response });
    });
    await color.fill('ff3366');
    await color.press('Enter');
    await firstWrite.promise;
    assert.ok(await hasColor());
    const undo = page.locator('button[aria-label^="Undo"]').first();
    await undo.click();
    release.resolve();
    await until(async () => !await hasColor() || await at() !== moved, 'undo took effect');
    assert.equal(await at(), moved, 'the first undo must leave the shot in place');
    assert.equal(await hasColor(), false);
    await undo.click();
    await until(async () => await at() === 1, 'the second undo restores the shot');
    const redo = page.locator('button[aria-label^="Redo"]').first();
    await redo.click();
    await until(async () => await at() === moved, 'redo restores the shot first');
    await redo.click();
    await until(hasColor, 'redo restores the new caption color');
    // A rejected color edit must not leave a phantom undo or clear a valid redo step.
    await undo.click();
    await until(async () => !await hasColor(), 'undo color again');
    await cue.click({ position: { x: 40, y: 10 } });
    await page.route('**/caption-tracks/file', route => route.fulfill({ status: 409, json: { error: 'Caption write refused' } }), { times: 1 });
    const refused = page.waitForResponse(r => r.url().endsWith('/caption-tracks/file') && r.status() === 409);
    await color.fill('22cc33');
    await color.press('Enter');
    await refused;
    await redo.click();
    await until(hasColor, 'redo survived the rejected write');
    assert.equal(await at(), moved);
    assert.deepEqual(errors, []);
  } finally {
    release.resolve();
    await browser?.close();
    await studio?.close();
    for (const [name, value] of saved) { if (value === undefined) delete process.env[name]; else process.env[name] = value; }
    await rm(scratch, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
});
