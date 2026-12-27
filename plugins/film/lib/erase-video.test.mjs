import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { eraseVideo } from './erase-video.mjs';
import { trackIdFor } from './track-cutout.mjs';
import { trackSpec } from './vision-track.mjs';

const encoders = spawnSync('ffmpeg', ['-hide_banner', '-encoders'], { encoding: 'utf8', windowsHide: true }).stdout;
const need = { skip: !encoders?.includes('libx264') && 'no ffmpeg with libx264', timeout: 60_000 };
const ff = args => execFileSync('ffmpeg', ['-v', 'error', '-nostdin', ...args],
  { windowsHide: true, maxBuffer: 4 << 20, timeout: 15_000, killSignal: 'SIGKILL' });
const w = 256, h = 128, fps = 12, first = 3;
const xAt = i => 28 + i * 18;

function fixture(t, empty = false) {
  const root = mkdtempSync(join(tmpdir(), 'of-erase-video-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, 'assets'));
  mkdirSync(join(root, 'cutouts'));
  t.mock.method(globalThis, 'fetch', async () => assert.fail('the clip supplies the whole background'));
  const spec = trackSpec({ src: 'assets/shot.mkv', fps, from: first / fps, to: 1 + first / fps,
    keys: [{ frame: 0, points: [[xAt(0) / w, .5, 1]] }] });
  const file = join(root, spec.src);
  const rgb = Buffer.alloc(2 * fps * w * h * 3, 72);
  const masks = Buffer.alloc(fps * w * h * 4);
  // Two identical moving squares. Only the lower one is selected. The other
  // records the source frame so a repeated or shifted picture cannot pass.
  for (let i = 0; i < fps; i++) {
    for (let y = -8; y < 8; y++) {
      const p = ((first + i) * h + y) * w + xAt(i) - 8;
      for (const row of [24, 64]) rgb.fill(232, (p + row * w) * 3, (p + row * w + 16) * 3);
    }
    if (!empty) for (let y = 54; y < 74; y++) {
      const p = (i * h + y) * w + xAt(i) - 10;
      masks.fill(Buffer.from([0, 0, 0, 255]), p * 4, (p + 20) * 4);
    }
  }
  const raw = ['-f', 'rawvideo', '-s', `${w}x${h}`, '-framerate', String(fps), '-pix_fmt'];
  const source = join(root, 'source.rgb'), alpha = join(root, 'masks.rgba');
  writeFileSync(source, rgb);
  writeFileSync(alpha, masks);
  ff([...raw, 'rgb24', '-i', source, '-f', 'lavfi', '-i', 'sine=d=0.25:r=48000,adelay=500:all=1,apad=whole_dur=2',
    '-c:v', 'ffv1', '-pix_fmt', 'bgr0', '-c:a', 'pcm_s16le', file]);
  ff([...raw, 'rgba', '-i', alpha, '-vf', 'scale=512:512:flags=neighbor', '-pix_fmt', 'rgba', join(root, '%d.png')]);
  const id = trackIdFor(spec, statSync(file, { bigint: true }));
  const json = Buffer.from(JSON.stringify(spec));
  const header = Buffer.alloc(12 + json.length + fps * 8);
  header.write('OFM1');
  header.writeUInt32LE(json.length, 4);
  header.writeUInt32LE(fps, 8);
  json.copy(header, 12);
  let offset = header.length;
  const frames = Array.from({ length: fps }, (_, i) => {
    const png = readFileSync(join(root, (i + 1) + '.png'));
    header.writeUInt32LE(offset, 12 + json.length + 8 * i);
    header.writeUInt32LE(png.length, 16 + json.length + 8 * i);
    offset += png.length;
    return png;
  });
  const track = join(root, 'cutouts', id + '.ofmask');
  writeFileSync(track, Buffer.concat([header, ...frames]));
  return { root, file, track, id, spec };
}

test('erase exports only the tracked range with the original size, timing and audio', need, async t => {
  const { root, file, track, id, spec } = fixture(t);
  const before = readFileSync(file), mask = readFileSync(track), updates = [];
  const { path } = await eraseVideo(root, id, spec, { signal: new AbortController().signal, progress: state => updates.push(state) });
  assert.match(path, /^assets\/erase-[^/]+\.mp4$/);
  assert.deepEqual(updates.map(s => s.phase).filter(Boolean), ['analyze', 'render']);
  assert.equal(updates.at(-1).done, fps);
  assert.deepEqual(readFileSync(file), before);
  assert.deepEqual(readFileSync(track), mask);
  const out = join(root, path);
  const { streams } = JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-count_frames',
    '-show_entries', 'stream=codec_type,width,height,nb_read_frames,duration', '-of', 'json', out]));
  const video = streams.find(s => s.codec_type === 'video');
  assert.deepEqual([video.width, video.height, Number(video.nb_read_frames)], [w, h, fps]);
  assert.ok(Math.abs(Number(video.duration) - 1) < .01);
  const pixels = ff(['-i', out, '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-']);
  for (let i = 0; i < fps; i++) {
    const red = y => pixels[((i * h + y) * w + xAt(i)) * 3];
    assert.ok(Math.abs(red(64) - 72) < 12, `object still visible on frame ${i}`);
    assert.ok(red(24) > 210, `unselected square missing on frame ${i}`);
  }
  // The source tone at 0.50–0.75 s should be audible at 0.25–0.50 s.
  const audio = ff(['-i', out, '-map', '0:a:0', '-ac', '1', '-ar', '8000', '-f', 'u8', '-']);
  assert.ok(Math.abs(audio.length - 8000) < 400);
  assert.ok(Math.max(...audio.subarray(2400, 3600)) > 136);
  assert.ok(Math.max(...audio.subarray(4800, 5600)) < 132);
});

test('empty selections and stale tracks leave no exported files', need, async t => {
  const { root, file, id, spec } = fixture(t, true);
  await assert.rejects(eraseVideo(root, id, spec), /eraseEmpty/);
  utimesSync(file, 1, 1);
  await assert.rejects(eraseVideo(root, id, spec), /eraseChanged/);
  assert.deepEqual(readdirSync(join(root, 'assets')), ['shot.mkv']);
});

test('aborting while rendering removes the partial export', need, async t => {
  const { root, id, spec } = fixture(t);
  const controller = new AbortController();
  let rendering = false;
  const progress = ({ phase, done }) => {
    if (phase === 'render') rendering = true;
    if (rendering && done === 2) controller.abort();
  };
  await assert.rejects(eraseVideo(root, id, spec, { signal: controller.signal, progress }), { name: 'AbortError' });
  assert.deepEqual(readdirSync(join(root, 'assets')), ['shot.mkv']);
});

test('duration and frame limits apply independently before opening the source', async () => {
  const spec = { src: 'assets/shot.mkv', from: 0, keys: [{ frame: 0, points: [[.5, .5, 1]] }] };
  for (const range of [{ to: 16, fps: 12 }, { to: 8, fps: 60 }])
    await assert.rejects(eraseVideo('.', 't' + '0'.repeat(64), { ...spec, ...range }), /15 seconds and 450 frames/);
});
