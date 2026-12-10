import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, mkdirSync, readdirSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { keyTimes, probe, soundAhead, soundsOfVideoFiles, waveform } from './derived.mjs';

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
