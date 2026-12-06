import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright-core';
import { filmHtml, readFilmFile } from '@openfilm/film';
import { openProject } from 'openfilm/kernel/server/projects';
import { startStudio } from 'openfilm/server';

const hasFfmpeg = (() => { try { execFileSync('ffmpeg', ['-version'], { stdio: 'ignore' }); return true; } catch { return false; } })();

/* the library's voices as the page reads them: one of ElevenLabs' */
const VOICES = {
  version: 1,
  providers: [{ id: 'elevenlabs', name: 'ElevenLabs', models: [{ id: 'eleven_v4', name: 'Eleven v4' }] }],
  voices: [{ provider: 'elevenlabs', id: 'v-ada', name: 'Ada', description: 'Warm narrator', gender: 'f', age: 'middle', language: 'en', accent: null, tags: [], sample: null }],
};

test('Change voice: a sound clip\'s and a video\'s own sound spoken in another voice, heard first, then in the clip\'s place, one step to undo', { timeout: 180_000, skip: !hasFfmpeg && 'no ffmpeg' }, async () => {
  const scratch = await mkdtemp(join(tmpdir(), 'of-change-voice-'));
  const names = ['HOME', 'SHARED_HOME', 'LIBRARY', 'SAVED', 'EXPORTS'];
  const saved = new Map([...names.map((name) => [`OPENFILM_${name}`, process.env[`OPENFILM_${name}`]]), ['OPENFILM_ELEVENLABS_URL', process.env.OPENFILM_ELEVENLABS_URL]]);
  for (const name of names) process.env[`OPENFILM_${name}`] = join(scratch, name.toLowerCase());
  /* ElevenLabs' voice changer, here: 24 kHz PCM for what it is given (16 kHz), a tone */
  const changed = [];
  const fake = createServer(async (req, res) => {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const body = Buffer.concat(chunks);
    if (!req.url.startsWith('/v1/voice-changer/')) { res.writeHead(404).end('{}'); return; }
    changed.push({ url: req.url, bytes: body.length });
    const pcm = Buffer.alloc(Math.round(body.length * 0.75) * 2);
    for (let i = 0; i < pcm.length / 2; i++) pcm.writeInt16LE(Math.round(6000 * Math.sin(i / 8)), i * 2);
    res.writeHead(200, { 'content-type': 'application/octet-stream' }).end(pcm);
  });
  await new Promise((done) => fake.listen(0, '127.0.0.1', done));
  process.env.OPENFILM_ELEVENLABS_URL = `http://127.0.0.1:${fake.address().port}`;
  let studio, browser;
  try {
    await mkdir(process.env.OPENFILM_HOME, { recursive: true });
    await writeFile(join(process.env.OPENFILM_HOME, 'providers.json'), JSON.stringify({ keys: { elevenlabs: 'xi-test-0123456789' } }));
    const root = join(process.env.OPENFILM_LIBRARY, 'Voices');
    await mkdir(join(root, 'assets'), { recursive: true });
    execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'sine=frequency=220:duration=4', join(root, 'assets', 'talk.wav')]);
    execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc=size=320x180:rate=25:duration=4', '-f', 'lavfi', '-i', 'sine=frequency=330:duration=4', '-shortest', '-pix_fmt', 'yuv420p', join(root, 'assets', 'face.mp4')]);
    await writeFile(join(root, 'film.html'), filmHtml({
      stage: { w: 320, h: 180 },
      tracks: [
        { clips: [{ id: 'face', src: 'assets/face.mp4', time: [0, 4] }] },
        { clips: [{ id: 'talk', src: 'assets/talk.wav', at: 0.5, time: [1, 3.5], volume: 0.8 }] },
      ],
    }));
    const project = await openProject(root);
    studio = await startStudio({ port: 0, openBrowser: () => {} });
    browser = await chromium.launch({ headless: true, args: ['--use-angle=swiftshader', '--autoplay-policy=no-user-gesture-required'] });
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 }, locale: 'en-US', reducedMotion: 'reduce' });
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await page.route('**/api/library/voices', (route) => route.fulfill({ json: VOICES }));
    await page.addInitScript(() => { localStorage.setItem('openfilm.workspace.current.v3', JSON.stringify({ version: 3, arrangements: { cut: { mode: 'cut', tree: null, assets: false, chat: true, libraryDock: 'chat', chatSide: 'left', assetsWidth: 320, libraryHeight: 280, chatWidth: 420, blocks: { timeline: { open: true, edge: 'bottom', size: 420 } } } } })); });
    await page.goto(`${studio.origin}/projects/${project.id}?key=${studio.key}`);
    const clips = async () => readFilmFile(await readFile(join(root, 'film.html'), 'utf8')).doc.tracks.flatMap((tr) => tr.clips);
    const until = async (check, what) => {
      for (let i = 0; i < 150; i += 1) { if (await check()) return; await page.waitForTimeout(100); }
      assert.fail(what);
    };

    /* the sound clip's menu: Change voice… */
    const sound = page.locator('[data-block-id][data-block-kind="voice"], [data-block-id][data-block-kind="sfx"], [data-block-id][data-block-kind="music"]').first();
    await sound.waitFor({ timeout: 30_000 });
    await sound.click({ button: 'right', position: { x: 20, y: 10 } });
    await page.getByRole('menuitem', { name: /^Change voice/ }).click();
    const dialog = page.locator('[data-change-voice]');
    await dialog.waitFor();
    /* the voice picked, the new sound made and heard here first: the part the clip plays, 2.5 s of its file */
    await dialog.locator('[data-voice-choice="elevenlabs/v-ada"]').click();
    await dialog.locator('[data-change-voice-go]').click();
    await dialog.locator('audio').waitFor({ timeout: 30_000 });
    assert.equal(changed.length, 1);
    assert.match(changed[0].url, /^\/v1\/voice-changer\/v-ada\?output_format=pcm_24000/);
    assert.equal((await clips()).find((c) => c.id === 'talk').src, 'assets/talk.wav', 'nothing changes before it is used');
    await dialog.locator('[data-change-voice-use]').click();
    await dialog.waitFor({ state: 'detached' });
    await until(async () => (await clips()).find((c) => c.id === 'talk')?.src !== 'assets/talk.wav', 'the clip plays the new sound');
    const talk = (await clips()).find((c) => c.id === 'talk');
    assert.match(talk.src, /^assets\/audio\/vo\/talk Ada [0-9a-z]+\.wav$/);
    assert.deepEqual([talk.at, talk.time, talk.volume], [0.5, [0, 2.5], 0.8]);

    /* one step to undo: the clip as it was */
    await page.keyboard.press(process.platform === 'darwin' ? 'Meta+z' : 'Control+z');
    await until(async () => (await clips()).find((c) => c.id === 'talk')?.src === 'assets/talk.wav', 'undo puts the original back');

    /* a video's own sound: taken off it, linked, and that sound the new one */
    const video = page.locator('[data-block-id][data-block-kind="video"]').first();
    await video.locator('[data-audio-band="on"]').waitFor({ state: 'attached', timeout: 20_000 });
    await video.click({ button: 'right', position: { x: 20, y: 10 } });
    await page.getByRole('menuitem', { name: /^Change voice/ }).click();
    await dialog.waitFor();
    await dialog.locator('[data-voice-choice="elevenlabs/v-ada"]').click();
    await dialog.locator('[data-change-voice-go]').click();
    await dialog.locator('[data-change-voice-use]').click();
    await dialog.waitFor({ state: 'detached' });
    await until(async () => (await clips()).some((c) => /^assets\/audio\/vo\/face Ada /.test(c.src)), 'the video\'s sound is the new one');
    const all = await clips();
    const face = all.find((c) => c.id === 'face');
    const voice = all.find((c) => /^assets\/audio\/vo\/face Ada /.test(c.src));
    assert.equal(face.volume, 0);
    assert.deepEqual([voice.at ?? 0, voice.time], [0, [0, 4]]);
    assert.equal(voice.attrs?.['data-link'], face.attrs?.['data-link']);
    assert.deepEqual(errors, []);
  } finally {
    await browser?.close();
    await studio?.close();
    await new Promise((done) => fake.close(done));
    for (const [key, value] of saved) { if (value === undefined) delete process.env[key]; else process.env[key] = value; }
    await rm(scratch, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
});
