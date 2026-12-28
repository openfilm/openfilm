// A mask that moves, from the inspector to the film and the picture: each of its rows keyed where the playhead is and
// changed at another moment, the head for all of them, a drag on the picture; what the picture shows at the moments and
// between them; each change one step to undo. Then what happens to its keyframes as the clip is cut, its shape changed,
// its attributes copied, and with several clips in hand.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright-core';
import { filmHtml, readFilmFile } from '@openfilm/film';
import { readMotion } from '@openfilm/film/page';
import { openProject } from 'openfilm/kernel/server/projects';
import { startStudio } from 'openfilm/server';

const hasFfmpeg = (() => { try { execFileSync('ffmpeg', ['-version'], { stdio: 'ignore' }); return true; } catch { return false; } })();

/** The editor open on a film of these clips (a plain green video, 640 × 360, 25 frames a second, 4 s). */
async function editor(t, clips) {
  const scratch = await mkdtemp(join(tmpdir(), 'of-mask-keys-'));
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
  const root = join(process.env.OPENFILM_LIBRARY, 'Masks');
  await mkdir(root, { recursive: true });
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=0x00c000:s=640x360:r=25:d=4', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', join(root, 'green.mp4')]);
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
  const text = () => readFile(path, 'utf8');
  const rows = async () => { const { value } = readFilmFile(await text()); return value.tracks[0].clips.map((clip) => ({ clip, motion: readMotion(clip, value.keyframes) })); };
  /** Its keyframes: `mask-x` → [[s, value]…]. */
  const keys = async (n = 0) => Object.fromEntries(Object.entries((await rows())[n]?.motion ?? {}).map(([prop, list]) => [prop, list.map((k) => [k.t, k.v])]));
  const until = async (check, why, told = text) => {
    for (const end = Date.now() + 30_000; Date.now() < end;) { if (await check()) return; await page.waitForTimeout(50); }
    assert.fail(`${why}: ${await told()}`);
  };
  await page.goto(`${studio.origin}/projects/${project.id}?key=${studio.key}`);
  await page.locator('[data-block-kind="video"]').first().waitFor({ timeout: 60_000 });
  const inspector = page.locator('[data-inspector-workspace]');
  const row = (part) => inspector.locator(`[data-key-row="mask-${part}"]`);
  const block = async (n) => {
    const now = async () => (await Promise.all((await page.locator('[data-timeline] [data-block-kind="video"]').all()).map((b) => b.boundingBox()))).sort((a, b) => a.x - b.x);
    let boxes = await now(), still = 0;
    for (let i = 0; i < 100 && still < 4; i++) {
      await page.waitForTimeout(50);
      const next = await now();
      still = JSON.stringify(next) === JSON.stringify(boxes) ? still + 1 : 0;
      boxes = next;
    }
    return boxes[n];
  };
  const step = async (key, times) => {
    await page.evaluate(() => { if (document.activeElement instanceof HTMLElement) document.activeElement.blur(); });
    for (let i = 0; i < times; i++) await page.keyboard.press(key);
  };
  return {
    page, errors, text, rows, keys, until, inspector, row, block,
    film: page.frameLocator('iframe[title="film"]:not([data-loading]):not([data-leaving])'),
    async pick(...ns) {
      for (const [i, n] of ns.entries()) {
        const at = await block(n);
        if (i) await page.keyboard.down('Shift');
        await page.mouse.click(at.x + 20, at.y + 10);
        if (i) await page.keyboard.up('Shift');
      }
    },
    /* the playhead: at the start, and so many frames on or back */
    home: () => step('Home', 1),
    forward: (frames) => step('ArrowRight', frames),
    /* and near a second of a film of one clip `length` s long, by the ruler: from there the arrows are the playhead's */
    async at(s, length) {
      const b = await block(0), ruler = await page.locator('[data-timeline] [role="slider"][aria-valuemax]').first().boundingBox();
      await page.mouse.click(b.x + (b.width * s) / length, ruler.y + ruler.height / 2);
    },
    mark: (part) => row(part).getByRole('button', { name: /keyframe/ }),
    async type(name, value) {
      const field = inspector.getByRole('textbox', { name, exact: true });
      await field.click();
      await field.fill(String(value));
      await field.press('Enter');
    },
    async open(tab, sub) {
      await inspector.getByRole('tab', { name: tab, exact: true }).click();
      if (sub) await inspector.getByRole('tab', { name: sub, exact: true }).click();
    },
    async undo() {
      await page.evaluate(() => { if (document.activeElement instanceof HTMLElement) document.activeElement.blur(); });
      await page.keyboard.press('ControlOrMeta+z');
    },
    /** Where the green is on the picture now: its left, top, right and bottom, % of the stage. */
    async green() {
      const at = await page.locator('iframe[title="film"]:not([data-loading]):not([data-leaving])').first().boundingBox();
      /* (a style given goes into the frames too: this one is the editor's own page's) */
      const png = await page.screenshot({ clip: at, style: ':root:has([data-viewer-picture]) body *:not(iframe[title="film"]):not(:has(iframe[title="film"])) { visibility: hidden !important; }' });
      return page.evaluate(async (data) => {
        const image = new Image();
        image.src = `data:image/png;base64,${data}`;
        await image.decode();
        const c = new OffscreenCanvas(image.width, image.height).getContext('2d');
        c.drawImage(image, 0, 0);
        const d = c.getImageData(0, 0, image.width, image.height).data;
        const out = [Infinity, Infinity, -1, -1];
        for (let i = 0; i < d.length; i += 4) {
          if (d[i + 1] < 90 || d[i] > 60 || d[i + 2] > 60) continue;
          const x = (i / 4) % image.width, y = Math.floor(i / 4 / image.width);
          out[0] = Math.min(out[0], x); out[1] = Math.min(out[1], y); out[2] = Math.max(out[2], x + 1); out[3] = Math.max(out[3], y + 1);
        }
        return [out[0] / image.width, out[1] / image.height, out[2] / image.width, out[3] / image.height].map((v) => Math.round(v * 1000) / 10);
      }, png.toString('base64'));
    },
  };
}
const close = (a, b, by = 1) => a.length === b.length && a.every((v, i) => Math.abs(v - b[i]) <= by);

test('each row of a mask is keyed where the playhead is and moves to what it is made at another moment, one step to undo each', { timeout: 300_000, skip: !hasFfmpeg && 'no ffmpeg' }, async (t) => {
  const e = await editor(t, [{ id: 'one', src: 'green.mp4', time: [0, 4] }]);
  const { page, inspector, keys, until, row, mark, text } = e;
  await e.pick(0);
  await e.open('Picture', 'Mask');
  assert.equal(await inspector.locator('[data-key-row^="mask-"]').count(), 0, 'no mask, nothing to key');
  await inspector.locator('[data-mask-shape="rect"] button').click();
  await row('place').waitFor();
  await e.type('Mask width', 20);
  await e.type('Mask height', 40);
  await e.type('Mask center X', 20);
  await until(async () => close(await e.green(), [10, 30, 30, 70]), 'a still mask, where it is said to be', e.green);
  assert.deepEqual(await keys(), {}, 'no keyframe of its own accord');

  /* keyed at the start, then changed at a second and a half: the picture between is between */
  await e.home();
  const still = await text();
  await mark('place').click();
  await until(async () => JSON.stringify(await keys()) === JSON.stringify({ 'mask-x': [[0, 20]], 'mask-y': [[0, 50]] }), 'a keyframe where it is');
  await e.forward(37);
  await e.type('Mask center X', 80);
  await until(async () => (await keys())['mask-x']?.length === 2, 'the second keyframe, from the change alone');
  const [, [at, x]] = (await keys())['mask-x'];
  assert.deepEqual([at, x], [1.48, 80]);
  await until(async () => close(await e.green(), [70, 30, 90, 70]), 'at its keyframe', e.green);
  await e.home();
  await until(async () => close(await e.green(), [10, 30, 30, 70]), 'at the first', e.green);
  await e.forward(18);
  await until(async () => close(await e.green(), [39.2, 30, 59.2, 70], 1.2), 'between them', e.green);
  assert.equal(await inspector.getByRole('textbox', { name: 'Mask center X', exact: true }).inputValue().then(parseFloat), 49.19, 'the row says where it is now');

  /* the other rows, each by itself */
  const all = { size: ['Mask width', 'mask-w'], rotate: ['Rotate', 'mask-rotate'] };
  for (const [part, [name, prop]] of Object.entries(all)) {
    const before = await text();
    await e.home();
    await mark(part).click();
    await until(async () => (await keys())[prop]?.length === 1, `${part} keyed`);
    await e.forward(37);
    await e.type(name, 45);
    await until(async () => (await keys())[prop]?.length === 2, `${part} at another moment`);
    assert.deepEqual((await keys())[prop].map(([, v]) => v), [part === 'size' ? 20 : 0, 45]);
    await e.undo();
    await until(async () => (await keys())[prop]?.length === 1, `${part}: one step back`);
    await e.undo();
    await until(async () => (await text()) === before, `${part}: and the first`);
  }
  for (const [part, name] of [['radius', 'Radius'], ['feather', 'Feather']]) {
    await e.home();
    await mark(part).click();
    await until(async () => (await keys())[`mask-${part}`]?.length === 1, `${part} keyed`);
    await e.forward(37);
    const slider = inspector.getByRole('slider', { name, exact: true });
    await slider.focus();
    await page.keyboard.press('End');
    await page.keyboard.press('Tab');
    await until(async () => (await keys())[`mask-${part}`]?.length === 2, `${part} at another moment`);
    await e.undo(); await e.undo();
    await until(async () => !(await keys())[`mask-${part}`], `${part}: two steps back`);
  }

  /* pressed on a keyframe it is taken away; the last one leaves its value the mask's own */
  await e.home();
  await mark('place').click();
  await until(async () => (await keys())['mask-x']?.length === 1, 'the first is taken away');
  await until(async () => close(await e.green(), [70, 30, 90, 70]), 'the one left holds all along', e.green);
  await e.forward(37);
  await mark('place').click();
  await until(async () => Object.keys(await keys()).length === 0, 'none left');
  await until(async () => close(await e.green(), [70, 30, 90, 70]), 'and it stays where it was', e.green);
  for (let i = 0; i < 4; i++) await e.undo();
  /* (the page's own <style>, made for the keyframes, stays, empty) */
  await until(async () => (await text()).replace(/<style>\s*<\/style>\s*/, '') === still, 'every step back');
  assert.deepEqual(e.errors, []);
});

test('the head keys all of the mask and goes from one keyframe to the next; a drag on the picture is a keyframe where the playhead is', { timeout: 300_000, skip: !hasFfmpeg && 'no ffmpeg' }, async (t) => {
  const e = await editor(t, [{ id: 'one', src: 'green.mp4', time: [0, 4] }]);
  const { page, inspector, keys, until, text } = e;
  await e.pick(0);
  await e.open('Picture', 'Mask');
  await inspector.locator('[data-mask-shape="rect"] button').click();
  await e.row('place').waitFor();
  await e.type('Mask width', 20);
  await e.type('Mask height', 40);
  await e.home();
  const head = inspector.locator('[data-section="mask-shape"] [data-key-nav]');
  await head.getByRole('button', { name: 'Keyframe everything about the mask' }).click();
  await until(async () => Object.keys(await keys()).length === 7, 'all of it');
  assert.equal(await head.getAttribute('data-key-nav'), 'here');
  await e.forward(50);

  /* dragged by its middle: the picture goes with the hand, the film is written once, when it is let go */
  const one = await text();
  const frame = await page.locator('iframe[title="film"]:not([data-loading]):not([data-leaving])').first().boundingBox();
  const on = (x, y) => [frame.x + (frame.width * x) / 100, frame.y + (frame.height * y) / 100];
  await page.mouse.move(...on(50, 50));
  await page.mouse.down();
  await page.mouse.move(...on(60, 55), { steps: 4 });
  await page.mouse.move(...on(75, 60), { steps: 4 });
  await until(async () => close(await e.green(), [65, 40, 85, 80], 1.5), 'under the hand', e.green);
  assert.equal(await text(), one, 'nothing written yet');
  await page.mouse.up();
  await until(async () => (await keys())['mask-x'].length === 2, 'written');
  const now = await keys();
  assert.ok(Math.abs(now['mask-x'][1][1] - 75) < 1 && Math.abs(now['mask-y'][1][1] - 60) < 1, JSON.stringify(now));
  assert.equal(now['mask-x'][1][0], 2);
  assert.equal(now['mask-w'].length, 1, 'its size did not change');
  await until(async () => close(await e.green(), [65, 40, 85, 80], 1.5), 'and stays there', e.green);
  /* ⌘ and the arrow keys move it on from there, not the clip: a pixel of the film each, ten with Shift, one step in all */
  const dragged = await text();
  const box = (await e.rows())[0].clip.box;
  await page.keyboard.press('ControlOrMeta+ArrowRight'); await page.keyboard.press('ControlOrMeta+ArrowRight'); await page.keyboard.press('ControlOrMeta+Shift+ArrowDown');
  await until(async () => Math.abs((await keys())['mask-y'][1][1] - now['mask-y'][1][1] - 1000 / 360) < 0.02, 'moved by the keys');
  assert.ok(Math.abs((await keys())['mask-x'][1][1] - now['mask-x'][1][1] - 200 / 640) < 0.02, JSON.stringify(await keys()));
  assert.deepEqual((await e.rows())[0].clip.box, box, 'the clip stays where it is');
  await e.undo();
  await until(async () => (await text()) === dragged, 'one step back');
  await e.at(1, 4);
  await until(async () => close(await e.green(), [52.5, 35, 72.5, 75], 1.5), 'half way at half the time', e.green);

  /* from one keyframe to the next */
  await head.getByRole('button', { name: 'Previous keyframe' }).click();
  await until(async () => close(await e.green(), [40, 30, 60, 70]), 'back at the first', e.green);
  await head.getByRole('button', { name: 'Next keyframe' }).click();
  await until(async () => close(await e.green(), [65, 40, 85, 80], 1.5), 'on to the second', e.green);
  await e.undo();
  await until(async () => (await text()) === one, 'one step back takes the drag back');

  /* another shape keeps what it has a use for, none keeps none */
  await inspector.locator('[data-mask-shape="ellipse"] button').click();
  await until(async () => /ellipse/.test((await e.rows())[0].clip.style), 'an ellipse');
  assert.deepEqual(Object.keys(await keys()).sort(), ['mask-feather', 'mask-h', 'mask-rotate', 'mask-w', 'mask-x', 'mask-y']);
  await inspector.locator('[data-mask-shape="none"] button').click();
  await until(async () => !/mask/.test((await e.rows())[0].clip.style ?? '') && Object.keys(await keys()).length === 0, 'none');
  assert.doesNotMatch(await text(), /@keyframes[^{]*mask/);
  await e.undo();
  await until(async () => Object.keys(await keys()).length === 6, 'and back');
  assert.deepEqual(e.errors, []);
});

test('its keyframes go with the clip: cut in two, copied onto another, several masks changed together', { timeout: 300_000, skip: !hasFfmpeg && 'no ffmpeg' }, async (t) => {
  const e = await editor(t, [{ id: 'one', src: 'green.mp4', time: [0, 2] }, { id: 'two', src: 'green.mp4', at: 2, time: [0, 2] }]);
  const { page, inspector, keys, until, text } = e;
  await e.pick(0);
  await e.open('Picture', 'Mask');
  await inspector.locator('[data-mask-shape="rect"] button').click();
  await e.row('place').waitFor();
  await e.type('Mask width', 20);
  await e.type('Mask center X', 20);
  await e.home();
  await e.mark('place').click();
  await until(async () => (await keys())['mask-x']?.length === 1, 'keyed');
  await e.forward(40);
  await e.type('Mask center X', 80);
  await until(async () => (await keys())['mask-x']?.length === 2, 'moving');

  /* its attributes onto the other: the mask as it moves */
  await page.keyboard.press('ControlOrMeta+Shift+c');
  await e.pick(1);
  await page.keyboard.press('ControlOrMeta+Shift+v');
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('button', { name: 'Paste', exact: true }).click();
  await until(async () => JSON.stringify((await keys(1))['mask-x']) === JSON.stringify((await keys(0))['mask-x']), 'the same move');
  assert.match(await text(), /@keyframes two--mask-x/);
  await e.home();
  await e.forward(70);
  await until(async () => { const [l, , r] = await e.green(); return close([l, r], [40, 60], 1.5); }, 'seen on the other', e.green);

  /* both in hand: typed, all of each one's move is there; the slider's step is one along all of it */
  await e.pick(0, 1);
  await e.open('Picture', 'Mask');
  await e.type('Mask center Y', 30);
  await until(async () => [0, 1].every(async (n) => (await keys(n))['mask-y'].every(([, v]) => v === 30)) && (await keys(1))['mask-y'].every(([, v]) => v === 30) && (await keys(0))['mask-y'].every(([, v]) => v === 30), 'along all of both');
  assert.deepEqual((await keys(1))['mask-x'].map(([, v]) => v), [20, 80], 'the rest of the move as it was');
  await e.undo();
  await until(async () => (await keys(0))['mask-y'].every(([, v]) => v === 50) && (await keys(1))['mask-y'].every(([, v]) => v === 50), 'one step back');

  /* cut in the middle of the move: each half goes on as it did */
  await e.pick(0);
  await e.home();
  await e.forward(20);
  const here = await e.green();
  await page.keyboard.press('ControlOrMeta+b');
  await until(async () => (await e.rows()).length === 3, 'cut in two');
  await until(async () => close(await e.green(), here), 'the picture is the same at the cut', e.green);
  await e.forward(10);
  await until(async () => { const [l, , r] = await e.green(); return close([l, r], [55, 75], 1.5); }, 'and after it', e.green);
  assert.deepEqual(e.errors, []);
});
