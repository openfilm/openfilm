import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright-core';
import { filmHtml, readFilmFile } from '@openfilm/film';
import { readVtt } from 'openfilm/kernel/webvtt';
import { openProject } from 'openfilm/kernel/server/projects';
import { startStudio } from 'openfilm/server';

test('a ruler choice beyond the end stays separate from the clock until paste, including captions and undo', { timeout: 90_000 }, async () => {
  const scratch = await mkdtemp(join(tmpdir(), 'of-tail-paste-'));
  const names = ['HOME', 'SHARED_HOME', 'LIBRARY', 'SAVED', 'EXPORTS', 'TRASH_DIR'];
  const saved = new Map(names.map((name) => [`OPENFILM_${name}`, process.env[`OPENFILM_${name}`]]));
  for (const name of names) process.env[`OPENFILM_${name}`] = join(scratch, name.toLowerCase());
  let studio, browser;
  try {
    studio = await startStudio({ port: 0, openBrowser: () => {}, editorDir: process.env.OPENFILM_TEST_EDITOR_DIR });
    browser = await chromium.launch({ headless: true, args: ['--use-angle=swiftshader'] });
    const page = await browser.newPage({ viewport: { width: 1480, height: 900 }, locale: 'en-US', reducedMotion: 'reduce' });
    page.setDefaultTimeout(12_000);
    await page.addInitScript(() => {
      window.openfilmHost = { version: 1, onSelection: (selection) => { window.lastSelection = selection; } };
      localStorage.setItem('openfilm.timeline.mainTrackMagnet', '0');
    });
    const press = (key) => page.keyboard.press(key);
    const ruler = page.locator('[data-timeline] [role="slider"]').first();
    const card = page.locator('[data-block-id^="card#"]').first();
    const cue = page.locator('[data-block-id^="cue:"]');
    const clockAt = (ms, total) => page.waitForFunction(({ ms, total }) => {
      const head = document.querySelector('[data-timeline] [role="slider"]');
      return Number(head?.getAttribute('aria-valuenow')) === ms && Number(head?.getAttribute('aria-valuemax')) === total
        && Math.round(window.lastSelection?.moment?.data.time * 1000) === ms;
    }, { ms, total });
    const open = async (name, captions = false) => {
      const root = join(process.env.OPENFILM_LIBRARY, name);
      await mkdir(root, { recursive: true });
      await writeFile(join(root, 'card.svg'), '<svg xmlns="http://www.w3.org/2000/svg" width="320" height="180"><rect width="320" height="180" fill="blue"/></svg>');
      const tracks = [{ clips: [{ id: 'card', src: 'card.svg', at: captions ? 1 : 0, time: [0, captions ? 3 : 4] }] }];
      if (captions) {
        await writeFile(join(root, 'words.vtt'), 'WEBVTT\n\n00:00.500 --> 00:02.500\nHello\n');
        tracks.unshift({ clips: [], captions: { src: 'words.vtt', kind: 'captions' } });
      }
      await writeFile(join(root, 'film.html'), filmHtml({ stage: { w: 320, h: 180 }, tracks }));
      const project = await openProject(root);
      await page.goto(`${studio.origin}/projects/${project.id}?key=${studio.key}`);
      await card.waitFor();
      if (captions) await cue.first().waitFor();
      await clockAt(0, 4000);
      return root;
    };
    const park = async () => {
      const clip = await card.boundingBox(), line = await ruler.boundingBox();
      await page.mouse.click(clip.x + 1.1 * clip.width, line.y + 5);
      await page.waitForFunction(() => Number(document.querySelector('[data-timeline] [role="slider"]')?.getAttribute('aria-valuenow')) > 4000
        && window.lastSelection?.moment?.data.time === 4);
      return Number(await ruler.getAttribute('aria-valuenow'));
    };

    await open('Undo');
    await card.click();
    await press('ControlOrMeta+c');
    const at = await park();
    await press('ControlOrMeta+v');
    await clockAt(at, at + 4000);
    await press('ControlOrMeta+z');
    await clockAt(4000, 4000);
    await press('ControlOrMeta+Shift+z');
    await clockAt(4000, at + 4000);
    await press('End');
    await clockAt(at + 4000, at + 4000);
    await press('ControlOrMeta+z');
    await clockAt(4000, 4000);

    await open('Duplicate');
    await card.click();
    await park();
    await press('ControlOrMeta+d');
    await clockAt(4000, 8000);

    const root = await open('Mixed', true);
    await cue.first().click();
    await press('ControlOrMeta+a');
    await press('ControlOrMeta+c');
    const start = await park();
    await press('ControlOrMeta+v');
    await clockAt(start, start + 3500);
    await press('i');
    await page.waitForFunction((t) => window.lastSelection?.range?.data.start === t, start / 1000);
    const film = readFilmFile(await readFile(join(root, 'film.html'), 'utf8')).value;
    const words = readVtt(await readFile(join(root, 'words.vtt'), 'utf8'));
    assert.equal(words.cues[1].start, start / 1000);
    assert.equal(film.tracks[1].clips[1].at, (start + 500) / 1000);

    await open('Captions alone', true);
    await cue.first().click();
    await press('ControlOrMeta+c');
    await park();
    await press('ControlOrMeta+v');
    await cue.nth(1).waitFor();
    await clockAt(4000, 4000);
  } finally {
    await browser?.close();
    await studio?.close();
    for (const [name, value] of saved) { if (value === undefined) delete process.env[name]; else process.env[name] = value; }
    await rm(scratch, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});
