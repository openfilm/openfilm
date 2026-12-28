/**
 * Several files put in together stand by the numbers in their names (2 before 10), whatever order the system gives them
 * in: on the timeline, in the media pane, on the canvas. Several picked in the pane go down as the pane shows them,
 * whichever of them is held, on the track the one held is let go of on.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright-core';
import { filmHtml, readFilmFile } from '@openfilm/film';
import { openProject } from 'openfilm/kernel/server/projects';
import { startStudio } from 'openfilm/server';
import { showWorkbench } from 'openfilm/testing/show-workbench';

const MIXED = ['3.wav', '10.wav', '1.wav', '4.wav', '2.wav'];
const RIGHT = ['1.wav', '2.wav', '3.wav', '4.wav', '10.wav'];
const SVG = '<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16"><rect width="16" height="16" fill="red"/></svg>';

test('several files together go by the numbers in their names, and several picked as the pane shows them', { timeout: 120_000 }, async () => {
  const scratch = await mkdtemp(join(tmpdir(), 'of-media-order-'));
  const names = ['HOME', 'SHARED_HOME', 'LIBRARY', 'SAVED', 'EXPORTS', 'TRASH_DIR'];
  const saved = new Map(names.map((name) => [`OPENFILM_${name}`, process.env[`OPENFILM_${name}`]]));
  for (const name of names) process.env[`OPENFILM_${name}`] = join(scratch, name.toLowerCase());
  let studio, browser;
  try {
    const wav = join(scratch, 'one.wav');
    execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'sine=f=440:d=1', '-ar', '16000', wav]);
    const sound = await readFile(wav);
    const contents = Object.fromEntries([...MIXED.map((name) => [name, sound.toString('base64')]), ...MIXED.map((name) => [name.replace('wav', 'svg'), Buffer.from(SVG).toString('base64')])]);
    studio = await startStudio({ port: 0, openBrowser: () => {}, editorDir: process.env.OPENFILM_TEST_EDITOR_DIR });
    browser = await chromium.launch({ headless: true, args: ['--use-angle=swiftshader'] });
    const errors = [];
    /** A project of its own, with these files in it, dated as they are listed. */
    const open = async (name, inside = []) => {
      const root = join(process.env.OPENFILM_LIBRARY, name);
      await mkdir(join(root, 'assets'), { recursive: true });
      for (const [i, file] of inside.entries()) {
        await writeFile(join(root, 'assets', file), Buffer.from(contents[file], 'base64'));
        await utimes(join(root, 'assets', file), 1_700_000_000 + i, 1_700_000_000 + i);
      }
      await writeFile(join(root, 'film.html'), filmHtml({ stage: { w: 640, h: 360 }, tracks: [] }));
      const project = await openProject(root);
      const page = await browser.newPage({ viewport: { width: 1600, height: 1000 }, locale: 'en-US', reducedMotion: 'reduce' });
      page.setDefaultTimeout(Number(process.env.OPENFILM_BROWSER_TIMEOUT_MS) || 20_000);
      page.on('pageerror', (error) => errors.push(error.message));
      await page.addInitScript(() => {
        localStorage.setItem('openfilm.language', 'en');
        localStorage.setItem('openfilm.workspace.page.v1', JSON.stringify({ assets: true, chat: true, libraryDock: 'chat', chatSide: 'left', assetsWidth: 320, libraryHeight: 280, chatWidth: 420 }));
      });
      await page.goto(`${studio.origin}/projects/${project.id}?key=${studio.key}`);
      await page.locator('[data-timeline-empty]').waitFor();
      return { page, root };
    };
    const carry = (page, files) => page.evaluateHandle(({ files, contents }) => {
      const data = new DataTransfer();
      for (const name of files) data.items.add(new File([Uint8Array.from(atob(contents[name]), (c) => c.charCodeAt(0))], name, { type: name.endsWith('.wav') ? 'audio/wav' : 'image/svg+xml' }));
      return data;
    }, { files, contents });
    const letGo = async (page, dataTransfer) => {
      const empty = await page.locator('[data-timeline-empty]').boundingBox();
      for (const event of ['dragover', 'drop']) await page.locator('[data-timeline] .tl-scroll').dispatchEvent(event, { dataTransfer, clientX: empty.x + 60, clientY: empty.y + empty.height / 2 });
    };
    /** The film's tracks once it has `n` clips, each its files in the order they play. */
    const laid = async (root, n) => {
      for (let i = 0; i < 100; i++) {
        const { doc } = readFilmFile(await readFile(join(root, 'film.html'), 'utf8'));
        const tracks = doc.tracks.map((track) => [...track.clips].sort((a, b) => (a.at ?? 0) - (b.at ?? 0)).map((clip) => clip.src.replace('assets/', ''))).filter((track) => track.length);
        if (tracks.flat().length >= n) return tracks;
        await new Promise((done) => setTimeout(done, 100));
      }
      return assert.fail('nothing landed on the timeline');
    };
    const inPane = (page) => page.locator('[data-media-path]:visible').evaluateAll((all) => all.map((one) => one.dataset.mediaPath.replace('assets/', '')));
    const pick = async (page, files, held) => {
      const tile = (name) => page.locator(`[data-media-path="assets/${name}"]:visible`).first();
      await tile(files[0]).click();
      for (const name of files.slice(1)) await tile(name).click({ modifiers: ['ControlOrMeta'] });
      const data = await page.evaluateHandle(() => new DataTransfer());
      await tile(held).dispatchEvent('dragstart', { dataTransfer: data });
      return data;
    };

    await Promise.all([
      (async () => {
        const { page, root } = await open('Timeline');
        await letGo(page, await carry(page, MIXED));
        assert.deepEqual(await laid(root, 5), [RIGHT], 'from the computer onto the timeline');
      })(),
      (async () => {
        const { page } = await open('Pane');
        const pane = page.locator('[data-media-dropzone]:visible').first();
        await pane.waitFor();
        const dataTransfer = await carry(page, MIXED);
        for (const event of ['dragenter', 'dragover', 'drop']) await pane.dispatchEvent(event, { dataTransfer });
        await page.waitForFunction((n) => new Set([...document.querySelectorAll('[data-media-path]')].map((one) => one.dataset.mediaPath)).size >= n, MIXED.length);
        assert.deepEqual(await inPane(page), RIGHT, 'from the computer into the media pane');
      })(),
      (async () => {
        const { page, root } = await open('Picked', RIGHT);
        await letGo(page, await pick(page, ['4.wav', '10.wav', '1.wav', '3.wav', '2.wav'], '3.wav'));
        assert.deepEqual(await laid(root, 5), [RIGHT], 'picked in any order and held by any of them');
      })(),
      (async () => {
        /* a sound is shown first and a picture is held: each kind on its own track, in the pane's order */
        const { page, root } = await open('Both kinds', ['1.wav', '1.svg', '2.wav', '2.svg']);
        await letGo(page, await pick(page, ['2.svg', '2.wav', '1.wav', '1.svg'], '2.svg'));
        assert.deepEqual((await laid(root, 4)).sort(), [['1.svg', '2.svg'], ['1.wav', '2.wav']]);
      })(),
      (async () => {
        const { page } = await open('Canvas');
        await showWorkbench(page, 'canvas');
        const board = page.locator('[data-studio-canvas][data-canvas-ready="1"]');
        await board.waitFor();
        const box = await board.boundingBox();
        const dropped = MIXED.map((name) => name.replace('wav', 'svg'));
        const wrote = page.waitForRequest((request) => request.method() === 'PUT' && request.url().includes('/boards/') && request.postDataJSON().nodes?.filter((node) => node.path).length === dropped.length);
        const dataTransfer = await carry(page, dropped);
        for (const event of ['dragover', 'drop']) await board.locator('.react-flow__pane').dispatchEvent(event, { dataTransfer, clientX: box.x + 80, clientY: box.y + box.height / 2 });
        const cards = (await wrote).postDataJSON().nodes.sort((a, b) => a.x - b.x).map((node) => node.path.replace('assets/', ''));
        assert.deepEqual(cards, RIGHT.map((name) => name.replace('wav', 'svg')), 'from the computer onto the canvas, left to right');
      })(),
    ]);
    assert.deepEqual(errors, []);
  } finally {
    await browser?.close();
    await studio?.close();
    for (const [name, value] of saved) { if (value === undefined) delete process.env[name]; else process.env[name] = value; }
    await rm(scratch, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
});
