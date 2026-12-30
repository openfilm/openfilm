// Several clips in hand, from the inspector to the film and the picture: one mask on each, in its own box; one motion
// in and out of each, in the time it has; played backwards. And a clip's attributes copied onto others by the dialog:
// all it has, in one step, its speed and its color's files with it. Each is one step to undo.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { access, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright-core';
import { filmHtml, readFilmFile } from '@openfilm/film';
import { openProject } from 'openfilm/kernel/server/projects';
import { startStudio } from 'openfilm/server';

const hasFfmpeg = (() => { try { execFileSync('ffmpeg', ['-version'], { stdio: 'ignore' }); return true; } catch { return false; } })();

/* what the library offers in this film: one motion in, one out */
const move = (id, name, slot, body) => ({
  id: `motions/${id}`, name: { en: name }, kind: 'motion', group: 'motion', src: `library://motions/${id}`,
  motion: { [slot]: { name: `motion-${slot}-${id}`, secs: 0.8, ease: 'ease-out', body } },
});
const LIBRARY = { version: 1, groups: {}, packs: [], items: [move('rise', 'Rise', 'in', 'from { translate: 0 40px }'), move('sink', 'Sink', 'out', 'to { translate: 0 40px }')] };

/** The editor open on a film of these clips (a tall green video, a wide video half red, half blue). */
async function editor(t, clips) {
  const scratch = await mkdtemp(join(tmpdir(), 'of-several-clips-'));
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
  const root = join(process.env.OPENFILM_LIBRARY, 'Several');
  await mkdir(root, { recursive: true });
  const make = (...args) => execFileSync('ffmpeg', ['-v', 'error', ...args]);
  make('-f', 'lavfi', '-i', 'color=0x00c000:s=180x320:r=25:d=4', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', join(root, 'tall.mp4'));
  make('-f', 'lavfi', '-i', 'color=0xc00000:s=640x360:r=25:d=4', '-vf', 'drawbox=x=320:w=320:h=360:color=0x0000c0:t=fill', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', join(root, 'wide.mp4'));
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
  await page.route('**/api/library', (route) => route.fulfill({ json: LIBRARY }));
  const text = () => readFile(path, 'utf8');
  const clip = async (id) => readFilmFile(await text()).value.tracks[0].clips.find((c) => c.id === id);
  const style = async (id) => (await clip(id)).style ?? '';
  const until = async (check, why) => {
    for (let i = 0; i < 200; i++) { if (await check()) return; await page.waitForTimeout(50); }
    assert.fail(`${why}: ${await text()}`);
  };
  await page.goto(`${studio.origin}/projects/${project.id}?key=${studio.key}`);
  /* where each is on the timeline, first to last: not by the order they are drawn in */
  const block = async (n) => {
    const now = async () => (await Promise.all((await page.locator('[data-timeline] [data-block-kind="video"]').all()).map((b) => b.boundingBox()))).sort((a, b) => a.x - b.x);
    /* once they stay where they are: the timeline fits the film as it opens */
    let boxes = await now(), still = 0;
    for (let i = 0; i < 100 && still < 4; i++) {
      await page.waitForTimeout(50);
      const next = await now();
      still = next.length === clips.length && JSON.stringify(next) === JSON.stringify(boxes) ? still + 1 : 0;
      boxes = next;
    }
    return boxes[n];
  };
  await page.locator('[data-block-kind="video"]').first().waitFor({ timeout: 60_000 });
  const inspector = page.locator('[data-inspector-workspace]');
  return {
    page, errors, root, text, clip, style, until, inspector,
    film: page.frameLocator('iframe[title="film"]:not([data-loading]):not([data-leaving])'),
    async pick(...ns) {
      for (const [i, n] of ns.entries()) {
        const at = await block(n);
        if (i) await page.keyboard.down('Shift');
        await page.mouse.click(at.x + 20, at.y + 10);
        if (i) await page.keyboard.up('Shift');
      }
    },
    async open(tab, sub) {
      await inspector.getByRole('tab', { name: tab, exact: true }).click();
      if (sub) await inspector.getByRole('tab', { name: sub, exact: true }).click();
    },
    async undo() {
      await page.evaluate(() => { if (document.activeElement instanceof HTMLElement) document.activeElement.blur(); });
      await page.keyboard.press('ControlOrMeta+z');
    },
  };
}

const videos = () => [
  { id: 'one', src: 'wide.mp4', time: [0, 2] },
  { id: 'two', src: 'tall.mp4', at: 2, time: [0, 1], box: { x: 230, y: 20, w: 180, h: 320 } },
  { id: 'three', src: 'wide.mp4', at: 3, time: [1, 3] },
];

test('trim a subframe overlap in the timeline menu and undo the trim in one step', { timeout: 90_000, skip: !hasFfmpeg && 'no ffmpeg' }, async (t) => {
  const e = await editor(t, [
    { id: 'one', src: 'wide.mp4', time: [0, 2.01] },
    { id: 'two', src: 'tall.mp4', at: 2, time: [0, 2] },
  ]);
  const { page, clip, until } = e;
  await e.pick(0, 1);
  await page.locator('[data-timeline] [data-block-kind="video"]').first().click({ button: 'right', position: { x: 24, y: 10 } });
  await page.getByText('Trim subframe overlaps', { exact: true }).click();
  await until(async () => (await clip('one')).time[1] === 2, 'the outgoing shot ends at the cut');
  assert.equal((await clip('two')).at, 2);
  await e.undo();
  await until(async () => (await clip('one')).time[1] === 2.01, 'undo restores the original trim');
  assert.deepEqual(e.errors, []);
});

test('several clips take one mask, one motion each way and playing backwards, each step undone at once', { timeout: 240_000, skip: !hasFfmpeg && 'no ffmpeg' }, async (t) => {
  const e = await editor(t, videos());
  const { page, inspector, style, clip, until, text } = e;
  const before = await text();

  /* a mask: each in its own box, one shape for all of them, its numbers set on all of them */
  await e.pick(0, 1);
  await e.open('Picture', 'Mask');
  await inspector.locator('[data-mask-shape="rect"] button').click();
  await until(async () => /mask-image/.test(await style('one')) && /mask-image/.test(await style('two')), 'both are masked');
  assert.equal((await style('three')).includes('mask-image'), false, 'the clip not picked is left alone');
  const invert = inspector.getByRole('switch', { name: 'Invert', exact: true });
  await invert.waitFor();
  const radius = inspector.getByRole('slider', { name: 'Radius', exact: true });
  await radius.focus();
  await page.keyboard.press('ArrowRight');
  await until(async () => /rx='1'/.test(await style('one')) && /rx='1'/.test(await style('two')), 'its corners rounded on both');
  assert.match(await style('one'), /viewBox='0 0 177.78 100'/, 'each in its own box');
  assert.match(await style('two'), /viewBox='0 0 100 177.78'/);
  await invert.click();
  await until(async () => /exclude/.test(await style('one')) && /exclude/.test(await style('two')), 'both the other way round');
  /* seen: each clip's own mask is what its picture has */
  await until(async () => e.film.locator('#two').evaluate((el) => getComputedStyle(el).maskImage.includes('svg')).catch(() => false), 'the picture has it');
  await e.undo(); await e.undo(); await e.undo();
  await until(async () => (await text()) === before, 'three steps back');

  /* a motion: the same in on each, no longer than the clip has */
  await e.open('Motion');
  await inspector.locator('[data-motion-card="motions/rise"] button').click();
  const ins = async (id) => /motion-in-\S+ ([\d.]+)s/.exec(await style(id));
  await until(async () => (await ins('one')) && (await ins('two')), 'both come in');
  assert.equal((await ins('one'))[0].split(' ')[0], (await ins('two'))[0].split(' ')[0], 'the same motion');
  assert.match(await text(), /@keyframes motion-in-/, 'with its keyframes');
  const time = inspector.getByRole('textbox', { name: 'Duration', exact: true });
  await time.click();
  await time.fill('1.5');
  await time.press('Enter');
  await until(async () => (await ins('one'))[1] === '1.5', 'as long as asked');
  assert.equal((await ins('two'))[1], '1', 'the short one: as long as it is');
  await inspector.locator('[data-motion-card=""] button').click();
  await until(async () => !(await ins('one')) && !(await ins('two')), 'none: taken off both');
  await e.undo(); await e.undo(); await e.undo();
  await until(async () => !/motion-in-/.test(`${await style('one')}${await style('two')}`), 'back to none');

  /* backwards */
  await e.open('Speed');
  const reverse = inspector.getByRole('switch', { name: 'Reverse', exact: true });
  await reverse.click();
  await until(async () => (await clip('one')).reverse === true && (await clip('two')).reverse === true, 'both play backwards');
  await until(async () => (await reverse.getAttribute('aria-checked')) === 'true', 'and say so');
  await e.undo();
  await until(async () => !(await clip('one')).reverse && !(await clip('two')).reverse, 'one step back');
  assert.deepEqual(e.errors, []);
});

test('empty color is pasted only by choice, and undo restores the grade', { timeout: 120_000, skip: !hasFfmpeg && 'no ffmpeg' }, async (t) => {
  const e = await editor(t, videos());
  const { page, inspector, style, until } = e;
  await e.pick(0);
  await e.open('Color', 'Basic');
  const exposure = inspector.getByRole('slider', { name: 'Exposure', exact: true });
  await exposure.click({ trial: true });
  await exposure.press('Home');
  await until(async () => /--of-lut/.test(await style('one')), 'manual exposure');
  const graded = await style('one');
  await e.pick(1);
  await page.keyboard.press('ControlOrMeta+Shift+c');
  await e.pick(0);
  const dialog = page.getByRole('dialog', { name: 'Paste attributes', exact: true });
  const color = dialog.locator('[data-attr-group="color"]');
  const paste = dialog.getByRole('button', { name: 'Paste', exact: true });
  await page.keyboard.press('ControlOrMeta+Shift+v');
  await dialog.waitFor();
  assert.equal(await color.isChecked(), false, 'do not erase a manual grade by default');
  await paste.click();
  await dialog.waitFor({ state: 'hidden' });
  await e.pick(0);
  assert.equal(await style('one'), graded);
  await page.keyboard.press('ControlOrMeta+Shift+v');
  await color.check();
  await paste.click();
  await until(async () => !/--of-lut/.test(await style('one')), 'explicitly clear the grade');
  await e.undo();
  await until(async () => (await style('one')) === graded, 'manual grade restored');
  assert.deepEqual(e.errors, []);
});

test('a clip\'s attributes are pasted onto others in one step: its frame, its motion, its color with its files, its speed', { timeout: 240_000, skip: !hasFfmpeg && 'no ffmpeg' }, async (t) => {
  const e = await editor(t, videos());
  const { page, inspector, style, clip, until, text } = e;
  await e.pick(0);
  /* a crop, a motion in, a grade, and twice as fast */
  await e.open('Motion');
  await inspector.locator('[data-motion-card="motions/rise"] button').click();
  await until(async () => /motion-in-/.test(await style('one')), 'it comes in');
  await e.open('Color', 'Basic');
  const exposure = inspector.getByRole('slider', { name: 'Exposure', exact: true });
  await exposure.focus();
  await page.keyboard.press('Home');
  await until(async () => /--of-lut/.test(await style('one')), 'it is graded');
  await e.open('Speed');
  await inspector.locator('[data-chip="2"]').click();
  await until(async () => (await clip('one')).speed === 2, 'it is twice as fast');
  const graded = await style('one');

  await page.keyboard.press('ControlOrMeta+Shift+c');
  await e.pick(1, 2);
  await page.keyboard.press('ControlOrMeta+Shift+v');
  const dialog = page.getByRole('dialog', { name: 'Paste attributes', exact: true });
  await dialog.waitFor();
  const box = (group) => dialog.locator(`[data-attr-group="${group}"]`);
  assert.equal(await box('color').isChecked(), true);
  assert.equal(await box('motion').isChecked(), true);
  assert.equal(await box('speed').isChecked(), false, 'what moves the clips after it is ticked by hand');
  assert.equal(await box('mask').count(), 0, 'nothing it has not');
  await box('speed').check();
  /* a part's box: all of it off, and on again */
  await dialog.locator('[data-attr-part="sound"]').click();
  assert.equal(await box('volume').isChecked(), false);
  const before = await text();
  await dialog.getByRole('button', { name: 'Paste', exact: true }).click();
  await until(async () => /--of-lut/.test(await style('three')), 'pasted');
  for (const id of ['two', 'three']) {
    const now = await style(id);
    assert.match(now, /motion-in-/, `${id} comes in`);
    assert.match(now, new RegExp(`--of-lut: [^;]*looks/shot-${id}[.]ctf`), `${id}: a layer of its own`);
    assert.equal((await clip(id)).speed, 2, `${id} is twice as fast`);
  }
  assert.equal(await style('one'), graded, 'the clip copied from is as it was');
  /* its layer does to the picture what the copy's does */
  const layer = async (id) => (await readFile(join(e.root, 'looks', `shot-${id}.ctf`), 'utf8')).replace(/id="[^"]*"/g, '');
  assert.equal(await layer('three'), await layer('one'));
  await until(async () => e.film.locator('#three').count().then((n) => n > 0), 'still a film');

  await e.undo();
  await until(async () => (await text()) === before, 'one step back, all of it');
  await until(async () => access(join(e.root, 'looks', 'shot-three.ctf')).then(() => false, () => true), 'its files too');
  /* what was unticked stays so the next time */
  await e.pick(1);
  await page.keyboard.press('ControlOrMeta+Shift+v');
  await dialog.waitFor();
  assert.equal(await box('volume').isChecked(), false);
  assert.equal(await box('speed').isChecked(), true);
  await page.keyboard.press('Escape');
  await dialog.waitFor({ state: 'detached' });
  assert.deepEqual(e.errors, []);
});
