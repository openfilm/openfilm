// The inspector's Sound tab (ClipSoundSections.tsx), operated as a person does, on a video and on a recording: what each
// control writes into film.html, what the film then sounds like (its sounds mixed as an export mixes them, measured),
// and Undo; what is heard while it is only tried, nothing written; several clips at once; an export of it all.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright-core';
import { clipAudio, filmHtml, readFilmFile, AUDIO_PLACES, AUDIO_VOICES } from '@openfilm/film';
import { audioClips, mix } from 'openfilm/kernel/media-tools';
import { openProject } from 'openfilm/kernel/server/projects';
import { startStudio } from 'openfilm/server';

const hasFfmpeg = (() => { try { execFileSync('ffmpeg', ['-version'], { stdio: 'ignore' }); return true; } catch { return false; } })();
const RATE = 48_000;
const SHOWN = 7;
const mod = process.platform === 'darwin' ? 'Meta' : 'Control';

/* ── sounds made and measured ────────────────────────────────────────────── */

/** A WAV of 32-bit floats, two sides. */
function wave(l, r) {
  const data = new Float32Array(l.length * 2);
  for (let i = 0; i < l.length; i++) { data[2 * i] = l[i]; data[2 * i + 1] = r[i]; }
  const h = Buffer.alloc(44);
  h.write('RIFF'); h.writeUInt32LE(36 + data.byteLength, 4); h.write('WAVEfmt ', 8); h.writeUInt32LE(16, 16);
  h.writeUInt16LE(3, 20); h.writeUInt16LE(2, 22); h.writeUInt32LE(RATE, 24); h.writeUInt32LE(RATE * 8, 28);
  h.writeUInt16LE(8, 32); h.writeUInt16LE(32, 34); h.write('data', 36); h.writeUInt32LE(data.byteLength, 40);
  return Buffer.concat([h, Buffer.from(data.buffer)]);
}
/** A file's two sides, as 48 kHz. */
function sidesOf(file) {
  const out = execFileSync('ffmpeg', ['-v', 'error', '-i', file, '-f', 'f32le', '-ac', '2', '-ar', String(RATE), '-'], { maxBuffer: 1 << 28 });
  const all = new Float32Array(out.buffer.slice(out.byteOffset, out.byteOffset + out.byteLength)), n = all.length / 2;
  const l = new Float32Array(n), r = new Float32Array(n);
  for (let i = 0; i < n; i++) { l[i] = all[2 * i]; r[i] = all[2 * i + 1]; }
  return [l, r];
}
/** Once a second a word on a note of 120 Hz lasting 0.4 s, in a room that rings on for a while, over a steady hiss. */
function said(seconds) {
  const n = seconds * RATE, dry = new Float32Array(n), out = new Float32Array(n);
  let seed = 11, hiss = 0;
  const any = () => { seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff; return seed / 0x3fffffff - 1; };
  for (let i = 0; i < n; i++) {
    const u = (i / RATE) % 1 / 0.4;
    if (u >= 1) continue;
    let v = 0;
    for (let k = 1; k <= 25; k++) v += Math.sin(2 * Math.PI * k * 120 * (i / RATE)) / k;
    dry[i] = 0.12 * v * Math.min(1, u * 12, (1 - u) * 12);
  }
  const taps = Array.from({ length: 220 }, () => { const s = 0.01 + 0.55 * Math.abs(any()); return [Math.round(s * RATE), 0.09 * Math.sign(any()) * 10 ** (-3 * s / 0.7)]; });
  out.set(dry);
  for (const [late, gain] of taps) for (let i = late; i < n; i++) out[i] += gain * dry[i - late];
  for (let i = 0; i < n; i++) { hiss = 0.6 * hiss + 0.004 * any(); out[i] += hiss; }
  return out;
}
/** How loud a tone is on a side between two seconds (dB; 0: a whole one). */
function tone(side, hz, from = 0.5, to = SHOWN - 0.5) {
  let re = 0, im = 0, sum = 0;
  const a = Math.round(from * RATE), b = Math.round(to * RATE);
  for (let i = a; i < b; i++) {
    const w = 1 - Math.cos((2 * Math.PI * (i - a)) / (b - a)), p = (2 * Math.PI * hz * i) / RATE;
    re += w * side[i] * Math.cos(p); im += w * side[i] * Math.sin(p); sum += w;
  }
  return 20 * Math.log10((2 * Math.hypot(re, im)) / sum + 1e-9);
}
/** How loud a side is over the same part of every second (dB): in the word, right after it, or once it has died away. */
function part(side, from, to) {
  let sum = 0, n = 0;
  for (let s = 1; s < SHOWN - 1; s++) for (let i = Math.round((s + from) * RATE); i < (s + to) * RATE; i++) { sum += side[i] ** 2; n++; }
  return 10 * Math.log10(sum / n + 1e-12);
}
/** Integrated loudness (EBU R128). */
const lufsOf = (file) => Number(/I:\s*(-?[\d.]+) LUFS\s*$/m.exec(spawnSync('ffmpeg', ['-nostats', '-i', file, '-af', 'ebur128', '-f', 'null', '-'], { encoding: 'utf8' }).stderr.split('Summary:')[1])[1]);

/* ── Studio with a film in it ────────────────────────────────────────────── */

/** A film of a video, a tone of its own on each of its sides, and under it a recording of a voice, open in Studio. */
async function studioWith(t, name, shown = SHOWN) {
  const scratch = await mkdtemp(join(tmpdir(), 'of-clip-sound-'));
  const names = ['HOME', 'SHARED_HOME', 'LIBRARY', 'SAVED', 'EXPORTS'];
  const saved = new Map(names.map((one) => [`OPENFILM_${one}`, process.env[`OPENFILM_${one}`]]));
  for (const one of names) process.env[`OPENFILM_${one}`] = join(scratch, one.toLowerCase());
  let studio, browser;
  t.after(async () => {
    await browser?.close();
    await studio?.close();
    for (const [key, value] of saved) { if (value === undefined) delete process.env[key]; else process.env[key] = value; }
    await rm(scratch, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
  });
  const root = join(process.env.OPENFILM_LIBRARY, name);
  await mkdir(join(root, 'assets'), { recursive: true });
  const long = shown + 2;
  const tones = [300, 900].map((hz) => Float32Array.from({ length: long * RATE }, (_, i) => 0.06 * Math.sin((2 * Math.PI * hz * i) / RATE)));
  await writeFile(join(scratch, 'tones.wav'), wave(...tones));
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', `testsrc2=size=160x90:rate=25:duration=${long}`, '-i', join(scratch, 'tones.wav'),
    '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '256k', join(root, 'assets/shot.mp4')]);
  const speech = said(long);
  await writeFile(join(root, 'assets/voice.wav'), wave(speech, speech));
  const path = join(root, 'film.html');
  await writeFile(path, filmHtml({ stage: { w: 640, h: 360 }, tracks: [
    { clips: [{ id: 'shot', src: 'assets/shot.mp4', at: 0, time: [0, shown] }] },
    { clips: [{ id: 'voice', src: 'assets/voice.wav', at: 0, time: [0, shown] }] },
  ] }));
  const project = await openProject(root);
  studio = await startStudio({ port: 0, openBrowser: () => {}, editorDir: process.env.OPENFILM_TEST_EDITOR_DIR });
  browser = await chromium.launch({ headless: true, args: ['--use-angle=swiftshader', '--autoplay-policy=no-user-gesture-required'] });
  const page = await browser.newPage({ viewport: { width: 1700, height: 1200 }, locale: 'en-US' });
  page.setDefaultTimeout(20_000);
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.addInitScript(() => {
    localStorage.setItem('openfilm.language', 'en');
    /* what goes to the loudspeakers, read beside them */
    const connect = AudioNode.prototype.connect;
    AudioNode.prototype.connect = function (to, ...rest) {
      if (to === this.context.destination) {
        const ear = this.context.createAnalyser();
        ear.fftSize = 16384;
        ear.smoothingTimeConstant = 0;
        connect.call(this, ear);
        window.testEar = ear;
      }
      return connect.call(this, to, ...rest);
    };
  });
  await page.goto(`${studio.origin}/projects/${project.id}?key=${studio.key}`);
  const until = async (check, why, seconds = 20) => {
    const end = Date.now() + seconds * 1000;
    for (;;) {
      if (await check()) return;
      if (Date.now() > end) assert.fail(typeof why === 'function' ? await why() : why);
      await page.waitForTimeout(60);
    }
  };
  const film = async () => readFilmFile(await readFile(path, 'utf8')).value;
  const clip = async (id) => (await film()).tracks.flatMap((tr) => tr.clips).find((c) => c.id === id);
  const audio = async (id) => clipAudio(await clip(id));
  /* the film's sounds as its page has them now, and what they are as an export mixes them */
  const sounds = async () => {
    for (const frame of page.frames()) {
      const found = await frame.evaluate(() => window.__filmSounds?.() ?? null).catch(() => null);
      if (found?.length) return found.map((s) => ({ ...s, src: decodeURIComponent(s.src).replace(/^.*?\/assets\//, 'assets/') }));
    }
    return [];
  };
  const mixed = async (id) => {
    const out = join(scratch, 'heard.wav');
    await mix(audioClips(root, 'film.html', (await sounds()).filter((s) => !id || s.clip === id)), shown, out, ['-c:a', 'pcm_f32le'], id ? {} : { limit: true });
    return out;
  };
  const inspector = page.locator('[data-film-inspector]').first();
  const it = {
    page, errors, studio, project, root, scratch, until, film, clip, audio, sounds, mixed, inspector,
    heard: async (id) => sidesOf(await mixed(id)),
    block: (id) => page.locator(`[data-block-id]${id === 'shot' ? '' : ':not('}[data-block-kind="video"]${id === 'shot' ? '' : ')'}`).first(),
    tab: (id) => page.locator(`[role="tab"][id$="-${id}"]`).click(),
    /* a page of the Sound tab: Basic, Voice, Scene */
    turn: (n) => page.locator('[data-inspector-pages="sound"] [role="tab"]').nth(n).click(),
    field: (label) => inspector.getByRole('textbox', { name: label, exact: true }),
    toggle: (label) => inspector.getByRole('switch', { name: label, exact: true }),
    type: async (label, value) => { const field = it.field(label); await field.fill(String(value)); await field.press('Enter'); },
    choose: async (label, option) => {
      await inspector.getByRole('button', { name: label, exact: true }).click();
      await page.getByRole('listbox', { name: label }).getByRole('option', { name: option, exact: true }).click();
    },
    /* the clip's `audio` is `want` in film.html, and the page's sound has followed it */
    has: async (id, want, why) => {
      await until(async () => { try { assert.deepEqual(await audio(id), want); return true; } catch { return false; } }, async () => `${why}: ${JSON.stringify(await audio(id))}, not ${JSON.stringify(want)}`);
      const goes = Boolean(want && Object.keys(want).some((k) => k !== 'preservesPitch'));
      await until(async () => { const s = (await sounds()).find((one) => one.clip === id); return Boolean(s?.chain?.length) === goes && (s?.preservesPitch === false) === (want?.preservesPitch === false); }, `${why}: the film's sound follows`);
    },
    undo: async () => { await page.mouse.move(700, 5); await page.locator('button[aria-label^="Undo"]').click(); },
    /* a clip in hand alone, its Sound tab open; a recording has no Picture tab, a video does */
    pick: async (id) => {
      await it.block(id).click({ position: { x: 24, y: 10 } });
      await until(async () => (await page.locator('[role="tab"][id$="-picture"]').count() > 0) === (id === 'shot'), `the panel is the ${id}'s`);
      await it.tab('sound');
      await page.locator('[data-section="speech"], [data-section="voices"], [data-section="scene"]').first().waitFor({ state: 'attached' });
    },
  };
  await it.block('shot').waitFor();
  await it.block('voice').waitFor();
  await until(async () => (await sounds()).length === 2, 'the film is there with its two sounds', 60);
  return it;
}

const near = (value, want, by, why) => assert.ok(Math.abs(value - want) <= by, `${why}: ${value.toFixed(2)}, not ${want} ± ${by}`);

test('a clip\'s sound in the inspector, on a video and on a recording: cleaned, its tone, its sides, another voice, a place, a loudness, each written once, heard in the film, and undone', { timeout: 600_000, skip: !hasFfmpeg && 'no ffmpeg' }, async (t) => {
  const it = await studioWith(t, 'Sound tab');
  const { page, until, has, undo, choose, type, field, toggle, heard } = it;

  for (const id of ['voice', 'shot']) {
    await it.pick(id);
    await it.turn(0);
    const [l, r] = await heard(id);
    const again = async (want, why) => { await undo(); await has(id, want, `${why}, undone`); };

    /* its two sides */
    await choose('Channels', 'Left on both sides');
    await has(id, { channels: 'left' }, 'left on both sides');
    if (id === 'shot') {
      const [a, b] = await heard(id);
      near(tone(b, 300), tone(l, 300), 0.1, 'the left one on the right');
      assert.ok(tone(b, 900) < -60 && tone(a, 900) < -60, 'and nothing of the right one');
    }
    await choose('Channels', 'Right on both sides');
    await has(id, { channels: 'right' }, 'right on both sides');
    if (id === 'shot') near(tone((await heard(id))[0], 900), tone(r, 900), 0.1, 'the right one on the left');
    await choose('Channels', 'Mono');
    await has(id, { channels: 'mono' }, 'mono');
    if (id === 'shot') for (const side of await heard(id)) { near(tone(side, 300), tone(l, 300) - 6, 0.1, 'both on each side'); near(tone(side, 900), tone(r, 900) - 6, 0.1, 'both on each side'); }
    await choose('Channels', 'Swap sides');
    await has(id, { channels: 'swap' }, 'its sides changed over');
    if (id === 'shot') { const [a, b] = await heard(id); near(tone(a, 900), tone(r, 900), 0.1, 'the right one on the left'); near(tone(b, 300), tone(l, 300), 0.1, 'the left one on the right'); }
    await type('Balance', -100);
    await has(id, { channels: 'swap', balance: -1 }, 'to the left alone');
    { const [a, b] = await heard(id); assert.ok(part(b, 0, 1) < -80 && part(a, 0, 1) > -40, 'nothing on the right'); }
    await again({ channels: 'swap' }, 'balance');
    await it.inspector.locator('[data-section="sides"]').getByRole('button', { name: 'Reset', exact: true }).click();
    await has(id, null, 'the section put back');
    await again({ channels: 'swap' }, 'the reset');
    await choose('Channels', 'Original');
    await has(id, null, 'as its file has it');

    /* its tone: a ready one, then a band by hand */
    await choose('Preset', 'Bass boost');
    await has(id, { eq: [6, 0, 0] }, 'a ready tone');
    if (id === 'voice') { const [a] = await heard(id); near(tone(a, 120) - tone(l, 120), 5, 1, 'the lows louder'); near(tone(a, 960) - tone(l, 960), 0, 0.3, 'the rest as it was'); }
    await type('Treble', -9);
    await has(id, { eq: [6, 0, -9] }, 'a band by hand');
    assert.match(await it.inspector.getByRole('button', { name: 'Preset', exact: true }).innerText(), /Custom/);
    await type('Mids', 4);
    await has(id, { eq: [6, 4, -9] }, 'another');
    { const [, b] = await heard(id), hz = id === 'shot' ? 900 : 960; near(tone(b, hz) - tone(r, hz), 4, 0.5, 'the mids louder'); }
    await type('Bass', 0);
    await has(id, { eq: [0, 4, -9] }, 'and the lows back');
    await it.inspector.locator('[data-section="equalizer"]').getByRole('button', { name: 'Reset', exact: true }).click();
    await has(id, null, 'the tone put back');

    /* speech: each switch starts at half, what it brings is under it */
    for (const [label, key] of [['Reduce noise', 'denoise'], ['Reduce echo', 'dereverb'], ['Enhance voice', 'enhance']]) {
      assert.equal(await field('Strength').count(), 0, 'no strength while nothing is on');
      await toggle(label).click();
      await has(id, { [key]: 0.5 }, label);
      assert.equal(await toggle(label).getAttribute('aria-checked'), 'true');
      const half = id === 'voice' ? (await heard(id))[0] : null;
      await type('Strength', 100);
      await has(id, { [key]: 1 }, `${label}, all of it`);
      if (id === 'voice') {
        const [all] = await heard(id);
        if (key === 'denoise') {
          assert.ok(part(half, 0.8, 0.95) < part(l, 0.8, 0.95) - 8, `the hiss between the words is lower: ${part(l, 0.8, 0.95)} → ${part(half, 0.8, 0.95)}`);
          assert.ok(part(all, 0.8, 0.95) < part(half, 0.8, 0.95) - 4, 'and lower still');
          near(part(half, 0.1, 0.35), part(l, 0.1, 0.35), 1, 'the words as loud as they were');
        } else if (key === 'dereverb') {
          const under = (side) => part(side, 0.47, 0.6) - part(side, 0.1, 0.35);
          assert.ok(under(half) < under(l) - 3, `the room after a word is lower under it: ${under(l)} → ${under(half)}`);
          assert.ok(part(all, 0.47, 0.6) < part(half, 0.47, 0.6) - 3, 'and lower still');
        } else near(part(all, 0.1, 0.35), part(l, 0.1, 0.35), 2, 'speech made clear is about as loud');
      }
      await again({ [key]: 0.5 }, `${label}, its strength`);
      await toggle(label).click();
      await has(id, null, `${label}, off`);
    }

    /* the voices: every tile, then its pitch and its timbre by hand */
    await it.turn(1);
    const voices = page.locator('[data-voices]');
    assert.equal(await voices.locator('[data-voice="none"]').getAttribute('data-on'), '', 'its own voice');
    if (id === 'voice') for (const voice of Object.keys(AUDIO_VOICES)) {
      const tile = voices.locator(`[data-voice="${voice}"]`);
      assert.equal(await tile.locator('svg').count(), 1, `${voice} has its picture`);
      await tile.locator('button').click();
      await has(id, { voice }, voice);
      await until(async () => (await tile.getAttribute('data-on')) === '', `${voice} is on`);
    }
    await voices.locator('[data-voice="chipmunk"] button').click();
    await has(id, { voice: 'chipmunk' }, 'a voice');
    assert.equal(await field('Pitch').inputValue(), String(AUDIO_VOICES.chipmunk.pitch), 'the sliders show what it is');
    if (id === 'voice') { const [a] = await heard(id); assert.ok(tone(a, 240) > tone(a, 120) + 25, `an octave higher: ${tone(a, 120)} and ${tone(a, 240)}`); }
    await type('Pitch', 5);
    await has(id, { voice: 'chipmunk', pitch: 5 }, 'its pitch by hand');
    if (id === 'voice') { const [a] = await heard(id); assert.ok(tone(a, 120 * 2 ** (5 / 12)) > tone(a, 120) + 25 && tone(a, 120 * 2 ** (5 / 12)) > tone(a, 240) + 20, 'five semitones higher'); }
    await type('Timbre', -2);
    await has(id, { voice: 'chipmunk', pitch: 5, formant: -2 }, 'its timbre by hand');
    await again({ voice: 'chipmunk', pitch: 5 }, 'the timbre');
    await voices.locator('[data-voice="whisper"] button').click();
    await has(id, { voice: 'whisper' }, 'another voice takes the place of all of it');
    await until(async () => (await field('Pitch').count()) === 0, 'a whisper has no note to move');
    await voices.locator('[data-voice="none"] button').click();
    await has(id, null, 'its own voice again');
    await type('Pitch', -3);
    await has(id, { pitch: -3 }, 'its own voice, lower');
    await until(async () => (await voices.locator('[data-on]').count()) === 0, 'moved by hand it is none of them');
    await again(null, 'the pitch');

    /* the places */
    await it.turn(2);
    const places = page.locator('[data-places]');
    assert.equal(await field('Strength').count(), 0, 'no strength without a place');
    if (id === 'voice') for (const place of AUDIO_PLACES) {
      const tile = places.locator(`[data-place="${place}"]`);
      assert.equal(await tile.locator('svg').count(), 1, `${place} has its picture`);
      await tile.locator('button').click();
      await has(id, { place }, place);
    }
    await places.locator('[data-place="phone"] button').click();
    await has(id, { place: 'phone' }, 'on the phone');
    if (id === 'voice') { const [a] = await heard(id); assert.ok(tone(a, 120) - tone(a, 1080) < tone(l, 120) - tone(l, 1080) - 25, 'no lows on the phone'); }
    await type('Strength', 80);
    await has(id, { place: 'phone', wet: 0.8 }, 'how much of it');
    await places.locator('[data-place="hall"] button').click();
    await has(id, { place: 'hall', wet: 0.8 }, 'another place, as much of it');
    if (id === 'voice') { const [a] = await heard(id); assert.ok(part(a, 0.7, 0.95) > part(l, 0.7, 0.95) + 4, 'the hall rings on after a word'); }
    await again({ place: 'phone', wet: 0.8 }, 'the hall');
    await places.locator('[data-place="none"] button').click();
    await has(id, null, 'no place');

    /* the loudness: measured by itself, brought to the target, said */
    await it.turn(0);
    const says = page.locator('[data-loudness]'), match = page.locator('[data-loudness-match]');
    await until(async () => /LUFS/.test(await says.innerText()), async () => `measured: ${await says.innerText()}`, 40);
    const before = lufsOf(await it.mixed(id));
    near(Number((await says.innerText()).replace('−', '-').replace(' LUFS', '')), before, 0.3, 'as loud as it says');
    await match.click();
    await until(async () => ((await it.clip(id)).volume ?? 1) !== 1, 'its volume set');
    await until(async () => (await it.sounds()).find((s) => s.clip === id).volume !== 1, 'and heard so');
    near(lufsOf(await it.mixed(id)), -14, 0.3, 'at the target');
    await until(async () => await match.isDisabled() && /Matched/.test(await match.innerText()), 'it says so');
    near(Number((await says.innerText()).replace('−', '-').replace(' LUFS', '')), -14, 0.15, 'and how loud it is');
    await undo();
    await until(async () => ((await it.clip(id)).volume ?? 1) === 1, 'the loudness undone');
    await until(async () => await match.isEnabled(), 'to be matched again');
  }
  assert.deepEqual(it.errors, []);
});

test('a voice the pointer rests on and a slider in the hand are heard as the film plays, nothing written until it is let go', { timeout: 300_000, skip: !hasFfmpeg && 'no ffmpeg' }, async (t) => {
  const it = await studioWith(t, 'Tried', 90);
  const { page, until, has } = it;
  /* the recording alone, so that it is what is heard */
  await it.pick('shot');
  await it.type('Volume', -60);
  await until(async () => (await it.clip('shot')).volume === 0, 'the video silent');
  await it.pick('voice');
  await it.turn(1);
  const written = async () => readFile(join(it.root, 'film.html'), 'utf8');
  const was = await written();
  /* the loudest moment of a tone in the next second or so: a word is said once a second */
  const loudest = (list, ms) => page.evaluate(async ([list, ms]) => {
    const ear = window.testEar, bins = new Float32Array(ear.frequencyBinCount), out = list.map(() => -200);
    const end = performance.now() + ms;
    while (performance.now() < end) {
      ear.getFloatFrequencyData(bins);
      list.forEach((hz, i) => { out[i] = Math.max(out[i], bins[Math.round((hz * ear.fftSize) / ear.context.sampleRate)]); });
      await new Promise((r) => { setTimeout(r, 40); });
    }
    return out;
  }, [list, ms]);
  /* the film playing says one note and not the other */
  const says = async (a, b, why) => {
    let last;
    for (let i = 0; i < 12; i++) {
      last = await loudest([a, b], 1300);
      if (last[0] > -90 && last[0] > last[1] + 12) return;
    }
    assert.fail(`${why}: ${a} Hz at ${last[0].toFixed(1)} dB, ${b} Hz at ${last[1].toFixed(1)} dB`);
  };
  await page.getByRole('button', { name: 'Play', exact: true }).first().click();
  await until(async () => page.evaluate(() => Boolean(window.testEar)), 'something is played');
  await says(120, 247, 'the recording as it is');

  await page.locator('[data-voice="chipmunk"]').hover();
  await says(240, 120, 'an octave higher while the pointer rests on it');
  assert.equal(await written(), was, 'nothing is written');
  await page.mouse.move(700, 5);
  await says(120, 175, 'its own again when the pointer leaves');

  /* its pitch in the hand */
  const slider = it.inspector.locator('[data-section="voices"] input[type="range"]').first();
  const box = await slider.boundingBox();
  const at = (semitones) => box.x + 6 + ((semitones + 12) / 24) * (box.width - 12);
  await page.mouse.move(at(0), box.y + box.height / 2);
  await page.mouse.down();
  for (const n of [1, 3, 5, 7]) { await page.mouse.move(at(n), box.y + box.height / 2); await page.waitForTimeout(80); }
  const now = Number(await it.field('Pitch').inputValue());
  assert.ok(Math.abs(now - 7) <= 0.5, `at 7: ${now}`);
  await says(120 * 2 ** (now / 12), 120, 'heard while it is in the hand');
  assert.equal(await written(), was, 'nothing is written');
  await page.mouse.up();
  await has('voice', { pitch: now }, 'let go, it is written');
  await says(120 * 2 ** (now / 12), 120, 'and stays');
  await it.undo();
  await has('voice', null, 'in one step back');
  await says(120, 120 * 2 ** (now / 12), 'and heard as it was');
  assert.deepEqual(it.errors, []);
});

test('several clips at once, a changed speed with its pitch, and an export of it, the same as the film is heard', { timeout: 300_000, skip: !hasFfmpeg && 'no ffmpeg' }, async (t) => {
  const it = await studioWith(t, 'Several');
  const { page, until, has, toggle, field, type } = it;
  await it.pick('voice');
  await toggle('Enhance voice').click();
  await has('voice', { enhance: 0.5 }, 'one of them');
  await type('Strength', 30);
  await has('voice', { enhance: 0.3 }, 'at 30 %');

  /* both in hand: on only when it is on in each, and then the same or not */
  await it.block('shot').click({ modifiers: [mod], position: { x: 60, y: 10 } });
  await until(async () => (await toggle('Enhance voice').getAttribute('aria-checked')) === 'false', 'both in hand: not on in each');
  await toggle('Enhance voice').click();
  await has('shot', { enhance: 0.5 }, 'on in the other');
  await has('voice', { enhance: 0.3 }, 'the first keeps its strength');
  assert.equal(await field('Strength').inputValue(), '', 'their strengths differ');
  await type('Strength', 60);
  await has('shot', { enhance: 0.6 }, 'one strength for both');
  await has('voice', { enhance: 0.6 }, 'one strength for both');
  await it.undo();
  await has('shot', { enhance: 0.5 }, 'one step back for both');
  await has('voice', { enhance: 0.3 }, 'one step back for both');
  await it.turn(2);
  await page.locator('[data-place="room"] button').click();
  await has('shot', { enhance: 0.5, place: 'room' }, 'a place for both');
  await has('voice', { enhance: 0.3, place: 'room' }, 'a place for both');
  /* the loudness: from the quietest to the loudest, each brought to one */
  await it.turn(0);
  const says = page.locator('[data-loudness]'), match = page.locator('[data-loudness-match]');
  await until(async () => /…\s*−?[\d.]+ LUFS/.test(await says.innerText()), async () => `both measured: ${await says.innerText()}`, 40);
  await match.click();
  await until(async () => /Matched/.test(await match.innerText()), 'both matched');
  await until(async () => (await it.sounds()).every((s) => s.volume !== 1), 'and heard so');
  for (const id of ['voice', 'shot']) near(lufsOf(await it.mixed(id)), -14, 0.3, `${id} at the target`);

  /* twice as fast: the pitch kept, then going with it */
  await it.pick('voice');
  await it.turn(2);
  await page.locator('[data-place="none"] button').click();
  await has('voice', { enhance: 0.3 }, 'no place');
  await it.tab('speed');
  const pitch = toggle('Pitch follows speed');
  assert.equal(await pitch.getAttribute('aria-checked'), 'false');
  await page.locator('[data-speed-field]').getByRole('textbox').first().fill('2');
  await page.locator('[data-speed-field]').getByRole('textbox').first().press('Enter');
  await until(async () => (await it.clip('voice')).speed === 2, 'twice as fast');
  await until(async () => (await it.sounds()).find((s) => s.clip === 'voice')?.speed === 2, 'and heard so');
  const note = async (hz) => tone((await it.heard('voice'))[0], hz, 0.5, 3);
  assert.ok(await note(120) > await note(180) + 20, 'its pitch is kept');
  const kept = await note(120) - await note(240);
  await pitch.click();
  await has('voice', { enhance: 0.3, preservesPitch: false }, 'its pitch goes with it');
  assert.ok(await note(240) > await note(120) + 25, `an octave higher (${kept})`);

  /* an export of all of it is what the page's sounds are, mixed */
  const ask = (path, body) => page.evaluate(async ([path, body]) => {
    const r = await fetch(path, body ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) } : {});
    if (!r.ok) throw new Error(`${r.status} ${await r.text()}`);
    return r.json();
  }, [path, body]);
  const at = `/api/plugins/film/projects/${it.project.id}/exports`;
  await ask(at, { jobs: [{ kind: 'audio', format: 'wav' }] });
  let job;
  await until(async () => { job = (await ask(`${at}?view=queue`)).exports[0]; return ['done', 'failed', 'cancelled'].includes(job?.status); }, () => `exported: ${JSON.stringify(job)}`, 120);
  assert.equal(job.status, 'done', JSON.stringify(job));
  const [a, b] = [sidesOf(job.out), sidesOf(await it.mixed())];
  let worst = 0;
  for (const c of [0, 1]) for (let i = 0; i < (SHOWN - 0.1) * RATE; i++) worst = Math.max(worst, Math.abs(a[c][i] - b[c][i]));
  assert.ok(worst < 2 / 32768, `the export is the film's sounds mixed: ${worst}`);
  assert.deepEqual(it.errors, []);
});
