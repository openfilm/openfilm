import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright-core';
import { filmHtml } from '@openfilm/film';
import { openProject } from 'openfilm/kernel/server/projects';
import { startStudio } from 'openfilm/server';

test('caption cues reach the chat as subtitles by menu, keyboard and drag, alone or with clips (#815)', { timeout: 60_000 }, async () => {
  const scratch = await mkdtemp(join(tmpdir(), 'of-caption-refer-'));
  const names = ['HOME', 'SHARED_HOME', 'LIBRARY', 'SAVED', 'EXPORTS', 'TRASH_DIR'];
  const saved = new Map(names.map(name => [`OPENFILM_${name}`, process.env[`OPENFILM_${name}`]]));
  for (const name of names) process.env[`OPENFILM_${name}`] = join(scratch, name.toLowerCase());
  let studio, browser;
  try {
    const root = join(process.env.OPENFILM_LIBRARY, 'Caption references');
    await mkdir(root, { recursive: true });
    const captions = 'WEBVTT\n\none\n00:00:00.500 --> 00:00:01.500\n<b>First</b> line\n\ntwo\n00:00:02.000 --> 00:00:03.000\n<00:00:02.000>第二句\n';
    await writeFile(join(root, 'captions.vtt'), captions);
    await writeFile(join(root, 'other.vtt'), 'WEBVTT\n\none\n00:00:00.500 --> 00:00:01.500\nAnother track\n'
      + '\ntwo\n00:00:03.000 --> 00:00:04.000\nAnn\n\nthree\n00:00:03.000 --> 00:00:04.000\nBen\n');
    await writeFile(join(root, 'card.svg'), '<svg xmlns="http://www.w3.org/2000/svg" width="320" height="180"><rect width="320" height="180" fill="#486b8e"/></svg>');
    await writeFile(join(root, 'film.html'), filmHtml({ stage: { w: 320, h: 180 }, tracks: [
      { clips: [], captions: { src: 'captions.vtt', kind: 'captions' } },
      { clips: [], captions: { src: 'other.vtt', kind: 'captions' } },
      { clips: [{ id: 'card', src: 'card.svg', time: [0, 4] }] },
    ] }));
    const project = await openProject(root);
    studio = await startStudio({ port: 0, openBrowser: () => {}, editorDir: process.env.OPENFILM_TEST_EDITOR_DIR });
    browser = await chromium.launch({ headless: true, args: ['--use-angle=swiftshader'] });
    const page = await browser.newPage({ viewport: { width: 1600, height: 1000 }, locale: 'en-US', reducedMotion: 'reduce' });
    page.setDefaultTimeout(10_000);
    await page.addInitScript(() => {
      localStorage.setItem('openfilm.language', 'en');
      window.referred = [];
      window.openfilmHost = {
        version: 1, refer: ref => window.referred.push(ref.data),
        onSelection: selection => { window.lastSelection = selection; },
      };
    });
    await page.goto(`${studio.origin}/projects/${project.id}?key=${studio.key}`);
    const first = page.locator('[data-block-id="cue:captions.vtt#one"]');
    const second = page.locator('[data-block-id="cue:captions.vtt#two"]');
    const position = { x: 20, y: 10 };
    const key = process.platform === 'darwin' ? 'Meta+l' : 'Control+l';
    const take = () => page.evaluate(() => window.referred.splice(0));
    const byMenu = async (block) => {
      await block.click({ button: 'right', position });
      await page.getByRole('menuitem', { name: /^Reference in chat/ }).click();
      return take();
    };
    const lines = [
      { kind: 'subtitle', text: 'First line', start: 0.5, end: 1.5, index: 1, track: 0 },
      { kind: 'subtitle', text: '第二句', start: 2, end: 3, index: 2, track: 0 },
    ];
    assert.deepEqual(await byMenu(first), [lines[0]]);
    await second.click({ modifiers: ['Shift'], position });
    assert.deepEqual(await byMenu(second), lines);
    await page.keyboard.press(key);
    assert.deepEqual(await take(), lines);

    /* A drop on the app's panel refers the selection without moving it. */
    await page.evaluate(() => {
      const panel = document.createElement('div');
      panel.dataset.studioHostPanel = '';
      panel.style.cssText = 'position:fixed;left:0;top:120px;width:150px;height:120px;z-index:10000';
      document.body.append(panel);
    });
    const box = await second.boundingBox();
    await page.mouse.move(box.x + position.x, box.y + position.y);
    await page.mouse.down();
    await page.mouse.move(80, 180, { steps: 10 });
    await page.mouse.up();
    assert.deepEqual(await take(), lines);
    assert.equal(await readFile(join(root, 'captions.vtt'), 'utf8'), captions);

    /* A cue on a different track can have the same id and times. The clip and every cue are each sent once. */
    await page.locator('[data-block-id="cue:other.vtt#one"]').click({ modifiers: ['Shift'], position });
    await page.locator('[data-block-id^="card#"]').first().click({ modifiers: ['Shift'], position });
    await page.waitForFunction(() => window.lastSelection?.refs.length === 4);
    assert.equal(await page.evaluate(() => new Set(window.lastSelection.refs.map(ref => ref.id)).size), 4, 'same-time translations have distinct pills');
    await page.keyboard.press(key);
    const mixed = await take();
    assert.deepEqual(mixed, await page.evaluate(() => window.lastSelection.refs.map(ref => ref.data)));
    assert.deepEqual(mixed.filter(ref => ref.kind === 'subtitle'), [
      ...lines, { kind: 'subtitle', text: 'Another track', start: 0.5, end: 1.5, index: 1, track: 1 },
    ]);
    assert.deepEqual(mixed.filter(ref => ref.kind === 'clip').map(ref => ref.id), ['card']);

    // Studio uses the link as the chat id. Equal spans on a single track must survive the chat's map too.
    await page.keyboard.press(process.platform === 'darwin' ? 'Meta+a' : 'Control+a');
    await page.waitForFunction(() => window.lastSelection?.refs.length === 6);
    const distinct = await page.evaluate(() => [...new Map(window.lastSelection.refs.map(ref => [ref.id, ref.data.text])).values()]);
    assert.equal(distinct.length, 6);
    assert.ok(distinct.includes('Ann') && distinct.includes('Ben'));
  } finally {
    await browser?.close();
    await studio?.close();
    for (const [name, value] of saved) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
    await rm(scratch, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
});
