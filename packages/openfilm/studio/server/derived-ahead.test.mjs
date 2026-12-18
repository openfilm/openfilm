import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { keyTimes, probe, soundAhead, soundOf, soundsOfVideoFiles, waveform } from './derived.mjs';

/** a project with a 3 s video with a tone, and a silent one */
function project() {
  const root = mkdtempSync(join(tmpdir(), 'derived-ahead-'));
  mkdirSync(join(root, 'assets'));
  mkdirSync(join(root, '.openfilm'));
  execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', 'color=c=red:s=320x180:d=3:r=24', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=3',
    '-map', '0:v', '-map', '1:a', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', join(root, 'assets/talk.mp4')]);
  execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', 'color=c=blue:s=320x180:d=2:r=24', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', join(root, 'assets/mute.mp4')]);
  return root;
}

const listed = (/** @type {string} */ root, /** @type {string} */ path) => {
  const info = statSync(join(root, path));
  return { path, kind: 'video', size: info.size, mtime: info.mtimeMs };
};

test("the listing carries a video's facts once it was probed, so a clip of it shows its sound as it lands", async (t) => {
  const root = project();
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const files = [listed(root, 'assets/talk.mp4'), listed(root, 'assets/mute.mp4')];
  /* not probed yet: nothing said */
  assert.equal(soundsOfVideoFiles(root, { files }).files[0].facts, undefined);
  await probe(root, 'assets/talk.mp4');
  await probe(root, 'assets/mute.mp4');
  const [talk, mute] = soundsOfVideoFiles(root, { files }).files;
  assert.equal(talk.kind, 'video');
  assert.equal(talk.facts?.audio, true);
  assert.deepEqual([talk.facts?.width, talk.facts?.height], [320, 180]);
  assert.ok(Math.abs(Number(talk.facts?.duration) - 3) < 0.15);
  assert.equal(mute.facts?.audio, false);
});

test("a video's sounds are counted up to the last one that can be decoded: an iPhone's spatial sound, after its stereo one, is none", async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'derived-sounds-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, '.openfilm'));
  /* a video of `count` sounds, the numbered ones (from 1) in another codec: an iPhone's spatial sound's (apac), which
     FFmpeg before 9 has no name for and 9 names and does not decode, or `codec` */
  const video = (/** @type {string} */ name, /** @type {number} */ count, /** @type {number[]} */ unknown, codec = 'apac') => {
    const tones = Array.from({ length: count }, (_, i) => ['-f', 'lavfi', '-i', `sine=frequency=${220 * (i + 1)}:duration=1`]).flat();
    const maps = Array.from({ length: count }, (_, i) => ['-map', `${i + 1}:a`]).flat();
    execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', 'color=c=red:s=160x90:d=1:r=24', ...tones, '-map', '0:v', ...maps,
      '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-f', 'mp4', join(root, name)]);
    const bytes = readFileSync(join(root, name));
    for (let n = 1, at = bytes.lastIndexOf('moov'); n <= count; n++) {
      at = bytes.indexOf('mp4a', at + 4);
      if (!unknown.includes(n)) continue;
      bytes.write(codec, at, 'latin1');
      bytes.write('dapa', bytes.indexOf('esds', at), 'latin1');
    }
    writeFileSync(join(root, name), bytes);
    return name;
  };
  const told = async (/** @type {string} */ name) => { const { audio, sounds } = await probe(root, name); return { audio, sounds }; };
  assert.deepEqual(await told(video('recording.mp4', 2, [])), { audio: true, sounds: 2 });
  assert.deepEqual(await told(video('phone.mov', 2, [2])), { audio: true, sounds: undefined });
  /* a sound ffprobe names and this ffmpeg does not decode is none either, as FFmpeg 9 names an iPhone's spatial sound:
     Dolby's AC-4, which FFmpeg names and has no decoder for */
  const ac4 = /^ D\S* ac4 /m.test(execFileSync('ffmpeg', ['-hide_banner', '-codecs']).toString());
  if (!ac4) assert.deepEqual(await told(video('named.mov', 2, [2], 'ac-4')), { audio: true, sounds: undefined });
  /* one before a sound that can be: counted, so that sound keeps its number (film.html's #track=3) */
  assert.deepEqual(await told(video('between.mp4', 3, [2])), { audio: true, sounds: 3 });
});

test("a file's waveform and preview copy are made ahead, once, and a waveform asked for meanwhile is the same one", async (t) => {
  const root = project();
  t.after(() => rmSync(root, { recursive: true, force: true }));
  soundAhead(root, 'assets/talk.mp4');
  /* asked for while it is being made ahead: one ffmpeg, one answer */
  const [now, again] = await Promise.all([waveform(root, 'assets/talk.mp4'), waveform(root, 'assets/talk.mp4')]);
  assert.deepEqual(now, again);
  assert.ok(Math.abs(now.duration - 3) < 0.15);
  assert.ok(now.peaks.length > 100);
  /* the copy the preview plays comes after the waveform, in the same lane */
  const copies = join(root, '.openfilm/cache/audio');
  for (let i = 0; i < 100 && !(existsSync(copies) && readdirSync(copies).some((f) => f.endsWith('.m4a'))); i++) await new Promise((r) => setTimeout(r, 50));
  assert.ok(readdirSync(copies).some((f) => f.endsWith('.m4a')));
  assert.equal(readdirSync(join(root, '.openfilm/cache/waves')).length, 1);
  /* made already: asked again, nothing is queued */
  soundAhead(root, 'assets/talk.mp4');
  soundAhead(root, 'assets/gone.mp4');
});

test('keyTimes streams ffprobe output and returns all sorted key frame timestamps on a file with thousands of key frames', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'derived-keytimes-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const file = join(root, 'many-keys.mp4');
  /* 3,000 all-intra frames (30 s at 100 fps, tiny 64x36 frame size) so stdout spans many chunks */
  execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', 'color=c=black:s=64x36:d=30:r=100',
    '-c:v', 'libx264', '-preset', 'ultrafast', '-g', '1', '-pix_fmt', 'yuv420p', file]);
  const times = await keyTimes(file);
  assert.equal(times.length, 3000);
  for (let i = 1; i < times.length; i++) assert.ok(times[i] >= times[i - 1], 'timestamps are sorted');
  assert.ok(times[0] >= 0 && times[0] < 0.05);
  assert.ok(Math.abs(times[times.length - 1] - 29.99) < 0.05);
});

test('soundAhead processes queued files smallest-first so small clips do not wait behind huge recordings', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'derived-ahead-sjf-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, 'assets'));
  mkdirSync(join(root, '.openfilm'));
  /* first: occupies the active ahead slot; large (longer/bigger) queued before small */
  execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', 'color=c=red:s=320x180:d=1:r=24', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=1',
    '-map', '0:v', '-map', '1:a', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', join(root, 'assets/first.mp4')]);
  execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc2=s=640x360:d=8:r=30', '-f', 'lavfi', '-i', 'sine=frequency=550:duration=8',
    '-map', '0:v', '-map', '1:a', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', join(root, 'assets/large.mp4')]);
  execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', 'color=c=green:s=160x90:d=1:r=24', '-f', 'lavfi', '-i', 'sine=frequency=660:duration=1',
    '-map', '0:v', '-map', '1:a', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', join(root, 'assets/small.mp4')]);
  assert.ok(statSync(join(root, 'assets/large.mp4')).size > statSync(join(root, 'assets/small.mp4')).size);

  soundAhead(root, 'assets/first.mp4');
  soundAhead(root, 'assets/large.mp4');
  soundAhead(root, 'assets/small.mp4');

  const wavesDir = join(root, '.openfilm/cache/waves');
  /** @type {string[]} */
  const order = [];
  /* 30 s at most: a CI runner's ffmpeg can take seconds over each of the three */
  for (let i = 0; i < 600 && order.length < 3; i++) {
    if (existsSync(wavesDir)) {
      for (const f of readdirSync(wavesDir).filter((n) => n.endsWith('.json'))) {
        if (!order.includes(f)) order.push(f);
      }
    }
    if (order.length < 3) await new Promise((r) => setTimeout(r, 50));
  }
  assert.equal(order.length, 3, 'all three waveforms completed');
  // The last preview copy can still hold its source open on Windows after the waveform appears.
  await soundOf(root, 'assets/large.mp4');
  const durations = order.map((f) => JSON.parse(readFileSync(join(wavesDir, f), 'utf8')).duration);
  assert.ok(durations[1] < 2, `expected small (1 s) clip before large (8 s) clip, got durations ${JSON.stringify(durations)}`);
  assert.ok(durations[2] > 6, `expected large (8 s) clip last, got durations ${JSON.stringify(durations)}`);
});
