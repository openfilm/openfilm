// The Cutout and Retouch pages, every control of them operated: what each writes in film.html, one undo step a change,
// the picture following, a body control's area dragged on the picture, a still as footage, several clips at once, and
// a page put on every other picture of the film.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { studioHomeDir } from 'openfilm/kernel/locations';
import { chromium } from 'playwright-core';
import { filmHtml, readFilmFile } from '@openfilm/film';
import { openProject } from 'openfilm/kernel/server/projects';
import { startStudio } from 'openfilm/server';

const hasFfmpeg = (() => { try { execFileSync('ffmpeg', ['-version'], { stdio: 'ignore' }); return true; } catch { return false; } })();
/* people who do not exist, from the app's own pictures */
const people = (name) => fileURLToPath(new URL(`../../canvas/src/components/${name}.webp`, import.meta.url));
/* the picture is checked where the model is on this computer; nothing is downloaded for it (the controls need none) */
const model = join(studioHomeDir(), 'cache/vision/1/face.task');
const faces = existsSync(model);
const once = { timeout: 400_000, skip: !hasFfmpeg && 'no ffmpeg' };

/** The editor on a film of two videos and two stills (a, b, s, n; 2 s each), its first clip picked. */
async function editing(run) {
  const scratch = await mkdtemp(join(tmpdir(), 'of-effects-panel-'));
  const names = ['HOME', 'SHARED_HOME', 'LIBRARY', 'SAVED', 'EXPORTS'];
  const saved = new Map(names.map((name) => [`OPENFILM_${name}`, process.env[`OPENFILM_${name}`]]));
  for (const name of names) process.env[`OPENFILM_${name}`] = join(scratch, name.toLowerCase());
  let studio, browser;
  try {
    if (faces) {
      await mkdir(join(process.env.OPENFILM_HOME, 'cache/vision/1'), { recursive: true });
      await copyFile(model, join(process.env.OPENFILM_HOME, 'cache/vision/1/face.task'));
    }
    const root = join(process.env.OPENFILM_LIBRARY, 'Effects'), path = join(root, 'film.html');
    await mkdir(root, { recursive: true });
    const ffmpeg = (...args) => execFileSync('ffmpeg', ['-v', 'error', ...args.slice(0, -1), join(root, args.at(-1))]);
    const footage = (picture, name) => ffmpeg('-loop', '1', '-i', people(picture), '-vf', 'scale=320:180:force_original_aspect_ratio=increase,crop=320:180:(iw-320)/2:0',
      '-t', '2', '-r', '10', '-c:v', 'libvpx', '-b:v', '1M', '-pix_fmt', 'yuv420p', name);
    footage('styles/portrait', 'man.webm');
    footage('presets/faces', 'three.webm');
    ffmpeg('-i', people('presets/outfit'), 'two.png');
    ffmpeg('-f', 'lavfi', '-i', 'color=0x3a6ea5:s=640x360', '-frames:v', '1', 'sky.png');
    await writeFile(path, filmHtml({ stage: { w: 960, h: 540 }, tracks: [{ clips: [
      { id: 'a', src: 'man.webm', time: [0, 2] }, { id: 'b', src: 'three.webm', at: 2, time: [0, 2] },
      { id: 's', src: 'two.png', at: 4, time: [0, 2] }, { id: 'n', src: 'sky.png', at: 6, time: [0, 2] },
    ] }] }));
    const project = await openProject(root);
    studio = await startStudio({ port: 0, openBrowser: () => {}, editorDir: process.env.OPENFILM_TEST_EDITOR_DIR });
    browser = await chromium.launch({ headless: true, args: ['--use-angle=swiftshader'] });
    const page = await browser.newPage({ viewport: { width: 1440, height: 1500 }, locale: 'en-US', reducedMotion: 'reduce' });
    page.setDefaultTimeout(20_000);
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await page.context().route(faces ? '**/__film/vision/*.{onnx,tflite}' : '**/__film/vision/*.{onnx,tflite,task}', (route) => route.abort('failed'));
    await page.addInitScript(() => {
      localStorage.setItem('openfilm.language', 'en');
      localStorage.setItem('openfilm.workspace.current.v3', JSON.stringify({ version: 3, arrangements: { cut: { mode: 'cut', tree: null, assets: false, chat: false, libraryDock: 'chat', chatSide: 'left', assetsWidth: 320, libraryHeight: 280, chatWidth: 420, blocks: { timeline: { open: true, edge: 'bottom', size: 300 } } } } }));
    });
    /** Each clip's own CSS, by its id, as film.html has it now. */
    const styles = async () => Object.fromEntries(readFilmFile(await readFile(path, 'utf8')).doc.tracks[0].clips.map((clip) => [clip.id, clip.style ?? '']));
    const until = async (check, why) => {
      for (const end = Date.now() + 20_000; Date.now() < end;) { if (await check(await styles())) return; await page.waitForTimeout(50); }
      assert.fail(`${why}: ${JSON.stringify(await styles())}`);
    };
    await page.goto(`${studio.origin}/projects/${project.id}?key=${studio.key}`);
    const block = (title) => page.locator(`[data-block-title="${title}"]`).first();
    /* a busy computer can be too slow to answer at first; the page asks whether to try again */
    const again = page.getByRole('button', { name: 'Try again', exact: true });
    for (const end = Date.now() + 60_000; !(await block('man.webm').isVisible()) && Date.now() < end; await page.waitForTimeout(200)) if (await again.isVisible()) await again.click();
    await block('man.webm').waitFor();
    const slider = (property) => page.locator(`[data-key-row="${property}"] input[type="range"]`);
    const kit = {
      page, styles, until, slider,
      frame: page.frameLocator('iframe[title="film"]:not([data-loading]):not([data-leaving])'),
      pick: (title, add) => block(title).click({ position: { x: 40, y: 8 }, ...(add ? { modifiers: ['Shift'] } : {}) }),
      /** The playhead over a clip's middle: its picture is on screen. */
      goTo: async (title) => {
        const at = await block(title).boundingBox(), ruler = await page.locator('[data-timeline] [role="slider"][aria-valuemax]').first().boundingBox();
        await page.mouse.click(at.x + at.width / 2, ruler.y + ruler.height / 2);
      },
      pageOf: (name) => page.locator('[data-inspector-pages]').getByRole('tab', { name, exact: true }).click(),
      tile: (what) => page.locator(`[${what}] > button`).first(),
      fold: async (id) => { const button = page.locator(`[data-fold="${id}"] > button`); if (await button.getAttribute('aria-expanded') === 'false') await button.click(); },
      undo: async () => { await page.evaluate(() => document.activeElement?.blur()); await page.keyboard.press('ControlOrMeta+z'); },
      /** A slider of clip a taken to its end by the keyboard. */
      press: async (property, key = 'End', want = '1') => {
        await slider(property).focus();
        await page.keyboard.press(key);
        await page.keyboard.press('Tab');
        await until((now) => read(now.a, property) === want, `${property} by ${key}`);
      },
      /** The picture is finished: the first one waits for the model, slow to begin with where there is no graphics card. */
      ready: () => page.locator('[data-vision-status="ready"]').waitFor({ timeout: 150_000 }),
    };
    await kit.pick('man.webm');
    await run(kit);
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
}
/** What a clip's CSS says of one property. */
const read = (style, property) => style.split(';').map((one) => one.split(':').map((part) => part.trim())).find(([name]) => name === property)?.[1];
/** A clip's CSS whatever the order it is written in. */
const sorted = (style) => style.split(';').map((one) => one.trim()).sort().join(';');
const kebab = (name) => name.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`);
const beauty = (...names) => names.map((name) => `--of-beauty-${kebab(name)}`);

test('retouching: every slider, a makeup shade, the ready looks and one\'s own, each written and undone in one step', once, () => editing(async (kit) => {
  const { page, frame, styles, until, slider, tile, fold, undo, press, ready } = kit;
  await kit.pageOf('Retouch');
  for (const id of ['beauty-features', 'beauty-reshape', 'beauty-makeup']) await fold(id);
  const both = new Set(beauty('warm', 'jaw', 'cheekbones', 'chin', 'forehead', 'eyes', 'eyeDistance', 'eyeHeight', 'browHeight', 'nose', 'noseWing', 'noseLength', 'mouthSize', 'mouthHeight'));
  const operated = new Set();
  const every = async (...names) => {
    for (const property of beauty(...names)) {
      await press(property);
      operated.add(property);
      /* below zero only where that means something */
      assert.equal(await slider(property).getAttribute('min'), both.has(property) ? '-100' : '0', property);
    }
  };
  await every('smooth', 'light', 'blemish', 'even', 'highlights', 'rosy', 'warm', 'detail', 'darkCircles', 'smileLines', 'eyeBright', 'teeth');
  for (const [name, ...controls] of [
    ['Face', 'slim', 'smallFace', 'jaw', 'cheekbones', 'chin', 'forehead'], ['Eyes', 'eyes', 'eyeDistance', 'eyeHeight', 'browHeight'],
    ['Nose', 'nose', 'noseWing', 'noseLength'], ['Mouth', 'smile', 'mouthSize', 'mouthHeight'],
  ]) {
    await page.locator('[data-fold="beauty-reshape"]').getByRole('radio', { name, exact: true }).click();
    await every(...controls);
  }
  assert.equal(await page.locator('[data-fold="beauty-reshape"] [data-changed]').count(), 4, 'each part of the face that is changed says so');
  await every('lip', 'blush', 'shadow');
  assert.equal(operated.size, 31, 'every slider');
  await press('--of-beauty-mouth-height', 'Home', '-1');
  if (faces) {
    await ready();
    assert.equal(await frame.locator('canvas[data-film-vision="a"]').count(), 1, 'the picture is the retouched one');
  }
  await page.getByRole('button', { name: 'Reset retouching', exact: true }).click();
  await until((now) => !now.a.includes('--of-b'), 'all of it reset');

  /* a shade starts its makeup */
  await page.locator('[data-beauty-shades="blush"] button').first().click();
  await until((now) => read(now.a, '--of-beauty-blush') && read(now.a, '--of-beauty-blush-color'), 'a shade starts its makeup');
  await undo();
  await until((now) => !now.a.includes('--of-beauty-blush'), 'and is one step');

  /* a slider dragged is one step too, with the picture following */
  const track = await slider('--of-beauty-smooth').boundingBox();
  const at = (k) => [track.x + track.width * k, track.y + track.height / 2];
  await page.mouse.move(...at(.02));
  await page.mouse.down();
  for (let k = .1; k <= .8; k += .05) { await page.mouse.move(...at(k)); await page.waitForTimeout(30); }
  if (faces) await frame.locator('canvas[data-film-vision="a"]').waitFor({ timeout: 150_000 });
  assert.ok(!(await styles()).a.includes('--of-beauty-smooth'), 'nothing is written during a drag');
  await page.mouse.up();
  await until((now) => Number(read(now.a, '--of-beauty-smooth')) > .6, 'written when let go');
  await undo();
  await until((now) => !now.a.includes('--of-beauty-smooth'), 'one step back');

  /* the ready looks, and one's own */
  for (const [preset, property] of [['natural', '--of-beauty-smooth'], ['portrait', '--of-beauty-slim'], ['makeup', '--of-beauty-lip']]) {
    await tile(`data-beauty-preset="${preset}"`).click();
    await until((now) => Number(read(now.a, property)) > 0, `${preset} is on`);
    assert.equal(await tile(`data-beauty-preset="${preset}"`).getAttribute('aria-pressed'), 'true');
  }
  if (faces) {
    await ready();
    await page.locator('[data-beauty-save-preset]').click();
    await page.locator('[data-beauty-save-notice="info"]').waitFor();
    assert.equal(await page.locator('[data-beauty-presets] img').count(), 1, 'one\'s own has the face it was made on');
  }
  await tile('data-beauty-preset="none"').click();
  await until((now) => !now.a.includes('--of-beauty-'), 'none');
}));

test('the build of a body: three controls, each with its area dragged on the picture', once, () => editing(async (kit) => {
  const { page, frame, styles, until, undo, press } = kit;
  await kit.pageOf('Retouch');
  await kit.fold('beauty-body');
  const area = page.locator('[data-stage-area]');
  const drag = async (part, dx, dy, drop = true) => {
    const box = await area.locator(`[data-area-part="${part}"]`).last().boundingBox(), from = [box.x + box.width / 2, box.y + box.height / 2];
    await page.mouse.move(...from);
    await page.mouse.down();
    for (let i = 1; i <= 6; i++) await page.mouse.move(from[0] + (dx * i) / 6, from[1] + (dy * i) / 6);
    if (drop) await page.mouse.up();
  };
  for (const [name, id, moves] of [
    ['Long legs', 'bodyLegs', [['top', 0, -40], ['bottom', 0, -30]]], ['Slim', 'bodySlim', [['move', 30, -20], ['right', 24, 0], ['top', 0, 20]]],
    ['Resize', 'bodyZoom', [['move', -30, 30], ['right', 30, 0]]],
  ]) {
    await page.locator('[data-fold="beauty-body"]').getByRole('radio', { name, exact: true }).click();
    await page.locator(`[data-stage-area="${id}"] [data-area-part]`).last().waitFor();
    const property = `--of-${kebab(id)}`, written = async () => read((await styles()).a, `${property}-area`);
    await press(property);
    let before;
    for (const [part, dx, dy] of moves) {
      await drag(part, dx, dy);
      await until((now) => ![undefined, before].includes(read(now.a, `${property}-area`)), `${name}: its area by ${part}`);
      const now = await written();
      await undo();
      await until((all) => read(all.a, `${property}-area`) === before, `${name}: ${part} is one step`);
      await drag(part, dx, dy);
      await until((all) => read(all.a, `${property}-area`) === now, `${name}: ${part} again`);
      before = now;
    }
    /* given up with Esc, nothing is written, and the clip stays in hand */
    const [part, dx, dy] = moves[0];
    await drag(part, dx / 2, dy / 2, false);
    await page.keyboard.press('Escape');
    await page.mouse.up();
    await page.waitForTimeout(300);
    assert.equal(await written(), before, `${name}: Esc`);
    assert.equal(await area.count(), 1);
    /* it needs no model */
    await kit.ready();
    assert.equal(await frame.locator('canvas[data-film-vision="a"]').count(), 1);
  }
  await kit.pageOf('Basic');
  await area.waitFor({ state: 'detached' });
  await kit.pageOf('Retouch');
  await area.locator('[data-area-part]').last().waitFor();
  await page.getByRole('button', { name: 'Reset retouching', exact: true }).click();
  await until((now) => !now.a.includes('--of-body'), 'reset with the retouching, areas too');
}));

test('a mask dragged on the picture and given up with Esc is as it was, and its clip stays in hand', once, () => editing(async (kit) => {
  const { page, styles, until, tile } = kit;
  await kit.pageOf('Mask');
  await tile('data-mask-shape="ellipse"').click();
  await until((now) => now.a.includes('mask-image'), 'masked');
  const mask = page.locator('[data-mask-kind="move"]'), written = (await styles()).a;
  const drag = async () => {
    const box = await mask.boundingBox(), from = [box.x + box.width / 2, box.y + box.height / 2];
    await page.mouse.move(...from);
    await page.mouse.down();
    for (let i = 1; i <= 6; i++) await page.mouse.move(from[0] + 8 * i, from[1] + 4 * i);
  };
  await drag();
  await page.keyboard.press('Escape');
  await page.mouse.up();
  await page.waitForTimeout(300);
  assert.equal((await styles()).a, written);
  assert.equal(await mask.count(), 1);
  await drag();
  await page.mouse.up();
  await until((now) => now.a.includes('mask-image') && now.a !== written, 'moved');
  /* with no drag to give up, Esc lets the clip go as ever */
  await page.keyboard.press('Escape');
  await mask.waitFor({ state: 'detached' });
}));

test('the cutout: its color and edge, the outline, the picture as it was, and all of it on the other clips', once, () => editing(async (kit) => {
  const { page, frame, styles, until, tile, undo, press } = kit;
  await kit.pageOf('Cutout');
  await tile('data-cutout="key"').click();
  await until((now) => read(now.a, '--of-cutout-mode') === '3' && read(now.a, '--of-cutout') === '1', 'a color key');
  const hex = async (section, color, property) => {
    const field = page.locator(`[data-section="${section}"]`).getByRole('textbox').first();
    await field.fill(color);
    await field.press('Enter');
    await until((now) => read(now.a, property)?.toLowerCase() === `#${color}`, property);
  };
  await hex('cutout-edge', '3a6ea5', '--of-cutout-color');
  for (const [style, width] of [['solid', '0.3'], ['dashed', '0.3'], ['glow', '0.3'], ['none', undefined], ['glow', '0.5']]) {
    await tile(`data-outline="${style}"`).click();
    await until((now) => read(now.a, '--of-cutout-outline') === width && (!width || (read(now.a, '--of-cutout-outline-style') ?? 'solid') === style), `outline: ${style}`);
  }
  await hex('cutout-outline', 'ff3b30', '--of-cutout-outline-color');
  for (const name of ['key-tolerance', 'key-softness', 'edge', 'despill', 'outline', 'outline-offset']) await press(`--of-cutout-${name}`);
  await press('--of-cutout-shrink', 'Home', '-1');
  await kit.ready();
  /* held, the picture as it was; nothing is written for it */
  const compare = await page.locator('[data-section="cutout-edge"]').getByRole('button', { name: 'Hold to see original' }).boundingBox();
  await page.mouse.move(compare.x + 20, compare.y + compare.height / 2);
  await page.mouse.down();
  await frame.locator('canvas[data-film-vision="a"]').waitFor({ state: 'hidden' });
  await page.mouse.up();
  await frame.locator('canvas[data-film-vision="a"]').waitFor();
  assert.ok(!(await styles()).a.includes('bypass'));

  const own = (await styles()).a;
  await page.locator('[data-effects-to-all="cutout"]').click();
  await until((now) => ['b', 's', 'n'].every((id) => sorted(now[id]) === sorted(own)), 'on the others too');
  await page.getByRole('status').filter({ hasText: 'Applied to 3 clips' }).waitFor();
  await undo();
  await until((now) => now.a === own && !now.b && !now.s && !now.n, 'taken back in one step');

  /* several in hand */
  await kit.pick('two.png', true);
  await kit.pageOf('Cutout');
  assert.equal(await page.locator('[data-cutout] > button[aria-pressed="true"]').count(), 0, 'cut out in one and not in another: neither is said');
  await tile('data-cutout="key"').click();
  await until((now) => ['a', 's'].every((id) => read(now[id], '--of-cutout-mode') === '3') && !now.b && !now.n, 'both cut out');
  assert.equal(read((await styles()).a, '--of-cutout-outline'), '1', 'what one had besides is kept');
  await undo();
  await until((now) => now.a === own && !now.s, 'one step for both');
  await kit.pageOf('Retouch');
  await kit.slider('--of-beauty-light').focus();
  await page.keyboard.press('End');
  await page.keyboard.press('Tab');
  await until((now) => ['a', 's'].every((id) => read(now[id], '--of-beauty-light') === '1') && !now.b && !now.n, 'a slider for both');
  await kit.fold('beauty-body');
  assert.equal(await page.locator('[data-stage-area]').count(), 0, 'several clips have no one picture to show an area on');
  await undo();
  await until((now) => now.a === own && !now.s, 'and one step back');
}));

test('a still: the same pages, its picture changes at once, and without a face the page says so', once, () => editing(async (kit) => {
  const { page, frame, until, tile, ready } = kit;
  await kit.pick('sky.png');
  await kit.goTo('sky.png');
  await kit.pageOf('Cutout');
  await tile('data-cutout="key"').click();
  await until((now) => read(now.n, '--of-cutout-mode') === '3', 'a still is cut out');
  const canvas = frame.locator('canvas[data-film-vision="n"]');
  await ready();
  const middle = () => canvas.evaluate((el) => [...el.getContext('2d').getImageData(el.width / 2, el.height / 2, 1, 1).data]);
  assert.equal((await middle())[3], 255, 'another color than the key\'s stays');
  assert.equal(await page.locator('[data-section="effects-preview"]').count(), 0, 'nothing is made ready to play for a still');
  const field = page.locator('[data-section="cutout-edge"]').getByRole('textbox').first();
  await field.fill('3a6ea5');
  await field.press('Enter');
  for (const end = Date.now() + 20_000; Date.now() < end && (await middle())[3]; await page.waitForTimeout(50));
  assert.equal((await middle())[3], 0, 'its own is taken out');
  await tile('data-cutout="none"').click();
  await until((now) => !read(now.n, '--of-cutout'), 'and it is whole again');
  await canvas.waitFor({ state: 'detached' });
  if (!faces) return;
  await kit.pageOf('Retouch');
  assert.equal(await page.locator('[data-no-face]').count(), 0);
  await tile('data-beauty-preset="natural"').click();
  await page.locator('[data-no-face]').waitFor({ timeout: 150_000 });
  await tile('data-beauty-preset="none"').click();
  await page.locator('[data-no-face]').waitFor({ state: 'detached' });
  await kit.pick('two.png');
  await kit.goTo('two.png');
  await kit.pageOf('Retouch');
  await tile('data-beauty-preset="makeup"').click();
  await ready();
  assert.equal(await page.locator('[data-no-face]').count(), 0, 'two people are found');
  await page.locator('[data-beauty-save-preset]').click();
  await page.locator('[data-beauty-save-notice="info"]').waitFor();
  assert.equal(await page.locator('[data-beauty-presets] img').count(), 1, 'and one of them is on a look of one\'s own');
}));
