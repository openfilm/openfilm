import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright-core';
import { filmHtml } from '@openfilm/film';
import { openProject } from 'openfilm/kernel/server/projects';
import { startStudio } from 'openfilm/server';
import { showWorkbench } from 'openfilm/testing/show-workbench';

test('a group output draws one wire and follows cards dragged in and out', { timeout: 90_000 }, async () => {
  const scratch = await mkdtemp(join(tmpdir(), 'of-canvas-group-'));
  const names = ['HOME', 'SHARED_HOME', 'LIBRARY', 'SAVED', 'EXPORTS', 'TRASH_DIR'];
  const saved = new Map(names.map((name) => [`OPENFILM_${name}`, process.env[`OPENFILM_${name}`]]));
  for (const name of names) process.env[`OPENFILM_${name}`] = join(scratch, name.toLowerCase());
  let studio, browser;
  try {
    const root = join(process.env.OPENFILM_LIBRARY, 'Board');
    await mkdir(join(root, '.openfilm'), { recursive: true });
    await writeFile(join(root, 'film.html'), filmHtml({ stage: { w: 1280, h: 720 }, tracks: [] }));
    await writeFile(join(root, '.openfilm', 'canvas.json'), JSON.stringify({
      nodes: [
        { id: 'g', x: 0, y: 0, w: 520, h: 500, group: 'References' },
        { id: 'n1', x: 40, y: 70, w: 240, h: 120, parent: 'g', text: 'First' },
        { id: 'n2', x: 0, y: 560, w: 240, h: 120, text: 'Second' },
        { id: 'out', x: 740, y: 50, make: 'image' },
      ], edges: [],
    }));
    const project = await openProject(root);
    studio = await startStudio({ port: 0, openBrowser: () => {}, editorDir: process.env.OPENFILM_TEST_EDITOR_DIR });
    browser = await chromium.launch({ headless: true, args: ['--use-angle=swiftshader'] });
    const page = await browser.newPage({ viewport: { width: 1400, height: 900 }, locale: 'en-US', reducedMotion: 'reduce' });
    await page.goto(`${studio.origin}/projects/${project.id}?key=${studio.key}`);
    page.setDefaultTimeout(10_000);
    await page.locator('[data-work-mode="cut"]').waitFor();
    await showWorkbench(page, 'canvas');
    await page.locator('[data-studio-canvas][data-canvas-ready="1"]').waitFor();
    const frame = page.getByTestId('rf__node-g');
    const plus = frame.locator('.react-flow__handle[data-handleid="out"]');
    const drag = async (source, target) => {
      const from = await source.boundingBox();
      await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
      await page.mouse.down();
      await page.mouse.move(target.x, target.y, { steps: 16 });
      await page.mouse.up();
    };
    await plus.waitFor();
    const out = await page.getByTestId('rf__node-out').boundingBox();
    const savedWith = (predicate) => page.waitForRequest((req) => req.method() === 'PUT' && req.url().includes('/boards/') && predicate(req.postDataJSON()));
    const wired = savedWith((doc) => doc.edges?.length === 1 && doc.edges[0].from === 'g' && doc.edges[0].to === 'out');
    await drag(plus, { x: out.x + 8, y: out.y + 80 });
    await wired;
    const note = page.getByTestId('rf__node-n2');
    const before = await note.boundingBox();
    const group = await frame.boundingBox();
    for (const inside of [true, false]) {
      const saved = savedWith((doc) => doc.nodes?.some((n) => n.id === 'n2' && n.parent === (inside ? 'g' : undefined)));
      await drag(note, inside ? { x: group.x + group.width / 2, y: group.y + group.height * .7 }
        : { x: before.x + before.width / 2, y: before.y + before.height / 2 });
      assert.equal((await saved).postDataJSON().edges.length, 1);
    }
  } finally {
    await browser?.close();
    await studio?.close();
    for (const [name, value] of saved) { if (value === undefined) delete process.env[name]; else process.env[name] = value; }
    await rm(scratch, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
});
