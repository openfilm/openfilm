import { test } from 'node:test';
import assert from 'node:assert/strict';
import { copyFileSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { COMMAND_ROOM, UsageError, audioChannels, audioClips, checkSound, fadeFilter, ffmpeg, fileOf, filmSound, mix, mixGraph, parseTarget, rangeArgument } from './shared.mjs';
import { addLinkedPlaces } from 'openfilm/kernel/media-links';
import { defineProcessor } from 'openfilm/kernel/sound-engine';
import { levelOf, levelsExpression } from 'openfilm/kernel/media-tools';
import { duckedLevels } from './ducking.mjs';
import { levelAt as filmLevelAt } from './film-doc.mjs';
import { selectionClips } from './render-ranges.mjs';

test('an ffmpeg that does not end is stopped, and says what did not finish', { timeout: 20_000 }, async () => {
  /* an endless silent source, written nowhere: it never ends by itself */
  const { done } = ffmpeg(['-f', 'lavfi', '-i', 'anullsrc', '-f', 'null', '-'], { timeoutMs: 400, what: 'mixing the sound' });
  await assert.rejects(done, /mixing the sound did not finish within 0 s/);
});

test('a mix is exactly the film\'s length: padded when its sounds end early, cut when one runs on', { timeout: 30_000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'openfilm-mix-'));
  try {
    const tone = (name, seconds, rate) => {
      const file = join(dir, name);
      spawnSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', `sine=frequency=440:duration=${seconds}:sample_rate=${rate}`, file]);
      return file;
    };
    const short = tone('short.wav', 1, 32000);
    const long = tone('long.wav', 5, 48000);
    const out = join(dir, 'mix.wav');
    await mix([{ file: short, at: 0.5, from: 0, volume: 1, speed: 1 }, { file: long, at: 0, from: 0, volume: 0.5, speed: 1 }], 3, out, ['-c:a', 'pcm_s16le']);
    const seconds = Number(spawnSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', out], { encoding: 'utf8' }).stdout);
    assert.ok(Math.abs(seconds - 3) < 0.01, `${seconds} s`);
    await mix([{ file: short, at: 0, from: 0, volume: 1, speed: 1 }], 2.5, out, ['-c:a', 'pcm_s16le']);
    const padded = Number(spawnSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', out], { encoding: 'utf8' }).stdout);
    assert.ok(Math.abs(padded - 2.5) < 0.01, `${padded} s`);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

/** A 16-bit WAV's level (RMS, 0–1) over `ms` around film second `t`, its first channel. */
function levelAt(file, t, ms = 20) {
  const wav = readFileSync(file);
  const channels = wav.readUInt16LE(22), rate = wav.readUInt32LE(24);
  let at = 12;
  while (wav.toString('ascii', at, at + 4) !== 'data') at += 8 + wav.readUInt32LE(at + 4);
  const data = at + 8, frame = 2 * channels;
  const from = Math.round((t - ms / 2000) * rate), to = Math.round((t + ms / 2000) * rate);
  let sum = 0;
  for (let i = from; i < to; i++) { const v = wav.readInt16LE(data + i * frame) / 32768; sum += v * v; }
  return Math.sqrt(sum / (to - from));
}

test('a sound\'s fades ramp its level in the mix, straight, from where its clip starts (cut by a range too)', { timeout: 30_000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'openfilm-fade-'));
  try {
    const tone = join(dir, 'tone.wav');
    spawnSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'sine=frequency=1000:duration=6:sample_rate=48000', tone]);
    const out = join(dir, 'mix.wav');
    /* on the film at 1 s for 4 s: 1 s in, 2 s out */
    await mix([{ file: tone, at: 1, from: 0, to: 4, volume: 1, speed: 1, fade: { in: 1, out: 2, length: 4, skip: 0 } }], 6, out, ['-c:a', 'pcm_s16le']);
    const full = levelAt(out, 2.5);
    assert.ok(full > 0.05, `the tone is heard: ${full}`);
    const ratio = (t) => Math.round((levelAt(out, t) / full) * 100) / 100;
    assert.ok(ratio(1.01) < 0.03, `silent as it starts: ${ratio(1.01)}`);
    assert.equal(ratio(1.5), 0.5);
    assert.equal(ratio(3.5), 0.75);
    assert.equal(ratio(4), 0.5);
    assert.equal(ratio(4.5), 0.25);
    assert.ok(ratio(4.99) < 0.03, `silent as it ends: ${ratio(4.99)}`);
    /* a mix from the film's second 1.5: half the fade in is gone, the sound starts at half its level */
    await mix([{ file: tone, at: 0, from: 0.5, to: 4, volume: 1, speed: 1, fade: { in: 1, out: 2, length: 4, skip: 0.5 } }], 4, out, ['-c:a', 'pcm_s16le']);
    assert.equal(ratio(0.25), 0.75);
    assert.equal(ratio(3), 0.25);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

/* a processor that passes its sound as it is: a clip with a chain is mixed in Node, its gain sample by sample */
defineProcessor('test-pass', () => ({ process(inL, inR, outL, outR) { outL.set(inL); outR.set(inR); } }));

test('a sound\'s volume over its time in the mix: each point\'s level, its cube root straight between two, its fades on top, cut by a range too', { timeout: 30_000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'openfilm-levels-'));
  try {
    const tone = join(dir, 'tone.wav');
    spawnSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'sine=frequency=1000:duration=9:sample_rate=48000', tone]);
    const out = join(dir, 'mix.wav');
    /* on the film at 1 s for 8 s: full until 2 s into it, down to 1/8 at 3 s, up again from 5 s to 6 s; out over its last second */
    const levels = [[2, 1], [3, 0.125], [5, 0.125], [6, 1]];
    const sound = { file: tone, at: 1, from: 0, to: 8, volume: 0.5, speed: 1 };
    for (const chain of [false, true]) {
      await mix([{ ...sound, fade: { in: 0, out: 1, length: 8, skip: 0, levels }, ...(chain ? { chain: [{ name: 'test-pass' }] } : {}) }], 9, out, ['-c:a', 'pcm_s16le']);
      const full = levelAt(out, 2);
      assert.ok(full > 0.02, `the tone is heard: ${full}`);
      const near = (t, want, what) => {
        const got = levelAt(out, t, 20) / full;
        assert.ok(Math.abs(got - want) < 0.004, `${chain ? 'through a chain' : 'mixed by ffmpeg'}, ${what}: ${got}, not ${want}`);
      };
      near(1.5, 1, 'before its first point, the first point\'s level');
      /* half way from 1 to 1/8: cube roots 1 and 1/2 meet at 3/4, a level of 27/64 */
      near(3.5, 27 / 64, 'half way down');
      near(5, 0.125, 'between two points at one level, that level');
      near(7.5, 1, 'after its last point, the last point\'s level');
      near(8.5, 0.5, 'its fade out on top');
    }
    /* a mix from the film's second 4.5 (a range): the line goes on from where it is cut */
    await mix([{ ...sound, at: 0, from: 3.5, fade: { in: 0, out: 0, length: 8, skip: 3.5, levels } }], 3, out, ['-c:a', 'pcm_s16le']);
    const cut = levelAt(out, 0.25, 20) / levelAt(out, 2.75, 20);
    assert.ok(Math.abs(cut - 0.125) < 0.004, `cut by a range: ${cut}`);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('a volume point\'s curve in the mix: its stretch heard as the film hears it, by ffmpeg and through a chain alike', { timeout: 30_000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'openfilm-curves-'));
  try {
    const tone = join(dir, 'tone.wav');
    spawnSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'sine=frequency=1000:duration=7:sample_rate=48000', tone]);
    const out = join(dir, 'mix.wav');
    /* down by ease-in from 1 s to 3 s, up by ease-out from 4 s to 6 s */
    const levels = [[1, 1, 'ease-in'], [3, 0.125], [4, 0.125, 'ease-out'], [6, 1]];
    const sound = { file: tone, at: 0, from: 0, to: 7, volume: 1, speed: 1 };
    for (const chain of [false, true]) {
      await mix([{ ...sound, fade: { in: 0, out: 0, length: 7, skip: 0, levels }, ...(chain ? { chain: [{ name: 'test-pass' }] } : {}) }], 7, out, ['-c:a', 'pcm_s16le']);
      const full = levelAt(out, 0.5);
      for (const t of [1.5, 2, 2.5, 4.5, 5, 5.5]) {
        const got = levelAt(out, t, 10) / full, want = filmLevelAt(levels, t);
        assert.ok(Math.abs(got - want) < 0.006, `${chain ? 'through a chain' : 'mixed by ffmpeg'} at ${t} s: ${got}, not ${want}`);
      }
      /* not the straight line: ease-in keeps it louder half way down, ease-out louder half way up */
      assert.ok(levelAt(out, 2, 10) / full > 27 / 64 + 0.05 && levelAt(out, 5, 10) / full > 27 / 64 + 0.05);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('a volume over time\'s curves as the mixer says them: straight steps on the curve, within a tenth of a dB of it', () => {
  for (const ease of ['ease-in', 'ease-out', 'ease-in-out']) {
    const levels = [[1, 1, ease], [2, 0.125]];
    for (let u = 1; u <= 2; u += 0.01) {
      const heard = filmLevelAt(levels, u), said = levelOf(levels, u);
      assert.ok(Math.abs(20 * Math.log10(said / heard)) < 0.1, `${ease} at ${u}: ${said} for ${heard}`);
    }
    assert.equal(levelOf(levels, 0.5), 1);
    assert.equal(levelOf(levels, 2.5), 0.125);
    /* a sum of clamped ramps still, one for each step of the curve */
    assert.equal((fadeFilter({ in: 0, out: 0, length: 3, skip: 0, levels }).match(/clip\(/g) ?? []).length, 16);
  }
  /* linear, as before */
  assert.equal(fadeFilter({ in: 0, out: 0, length: 3, skip: 0, levels: [[1, 1, 'linear'], [2, 0.125]] }), "aeval='val(ch)*pow(1-0.5*clip((t-1)/1,0,1),3)':c=same");
  const sound = { clip: 'bed', src: 'assets/a.mp3', at: 0, from: 0, to: 6, volume: 1, speed: 1 };
  assert.equal(checkSound({ ...sound, levels: [[1, 1, 'ease-in'], [2, 0.5]] }).levels.length, 2);
  assert.throws(() => checkSound({ ...sound, levels: [[1, 1, 'hold'], [2, 0.5]] }), /levels must be/);
  assert.throws(() => checkSound({ ...sound, levels: [[1, 1, "ease-in'),amovie=x"], [2, 0.5]] }), /levels must be/);
});

test('music that gives way to many stretches of speech is mixed along its whole line, however many points that has', { timeout: 60_000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'openfilm-long-line-'));
  try {
    const tone = join(dir, 'tone.wav'), out = join(dir, 'mix.wav');
    spawnSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'sine=frequency=1000:duration=60:sample_rate=48000', tone]);
    /* 3 stretches of speech were 96 ramps in one sum, one more than ffmpeg takes; 24 are 768 */
    for (const stretches of [3, 24]) {
      const words = Array.from({ length: stretches }, (_, i) => /** @type {[number, number]} */ ([1 + i * 2.4, 2 + i * 2.4]));
      const levels = duckedLevels({ src: 'tone.wav', at: 0, from: 0, to: 60, speed: 1 }, words, 10);
      assert.equal(levels.length, 4 * stretches);
      await mix([{ file: tone, at: 0, from: 0, to: 60, volume: 1, speed: 1, fade: { in: 0, out: 0, length: 60, skip: 0, levels } }], 60, out, ['-c:a', 'pcm_s16le']);
      const full = levelAt(tone, 30);
      for (const t of [0.5, 0.91, 1.5, 2.3, 3.0, 3.31, 3.9, 6.3, 7.1, 7.45, 30.3, 56.7, 59]) {
        const got = levelAt(out, t, 10) / full, want = filmLevelAt(levels, t);
        assert.ok(Math.abs(got - want) < 0.03, `${stretches} stretches at ${t} s: ${got}, not ${want}`);
      }
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('a long volume line is no deeper for ffmpeg to read than a short one, and the same line', () => {
  const levels = Array.from({ length: 3000 }, (_, i) => /** @type {[number, number]} */ ([i * 0.2, i % 2 ? 0.1 : 0.9]));
  const said = levelsExpression(levels, 't');
  /* each sum of its own: between two commas or brackets no more ramps are added than one curve has */
  for (const sum of said.replaceAll(/clip\([^,]*,0,1\)/g, 'R').split(/[(),]/)) assert.ok((sum.match(/R/g) ?? []).length <= 16, sum);
  let depth = 0, deepest = 0;
  for (const c of said) { if (c === '(') deepest = Math.max(deepest, ++depth); else if (c === ')') depth--; }
  assert.ok(depth === 0 && deepest < 24, `${deepest} deep`);
  /* read as JavaScript, it says what levelOf does */
  const clip = (/** @type {number} */ v, /** @type {number} */ a, /** @type {number} */ b) => Math.min(b, Math.max(a, v));
  const heard = new Function('t', 'clip', 'pow', 'lt', 'iff', `return ${said.replaceAll('if(', 'iff(')}`);
  for (let t = -1; t < 602; t += 0.37) {
    const got = heard(t, clip, Math.pow, (/** @type {number} */ a, /** @type {number} */ b) => a < b, (/** @type {boolean} */ c, /** @type {number} */ a, /** @type {number} */ b) => (c ? a : b));
    assert.ok(Math.abs(got - levelOf(levels, t)) < 1e-3, `at ${t}: ${got}, not ${levelOf(levels, t)}`);
  }
});

test('a mono sound is mixed on both sides at its own level, as a browser plays it; a stereo one as it is', { timeout: 30_000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'openfilm-mono-'));
  try {
    const mono = join(dir, 'mono.wav'), stereo = join(dir, 'stereo.wav');
    spawnSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'sine=frequency=1000:duration=2:sample_rate=48000', mono]);
    spawnSync('ffmpeg', ['-v', 'error', '-y', '-i', mono, '-af', 'pan=stereo|c0=c0|c1=0*c0', stereo]);
    const out = join(dir, 'mix.wav');
    for (const file of [mono, stereo]) {
      await mix([{ file, at: 0, from: 0, volume: 1, speed: 1 }], 2, out, ['-c:a', 'pcm_s16le']);
      assert.equal(Math.round((levelAt(out, 1) / levelAt(file, 1)) * 100) / 100, 1, file);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('fadeFilter: the ramps as a per-sample expression, nothing without fades', () => {
  /* a volume over time: its cube root a sum of clamped ramps (nothing nested), cubed; its fades times it */
  assert.equal(fadeFilter({ in: 0, out: 0, length: 3, skip: 0, levels: [[1, 1], [2, 0.125]] }),
    "aeval='val(ch)*pow(1-0.5*clip((t-1)/1,0,1),3)':c=same");
  assert.equal(fadeFilter({ in: 0.5, out: 0, length: 3, skip: 0.25, levels: [[1, 0.125], [2, 1]] }),
    "aeval='val(ch)*clip(min(1,(t+0.25)/0.5),0,1)*pow(0.5+0.5*clip(((t+0.25)-1)/1,0,1),3)':c=same");
  assert.equal(fadeFilter({ in: 0, out: 0, length: 3, skip: 0, levels: [[1, 0.5]] }), "aeval='val(ch)*0.5':c=same", 'one point: its level');
  assert.equal(fadeFilter(undefined), '');
  assert.equal(fadeFilter({ in: 0, out: 0, length: 3, skip: 0 }), '');
  assert.equal(fadeFilter({ in: 0.5, out: 0, length: 3, skip: 0 }), "aeval='val(ch)*clip(min(1,t/0.5),0,1)':c=same");
  assert.equal(fadeFilter({ in: 0, out: 1, length: 3, skip: 0.25 }), "aeval='val(ch)*clip(min(1,(3-(t+0.25))/1),0,1)':c=same");
});

test('fileOf: a sound stays inside the film\'s folder, however its path is written', () => {
  const root = mkdtempSync(join(tmpdir(), 'openfilm-fileof-'));
  try {
    const ws = join(root, 'ws');
    mkdirSync(join(ws, 'assets'), { recursive: true });
    writeFileSync(join(ws, 'assets', 'a.mp3'), 'inside');
    writeFileSync(join(root, 'outside.mp3'), 'outside');
    assert.equal(fileOf(ws, 'film.html', 'assets/a.mp3'), join(ws, 'assets', 'a.mp3'));
    assert.equal(fileOf(ws, 'film.html', '100%.m4a'), join(ws, '100%.m4a'));
    assert.equal(fileOf(ws, 'film.html', 'take%2.mp3'), join(ws, 'take%2.mp3'));
    assert.equal(fileOf(ws, 'film.html', 'a%23b.mp3'), join(ws, 'a#b.mp3'));
    assert.equal(fileOf(ws, 'scenes/one.html', '../assets/a.mp3'), join(ws, 'assets', 'a.mp3'));
    /* the URL resolves `..` above the root to the root: still inside */
    assert.equal(fileOf(ws, 'film.html', '../../outside.mp3'), join(ws, 'outside.mp3'));
    /* a slash hidden as %2F is decoded after the URL resolved its `..`: the join must not walk out */
    assert.throws(() => fileOf(ws, 'film.html', 'x%2F..%2F..%2Foutside.mp3'), /outside the film's folder/);
    assert.throws(() => fileOf(ws, 'film.html', '%2E%2E%2Foutside.mp3'), /outside the film's folder/);
    /* a link inside the folder that leads out of it (links need Developer Mode on Windows: there the rest of the
       test stands) */
    if (process.platform !== 'win32') {
      symlinkSync(join(root, 'outside.mp3'), join(ws, 'assets', 'link.mp3'));
      assert.throws(() => fileOf(ws, 'film.html', 'assets/link.mp3'), /link out of the film's folder/);
    }
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('fileOf: a link to media the person linked is followed; a link a project brought from elsewhere is not', { skip: process.platform === 'win32' && 'links need Developer Mode on Windows' }, () => {
  /* the places the person linked are kept in Studio's home: this test's own */
  const home = process.env.OPENFILM_HOME;
  const root = mkdtempSync(join(tmpdir(), 'openfilm-fileof-links-'));
  process.env.OPENFILM_HOME = join(root, 'home');
  try {
    const ws = join(root, 'ws'), nas = join(root, 'nas'), away = join(root, 'away');
    mkdirSync(join(ws, 'assets'), { recursive: true });
    mkdirSync(nas); mkdirSync(away);
    writeFileSync(join(nas, 'bed.mp3'), 'on the nas');
    writeFileSync(join(away, 'secret.mp3'), 'theirs');
    symlinkSync(join(nas, 'bed.mp3'), join(ws, 'assets', 'bed.mp3'));
    symlinkSync(join(away, 'secret.mp3'), join(ws, 'assets', 'secret.mp3'));
    /* nothing linked yet: neither is followed */
    assert.throws(() => fileOf(ws, 'film.html', 'assets/bed.mp3'), /link out of the film's folder/);
    /* the person links the NAS file: its link in assets/ is read, as the file server reads it */
    addLinkedPlaces([join(nas, 'bed.mp3')]);
    assert.equal(fileOf(ws, 'film.html', 'assets/bed.mp3'), join(ws, 'assets', 'bed.mp3'));
    assert.equal(readFileSync(fileOf(ws, 'scenes/one.html', '../assets/bed.mp3'), 'utf8'), 'on the nas');
    /* a link a project brought from elsewhere, to a place never linked, still is not */
    assert.throws(() => fileOf(ws, 'film.html', 'assets/secret.mp3'), /link out of the film's folder/);
    /* outside assets/ no link is followed, linked or not */
    symlinkSync(join(nas, 'bed.mp3'), join(ws, 'bed.mp3'));
    assert.throws(() => fileOf(ws, 'film.html', 'bed.mp3'), /link out of the film's folder/);
  } finally {
    if (home === undefined) delete process.env.OPENFILM_HOME; else process.env.OPENFILM_HOME = home;
    rmSync(root, { recursive: true, force: true });
  }
});

test('checkSound: a sound\'s numbers are numbers before they reach ffmpeg', () => {
  const sound = { clip: 'bed', src: 'assets/a.mp3', at: 0, from: 0, to: 6, volume: 1, speed: 1 };
  assert.equal(checkSound(sound), sound);
  assert.throws(() => checkSound({ ...sound, volume: '1,amovie=/etc/passwd' }), /volume must be a number/);
  assert.throws(() => checkSound({ ...sound, to: NaN }), /to must be a number/);
  assert.throws(() => checkSound({ ...sound, fade: [0.5] }), /fade must be two numbers/);
  assert.throws(() => checkSound({ ...sound, src: 7 }), /src must be a path/);
  assert.throws(() => audioClips('/nowhere', 'film.html', [{ ...sound, speed: 'fast' }]), /speed must be a number/);
});

test('shared audio drops only the common prefix while keeping fractional cuts on the original source clock', () => {
  const dir = mkdtempSync(join(tmpdir(), 'openfilm-shared-prefix-'));
  try {
    const file = join(dir, 'clock.wav');
    const input = spawnSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'sine=frequency=419:sample_rate=44100:duration=2', file]);
    assert.equal(input.status, 0, input.stderr.toString());
    const clips = [
      { file, at: 0, from: 1.10931, to: 1.50317, volume: 0.7, channels: 1 },
      { file, at: 0.2, from: 0.22231, to: 0.96227, volume: 0.5, channels: 1, reverse: true },
    ];
    const { inputs, filter } = mixGraph(clips, 1);
    const common = '[0:a]atrim=start=0.22231,asplit=2';
    assert.ok(filter.includes(common));
    const checksum = (graph) => {
      const run = spawnSync('ffmpeg', ['-v', 'error', ...inputs, '-filter_complex', graph, '-map', '[out]',
        '-c:a', 'pcm_f32le', '-f', 'hash', '-hash', 'sha256', '-'], { encoding: 'utf8' });
      assert.equal(run.status, 0, run.stderr);
      return run.stdout.trim();
    };
    assert.equal(checksum(filter), checksum(filter.replace(common, '[0:a]asplit=2')));
    assert.ok(mixGraph([{ ...clips[0], from: 0 }, clips[1]], 1).filter.startsWith('[0:a]asplit=2'));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('a sound used by many clips is one input, split and cut in the graph: the same mix as one input each', { timeout: 60_000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'openfilm-mix-shared-'));
  try {
    const tone = join(dir, 'tone.wav');
    spawnSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'sine=frequency=330:duration=2:sample_rate=48000', tone]);
    copyFileSync(tone, join(dir, 'copy.wav'));
    const parts = [{ at: 0, from: 0.25, to: 0.75 }, { at: 1, from: 1, to: 1.5 }, { at: 2, from: 0, to: 0.5, fade: { in: 0.1, out: 0.1, length: 0.5, skip: 0 } }];
    const clip = (file, p) => ({ file, volume: 1, speed: 1, ...p });
    const shared = parts.map((p) => clip(tone, p));
    const { inputs, filter } = mixGraph(shared, 3);
    assert.equal(inputs.filter((a) => a === '-i').length, 1, 'one input for one file');
    /* the mix gets its timestamps before it is padded to the film's length: amix's frames come without any at times
       (ffmpeg 8 on Linux, about one mix in 25 with files of their own), and apad pads by them, so the mix ended with
       its last sound, at 2.5 s here, not 3 */
    assert.match(filter, /amix=[^;]*,asetpts=N\/SR\/TB,apad=whole_dur=3,atrim=0:3\[out\]$/, 'timestamps set, then padded, then cut');
    const one = join(dir, 'one.wav'), each = join(dir, 'each.wav');
    await mix(shared, 3, one, ['-c:a', 'pcm_s16le']);
    /* the same parts, each from a file of its own: each its own input, seeking to its part */
    await mix([clip(tone, parts[0]), clip(join(dir, 'copy.wav'), parts[1]), clip(join(dir, 'tone-3.wav'), parts[2])].map((c, i) => (i === 2 ? { ...c, file: (copyFileSync(tone, join(dir, 'tone-3.wav')), join(dir, 'tone-3.wav')) } : c)), 3, each, ['-c:a', 'pcm_s16le']);
    for (const t of [0.2, 0.5, 1.25, 1.7, 2.05, 2.25, 2.6]) assert.ok(Math.abs(levelAt(one, t) - levelAt(each, t)) < 0.01, `the same sound at ${t} s`);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('a late sound starts on the chosen output sample, including when its source rate differs', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'openfilm-mix-placement-'));
  try {
    for (const rate of [44100, 48000]) {
      const tone = join(dir, `${rate}.wav`);
      const made = spawnSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', `aevalsrc=0.5:s=${rate}:d=0.1`, tone]);
      assert.equal(made.status, 0, String(made.stderr));
      const window = (sample, before) => {
        const { inputs, filter } = mixGraph([{ file: tone, at: sample / 48000, from: 0, to: 0.1, volume: 1, channels: 1 }], sample / 48000 + 0.1);
        const trimmed = filter + `;[out]atrim=start_sample=${sample - before}:end_sample=${sample + 16}[window]`;
        const run = spawnSync('ffmpeg', ['-v', 'error', ...inputs, '-filter_complex', trimmed, '-map', '[window]', '-f', 's16le', '-']);
        assert.equal(run.status, 0, String(run.stderr));
        return run.stdout;
      };
      const reference = window(0, 0);
      assert.equal(reference.length, 16 * 4);
      assert.ok(reference.readInt16LE(0) > 0);
      for (const start of [375 * 48000, 375 * 48000 + 1]) {
        assert.deepEqual(window(start, 8), Buffer.concat([Buffer.alloc(8 * 4), reference]), `${rate} Hz at output sample ${start}`);
      }
      const chained = join(dir, `chain-${rate}.wav`);
      await mix([{ file: tone, at: 7 / 48000, from: 0, to: 0.1, volume: 1, channels: 1, chain: [{ name: 'test-pass' }] }],
        0.11, chained, ['-c:a', 'pcm_s16le']);
      const pcm = spawnSync('ffmpeg', ['-v', 'error', '-i', chained, '-af', 'atrim=end_sample=23', '-f', 's16le', '-']);
      assert.equal(pcm.status, 0, String(pcm.stderr));
      assert.equal(pcm.stdout.length, 23 * 4);
      assert.deepEqual(pcm.stdout.subarray(0, 7 * 4), Buffer.alloc(7 * 4));
      assert.ok(pcm.stdout.readInt16LE(7 * 4) > 0, 'a processor starts on the same output sample');
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('a reversed sound window starts from its source end, including silence past the end of its stream', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'openfilm-mix-reverse-'));
  try {
    const tone = join(dir, 'tone.wav');
    const made = spawnSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'sine=frequency=330:duration=1:sample_rate=48000', tone]);
    assert.equal(made.status, 0, String(made.stderr));
    const clip = { src: 'tone.wav', at: 0, from: 0, to: 2, speed: 1, volume: 1, reverse: true };
    const wav = join(dir, 'reverse.wav');
    await mix(audioClips(dir, 'film.html', [clip]), 2, wav, ['-c:a', 'pcm_s16le']);
    assert.equal(levelAt(wav, 0.5), 0, 'silence moved to the start');
    assert.ok(levelAt(wav, 1.5) > 0.01, 'the available sound plays later');
    const clipped = audioClips(dir, 'film.html', [clip], 1.25);
    assert.equal(clipped[0].from, 0);
    assert.equal(clipped[0].to, 0.75);
    await mix(clipped, 0.75, wav, ['-c:a', 'pcm_s16le']);
    assert.ok(levelAt(wav, 0.25) > 0.01, 'a later export trims from the source end');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

/** A project folder with two one-second tones and one of two seconds, for the mixes of a range. */
function tones() {
  const dir = mkdtempSync(join(tmpdir(), 'openfilm-mix-edge-'));
  for (const [name, hz, seconds] of [['low.wav', 220, 1], ['high.wav', 880, 1], ['long.wav', 440, 2]]) {
    const made = spawnSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', `sine=frequency=${hz}:duration=${seconds}:sample_rate=48000`, join(dir, name)]);
    assert.equal(made.status, 0, String(made.stderr));
  }
  return dir;
}

test('a range that starts where a sound ends is mixed without that sound: rounding leaves no piece of it for ffmpeg to fail on, or to play on from', { timeout: 60_000 }, async () => {
  const dir = tones();
  try {
    const wav = join(dir, 'mix.wav');
    const pcm = ['-c:a', 'pcm_s16le'];
    const high = { src: 'high.wav', at: 0.3, from: 0, to: 0.5, volume: 1, speed: 1 };
    await mix(audioClips(dir, 'film.html', [high], 0.3), 0.5, wav, pcm);
    const alone = levelAt(wav, 0.25, 200);
    assert.ok(alone > 0.05, `the sound in the range: ${alone}`);
    /* the first sound ends at 0.1 + 0.2, which is 0.30000000000000004: 5.6e-17 s past 0.3 */
    const sounds = [{ src: 'low.wav', at: 0.1, from: 0, to: 0.2, volume: 1, speed: 1 }, high];
    /* one range (`render 0.3-0.8`, an export's range): ffmpeg was given `-t 2.7755575615628914e-17` and failed on it */
    const one = audioClips(dir, 'film.html', sounds, 0.3);
    await mix(one, 0.5, wav, pcm);
    assert.deepEqual(mixGraph(one, 0.5).inputs, ['-t', '0.5', '-vn', '-i', join(dir, 'high.wav')]);
    assert.ok(Math.abs(levelAt(wav, 0.25, 200) - alone) < 0.001, 'the sound in the range, alone');
    /* ranges joined (an export's ranges): the same */
    const joined = selectionClips(audioClips(dir, 'film.html', sounds), [{ from: 0.3, to: 0.8 }]);
    await mix(joined, 0.5, wav, pcm);
    assert.deepEqual(mixGraph(joined, 0.5).inputs, ['-t', '0.5', '-vn', '-i', join(dir, 'high.wav')]);
    /* the first cut from 1 s into its file: its piece's two ends rounded to one number, ffmpeg was given `-ss 1.2 -t 0`,
       took 0 for no limit and played the file on from there over the range */
    const deep = selectionClips(audioClips(dir, 'film.html', [{ src: 'long.wav', at: 0.1, from: 1, to: 1.2, volume: 1, speed: 1 }, high]), [{ from: 0.3, to: 0.8 }]);
    await mix(deep, 0.5, wav, pcm);
    assert.ok(Math.abs(levelAt(wav, 0.25, 200) - alone) < 0.001, `only the sound in the range is heard: ${levelAt(wav, 0.25, 200)} against ${alone}`);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('a range that starts a hair after a sound starts keeps all of the sound: where it starts in its file is written without an exponent', { timeout: 60_000 }, async () => {
  const dir = tones();
  try {
    const wav = join(dir, 'mix.wav');
    /* 0.3 - 0.1 is 0.19999999999999998: the sound starts 2.8e-17 s before 0.2, and that far into its file the range does */
    const sound = { src: 'low.wav', at: 0.3 - 0.1, from: 0, to: 0.5, volume: 1, speed: 1 };
    const one = audioClips(dir, 'film.html', [sound], 0.2);
    assert.deepEqual(mixGraph(one, 0.5).inputs, ['-ss', '0', '-t', '0.5', '-vn', '-i', join(dir, 'low.wav')]);
    await mix(one, 0.5, wav, ['-c:a', 'pcm_s16le']);
    assert.ok(levelAt(wav, 0.25, 200) > 0.05, 'heard');
    /* a file used twice is cut in the graph, where an exponent fails as well */
    const twice = audioClips(dir, 'film.html', [sound, { ...sound, at: 1 }], 0.2);
    assert.match(mixGraph(twice, 1.5).filter, /\[s0\]atrim=start=0:end=0\.5,/);
    await mix(twice, 1.5, wav, ['-c:a', 'pcm_s16le']);
    assert.ok(levelAt(wav, 0.25, 200) > 0.05 && levelAt(wav, 1.05, 200) > 0.05, 'heard both times');
    /* a time is written to the microsecond, which is all of it ffmpeg keeps: 0.21 - 0.2 is 0.009999999999999981 */
    assert.deepEqual(mixGraph([{ file: join(dir, 'high.wav'), at: 0, from: 0.2, to: 0.21, volume: 1, speed: 1 }], 0.5).inputs.slice(0, 4), ['-ss', '0.2', '-t', '0.01']);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('a short sound at a range\'s start is a sound: one frame of 30 fps and 10 ms are mixed', { timeout: 60_000 }, async () => {
  const dir = tones();
  try {
    const wav = join(dir, 'mix.wav');
    const sounds = [{ src: 'low.wav', at: 0.3, from: 0, to: 1 / 30, volume: 1, speed: 1 }, { src: 'high.wav', at: 0.5, from: 0.2, to: 0.21, volume: 1, speed: 1 }];
    for (const clips of [audioClips(dir, 'film.html', sounds, 0.3), selectionClips(audioClips(dir, 'film.html', sounds), [{ from: 0.3, to: 0.8 }])]) {
      assert.equal(clips.length, 2);
      await mix(clips, 0.5, wav, ['-c:a', 'pcm_s16le']);
      assert.ok(levelAt(wav, 1 / 60, 20) > 0.05, 'the frame of sound');
      assert.ok(levelAt(wav, 0.205, 8) > 0.05, 'the 10 ms of sound');
      assert.equal(levelAt(wav, 0.1, 100), 0, 'and silence between them');
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('a mix of hundreds of sounds keeps its command short: its graph goes in a file, gone once mixed', { timeout: 120_000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'openfilm-mix-many-'));
  try {
    const tick = join(dir, 'tick.wav');
    spawnSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'sine=frequency=880:duration=0.1:sample_rate=48000', tick]);
    const clips = Array.from({ length: 300 }, (_, i) => ({ file: tick, at: i * 0.05, from: 0, to: 0.05, volume: 0.5, speed: 1 }));
    const { inputs, filter } = mixGraph(clips, 15);
    assert.ok(filter.length > COMMAND_ROOM, 'too long for one command line');
    assert.ok(inputs.join(' ').length < 1000, 'one input, not three hundred');
    const out = join(dir, 'many.wav');
    await mix(clips, 15, out, ['-c:a', 'pcm_s16le']);
    const seconds = Number(spawnSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', out], { encoding: 'utf8' }).stdout);
    assert.ok(Math.abs(seconds - 15) < 0.01, `${seconds} s`);
    assert.ok(levelAt(out, 7.525) > 0.01 && levelAt(out, 7.575) < levelAt(out, 7.525) * 2, 'a tick where one plays');
    assert.deepEqual(readdirSync(dir).filter((f) => f.endsWith('.filter')), [], 'the graph file is gone');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('a file made again at the same path is asked again for its sound: one that was silent can have it now', () => {
  const dir = mkdtempSync(join(tmpdir(), 'openfilm-channels-'));
  try {
    const file = join(dir, 'clip.mp4');
    spawnSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=black:s=64x64:d=1', '-pix_fmt', 'yuv420p', file]);
    assert.equal(audioChannels(file), 0);
    spawnSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=black:s=64x64:d=1', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=1', '-pix_fmt', 'yuv420p', '-shortest', file]);
    assert.equal(audioChannels(file), 1);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('every time and range given is kept in its order; at and range are the last of each, as before', () => {
  assert.deepEqual(parseTarget(['8.4-8.8', 'assets/a.mp4', '26.5', '35.9-36.3']),
    { film: 'assets/a.mp4', at: 26.5, range: [35.9, 36.3], moments: [[8.4, 8.8], 26.5, [35.9, 36.3]] });
  assert.deepEqual(parseTarget([]), { film: '.', at: null, range: null, moments: [] });
  assert.throws(() => parseTarget(['9-8']), UsageError);
});

/** A recording with three sounds kept apart: a loud tone (stereo), a quiet one (mono) and silence (stereo). */
function threeSounds(dir) {
  const file = join(dir, 'rec.mp4');
  spawnSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc=size=160x90:rate=25:duration=3',
    '-f', 'lavfi', '-i', 'sine=frequency=500:duration=3:sample_rate=48000', '-f', 'lavfi', '-i', 'sine=frequency=500:duration=3:sample_rate=48000',
    '-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=stereo', '-map', '0:v', '-map', '1:a', '-map', '2:a', '-map', '3:a', '-t', '3',
    '-filter:a:0', 'volume=0.8', '-filter:a:1', 'volume=0.1', '-ac:a:0', '2', '-ac:a:1', '1', '-ac:a:2', '2',
    '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'pcm_s16le', join(dir, 'rec.mov')]);
  spawnSync('ffmpeg', ['-v', 'error', '-y', '-i', join(dir, 'rec.mov'), '-map', '0', '-c:v', 'copy', '-c:a', 'aac', '-b:a', '192k', file]);
  return file;
}

test('an export reports a missing named sound only in the stretches being delivered', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'openfilm-export-track-'));
  try {
    threeSounds(dir);
    const sound = (at, stream) => ({ src: 'rec.mp4', at, from: 0, to: 1, stream });
    const probe = { root: dir, entry: 'film.html', film: { meta: { sounds: [sound(0, 1), sound(1, 4), sound(2, 2)] } } };
    const read = (from, ranges) => filmSound(probe, from, undefined, ranges).then((clips) => clips.map((c) => c.stream ?? 1));
    assert.deepEqual(await read(0, [{ from: 0, to: 1 }, { from: 2, to: 3 }]), [1, 2]);
    assert.deepEqual(await read(2, [{ from: 0, to: 1 }]), [2]);
    assert.deepEqual(await read(0), [1, 2]);
    await assert.rejects(read(0, [{ from: 0, to: 1.1 }]), /#track=4.*rec\.mp4/);
    await assert.rejects(read(1, [{ from: 0, to: 1 }]), /#track=4.*rec\.mp4/);
    const touching = { src: 'rec.mp4', stream: 4, at: 0.1, from: 0, to: 0.2 };
    probe.film.meta.sounds = [touching];
    assert.deepEqual(await read(0.3, [{ from: 0, to: 1 }]), []);
    assert.deepEqual(await read(0, [{ from: 0, to: 0.1 }, { from: 0.3, to: 0.4 }]), []);
    touching.to += 1 / 48000;
    await assert.rejects(read(0.3, [{ from: 0, to: 1 }]), /#track=4/);
    await assert.rejects(read(0, [{ from: 0, to: 0.1 }, { from: 0.3, to: 0.4 }]), /#track=4/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('a sound of a file that holds several plays the one it names (#track=): its channels, the graph, the mix', { timeout: 60_000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'openfilm-streams-'));
  try {
    const rec = threeSounds(dir);
    assert.deepEqual([audioChannels(rec), audioChannels(rec, 2), audioChannels(rec, 3), audioChannels(rec, 4)], [2, 1, 2, 0]);
    assert.throws(() => checkSound({ src: 'rec.mp4', stream: 0 }), /stream must be which of the file's sounds/);
    /* a sound the file does not hold plays nothing, as a video with no sound */
    const clips = audioClips(dir, 'film.html', [{ src: 'rec.mp4', at: 0, from: 0, to: 3 }, { src: 'rec.mp4', stream: 2, at: 0, from: 0, to: 3 }, { src: 'rec.mp4', stream: 4, at: 0, from: 0, to: 3 }]);
    assert.deepEqual(clips.map((c) => c.stream ?? 1), [1, 2]);
    /* each of a file's sounds is an input of its own, its sound by number; the first as before */
    const { filter } = mixGraph(clips, 3);
    assert.ok(filter.startsWith('[0:a]'));
    assert.ok(filter.includes(';[1:a:1]'));
    const out = join(dir, 'mix.wav');
    const heard = async (stream) => {
      await mix([{ file: rec, ...(stream > 1 ? { stream } : {}), at: 0, from: 0, to: 3, volume: 1, speed: 1 }], 3, out, ['-c:a', 'pcm_s16le']);
      return levelAt(out, 1.5, 200);
    };
    const [loud, quiet, none] = [await heard(1), await heard(2), await heard(3)];
    assert.ok(loud > 0.03, `the first sound is heard: ${loud}`);
    assert.ok(quiet > 0.003 && loud > 4 * quiet, `the second is the quiet one: ${quiet} against ${loud}`);
    assert.ok(none < 0.001, `the third is silence: ${none}`);
    /* used twice, a file's second sound is read once and split */
    await mix([{ file: rec, stream: 2, at: 0, from: 0, to: 1, volume: 1, speed: 1 }, { file: rec, stream: 2, at: 1, from: 1, to: 3, volume: 1, speed: 1 }], 3, out, ['-c:a', 'pcm_s16le']);
    assert.ok(Math.abs(levelAt(out, 0.5, 200) - quiet) < 0.002 && Math.abs(levelAt(out, 2, 200) - quiet) < 0.002, 'both parts are the second sound');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});


test('a decoded timestamp gap is silent inside a cut, including a shared source and reversed playback', () => {
  const dir = mkdtempSync(join(tmpdir(), 'openfilm-sound-gap-'));
  const rate = 48000;
  const signal = Buffer.alloc(rate * 2);
  for (let i = 0; i < rate; i++) signal.writeInt16LE(4500 + Math.round(1100 * Math.sin(i * 0.1)), i * 2);
  const ff = (args, input = undefined) => {
    const r = spawnSync('ffmpeg', ['-v', 'error', ...args], { input });
    assert.equal(r.status, 0, String(r.stderr));
    return r.stdout;
  };
  try {
    for (const hasGap of [false, true]) {
      const file = join(dir, hasGap ? 'gap.nut' : 'continuous.nut');
      // Cut out the samples explicitly. Count consumed samples rather than the decoder's input packets.
      const input = hasGap ? Buffer.concat([signal.subarray(0, 4096 * 2), signal.subarray(5120 * 2)]) : signal;
      const packets = 'asetnsamples=n=1024:p=0' + (hasGap ? ',asetpts=N+1024*gte(N\\,4096)' : '');
      ff(['-f', 's16le', '-ar', String(rate), '-ac', '1', '-i', 'pipe:0', '-af', packets, '-c:a', 'pcm_s16le', file], input);
      const probe = spawnSync('ffprobe', ['-v', 'error', '-show_entries', 'packet=pts', '-of', 'json', file]);
      assert.equal(probe.status, 0, String(probe.stderr));
      const pts = JSON.parse(String(probe.stdout)).packets.map(({ pts }) => pts);
      assert.deepEqual(pts.slice(0, 5), [0, 1024, 2048, 3072, hasGap ? 5120 : 4096]);
      for (const windows of [[[0, 12000]], [[4608, 12000], [2048, 4608]], [[12000, 0]]]) {
        const samples = [];
        const clips = windows.map(([a, b]) => {
          const start = Math.min(a, b), end = Math.max(a, b), reverse = a > b;
          const clip = { file, from: start / rate, to: end / rate, at: samples.length / rate, volume: 1, channels: 1, reverse };
          for (let i = 0; i < end - start; i++) {
            const index = reverse ? end - 1 - i : start + i;
            samples.push(hasGap && index >= 4096 && index < 5120 ? 0 : signal.readInt16LE(index * 2));
          }
          return clip;
        });
        const { inputs, filter } = mixGraph(clips, samples.length / rate);
        const out = ff([...inputs, '-filter_complex', filter, '-map', '[out]', '-f', 's16le', '-']);
        assert.equal(out.length, samples.length * 4);
        for (let i = 0; i < samples.length; i++) {
          assert.equal(out.readInt16LE(i * 4), samples[i]);
          assert.equal(out.readInt16LE(i * 4 + 2), samples[i]);
        }
      }
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('a pitch-preserving speed change never plays past its clip on the mix sample grid', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'openfilm-tempo-end-'));
  try {
    const rate = 48000, cut = 8000;
    const file = join(dir, 'meter.wav'), out = join(dir, 'mix.wav');
    const gen = spawnSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'aevalsrc=0.2:s=48000:d=1', file]);
    assert.equal(gen.status, 0, String(gen.stderr));
    const start = 120;
    await mix([{ file, at: start / rate, from: 0.8 - cut * 2 / rate, to: 0.8, volume: 1, channels: 1, speed: 2, reverse: true }],
      0.3, out, ['-c:a', 'pcm_s16le'], { limit: false });
    const pcm = spawnSync('ffmpeg', ['-v', 'error', '-i', out, '-f', 's16le', '-']);
    assert.equal(pcm.status, 0, String(pcm.stderr));
    assert.equal(pcm.stdout.length, 0.3 * rate * 4);
    for (let i = 0; i < pcm.stdout.length / 4; i++) {
      assert.equal(Math.abs(pcm.stdout.readInt16LE(i * 4)) > 4, i >= start && i < start + cut);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('a video range keeps the soundtrack sample at fractional-frame and near-zero selections', () => {
  for (const selection of [[136 / 60, 160 / 60], [1e-8, 8 / 23.976], [0, 1 / 120]]) {
    const parsed = parseTarget([rangeArgument(selection)]).range;
    assert.ok(parsed);
    assert.deepEqual(parsed.map(t => Math.round(t * 48000)), selection.map(t => Math.round(t * 48000)));
    assert.ok(Math.abs(parsed[0] - selection[0]) < 1e-9 && Math.abs(parsed[1] - selection[1]) < 1e-9);
  }
});

test('mix graph keeps first-use input order and per-stream cut order across interleaved edits', () => {
  const clips = Array.from({ length: 1024 }, (_, i) => ({
    file: i % 4 === 1 ? 'other.wav' : 'recording.mov', stream: i % 4 === 2 ? 2 : 1,
    at: i / 8, from: 0, to: 0.125, channels: 2, volume: 1,
  }));
  const { inputs, filter } = mixGraph(clips, 128);
  assert.deepEqual(inputs, ['-vn', '-i', 'recording.mov', '-vn', '-i', 'other.wav', '-vn', '-i', 'recording.mov']);
  const splits = filter.split(';').filter((part) => part.includes('asplit='));
  const outputs = (part) => [...part.slice(part.indexOf('asplit=')).matchAll(/\[(\w+)\]/g)].map((m) => m[1]);
  for (const [i, name] of ['0:a', '1:a', '2:a:1'].entries()) {
    const cuts = clips.flatMap((_, j) => (j % 4 === 3 ? 0 : j % 4) === i ? [`s${j}`] : []);
    const near = outputs(splits.find((part) => part.startsWith(`[${name}]`)));
    assert.deepEqual(near.flatMap((group) => outputs(splits.find((part) => part.startsWith(`[${group}]`)))), cuts);
  }
  /* the sounds follow one another: added in groups, every one once and in order */
  const mixes = filter.split(';').filter((part) => part.includes('amix='));
  assert.deepEqual(mixes.flatMap((part) => part.match(/\[a\d+\]/g) ?? []), clips.map((_, i) => `[a${i}]`));
  assert.ok(mixes.length <= 33 && mixes.every((part) => Number(/amix=inputs=(\d+)/.exec(part)[1]) <= 32));
});

test('a film of many cuts is mixed in groups, to the same samples as sound by sound', { timeout: 60_000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'of-mix-groups-'));
  try {
    for (const [name, sound] of [['talk.wav', 'aevalsrc=0.4*sin(2*PI*(200+t*30)*t):d=20:s=44100'], ['bed.wav', 'aevalsrc=0.2*sin(2*PI*330*t)|0.2*sin(2*PI*331*t):d=20:s=48000']]) {
      await ffmpeg(['-f', 'lavfi', '-i', sound, join(dir, name)]).done;
    }
    /* cuts out of order, one played backwards, one faster, a gap; under them a bed, and effects over them */
    const cuts = Array.from({ length: 24 }, (_, i) => ({
      file: join(dir, 'talk.wav'), at: i * 0.5 + (i > 9 ? 0.3 : 0), from: (i * 7 % 24) * 0.8, to: (i * 7 % 24) * 0.8 + (i === 5 ? 0.75 : 0.5),
      volume: i % 3 ? 1 : 0.5, speed: i === 5 ? 1.5 : 1, channels: 1, ...(i === 8 ? { reverse: true } : {}),
    }));
    const bed = { file: join(dir, 'bed.wav'), at: 0, from: 0, to: 12.3, volume: 0.7, speed: 1, channels: 2 };
    const effects = Array.from({ length: 6 }, (_, i) => ({ ...bed, at: i * 2 + 0.1, from: 15, to: 16 }));
    const clips = [...cuts, bed, ...effects], length = 12.3;
    const mixed = async (graph, out) => {
      await ffmpeg([...graph.inputs, '-filter_complex', graph.filter, '-map', '[out]', '-t', String(length), '-f', 'f32le', '-ac', '2', '-ar', '48000', out]).done;
      return new Float32Array(readFileSync(out).buffer.slice(0));
    };
    const whole = await mixed(mixGraph(clips, length), join(dir, 'whole.raw'));
    /* fewer than a group's worth at a time are mixed sound by sound */
    const sum = new Float32Array(whole.length);
    for (let i = 0; i < clips.length; i++) {
      const one = await mixed(mixGraph([clips[i]], length), join(dir, 'one.raw'));
      for (let k = 0; k < sum.length; k++) sum[k] += one[k];
    }
    assert.equal(whole.length, Math.round(length * 48000) * 2);
    assert.ok(whole.some((v) => Math.abs(v) > 0.3));
    let apart = 0;
    for (let k = 0; k < sum.length; k++) apart = Math.max(apart, Math.abs(whole[k] - sum[k]));
    assert.ok(apart < 1e-4, `the grouped mix is ${apart} from the sounds added one by one`);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
