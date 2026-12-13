import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright-core';
import { filmHtml } from '@openfilm/film';
import { openProject } from 'openfilm/kernel/server/projects';
import { startStudio } from 'openfilm/server';

const hasFfmpeg = (() => { try { execFileSync('ffmpeg', ['-version'], { stdio: 'ignore' }); return true; } catch { return false; } })();

test("with the app's chat, the source viewer's part marked goes into the chat as a stretch of its file: its button, and ⌘L (Ctrl+L)", { timeout: 120_000, skip: !hasFfmpeg && 'no ffmpeg' }, async () => {
  const scratch = await mkdtemp(join(tmpdir(), 'of-source-refer-'));
  const names = ['HOME', 'SHARED_HOME', 'LIBRARY', 'SAVED', 'EXPORTS'];
  const saved = new Map(names.map((name) => [`OPENFILM_${name}`, process.env[`OPENFILM_${name}`]]));
  for (const name of names) process.env[`OPENFILM_${name}`] = join(scratch, name.toLowerCase());
  let studio, browser;
  try {
    const root = join(process.env.OPENFILM_LIBRARY, 'Refer');
    await mkdir(join(root, 'assets'), { recursive: true });
    execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=160x90:rate=25:duration=10', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=10', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', join(root, 'assets/source.mp4')]);
    await writeFile(join(root, 'film.html'), filmHtml({ stage: { w: 640, h: 360 }, tracks: [{ clips: [{ id: 'footage', src: 'assets/source.mp4', at: 0, time: [0, 4] }] }] }));
    const project = await openProject(root);
    studio = await startStudio({ port: 0, openBrowser: () => {}, editorDir: process.env.OPENFILM_TEST_EDITOR_DIR });
    browser = await chromium.launch({ headless: true, args: ['--use-angle=swiftshader'] });
    const page = await browser.newPage({ viewport: { width: 1800, height: 1100 }, locale: 'en-US' });
    page.setDefaultTimeout(10_000);
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    /* the app's chat, as far as Cut sees it: what is referred to it */
    await page.addInitScript(() => {
      localStorage.setItem('openfilm.language', 'en');
      localStorage.setItem('openfilm.workspace.page.v1', JSON.stringify({ assets: true, chat: true, libraryDock: 'chat', chatSide: 'left', assetsWidth: 320, libraryHeight: 280, chatWidth: 420 }));
      window.referred = [];
      window.openfilmHost = { version: 1, refer: (ref) => window.referred.push(ref), onCommand: () => {} };
    });
    await page.goto(`${studio.origin}/projects/${project.id}?key=${studio.key}`);
    await page.locator('[data-block-id]').first().waitFor({ state: 'visible' });
    await page.locator('[data-media-path="assets/source.mp4"]').dblclick();
    const source = page.locator('[data-source-drag]');
    await source.waitFor();
    const video = source.locator('video');
    const position = source.locator('xpath=..').getByRole('slider', { name: 'Position', exact: true });
    const mark = async (sec, key, marks) => {
      await video.evaluate(async (v, sec) => {
        v.pause();
        v.currentTime = sec;
        if (v.seeking) await new Promise((done) => { v.addEventListener('seeked', done, { once: true }); setTimeout(done, 5000); });
        v.dispatchEvent(new Event('timeupdate'));
      }, sec);
      await position.and(page.locator(`[aria-valuenow="${sec}"]`)).waitFor();
      await page.keyboard.press(key);
      await source.locator('xpath=..').locator(`[data-source-marks="${marks}"]`).waitFor({ state: 'attached' });
    };
    const referred = () => page.evaluate(() => window.referred);
    const button = page.locator('[data-source-action="refer"]');

    /* nothing marked: the whole file */
    await button.click();
    await page.waitForFunction(() => window.referred.length === 1);
    const whole = (await referred())[0];
    assert.equal(whole.link, 'assets/source.mp4');
    assert.equal(whole.kind, 'file');
    assert.doesNotMatch(whole.facts, /is meant/);

    /* the part marked with I and O: a stretch of the file, its picture a frame of where it starts */
    await mark(1.2, 'i', '1.2-');
    await mark(3.4, 'o', '1.2-3.4');
    await button.click();
    await page.waitForFunction(() => window.referred.length === 2);
    const part = (await referred())[1];
    assert.equal(part.link, 'assets/source.mp4#t=1.2,3.4');
    assert.equal(part.id, 'assets/source.mp4#t=1.2,3.4');
    assert.match(part.facts, /^file assets\/source\.mp4 \(video, .*\) · only its 1\.200–3\.400 s \(2\.200 s long\) is meant$/);
    assert.match(part.image?.src ?? '', /what=frame&path=assets%2Fsource\.mp4&ms=1200&/);
    assert.deepEqual([part.data.start, part.data.end], [1.2, 3.4]);

    /* ⌘L (Ctrl+L) does the same while the source viewer is up, not the timeline's selection */
    await page.keyboard.press(process.platform === 'darwin' ? 'Meta+l' : 'Control+l');
    await page.waitForFunction(() => window.referred.length === 3);
    assert.equal((await referred())[2].link, 'assets/source.mp4#t=1.2,3.4');
    assert.deepEqual(errors, []);
  } finally {
    await browser?.close();
    await studio?.close();
    for (const [key, value] of saved) { if (value === undefined) delete process.env[key]; else process.env[key] = value; }
    await rm(scratch, { recursive: true, force: true });
  }
});
