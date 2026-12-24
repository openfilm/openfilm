// What a video or a still has on the stage besides its place and its color, from the inspector to the picture: the
// stage behind it filled (#674, a survey's "模糊背景填充"), turned over, and its finish; each one step to undo.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright-core';
import { filmHtml, readFilmFile } from '@openfilm/film';
import { openProject } from 'openfilm/kernel/server/projects';
import { startStudio } from 'openfilm/server';

const hasFfmpeg = (() => { try { execFileSync('ffmpeg', ['-version'], { stdio: 'ignore' }); return true; } catch { return false; } })();

/** The editor open on a film of these clips (a tall green video and still, a wide video half red, half blue). */
async function editor(t, clips) {
  const scratch = await mkdtemp(join(tmpdir(), 'of-picture-sections-'));
  const names = ['HOME', 'SHARED_HOME', 'LIBRARY', 'SAVED', 'EXPORTS', 'TRASH_DIR'];
  const saved = new Map(names.map((name) => [`OPENFILM_${name}`, process.env[`OPENFILM_${name}`]]));
  for (const name of names) process.env[`OPENFILM_${name}`] = join(scratch, name.toLowerCase());
  let studio, browser;
  t.after(async () => {
    await browser?.close();
    await studio?.close();
    for (const [name, value] of saved) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
    await rm(scratch, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  });
  const root = join(process.env.OPENFILM_LIBRARY, 'Shots');
  await mkdir(root, { recursive: true });
  const make = (...args) => execFileSync('ffmpeg', ['-v', 'error', ...args]);
  make('-f', 'lavfi', '-i', 'color=0x00c000:s=180x320:r=25:d=3', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', join(root, 'tall.mp4'));
  make('-f', 'lavfi', '-i', 'color=0x00c000:s=180x320', '-frames:v', '1', join(root, 'tall.png'));
  make('-f', 'lavfi', '-i', 'color=0xc00000:s=640x360:r=25:d=3', '-vf', 'drawbox=x=320:w=320:h=360:color=0x0000c0:t=fill', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', join(root, 'wide.mp4'));
  const path = join(root, 'film.html');
  await writeFile(path, filmHtml({ stage: { w: 640, h: 360 }, tracks: [{ clips }] }));
  const project = await openProject(root);
  studio = await startStudio({ port: 0, openBrowser: () => {}, editorDir: process.env.OPENFILM_TEST_EDITOR_DIR });
  browser = await chromium.launch({ headless: true, args: ['--use-angle=swiftshader'] });
  const page = await browser.newPage({ viewport: { width: 1600, height: 1000 }, locale: 'en-US', reducedMotion: 'reduce' });
  page.setDefaultTimeout(30_000);
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.addInitScript(() => { localStorage.setItem('openfilm.language', 'en'); });
  const clip = async (id) => readFilmFile(await readFile(path, 'utf8')).value.tracks[0].clips.find((c) => c.id === id);
  const style = async (id) => (await clip(id)).style ?? '';
  const until = async (check, why) => {
    for (let i = 0; i < 200; i++) { if (await check()) return; await page.waitForTimeout(50); }
    assert.fail(`${why}: ${await readFile(path, 'utf8')}`);
  };
  await page.goto(`${studio.origin}/projects/${project.id}?key=${studio.key}`);
  const film = page.frameLocator('iframe[title="film"]:not([data-loading]):not([data-leaving])');
  return {
    page, errors, clip, style, until, film,
    /** A clip picked on the timeline, and a page of the inspector. */
    async pick(n, tab) {
      const block = page.locator('[data-block-kind="video"]').nth(n);
      await block.waitFor({ timeout: 60_000 });
      await block.click({ position: { x: 30, y: 10 } });
      const at = page.locator('[data-inspector-workspace]').getByRole('tab', { name: tab, exact: true });
      if (await at.count()) await at.click();
    },
    async undo() {
      await page.evaluate(() => { if (document.activeElement instanceof HTMLElement) document.activeElement.blur(); });
      await page.keyboard.press('ControlOrMeta+z');
    },
    /** A slider's number typed in its field. */
    async type(label, value) {
      const field = page.locator('[data-inspector-workspace]').getByRole('textbox', { name: label, exact: true });
      await field.click();
      await field.fill(String(value));
      await field.press('Enter');
    },
  };
}
const need = { timeout: 120_000, skip: !hasFfmpeg && 'no ffmpeg' };

test('the stage behind a video: itself blurred, how strongly, a color, nothing; on every other clip at once (#674)', need, async (t) => {
  const e = await editor(t, [{ id: 'tall', src: 'tall.mp4', time: [0, 3] }, { id: 'still', src: 'tall.png', time: [0, 3] }, { id: 'wide', src: 'wide.mp4', time: [0, 3] }]);
  await e.pick(0, 'Picture');
  const kinds = e.page.getByRole('radiogroup', { name: 'Background fill' });
  await kinds.waitFor();
  assert.deepEqual(await kinds.getByRole('radio').allTextContents(), ['None', 'Blur', 'Color']);
  assert.deepEqual(await e.page.getByRole('radiogroup', { name: 'How the picture fills its box' }).getByRole('radio').allTextContents(), ['Fit', 'Fill', 'Stretch'], 'no longer one of the ways to fit');

  await kinds.getByRole('radio', { name: 'Blur', exact: true }).click();
  await e.until(async () => /--of-fill:\s*blur(;|$)/.test(await e.style('tall')) && !/object-fit:\s*(cover|fill)/.test(await e.style('tall')), 'the clip says it is filled');
  /* the preview: a canvas under the video, its bars painted */
  const bar = () => e.film.locator('body').evaluate(() => {
    const canvas = /** @type {HTMLCanvasElement | null} */ (document.querySelector('canvas[data-film-fill="tall"]'));
    if (!canvas || getComputedStyle(canvas).visibility !== 'visible' || !canvas.nextElementSibling?.matches('video')) return null;
    return [.../** @type {CanvasRenderingContext2D} */ (canvas.getContext('2d')).getImageData(2, canvas.height >> 1, 1, 1).data];
  });
  await e.until(async () => { const p = await bar(); return p && p[3] === 255 && p[1] > 140 && p[0] < 60 && p[2] < 60; }, 'the preview fills the bars');

  await e.type('Amount', 80);
  await e.until(async () => /--of-fill:\s*blur 80/.test(await e.style('tall')), 'how strongly');

  await kinds.getByRole('radio', { name: 'Color', exact: true }).click();
  const colors = e.page.getByRole('radiogroup', { name: 'Common colors' });
  await colors.getByRole('radio', { name: '#FF453A' }).click();
  await e.until(async () => /--of-fill:\s*#ff453a/i.test(await e.style('tall')), 'a color');
  await e.until(async () => e.film.locator('body').evaluate(() => [...document.querySelectorAll('[data-film-fill="tall"]')].length > 0), 'something of that color behind it');

  await e.page.locator('[data-inspector-workspace]').getByRole('button', { name: 'Apply to all' }).click();
  await e.until(async () => /--of-fill:\s*#ff453a/i.test(await e.style('still')) && /--of-fill:\s*#ff453a/i.test(await e.style('wide')), 'the still and the other video have it too');
  await e.undo();
  await e.until(async () => !/--of-fill/.test(await e.style('still')) && !/--of-fill/.test(await e.style('wide')) && /--of-fill/.test(await e.style('tall')), 'one undo takes it from both');

  await kinds.getByRole('radio', { name: 'None', exact: true }).click();
  await e.until(async () => !/--of-fill/.test(await e.style('tall')), 'None takes it off');
  await e.until(() => e.film.locator('body').evaluate(() => !document.querySelector('[data-film-fill="tall"]')), 'nothing behind it in the preview');
  await e.undo();
  await e.until(async () => /--of-fill:\s*#ff453a/i.test(await e.style('tall')), 'one undo brings it back');
  assert.deepEqual(e.errors, []);
});

test('a picture that covers the stage says why its background is not seen; made smaller, it does not', need, async (t) => {
  const e = await editor(t, [{ id: 'wide', src: 'wide.mp4', time: [0, 3] }]);
  await e.pick(0, 'Picture');
  const note = e.page.getByText('The picture covers the whole frame.', { exact: false });
  await e.page.getByRole('radiogroup', { name: 'Background fill' }).waitFor();
  assert.equal(await note.count(), 0, 'nothing said while there is no background');
  await e.page.getByRole('radiogroup', { name: 'Background fill' }).getByRole('radio', { name: 'Blur', exact: true }).click();
  await note.waitFor();
  await e.type('Scale', 50);
  await note.waitFor({ state: 'detached' });
  assert.deepEqual(e.errors, []);
});

test('turned over from the inspector: the picture, where its crop leaves it, and back; the crop read as it is seen', need, async (t) => {
  const e = await editor(t, [{ id: 'wide', src: 'wide.mp4', time: [0, 3] }]);
  await e.pick(0, 'Picture');
  const turn = e.page.getByRole('group', { name: 'Turn and flip' });
  const across = turn.getByRole('button', { name: 'Flip horizontally' });
  assert.equal(await across.getAttribute('aria-pressed'), 'false');
  await across.click();
  await e.until(async () => /--of-flip:\s*x/.test(await e.style('wide')), 'the clip says so');
  await e.until(async () => (await across.getAttribute('aria-pressed')) === 'true', 'and its button');
  const shape = () => e.film.locator('video').first().evaluate((el) => new DOMMatrix(getComputedStyle(el).transform).a);
  await e.until(async () => (await shape()) < 0, 'the picture is mirrored');
  await e.undo();
  await e.until(async () => !/--of-flip/.test(await e.style('wide')) && (await shape()) > 0, 'one undo');

  /* a third cut from the left; turned over, that edge is the right one's, and what is left of it stays */
  await e.page.getByRole('radiogroup', { name: 'Crop to a shape' }).getByRole('radio', { name: 'Free' }).click();
  await e.type('Crop left', 40);
  await e.until(async () => /clip-path:\s*inset\(0% 0% 0% 40%/.test(await e.style('wide')), 'cropped');
  const seen = async () => { const { box } = await e.clip('wide'); const k = (box?.w ?? 640) / 640; const crop = /inset\(0% ([\d.]+)% 0% ([\d.]+)%/.exec(await e.style('wide')); const flip = /--of-flip:\s*x/.test(await e.style('wide'));
    const left = Number(flip ? crop[1] : crop[2]); return (box?.x ?? 0) + (left / 100) * 640 * k; };
  const before = await seen();
  await across.click();
  await e.until(async () => /--of-flip:\s*x/.test(await e.style('wide')) && Math.abs(await seen() - before) < 1, 'it stays where it was');
  const field = (name) => e.page.locator('[data-inspector-workspace]').getByRole('textbox', { name, exact: true }).inputValue();
  await e.until(async () => /^0/.test(await field('Crop left')) && /^40/.test(await field('Crop right')), 'the edges as they are seen');
  await e.undo();
  await e.until(async () => !/--of-flip/.test(await e.style('wide')) && Math.abs(await seen() - before) < 1, 'the turn and the move are one step');
  assert.deepEqual(e.errors, []);
});

test('the finish: four sliders of the color page, kept with the clip, put back, and copied to every other clip', need, async (t) => {
  const e = await editor(t, [{ id: 'wide', src: 'wide.mp4', time: [0, 3] }, { id: 'still', src: 'tall.png', time: [0, 3] }]);
  await e.pick(0, 'Color');
  await e.page.locator('[data-inspector-pages]').getByRole('tab', { name: 'Basic', exact: true }).click();
  for (const [label, value, prop] of [['Sharpen', 60, '--of-sharpen: 0.6'], ['Clarity', -30, '--of-clarity: -0.3'], ['Grain', 25, '--of-grain: 0.25'], ['Vignette', 40, '--of-vignette: 0.4']]) {
    await e.type(label, value);
    await e.until(async () => (await e.style('wide')).includes(prop), label);
  }
  await e.until(() => e.film.locator('video').first().evaluate((el) => /#of-finish-/.test(el.style.filter)), 'the picture is drawn with it');
  await e.page.locator('[data-inspector-workspace]').getByRole('button', { name: 'Apply to all' }).click();
  await e.until(async () => { const had = await e.style('still'); return ['--of-sharpen: 0.6', '--of-clarity: -0.3', '--of-grain: 0.25', '--of-vignette: 0.4'].every((p) => had.includes(p)); }, 'the still has it too');
  await e.undo();
  await e.until(async () => !/--of-/.test(await e.style('still')), 'one undo');
  await e.type('Vignette', 0);
  await e.until(async () => !/--of-vignette/.test(await e.style('wide')), 'nothing of it: nothing said');
  assert.deepEqual(e.errors, []);
});
