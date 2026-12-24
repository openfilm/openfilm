// A film with nothing on it fits its footage: the first picture put on it gives the canvas its shape, in the same edit,
// so one undo takes both back. Another shape picked first stays.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright-core';
import { readFilmFile } from '@openfilm/film';
import { openProject } from 'openfilm/kernel/server/projects';
import { startStudio } from 'openfilm/server';

const hasFfmpeg = (() => { try { execFileSync('ffmpeg', ['-version'], { stdio: 'ignore' }); return true; } catch { return false; } })();

test('the first footage gives an empty film its shape', { timeout: 90_000, skip: !hasFfmpeg && 'no ffmpeg' }, async () => {
  const scratch = await mkdtemp(join(tmpdir(), 'of-canvas-follows-'));
  const names = ['HOME', 'SHARED_HOME', 'LIBRARY', 'SAVED', 'EXPORTS', 'TRASH_DIR'];
  const saved = new Map(names.map((name) => [`OPENFILM_${name}`, process.env[`OPENFILM_${name}`]]));
  for (const name of names) process.env[`OPENFILM_${name}`] = join(scratch, name.toLowerCase());
  let studio, browser;
  try {
    const root = join(process.env.OPENFILM_LIBRARY, 'Upright');
    await mkdir(root, { recursive: true });
    const phone = join(scratch, 'phone.mp4');
    execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=s=200x320:r=30:d=2', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', phone]);
    const empty = '<!doctype html>\n<html><head><meta charset="utf-8"><meta name="viewport" content="width=1920, height=1080"></head><body>\n</body></html>\n';
    await writeFile(join(root, 'film.html'), empty);
    const project = await openProject(root);
    studio = await startStudio({ port: 0, openBrowser: () => {}, editorDir: process.env.OPENFILM_TEST_EDITOR_DIR });
    browser = await chromium.launch({ headless: true, args: ['--use-angle=swiftshader'] });
    const page = await browser.newPage({ viewport: { width: 1600, height: 1000 }, locale: 'en-US', reducedMotion: 'reduce' });
    page.setDefaultTimeout(15_000);
    await page.addInitScript(() => { localStorage.setItem('openfilm.language', 'en'); });
    const now = async () => { const film = readFilmFile(await readFile(join(root, 'film.html'), 'utf8')).value; return [film.stage.w, film.stage.h, film.tracks.flatMap((track) => track.clips).length]; };
    const until = async (wanted, why) => {
      let seen;
      for (const end = Date.now() + 15_000; Date.now() < end;) { seen = await now().catch(() => null); if (JSON.stringify(seen) === JSON.stringify(wanted)) return; await page.waitForTimeout(100); }
      assert.deepEqual(seen, wanted, `${why}: ${await page.locator('[role="status"], [role="alert"]').allTextContents()}`);
    };
    await page.goto(`${studio.origin}/projects/${project.id}?key=${studio.key}`);
    /* a video of the computer's, let go over the picture */
    const bytes = (await readFile(phone)).toString('base64');
    const put = async () => {
      const dataTransfer = await page.evaluateHandle((data) => {
        const carried = new DataTransfer();
        carried.items.add(new File([Uint8Array.from(atob(data), (c) => c.charCodeAt(0))], 'phone.mp4', { type: 'video/mp4' }));
        return carried;
      }, bytes);
      for (const event of ['dragenter', 'dragover', 'drop']) await page.locator('[data-viewer-picture]').dispatchEvent(event, { dataTransfer });
    };
    /* the film is read: its timeline is there, and its picture */
    await page.locator('[data-timeline]').waitFor();
    await page.locator('[data-draft-panel]').waitFor();
    await page.locator('[data-viewer-picture] iframe[title="film"]:not([data-loading])').waitFor({ state: 'attached' });
    await put();
    await until([1080, 1728, 1], 'upright, as the footage is');
    const panel = page.locator('[data-draft-panel]');
    const ratio = panel.getByRole('button', { name: 'Ratio', exact: true });
    await page.keyboard.press('Escape');
    await ratio.getByText(/^Fit \(original\)\s*5:8$/).waitFor();
    await page.getByRole('button', { name: /^Undo/ }).first().click();
    await until([1920, 1080, 0], 'one step takes both back');

    /* 16:9 asked for by name: it stays */
    await ratio.getByText(/^Fit \(original\)\s*16:9$/).waitFor();
    await ratio.click();
    await page.getByRole('option', { name: '16:9', exact: true }).click();
    await ratio.getByText('16:9', { exact: true }).waitFor();
    await put();
    await until([1920, 1080, 1], 'the shape that was picked');
  } finally {
    await browser?.close();
    await studio?.close();
    for (const [name, value] of saved) { if (value === undefined) delete process.env[name]; else process.env[name] = value; }
    await rm(scratch, { recursive: true, force: true });
  }
});
