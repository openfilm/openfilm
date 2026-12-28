import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright-core';
import { filmHtml } from '@openfilm/film';
import { openProject } from 'openfilm/kernel/server/projects';
import { startStudio } from 'openfilm/server';

const PAGE = '<!doctype html><body style="margin:0;background:#246"><div id="words" style="position:absolute;left:60px;top:40px;width:200px;height:60px;font:40px sans-serif;color:#fff">Hello</div><script>window.film = { duration: 4, frame() {} };</script></body>';

test('Mark on, a box drawn on the picture goes to the chat and selects nothing; off, it selects; the safe area comes and goes by its key', { timeout: 120_000 }, async (t) => {
  const scratch = await mkdtemp(join(tmpdir(), 'of-mark-picture-'));
  const names = ['HOME', 'SHARED_HOME', 'LIBRARY', 'SAVED', 'EXPORTS'];
  const saved = new Map(names.map((name) => [`OPENFILM_${name}`, process.env[`OPENFILM_${name}`]]));
  for (const name of names) process.env[`OPENFILM_${name}`] = join(scratch, name.toLowerCase());
  let studio, browser;
  t.after(async () => {
    await browser?.close();
    await studio?.close();
    for (const [key, value] of saved) { if (value === undefined) delete process.env[key]; else process.env[key] = value; }
    await rm(scratch, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  });
  const root = join(process.env.OPENFILM_LIBRARY, 'Mark');
  await mkdir(root, { recursive: true });
  await writeFile(join(root, 'page.html'), PAGE);
  await writeFile(join(root, 'film.html'), filmHtml({ stage: { w: 640, h: 360 }, tracks: [{ clips: [{ id: 'page', src: 'page.html', time: [0, 4] }] }] }));
  const written = await readFile(join(root, 'film.html'), 'utf8');
  const project = await openProject(root);
  studio = await startStudio({ port: 0, openBrowser: () => {}, editorDir: process.env.OPENFILM_TEST_EDITOR_DIR });
  browser = await chromium.launch({ headless: true, args: ['--use-angle=swiftshader'] });
  const open = async (chat) => {
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 }, locale: 'en-US', reducedMotion: 'reduce' });
    page.setDefaultTimeout(Number(process.env.OPENFILM_BROWSER_TIMEOUT_MS) || 20_000);
    await page.addInitScript((chat) => {
      window.referred = [];
      if (chat) window.openfilmHost = { version: 1, refer: (ref) => window.referred.push(ref), onCommand: () => {} };
    }, chat);
    await page.goto(`${studio.origin}/projects/${project.id}?key=${studio.key}`);
    await page.locator('[data-block-id]').first().waitFor({ state: 'visible' });
    await page.locator('[data-viewer-picture] iframe[title="film"]:not([data-loading])').waitFor();
    return page;
  };
  const page = await open(true);
  const button = page.locator('[data-mark-picture]');
  const layer = page.locator('[data-film-select]');
  const pressed = () => button.getAttribute('aria-pressed');
  const referred = () => page.evaluate(() => window.referred.length);
  const cursor = () => layer.evaluate((el) => getComputedStyle(el).cursor);
  const box = await page.locator('[data-viewer-picture] iframe[title="film"]').boundingBox();
  assert.ok(box);
  const at = (x, y) => [box.x + box.width * x, box.y + box.height * y];
  const drag = async () => {
    await page.mouse.move(...at(0.04, 0.05));
    await page.mouse.down();
    await page.mouse.move(...at(0.3, 0.2), { steps: 4 });
    await page.mouse.move(...at(0.5, 0.4), { steps: 4 });
    await page.mouse.up();
  };
  /* the frame round what is selected on the picture */
  const frame = page.locator('[data-film-select] [data-layer-kind]');

  assert.equal(await pressed(), 'false', 'a film opens with Mark off');
  await drag();
  await frame.first().waitFor({ state: 'attached' });
  assert.equal(await referred(), 0, 'off, a box selects and nothing goes to the chat');
  await page.keyboard.press('Escape');
  await frame.first().waitFor({ state: 'detached' });

  await button.click();
  assert.equal(await pressed(), 'true');
  assert.equal(await cursor(), 'crosshair');
  await drag();
  await page.waitForFunction(() => window.referred.length === 1);
  await drag();
  await page.waitForFunction(() => window.referred.length === 2);
  assert.equal(await pressed(), 'true', 'it stays on for the next place');
  assert.equal(await frame.count(), 0, 'on, nothing is selected');
  await page.mouse.dblclick(...at(0.2, 0.15));
  await page.waitForTimeout(300);
  assert.equal(await frame.count(), 0, 'nor by pressing twice');
  assert.equal(await referred(), 2, 'a press that draws no box points at nothing');

  await page.keyboard.press('Escape');
  assert.equal(await pressed(), 'false', 'Esc ends it');
  await page.keyboard.press('h');
  assert.equal(await pressed(), 'true', 'its key puts it on');
  await page.keyboard.press('h');
  assert.equal(await pressed(), 'false');
  await drag();
  await frame.first().waitFor({ state: 'attached' });
  assert.equal(await referred(), 2, 'off again, a box selects');

  /* something in hand: a box is drawn over its frame, which is not moved */
  await page.keyboard.press('h');
  await page.mouse.move(...at(0.2, 0.18));
  await page.mouse.down();
  await page.mouse.move(...at(0.6, 0.6), { steps: 5 });
  await page.mouse.up();
  await page.waitForFunction(() => window.referred.length === 3);
  await page.keyboard.press('Escape');
  assert.ok(await frame.count() > 0, 'Esc ends Mark and leaves what is selected');
  assert.equal(await readFile(join(root, 'film.html'), 'utf8'), written, 'nothing of it is written');

  const lines = page.locator('[data-safe-area]');
  assert.equal(await lines.count(), 0);
  await page.keyboard.press('Shift+G');
  const [inner, outer] = await lines.locator('span').evaluateAll((els) => els.map((el) => el.getBoundingClientRect().x)).then((x) => x.reverse());
  assert.ok(Math.abs(outer - box.x - box.width * 0.05) < 1.5 && Math.abs(inner - box.x - box.width * 0.1) < 1.5, `5% and 10% in: ${outer} ${inner}`);
  assert.equal(await page.getByRole('button', { name: /safe area/i }).count(), 0, 'no button of its own');
  await page.keyboard.press('Shift+G');
  assert.equal(await lines.count(), 0);

  const alone = await open(false);
  assert.equal(await alone.locator('[data-mark-picture]').count(), 0, 'without a chat there is nothing to mark for');
});
