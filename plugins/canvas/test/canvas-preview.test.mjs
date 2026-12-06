// A file drawn only to be looked at by the plugin whose workbench opens it (components/surfaces FilePreview): the
// canvas's module brings `Preview`, which draws a board told it (an example's, on its page in the Community), the
// files it names read where `fileUrl` says. The shell finds it by the plugin's manifest (`opens`, its `browser`
// module), never by the canvas's code.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright-core';
import { filmHtml } from '@openfilm/film';
import { openProject } from 'openfilm/kernel/server/projects';
import { startStudio } from 'openfilm/server';

test("the canvas's module draws a board only to be looked at, found by its plugin's manifest", { timeout: 120_000 }, async () => {
  const scratch = await mkdtemp(join(tmpdir(), 'of-canvas-preview-'));
  const names = ['HOME', 'SHARED_HOME', 'LIBRARY', 'SAVED', 'EXPORTS', 'TRASH_DIR'];
  const saved = new Map(names.map((name) => [`OPENFILM_${name}`, process.env[`OPENFILM_${name}`]]));
  for (const name of names) process.env[`OPENFILM_${name}`] = join(scratch, name.toLowerCase());
  let studio, browser;
  try {
    const root = join(/** @type {string} */ (process.env.OPENFILM_LIBRARY), 'Board');
    await mkdir(root, { recursive: true });
    await writeFile(join(root, 'film.html'), filmHtml({ stage: { w: 1280, h: 720 }, tracks: [] }));
    const project = await openProject(root);
    studio = await startStudio({ port: 0, openBrowser: () => {}, editorDir: process.env.OPENFILM_TEST_EDITOR_DIR });

    /* the shell's way to it: the plugin on whose manifest opens the project's board, and its `browser` module */
    const listed = await fetch(`${studio.origin}/api/plugins`, { headers: { 'x-studio-key': studio.key } }).then((r) => r.json());
    const canvas = listed.plugins.find((/** @type {{ opens?: string[] }} */ p) => p.opens?.includes('.openfilm/canvas.json'));
    assert.ok(canvas?.on && canvas.element, 'a plugin on opens the board and brings an element');

    browser = await chromium.launch({ headless: true, args: ['--use-angle=swiftshader'] });
    const page = await browser.newPage({ viewport: { width: 1200, height: 800 }, locale: 'en-US', reducedMotion: 'reduce' });
    page.setDefaultTimeout(15_000);
    const errors = /** @type {string[]} */ ([]);
    page.on('pageerror', (error) => errors.push(error.message));
    await page.goto(`${studio.origin}/projects/${project.id}?key=${studio.key}`);
    await page.locator('[data-work-mode]').first().waitFor();

    const board = {
      nodes: [
        { id: 'a', x: 0, y: 0, text: 'a lighthouse at dawn' },
        { id: 'b', x: 420, y: 0, text: 'the keeper climbs' },
      ],
      edges: [{ id: 'e', from: 'a', to: 'b' }],
    };
    const drawn = await page.evaluate(async ({ url, board }) => {
      /* as previewTag does: its module loaded, its `Preview` defined, one put in a box and told the board */
      const module = await import(url);
      if (typeof module.Preview !== 'function') return { preview: false, nodes: 0, text: '' };
      customElements.define('test-board-preview', module.Preview);
      const box = Object.assign(document.createElement('div'), { style: 'position:fixed;left:0;top:0;width:900px;height:600px;z-index:99' });
      const element = /** @type {HTMLElement & { content?: unknown, fileUrl?: (path: string) => string }} */ (document.createElement('test-board-preview'));
      Object.assign(element, { content: board, fileUrl: (/** @type {string} */ path) => `/nowhere/${path}` });
      Object.assign(element.style, { position: 'absolute', inset: '0' });
      box.append(element);
      document.body.append(box);
      for (let i = 0; i < 100 && element.querySelectorAll('.react-flow__node').length < 2; i += 1) await new Promise((r) => setTimeout(r, 100));
      return { preview: true, nodes: element.querySelectorAll('.react-flow__node').length, text: element.textContent ?? '' };
    }, { url: canvas.element, board });
    assert.equal(drawn.preview, true, 'its module exports Preview');
    assert.equal(drawn.nodes, 2, 'each node of the board drawn');
    assert.match(drawn.text, /a lighthouse at dawn/);
    assert.deepEqual(errors, []);
  } finally {
    await browser?.close();
    await studio?.close();
    for (const [name, value] of saved) { if (value === undefined) delete process.env[name]; else process.env[name] = value; }
    await rm(scratch, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
});
