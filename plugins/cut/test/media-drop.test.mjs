import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright-core';
import { filmHtml, readFilmFile } from '@openfilm/film';
import { openProject } from 'openfilm/kernel/server/projects';
import { startStudio } from 'openfilm/server';

test(
  'media pane imports each dropped file once and keeps folder drag previews intact',
  { timeout: 90000 },
  async () => {
    const scratch = await mkdtemp(join(tmpdir(), 'of-media-drop-'));
    const names = ['HOME', 'SHARED_HOME', 'LIBRARY', 'SAVED', 'EXPORTS'];
    const saved = new Map(names.map((name) => [`OPENFILM_${name}`, process.env[`OPENFILM_${name}`]]));
    for (const name of names) process.env[`OPENFILM_${name}`] = join(scratch, name.toLowerCase());
    let studio, browser;
    try {
      const root = join(process.env.OPENFILM_LIBRARY, 'Drop test');
      await mkdir(join(root, 'assets'), { recursive: true });
      await writeFile(join(root, 'film.html'), filmHtml({ stage: { w: 640, h: 360 }, tracks: [] }));
      const project = await openProject(root);
      studio = await startStudio({ port: 0, openBrowser: () => {}, editorDir: process.env.OPENFILM_TEST_EDITOR_DIR });
      browser = await chromium.launch({ headless: true, args: ['--use-angle=swiftshader'] });
      const page = await browser.newPage({ viewport: { width: 1600, height: 1000 }, locale: 'en-US' });
      const errors = [];
      page.on('pageerror', (e) => errors.push(e.message));
      await page.addInitScript(() => {
        localStorage.setItem('openfilm.language', 'en');
        localStorage.setItem('openfilm.workspace.page.v1', JSON.stringify({ assets: true, chat: true, libraryDock: 'chat', chatSide: 'left', assetsWidth: 320, libraryHeight: 280, chatWidth: 420 }));
      });
      await page.goto(`${studio.origin}/projects/${project.id}?key=${studio.key}`);
      const pane = page.locator('[data-media-dropzone]:visible').first();
      await pane.waitFor();
      const drop = async (names, itemsOnly = false) => {
        const data = await page.evaluateHandle((names) => {
          const d = new DataTransfer();
          for (const name of names)
            d.items.add(
              new File(
                [
                  '<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16"><rect width="16" height="16" fill="red"/></svg>',
                ],
                name,
                { type: 'image/svg+xml' },
              ),
            );
          return d;
        }, names);
        await pane.dispatchEvent('dragenter', { dataTransfer: data });
        await pane.dispatchEvent('dragover', { dataTransfer: data });
        await pane.locator('[data-media-drop-overlay]').waitFor();
        if (itemsOnly) await data.evaluate((data) => Object.defineProperty(data, 'files', { value: [] }));
        const card = pane.getByRole('button', { name: 'Import media', exact: true }).last();
        await ((await card.count()) ? card : pane).dispatchEvent('drop', { dataTransfer: data });
        await data.dispose();
        for (let i = 0; i < 100; i++) {
          const files = await readdir(join(root, 'assets'));
          if (names.every((name) => files.includes(name))) return;
          await page.waitForTimeout(100);
        }
        assert.fail(`files not imported: ${names}`);
      };
      await drop(['one.svg', 'two.svg']);
      await page.locator('[data-media-path="assets/one.svg"]').waitFor();
      await drop(['three.svg'], true);
      assert.deepEqual((await readdir(join(root, 'assets'))).filter((name) => name.endsWith('.svg')).sort(), [
        'one.svg',
        'three.svg',
        'two.svg',
      ]);
      const doc = readFilmFile(await readFile(join(root, 'film.html'), 'utf8')).doc;
      assert.equal(doc.tracks.flatMap((t) => t.clips).length, 0, 'dropping onto media does not also insert clips');
      await mkdir(join(root, 'assets', 'Rushes'));
      await mkdir(join(root, 'assets', 'Archive'));
      await page.reload();
      await checkFolderDrag(page, pane);
      assert.deepEqual(errors, []);
    } finally {
      await browser?.close();
      await studio?.close();
      for (const [name, value] of saved) {
        if (value === undefined) delete process.env[name];
        else process.env[name] = value;
      }
      await rm(scratch, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
    }
  },
);

// The native drag snapshot clips the selection ring at the left and right edges of a folder.
async function checkFolderDrag(page, pane) {
  const folder = pane.locator('[data-media-folder][data-media-key="assets/Rushes"]');
  const target = pane.locator('[data-media-folder][data-media-key="assets/Archive"]');
  await folder.click();
  const face = folder.locator('.folder-tile[data-on]');
  const box = await face.boundingBox();
  const dataTransfer = await page.evaluateHandle(() => new DataTransfer());
  await folder.dispatchEvent('dragstart', { dataTransfer, clientX: Math.round(box.x), clientY: Math.round(box.y) });
  await page.locator('body').dispatchEvent('dragover', { dataTransfer, clientX: 500, clientY: 350 });
  const preview = page.locator('body > [aria-hidden="true"] [data-media-folder] .folder-tile[data-on]');
  await preview.waitFor({ timeout: 2000 });
  const ghost = await preview.boundingBox();
  assert.ok(Math.abs(ghost.x - 500) < 1 && Math.abs(ghost.y - 350) < 1, 'the same point stays under the pointer');
  assert.ok(Math.abs(ghost.width - box.width) < 1);
  assert.ok(await preview.evaluate((tile) => {
    for (let el = tile.parentElement; el !== document.body; el = el.parentElement) {
      if (getComputedStyle(el).overflow !== 'visible') return false;
    }
    return getComputedStyle(tile).pointerEvents === 'none';
  }), 'the drag picture leaves room for the outer ring and does not intercept drops');
  const open = pane.locator('.folder-art[data-open]');
  await target.dispatchEvent('dragover', { dataTransfer });
  await target.locator('.folder-art[data-open]').waitFor();
  await folder.dispatchEvent('dragover', { dataTransfer });
  await open.waitFor({ state: 'detached', timeout: 2000 });
  await target.dispatchEvent('dragover', { dataTransfer });
  await open.waitFor();
  await folder.dispatchEvent('dragend', { dataTransfer });
  await dataTransfer.dispose();
  await open.waitFor({ state: 'detached', timeout: 2000 });
  assert.equal(await preview.count(), 0);
  assert.ok(await face.isVisible(), 'the original stays selected when the drag is cancelled');
}
