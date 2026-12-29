import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright-core';
import { filmHtml } from '@openfilm/film';
import { readVtt } from 'openfilm/kernel/webvtt';
import { openProject } from 'openfilm/kernel/server/projects';
import { startStudio } from 'openfilm/server';

test('a double-click on a caption types in it on the picture, a duplicated one too', { timeout: 90_000 }, async () => {
  const scratch = await mkdtemp(join(tmpdir(), 'of-caption-typing-'));
  const names = ['HOME', 'SHARED_HOME', 'LIBRARY', 'SAVED', 'EXPORTS'];
  const saved = new Map(names.map(n => [`OPENFILM_${n}`, process.env[`OPENFILM_${n}`]]));
  for (const n of names) process.env[`OPENFILM_${n}`] = join(scratch, n.toLowerCase());
  let studio, browser;
  try {
    const root = join(process.env.OPENFILM_LIBRARY, 'Typed captions');
    await mkdir(root, { recursive: true });
    await writeFile(join(root, 'card.html'), '<!doctype html><body style="margin:0;background:#234"><script>window.film={duration:8,width:640,height:360,frame(){}}</script>');
    await writeFile(join(root, 'captions.vtt'), 'WEBVTT\n\nc1\n00:00:00.000 --> 00:00:03.000\n<b>Hello</b> there\n');
    await writeFile(join(root, 'locked.vtt'), 'WEBVTT\n\nlocked\n00:00:00.000 --> 00:00:08.000 line:10%\nLocked\n');
    await writeFile(join(root, 'film.html'), filmHtml({ stage: { w: 640, h: 360 }, tracks: [
      { clips: [], locked: true, captions: { src: 'locked.vtt', kind: 'captions' } },
      { clips: [{ id: 'one', src: 'card.html', at: 0, time: [0, 8] }] },
      { clips: [], captions: { src: 'captions.vtt', kind: 'captions' } },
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
      localStorage.setItem('openfilm.workspace.current.v3', JSON.stringify({ version: 3, arrangements: { cut: { mode: 'cut', tree: null, assets: false, chat: true, libraryDock: 'chat', chatSide: 'left', assetsWidth: 320, libraryHeight: 280, chatWidth: 420, blocks: { timeline: { open: true, edge: 'bottom', size: 400 } } } } }));
    });
    const cues = async () => readVtt(await readFile(join(root, 'captions.vtt'), 'utf8')).cues;
    const until = async (check, why) => {
      for (let i = 0; i < 200; i++) { if (await check()) return; await page.waitForTimeout(50); }
      assert.fail(why);
    };
    await page.goto(`${studio.origin}/projects/${project.id}?key=${studio.key}`);
    const field = page.locator('[data-caption-typing]');
    const cue = id => page.locator(`[data-caption-hit="${id}"]`).first();
    const twice = async (id) => {
      await cue(id).waitFor();
      const b = await cue(id).boundingBox();
      await page.mouse.dblclick(b.x + b.width / 2, b.y + b.height / 2, { delay: 20 });
    };

    /* its first press opens the inspector, which narrows the picture under the second */
    await twice('c1');
    await field.waitFor();
    assert.equal(await field.inputValue(), 'Hello there');
    if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT });
    await page.keyboard.press('End');
    await page.keyboard.type(' again');
    await page.keyboard.press('Enter');
    await until(async () => (await cues())[0].text === '<b>Hello</b> there again', 'Enter keeps the words, and their styling');
    await field.waitFor({ state: 'detached' });

    await twice('c1');
    await field.waitFor();
    await page.keyboard.type('Not this');
    await page.keyboard.press('Escape');
    await field.waitFor({ state: 'detached' });

    /* the locked one is not typed in */
    await twice('locked');
    await page.waitForTimeout(300);
    assert.equal(await field.count(), 0);
    assert.equal((await cues())[0].text, '<b>Hello</b> there again', 'Escape gives up what was typed');

    /* the copy Duplicate makes, right after it */
    await page.locator('[data-block-id="cue:captions.vtt#c1"]').click();
    await page.waitForFunction(() => Boolean(document.activeElement?.closest('[data-timeline]')));
    await page.keyboard.press('ControlOrMeta+d');
    await until(async () => (await cues()).length === 2, 'Duplicate makes a second caption');
    const copy = (await cues())[1];
    const at = await page.locator(`[data-block-id="cue:captions.vtt#${copy.id}"]`).boundingBox();
    const ruler = await page.locator('[data-timeline] [role="slider"][aria-valuemax]').first().boundingBox();
    await page.mouse.click(at.x + at.width / 2, ruler.y + ruler.height / 2);
    await twice(copy.id);
    await field.waitFor();
    await page.keyboard.type('The copy');
    /* a press elsewhere on the picture keeps them */
    const stage = await page.locator('.stage').first().boundingBox();
    await page.mouse.click(stage.x + stage.width / 2, stage.y + stage.height / 2);
    await until(async () => (await cues())[1].text === 'The copy', 'a press elsewhere keeps the words');
    assert.equal((await cues())[0].text, '<b>Hello</b> there again', 'the caption copied is as it was');
    assert.deepEqual(errors, []);
  } finally {
    await browser?.close();
    await studio?.close();
    for (const [name, value] of saved) { if (value === undefined) delete process.env[name]; else process.env[name] = value; }
    await rm(scratch, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
});
