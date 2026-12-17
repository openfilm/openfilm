import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright-core';
import { filmHtml, readFilmFile } from '@openfilm/film';
import { openProject } from 'openfilm/kernel/server/projects';
import { startStudio } from 'openfilm/server';

const hasFfmpeg = (() => { try { execFileSync('ffmpeg', ['-version'], { stdio: 'ignore' }); return true; } catch { return false; } })();

/** A 4 s video with two sounds kept apart, as OBS records the microphone and the computer's sound. */
const recording = (path) => execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=160x90:rate=25:duration=4',
  '-f', 'lavfi', '-i', 'sine=frequency=440:duration=4', '-f', 'lavfi', '-i', 'sine=frequency=660:duration=4',
  '-map', '0:v', '-map', '1:a', '-map', '2:a', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-f', 'mp4', path]);

/** The same with its second sound in a codec nothing here decodes, as an iPhone keeps its spatial sound beside the stereo one. */
async function phoneVideo(path) {
  recording(path);
  const bytes = await readFile(path);
  const entry = bytes.lastIndexOf('mp4a');
  bytes.write('apac', entry, 'latin1');
  bytes.write('dapa', bytes.indexOf('esds', entry), 'latin1');
  await writeFile(path, bytes);
}

test('a video comes onto the timeline as one clip whatever sounds its file holds; its other sounds are added from its menu', { timeout: 180_000, skip: !hasFfmpeg && 'no ffmpeg' }, async (t) => {
  const scratch = await mkdtemp(join(tmpdir(), 'of-video-whole-'));
  const names = ['HOME', 'SHARED_HOME', 'LIBRARY', 'SAVED', 'EXPORTS'];
  const saved = new Map(names.map((name) => [`OPENFILM_${name}`, process.env[`OPENFILM_${name}`]]));
  for (const name of names) process.env[`OPENFILM_${name}`] = join(scratch, name.toLowerCase());
  let studio, browser;
  try {
    const root = join(process.env.OPENFILM_LIBRARY, 'Whole');
    await mkdir(join(root, 'assets'), { recursive: true });
    recording(join(root, 'assets/rec.mp4'));
    await phoneVideo(join(root, 'assets/phone.mov'));
    const outside = join(scratch, 'take.mp4');
    await copyFile(join(root, 'assets/rec.mp4'), outside);
    const path = join(root, 'film.html');
    await writeFile(path, filmHtml({ stage: { w: 640, h: 360 }, tracks: [] }));
    const project = await openProject(root);
    studio = await startStudio({ port: 0, openBrowser: () => {}, editorDir: process.env.OPENFILM_TEST_EDITOR_DIR });
    browser = await chromium.launch({ headless: true, args: ['--use-angle=swiftshader'] });
    const page = await browser.newPage({ viewport: { width: 1800, height: 1100 }, locale: 'en-US' });
    page.setDefaultTimeout(10_000);
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.addInitScript(() => {
      localStorage.setItem('openfilm.language', 'en');
      localStorage.setItem('openfilm.workspace.page.v1', JSON.stringify({ assets: true, chat: true, libraryDock: 'chat', chatSide: 'left', assetsWidth: 320, libraryHeight: 280, chatWidth: 420 }));
    });
    const until = async (check, why) => {
      for (let i = 0; i < 160; i++) { if (await check()) return; await page.waitForTimeout(50); }
      assert.fail(typeof why === 'function' ? await why() : why);
    };
    const tracks = async () => readFilmFile(await readFile(path, 'utf8')).value.tracks;
    const clips = async () => (await tracks()).flatMap((tr) => tr.clips);
    /* each clip as [file, sound alone or not, which of its file's sounds, linked or not] */
    const told = async () => (await clips()).map((c) => [c.src, Boolean(c.sound), c.stream ?? 1, Boolean(c.attrs?.['data-link'])]);
    await page.goto(`${studio.origin}/projects/${project.id}?key=${studio.key}`);
    /* the files' facts are known before anything is placed (the project read again has them): how many sounds each holds */
    const soundsOf = async (file) => (await (await page.request.get(`${studio.origin}/api/projects/${project.id}/media?what=probe&path=${encodeURIComponent(file)}`)).json()).sounds;
    assert.deepEqual([await soundsOf('assets/rec.mp4'), await soundsOf('assets/phone.mov')], [2, undefined]);
    await page.reload();
    const videos = page.locator('[data-block-kind="video"]');
    const timeline = page.locator('[data-timeline]');
    const tile = (file) => page.locator(`[data-media-path="${file}"]`);
    const more = page.getByRole('status').filter({ hasText: 'more than one sound' });
    const addSounds = page.getByRole('menuitem', { name: /^Add its other sounds/ });
    const menuOf = async (video) => { await video.click({ button: 'right', position: { x: 20, y: 10 } }); await page.getByRole('menuitem', { name: /^Detach audio/ }).waitFor(); };

    await t.test('dragged in from the media pane', async () => {
      await page.locator('[data-timeline-empty]').waitFor();
      const b = await page.locator('[data-timeline-empty]').boundingBox(), tl = await timeline.boundingBox();
      await tile('assets/rec.mp4').dragTo(timeline, { targetPosition: { x: b.x + 20 - tl.x, y: b.y + b.height / 2 - tl.y } });
      await until(async () => (await clips()).length > 0, 'the drop is written');
      assert.deepEqual(await told(), [['assets/rec.mp4', false, 1, false]]);
      await more.waitFor();
    });

    await t.test('added with Enter', async () => {
      await tile('assets/rec.mp4').click();
      await page.keyboard.press('Enter');
      await until(async () => (await clips()).length > 1, 'the file is added');
      assert.deepEqual(await told(), Array(2).fill(['assets/rec.mp4', false, 1, false]));
    });

    await t.test('dropped from the computer', async () => {
      const data = await page.evaluateHandle((base64) => {
        const dt = new DataTransfer();
        dt.items.add(new File([Uint8Array.from(atob(base64), (c) => c.charCodeAt(0))], 'take.mp4', { type: 'video/mp4' }));
        return dt;
      }, (await readFile(outside)).toString('base64'));
      const b = await videos.last().boundingBox();
      const at = { dataTransfer: data, clientX: b.x + b.width + 20, clientY: b.y + 20 };
      await timeline.locator('.tl-scroll').dispatchEvent('dragover', at);
      await timeline.locator('.tl-scroll').dispatchEvent('drop', at);
      await data.dispose();
      await until(async () => (await clips()).length > 2, 'the file is imported and placed');
      assert.deepEqual((await told()).filter(([src]) => src !== 'assets/rec.mp4'), [['assets/take.mp4', false, 1, false]]);
      assert.equal((await tracks()).filter((tr) => tr.clips.length).length, 1, 'no track is opened for its sounds');
    });

    await t.test('its other sound is added from its menu, linked to it', async () => {
      await menuOf(videos.first());
      assert.equal(await addSounds.innerText(), 'Add its other sounds (1)');
      await addSounds.click();
      await until(async () => (await clips()).some((c) => c.sound), 'the sound is added');
      const all = await clips();
      const sound = all.filter((c) => c.sound);
      assert.deepEqual(sound.map((c) => [c.src, c.stream]), [['assets/rec.mp4', 2]]);
      const video = all.find((c) => !c.sound && c.attrs?.['data-link'] === sound[0].attrs['data-link']);
      assert.equal(video.src, 'assets/rec.mp4');
      assert.equal(video.volume, undefined, 'the video still plays its own');
    });

    await t.test('a phone\'s: the sound nothing decodes is not offered, and its audio comes off as one clip', async () => {
      await more.waitFor({ state: 'detached' });
      const before = (await clips()).length;
      await tile('assets/phone.mov').click();
      await page.keyboard.press('Enter');
      await until(async () => (await clips()).length > before, 'the file is added');
      const phone = async () => (await told()).filter(([src]) => src === 'assets/phone.mov');
      assert.deepEqual(await phone(), [['assets/phone.mov', false, 1, false]]);
      await page.waitForTimeout(500);
      assert.equal(await more.count(), 0, 'nothing is said of a sound it cannot play');
      const block = page.locator('[data-block-kind="video"]', { hasText: 'phone.mov' });
      await block.locator('[data-audio-band="on"]').waitFor();
      await menuOf(block);
      assert.equal(await addSounds.count(), 0);
      await page.getByRole('menuitem', { name: /^Detach audio/ }).click();
      await until(async () => (await phone()).length > 1, 'its audio is detached');
      assert.deepEqual(await phone(), [['assets/phone.mov', false, 1, true], ['assets/phone.mov', true, 1, true]]);
    });
    assert.deepEqual(errors, []);
  } finally {
    await browser?.close();
    await studio?.close();
    for (const [name, value] of saved) { if (value === undefined) delete process.env[name]; else process.env[name] = value; }
    /* on Windows a file Studio's processes just let go of can still be held a moment (EBUSY) */
    await rm(scratch, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
  }
});
