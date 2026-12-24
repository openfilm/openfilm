import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright-core';
import { clipFade, filmHtml, readFilmFile } from '@openfilm/film';
import { openProject } from 'openfilm/kernel/server/projects';
import { startStudio } from 'openfilm/server';

const hasFfmpeg = (() => { try { execFileSync('ffmpeg', ['-version'], { stdio: 'ignore' }); return true; } catch { return false; } })();

/* a page clip: a picture with no sound band */
const card = `<!doctype html><body style="margin:0;background:#111"><h1 style="margin:40px;font:700 40px sans-serif;color:#fff">Every parcel</h1>
<script>window.film={duration:4,frame(){}}</script></body>`;

test('the clip under the pointer, and it alone, has a fade dot just inside each end on the bottom of its picture (a sound: the top of its waveform) and a hairline across its sound for its volume, its waveform as loud as the volume makes it; no slope, no bars on its edges', { timeout: 90_000, skip: !hasFfmpeg && 'no ffmpeg' }, async () => {
  const scratch = await mkdtemp(join(tmpdir(), 'of-fade-volume-'));
  const names = ['HOME', 'SHARED_HOME', 'LIBRARY', 'SAVED', 'EXPORTS'];
  const saved = new Map(names.map((name) => [`OPENFILM_${name}`, process.env[`OPENFILM_${name}`]]));
  for (const name of names) process.env[`OPENFILM_${name}`] = join(scratch, name.toLowerCase());
  let studio, browser;
  try {
    const root = join(process.env.OPENFILM_LIBRARY, 'Levels');
    await mkdir(join(root, 'assets'), { recursive: true });
    execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc=size=320x180:rate=25:duration=4', '-f', 'lavfi', '-i', 'sine=frequency=220:duration=4', '-shortest', '-pix_fmt', 'yuv420p', join(root, 'assets', 'clip.mp4')]);
    /* a loud tone, half of full scale: raised 6 dB it reaches the top, more and it clips */
    execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', "aevalsrc='0.5*sin(2*PI*330*t)':d=4", join(root, 'assets', 'tune.wav')]);
    await writeFile(join(root, 'card.html'), card);
    await writeFile(join(root, 'film.html'), filmHtml({
      stage: { w: 320, h: 180 },
      tracks: [
        { clips: [{ id: 'card', src: 'card.html', at: 0.5, time: [0, 4] }] },
        { clips: [{ id: 'clip', src: 'assets/clip.mp4', at: 0.5, time: [0, 4] }] },
        { clips: [{ id: 'tune', src: 'assets/tune.wav', at: 0.5, time: [0, 4] }] },
      ],
    }));
    const project = await openProject(root);
    studio = await startStudio({ port: 0, openBrowser: () => {}, editorDir: process.env.OPENFILM_TEST_EDITOR_DIR });
    browser = await chromium.launch({ headless: true, args: ['--use-angle=swiftshader'] });
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 }, locale: 'en-US', reducedMotion: 'reduce' });
    /* a timeline tall enough for both rows */
    await page.addInitScript(() => { localStorage.setItem('openfilm.workspace.current.v3', JSON.stringify({ version: 3, arrangements: { cut: { mode: 'cut', tree: null, assets: false, chat: true, libraryDock: 'chat', chatSide: 'left', assetsWidth: 320, libraryHeight: 280, chatWidth: 420, blocks: { timeline: { open: true, edge: 'bottom', size: 420 } } } } })); });
    await page.goto(`${studio.origin}/projects/${project.id}?key=${studio.key}`);
    const until = async (check, what) => {
      for (let i = 0; i < 50; i += 1) { if (await check()) return; await page.waitForTimeout(100); }
      assert.fail(what);
    };
    const clipOf = async (id) => readFilmFile(await readFile(join(root, 'film.html'), 'utf8')).doc.tracks.flatMap((tr) => tr.clips).find((c) => c.id === id);
    const middle = (b) => ({ x: b.x + b.width / 2, y: b.y + b.height / 2 });
    const video = page.locator('[data-block-id][data-block-kind="video"]');
    const pageClip = page.locator('[data-block-id][data-block-kind="mg"]');
    const sound = page.locator('[data-block-id]:not([data-block-kind="video"]):not([data-block-kind="mg"])').first();
    await video.waitFor({ state: 'visible' });
    await pageClip.waitFor({ state: 'visible' });
    await sound.waitFor({ state: 'visible' });
    const shown = () => page.evaluate(() => [...document.querySelectorAll('[data-block-id]')]
      .filter((el) => el.querySelector('[data-fade-handle], [data-volume-line]')).map((el) => el.getAttribute('data-block-kind')));
    const timeline = await page.locator('[data-timeline]').boundingBox();
    const away = async () => { await page.mouse.move(timeline.x + timeline.width - 20, timeline.y + 10); await page.waitForTimeout(100); };

    /* the pointer on none: no dots, no line */
    await away();
    assert.deepEqual(await shown(), []);

    /* the video under the pointer, not selected: a dot just inside each end, all of it within the clip, on the line
       between its picture and its sound */
    const clip = await video.boundingBox();
    await page.mouse.move(clip.x + clip.width / 2, clip.y + 20);
    await until(async () => (await shown()).length === 1, 'the hovered clip shows its dots');
    assert.deepEqual(await shown(), ['video'], 'on the clip under the pointer alone');
    assert.equal(await page.locator('[data-block-frame]').count(), 0, 'not selected');
    const band = await video.locator('[data-audio-band]').boundingBox();
    const dotBoxIn = await video.locator('[data-fade-handle="in"] > span').boundingBox();
    const dotBoxOut = await video.locator('[data-fade-handle="out"] > span').boundingBox();
    assert.ok(dotBoxIn.x >= clip.x - 0.5 && dotBoxIn.x <= clip.x + 2, 'the fade in dot is inside the clip, at its start');
    assert.ok(dotBoxOut.x + dotBoxOut.width <= clip.x + clip.width + 0.5 && dotBoxOut.x + dotBoxOut.width >= clip.x + clip.width - 2, 'the fade out dot is inside the clip, at its end');
    const dotIn = middle(dotBoxIn);
    const dotOut = middle(dotBoxOut);
    assert.ok(Math.abs(dotIn.y - band.y) <= 1 && Math.abs(dotOut.y - band.y) <= 1, 'where its picture ends and its sound starts');
    /* its edges draw nothing: the selection frame is the edge pulled, with the resize cursor, hovered or not */
    assert.equal(await video.locator('[data-trim]').count(), 2);
    assert.equal(await video.locator('[data-trim] *').count(), 0, 'no bars on its edges');
    await page.mouse.move(clip.x + 1, clip.y + 10);
    assert.equal(await page.evaluate(([x, y]) => getComputedStyle(document.elementFromPoint(x, y)).cursor, [clip.x + 1, clip.y + 10]), 'ew-resize');
    /* its volume line across the band, as is a little above the middle: a hairline, faint */
    const line = video.locator('[data-volume-line]');
    assert.equal(await line.getAttribute('data-volume-line'), '1');
    const lineAt = middle(await line.boundingBox());
    assert.ok(lineAt.y > band.y && lineAt.y < band.y + band.height / 2, 'in the upper half of the band');
    const hair = await line.locator('> span').first().evaluate((el) => ({ h: el.getBoundingClientRect().height, opacity: Number(getComputedStyle(el).opacity) }));
    assert.ok(hair.h <= 1 && hair.opacity <= 0.35, `a faint hairline (${JSON.stringify(hair)})`);
    assert.ok((await line.boundingBox()).height >= 6, 'with a grab wider than it');
    /* the pointer onto a dot, then onto the line: they stay */
    await page.mouse.move(dotOut.x, dotOut.y, { steps: 4 });
    assert.deepEqual(await shown(), ['video'], 'on its dot');
    await page.mouse.move(lineAt.x, lineAt.y, { steps: 4 });
    assert.deepEqual(await shown(), ['video'], 'on its line');

    /* selected, the pointer away: none */
    await video.click({ position: { x: 100, y: 8 } });
    await away();
    assert.equal(await page.locator('[data-block-frame]').count(), 1);
    assert.deepEqual(await shown(), [], 'a selected clip not under the pointer has none');

    /* a page under the pointer: its dots on the bottom of its picture, inside the clip; no volume line (no sound) */
    const pageBox = await pageClip.boundingBox();
    await page.mouse.move(pageBox.x + pageBox.width / 2, pageBox.y + pageBox.height / 2);
    await until(async () => (await shown())[0] === 'mg', 'the page shows its dots');
    for (const edge of ['in', 'out']) {
      const d = await pageClip.locator(`[data-fade-handle="${edge}"] > span`).boundingBox();
      assert.ok(Math.abs(d.y + d.height - (pageBox.y + pageBox.height)) <= 1, `the page's ${edge} dot on the bottom of its picture, inside it`);
    }
    assert.equal(await pageClip.locator('[data-volume-line]').count(), 0);
    await page.mouse.move(clip.x + clip.width / 2, clip.y + 20);
    await until(async () => (await shown())[0] === 'video', 'back on the video');

    /* a dot dragged inward, off the clip on the way: shown while in hand; the clip fades in, the dot where it ends,
       nothing else drawn for it */
    await page.mouse.move(dotIn.x, dotIn.y);
    await page.mouse.down();
    await page.mouse.move(dotIn.x + 30, dotIn.y, { steps: 4 });
    await page.mouse.move(dotIn.x + 60, clip.y - 40, { steps: 4 });
    assert.deepEqual(await shown(), ['video'], 'in hand off the clip, and on no clip it passes');
    await page.mouse.move(dotIn.x + 60, dotIn.y, { steps: 4 });
    await page.mouse.up();
    await until(async () => (clipFade(await clipOf('clip'))?.[0] ?? 0) > 0, 'the fade in is written');
    const fadeIn = clipFade(await clipOf('clip'))[0] * 1000;
    const dotNow = middle(await video.locator('[data-fade-handle="in"]').boundingBox());
    const pxPerMs = (clip.width + 1) / 4000;
    assert.ok(Math.abs(dotNow.x - (clip.x + fadeIn * pxPerMs)) <= 1.5, 'the dot sits where the fade ends');
    assert.equal(await video.locator('[data-fade-ramp], svg line, svg polygon').count(), 0, 'no slope');
    assert.equal(await video.evaluate((el) => [...el.querySelectorAll('*')].filter((n) => getComputedStyle(n).backgroundImage.includes('gradient')).length), 0, 'no shading');
    await away();
    assert.deepEqual(await shown(), [], 'a faded clip not under the pointer shows nothing of its fade');
    await page.mouse.move(clip.x + clip.width / 2, clip.y + 20);
    await until(async () => (await shown())[0] === 'video', 'hovered again');

    /* the line dragged down: quieter, one step undone by Undo */
    await page.mouse.move(clip.x + clip.width / 2, lineAt.y);
    await page.mouse.down();
    await page.mouse.move(clip.x + clip.width / 2, lineAt.y + 3, { steps: 3 });
    await page.mouse.move(clip.x + clip.width / 2, lineAt.y + 5, { steps: 3 });
    await page.mouse.up();
    await until(async () => (await clipOf('clip'))?.volume < 1, 'the volume is written');
    assert.equal(Number(await line.getAttribute('data-volume-line')), (await clipOf('clip')).volume);
    await page.locator('button[aria-label^="Undo"]').click();
    await until(async () => (await clipOf('clip'))?.volume == null || (await clipOf('clip')).volume === 1, 'Undo puts it back');
    assert.ok((clipFade(await clipOf('clip'))?.[0] ?? 0) > 0, 'the fade stays');

    /* a sound under the pointer: the dots on the top of its waveform, under its name */
    const soundBox = await sound.boundingBox();
    await page.mouse.move(soundBox.x + soundBox.width / 2, soundBox.y + soundBox.height / 2);
    await until(async () => (await shown()).length === 1 && (await shown())[0] !== 'video', 'the sound shows its dots');
    const soundDotBox = await sound.locator('[data-fade-handle="out"] > span').boundingBox();
    assert.ok(soundDotBox.x + soundDotBox.width <= soundBox.x + soundBox.width + 0.5 && soundDotBox.x + soundDotBox.width >= soundBox.x + soundBox.width - 2, 'inside its end');
    const soundDot = middle(soundDotBox);
    assert.ok(Math.abs(soundDot.y - (soundBox.y + 15)) <= 1, 'under its name');
    assert.equal(await sound.locator('[data-volume-line]').count(), 1);
    assert.equal(await video.locator('[data-fade-handle], [data-volume-line]').count(), 0);

    /* a box drawn round the clips, from empty space to empty space: all selected, none with dots or a line. Downwards
       first: a drag that starts sideways above the first track pans the timeline instead */
    const lastBox = await page.locator('[data-block-id]').last().boundingBox();
    await page.mouse.move(pageBox.x + pageBox.width + 40, pageBox.y - 6);
    await page.mouse.down();
    await page.mouse.move(pageBox.x + pageBox.width + 40, pageBox.y + 6, { steps: 3 });
    await page.mouse.move(pageBox.x + 20, soundBox.y + 10, { steps: 6 });
    await page.mouse.move(pageBox.x - 20, Math.max(soundBox.y + soundBox.height, lastBox.y + lastBox.height) + 8, { steps: 6 });
    await page.mouse.up();
    await until(async () => (await page.locator('[data-block-frame]').count()) === 3, 'the box selects the clips');
    assert.deepEqual(await shown(), [], 'clips selected by a box show no dots');

    /* the sound's waveform as loud as it plays: taller while its line is raised, before it is let go; past full scale
       capped at the top with the clipped part tinted; back as it was on Undo; a line when muted */
    await page.keyboard.press('Escape');
    const drawn = () => sound.locator('canvas[data-wave-volume]').evaluate((c) => {
      const { data, width, height } = c.getContext('2d').getImageData(0, 0, c.width, c.height);
      let top = height; let warm = 0;
      for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
        const i = (y * width + x) * 4;
        if (data[i + 3] < 40) continue;
        top = Math.min(top, y);
        if (data[i] > 180 && data[i] > data[i + 2] + 80) warm += 1;
      }
      const scale = c.height / c.getBoundingClientRect().height;
      return { peak: (height - top) / scale, band: height / scale, warm, volume: Number(c.getAttribute('data-wave-volume')) };
    });
    const hover = async () => { await page.mouse.move(soundBox.x + soundBox.width / 3, soundBox.y + soundBox.height - 4); };
    await hover();
    await until(async () => (await sound.locator('[data-volume-line]').count()) === 1, 'the sound shows its line');
    const asIs = await drawn();
    assert.equal(asIs.volume, 1);
    assert.ok(asIs.peak > asIs.band * 0.4 && asIs.peak < asIs.band * 0.6 && asIs.warm === 0, `half the band as is (${JSON.stringify(asIs)})`);
    /* where the line puts a volume (lib/clip-volume volumeLineY), its area all under the sound's name */
    const lineFor = (v) => soundBox.y + 15 + (soundBox.height - 15) * (1 - Math.cbrt(v / 5));
    const soundLine = middle(await sound.locator('[data-volume-line]').boundingBox());
    await page.mouse.move(soundLine.x, soundLine.y);
    await page.mouse.down();
    await page.mouse.move(soundLine.x, lineFor(1.6), { steps: 4 });
    await until(async () => (await drawn()).peak > asIs.peak + asIs.band * 0.2, 'taller while the line is in hand');
    const held = await drawn();
    assert.equal(held.warm, 0, `+4 dB: louder, not yet clipping (${JSON.stringify(held)})`);
    await page.mouse.move(soundLine.x, lineFor(4), { steps: 4 });
    await page.mouse.up();
    await until(async () => (await clipOf('tune'))?.volume > 3, 'the volume is written');
    const loud = await drawn();
    assert.ok(Math.abs(loud.peak - loud.band) <= 0.5 && loud.warm > 0, `+12 dB: capped at the top, the clipped part tinted (${JSON.stringify(loud)})`);
    await page.locator('button[aria-label^="Undo"]').click();
    await until(async () => (await clipOf('tune'))?.volume == null, 'Undo puts it back');
    await hover();
    await until(async () => Math.abs((await drawn()).peak - asIs.peak) <= 0.5, 'drawn as it was');
    assert.equal((await drawn()).warm, 0);
    await sound.click({ button: 'right', position: { x: 40, y: 25 } });
    await page.getByRole('menuitem', { name: 'Mute', exact: true }).click();
    await until(async () => (await clipOf('tune'))?.volume === 0, 'muted');
    await until(async () => (await drawn()).peak <= 1, 'a muted sound is a line');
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
