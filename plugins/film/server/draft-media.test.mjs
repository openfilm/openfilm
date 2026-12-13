import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { channel } from 'node:diagnostics_channel';
import { mkdtempSync, writeFileSync, readFileSync, readdirSync, rmSync, statSync, utimesSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { compactDraftPng, draftAlpha, draftCache, draftCodec, draftCrop, draftPartPath, finishDraftPicture, splitDraftPng, draftRgbProfile, draftRleProfile, versionAtLeast } from './draft-media.mjs';
import { signature } from '../lib/render-resume.mjs';
import { keepChanges } from './exports.mjs';

const codecOf = (file) => execFileSync('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=codec_name', '-of', 'csv=p=0', file]).toString().trim();
const clockOf = (file) => execFileSync('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'packet=pts_time,duration_time', '-of', 'csv=p=0', file]).toString();
const frames = (file, filter = 'format=rgba') => execFileSync('ffmpeg', ['-v', 'error', '-i', file, '-map', '0:v:0', '-vf', filter, '-r', '30', '-f', 'framemd5', '-']).toString().split('\n').filter((s) => s && !s.startsWith('#'));
test('transparent RLE compaction retains every RGBA pixel, VFR hold, final sample and source audio', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'of-draft-rle-'));
  try {
    const file = join(dir, 'page.mov');
    execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc=s=320x180:r=25:d=3,format=rgba,noise=alls=20:allf=u,colorchannelmixer=aa=0.7',
      '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000:duration=3', '-vf', 'select=not(between(n\\,20\\,39))', '-fps_mode', 'passthrough', '-c:v', 'png', '-c:a', 'pcm_s16le', file]);
    const before = frames(file);
    const timing = (path) => JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'packet=pts_time,duration_time', '-of', 'json', path])).packets;
    const audio = (path) => execFileSync('ffmpeg', ['-v', 'error', '-i', path, '-map', '0:a:0', '-f', 'hash', '-hash', 'sha256', '-']).toString();
    const clock = timing(file), sound = audio(file);
    const result = await compactDraftPng(file, { fps: 25, signal: new AbortController().signal });
    assert.equal(result?.codec, 'qtrle');
    assert.ok(result.after < result.before * 0.9);
    assert.equal(codecOf(file), 'qtrle');
    assert.deepEqual(frames(file), before);
    assert.deepEqual(timing(file), clock);
    assert.equal(audio(file), sound);
    assert.equal(await draftRleProfile('capcut'), null);
    assert.equal(await draftRleProfile('jianying', 'win32'), null);
    assert.equal(await draftRleProfile('jianying', 'darwin', 'x64'), null);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('an unprofitable transparent representation leaves the source and cleans staging files', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'of-draft-rle-refuse-'));
  try {
    const file = join(dir, 'page.mov');
    execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=s=160x90:r=30:d=1,noise=alls=100:allf=t+u,format=rgba,colorchannelmixer=aa=0.5', '-c:v', 'png', file]);
    const before = readFileSync(file);
    assert.equal(await compactDraftPng(file, { fps: 30, signal: new AbortController().signal }), null);
    assert.deepEqual(readFileSync(file), before);
    assert.throws(() => statSync(`${file}.rle.mov`), { code: 'ENOENT' });
    assert.throws(() => statSync(`${file}.png-sample.mov`), { code: 'ENOENT' });
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('RLE preserves hidden RGB and all 256 alpha levels on a fractional frame clock', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'of-draft-rle-rgba-'));
  try {
    const file = join(dir, 'ramp.mov'), raw = Buffer.alloc(16 * 16 * 4 * 63);
    for (let f = 0; f < 63; f++) for (let p = 0; p < 256; p++) {
      const at = (f * 256 + p) * 4;
      raw[at] = (p * 79) % 256; raw[at + 1] = (p * 43) % 256; raw[at + 2] = (p * 17) % 256; raw[at + 3] = p;
      if (p === f) raw[at] ^= 1;
    }
    execFileSync('ffmpeg', ['-v', 'error', '-f', 'rawvideo', '-pix_fmt', 'rgba', '-s', '16x16', '-r', '30000/1001', '-i', '-', '-c:v', 'png', file], { input: raw });
    const before = frames(file);
    const duration = (path) => execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', path]).toString();
    const clock = duration(file);
    assert.equal((await compactDraftPng(file, { fps: 29.97, signal: new AbortController().signal }))?.codec, 'qtrle');
    assert.deepEqual(frames(file), before);
    assert.equal(duration(file), clock);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
test('alpha analysis keeps a one-level shadow, all frames and the exact opaque run', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'of-draft-alpha-'));
  try {
    const file = join(dir, 'alpha.mov');
    execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', "color=black@0:s=128x128:r=30:d=1,format=rgba,drawbox=x=21:y=23:w=20:h=18:color=0xff000001:t=fill:replace=1,drawbox=x=0:y=0:w=128:h=128:color=red:t=fill:replace=1:enable=gte(n\\,27)", '-c:v', 'png', file]);
    const result = await draftAlpha(file, new AbortController().signal);
    assert.equal(result.frames, 30);
    assert.deepEqual(result.spans, [{ opaque: false, from: 0, to: 27 }, { opaque: true, from: 27, to: 30 }]);
    assert.deepEqual(result.crop, { x: 0, y: 0, w: 128, h: 128 });
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('alpha analysis distinguishes one almost opaque pixel and a clear hold on a sparse fractional clock', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'of-draft-alpha-holds-'));
  try {
    const file = join(dir, 'holds.mov'), size = 320 * 180 * 4;
    const raw = Buffer.alloc(5 * size, 255);
    raw[2 * size - 1] = 254; // Last pixel of the second picture.
    raw.fill(0, 3 * size, 4 * size);
    execFileSync('ffmpeg', ['-v', 'error', '-f', 'rawvideo', '-pix_fmt', 'rgba', '-s', '320x180', '-r', '30000/1001', '-i', '-',
      '-vf', 'setpts=2*PTS', '-fps_mode', 'passthrough', '-c:v', 'png', file], { input: raw });
    const result = await draftAlpha(file, new AbortController().signal, 29.97);
    assert.deepEqual(result, {
      frames: 5, crop: { x: 0, y: 0, w: 320, h: 180 },
      spans: [{ opaque: true, from: 0, to: 2 }, { opaque: false, from: 2, to: 4 }, { opaque: true, from: 4, to: 6 },
        { opaque: false, from: 6, to: 8 }, { opaque: true, from: 8, to: 9 }],
    });
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('a sparse page is cut to the box its frames draw, grown to even edges, in one pass: every pixel and time kept, alpha=1 included, in either codec', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'of-draft-crop-'));
  try {
    const file = join(dir, 'sparse.mov'), out = join(dir, 'out.mov');
    execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=black@0:s=320x180:r=30:d=1,format=rgba,drawbox=x=63:y=35:w=41:h=33:color=0xff000001:t=fill:replace=1', '-c:v', 'png', file]);
    const before = frames(file);
    const crop = draftCrop((await draftAlpha(file, new AbortController().signal)).crop, { w: 320, h: 180 });
    assert.deepEqual(crop, { x: 62, y: 34, w: 42, h: 34 });
    for (const codec of ['png', 'qtrle']) {
      await finishDraftPicture(file, out, { fps: 30, crop, premultiply: false, codec, signal: new AbortController().signal });
      assert.equal(codecOf(out), codec);
      assert.deepEqual(frames(out, 'format=rgba,pad=320:180:62:34:color=black@0'), before, codec);
    }
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('a page that stands still is kept once a picture and then cut: two pictures for three seconds, every frame and time as drawn, the drawn file left alone', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'of-draft-keep-crop-'));
  try {
    const file = join(dir, 'badge.mov'), kept = join(dir, 'kept.mov'), out = join(dir, 'out.mov');
    execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=black@0:s=320x180:r=30:d=3,format=rgba,drawbox=x=60:y=40:w=120:h=60:color=0xff000001:t=fill:replace=1', '-c:v', 'png', file]);
    const before = frames(file), drawn = readFileSync(file);
    assert.deepEqual(await keepChanges(file, new AbortController().signal, 'png', kept), { frames: 90, kept: 2, file: kept });
    assert.deepEqual(readFileSync(file), drawn);
    const crop = draftCrop((await draftAlpha(kept, new AbortController().signal)).crop, { w: 320, h: 180 });
    assert.deepEqual(crop, { x: 60, y: 40, w: 120, h: 60 });
    await finishDraftPicture(kept, out, { fps: 30, crop, premultiply: false, codec: 'png', signal: new AbortController().signal });
    assert.deepEqual(frames(out, 'format=rgba,pad=320:180:60:40:color=black@0'), before);
    assert.equal(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'stream=nb_frames', '-of', 'csv=p=0', out]).toString().trim(), '2');
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('the box a draft is cut to grows to even edges within the picture, and none when it keeps most of it; 剪映 versions compare by number', () => {
  const size = { w: 320, h: 180 };
  assert.equal(draftCrop(null, size), null);
  assert.deepEqual(draftCrop({ x: 63, y: 35, w: 41, h: 33 }, size), { x: 62, y: 34, w: 42, h: 34 });
  assert.deepEqual(draftCrop({ x: 301, y: 171, w: 19, h: 9 }, size), { x: 300, y: 170, w: 20, h: 10 }, 'not past the picture');
  assert.equal(draftCrop({ x: 0, y: 0, w: 250, h: 180 }, size), null, 'more than 60% of it: not cut');
  assert.equal(versionAtLeast('11.9.3', '11.8.0'), true);
  assert.equal(versionAtLeast('11.10.0', '11.8.0'), true, 'by number, not by letter');
  assert.equal(versionAtLeast('11.8', '11.8.0'), true);
  assert.equal(versionAtLeast('12.0.0', '11.8.0'), true);
  assert.equal(versionAtLeast('11.7.9', '11.8.0'), false);
  assert.equal(versionAtLeast('beta', '11.8.0'), false);
});

test('a draft\'s transparent picture is QuickTime Animation where most of it stands still, PNG where it moves everywhere, PNG for a few pictures', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'of-draft-codec-'));
  try {
    const still = join(dir, 'still.mov'), moving = join(dir, 'moving.mov');
    /* a card whose corner blinks: Animation writes only the lines that change (10 KB to PNG's 106) */
    execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=black@0:s=320x180:r=30:d=2,format=rgba,drawbox=x=40:y=40:w=200:h=100:color=0x3060c0c0:t=fill:replace=1,drawbox=x=40:y=40:w=8:h=8:color=white:t=fill:enable=gt(mod(n\\,2)\\,0)', '-c:v', 'png', still]);
    /* a see-through gradient moving in every pixel: PNG's filters keep it in an eighth of Animation's bytes */
    execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'gradients=s=320x180:r=30:d=2:speed=0.08,format=rgba,colorchannelmixer=aa=0.6', '-c:v', 'png', moving]);
    const how = { fps: 30, crop: null, premultiply: true, signal: new AbortController().signal };
    assert.equal(await draftCodec(still, 60, how), 'qtrle');
    assert.equal(await draftCodec(moving, 60, how), 'png');
    assert.equal(await draftCodec(still, 11, how), 'png', 'fewer than 12 pictures');
    assert.deepEqual(readdirSync(dir).sort(), ['moving.mov', 'still.mov'], 'its samples gone');
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('short transparent layers reuse the winning full sample with identical RGBA, codec and packet timing', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'of-draft-reuse-'));
  const file = join(dir, 'input.mov'), expected = join(dir, 'expected.mov'), out = join(dir, 'out.mov');
  try {
    for (const kept of [11, 12, 30, 31]) {
      const sparse = kept <= 12;
      const source = sparse
        ? 'color=black@0:s=320x180:r=30000/1001,format=rgba,drawbox=x=40:y=40:w=200:h=100:color=0x3060c0c0:t=fill:replace=1,drawbox=x=40:y=40:w=8:h=8:color=white:t=fill:enable=gt(mod(n\\,2)\\,0)'
        : 'gradients=s=320x180:r=25:speed=0.08:seed=1,format=rgba,colorchannelmixer=aa=0.6';
      execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', source, ...(sparse ? ['-vf', 'setpts=3*N+floor(N/3)'] : []),
        '-frames:v', String(kept), '-fps_mode', 'passthrough', '-c:v', 'png', file]);
      const how = { fps: sparse ? 29.97 : 25, crop: sparse ? { x: 38, y: 38, w: 204, h: 104 } : null,
        premultiply: true, signal: new AbortController().signal };
      const codec = await draftCodec(file, kept, how);
      assert.equal(codec, kept === 12 ? 'qtrle' : 'png');
      await finishDraftPicture(file, expected, { ...how, codec });
      const children = [];
      const watch = ({ process }) => children.push(process);
      channel('child_process').subscribe(watch);
      try {
        assert.equal(await finishDraftPicture(file, out, { ...how, codec: 'auto', kept }), codec);
      } finally { channel('child_process').unsubscribe(watch); }
      assert.equal(children.filter((child) => child.spawnargs.includes('-vf')).length, kept < 12 ? 1 : kept > 30 ? 3 : 2,
        `${kept} pictures: encode only when needed`);
      assert.equal(codecOf(out), codec);
      assert.equal(clockOf(out), clockOf(file));
      assert.equal(clockOf(out), clockOf(expected));
      assert.deepEqual(frames(out), frames(expected));
      assert.deepEqual(readdirSync(dir).sort(), ['expected.mov', 'input.mov', 'out.mov']);
    }
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('a cancelled full-sample comparison leaves no candidates and does not replace the output', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'of-draft-reuse-cancel-'));
  try {
    const file = join(dir, 'input.mov'), out = join(dir, 'out.mov');
    execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=s=320x180:r=30:d=1,format=rgba', '-c:v', 'png', file]);
    writeFileSync(out, 'previous');
    const stop = new AbortController();
    const writing = finishDraftPicture(file, out, { fps: 30, crop: null, premultiply: true, signal: stop.signal, codec: 'auto', kept: 30 });
    stop.abort();
    await assert.rejects(writing, { name: 'AbortError' });
    assert.equal(readFileSync(out, 'utf8'), 'previous');
    assert.deepEqual(readdirSync(dir).sort(), ['input.mov', 'out.mov']);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('successful clip cache invalidates timestamp-preserving dependency replacements and corrupt payloads', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'of-draft-cache-'));
  try {
    const source = join(dir, 'source.mov'), dependency = join(dir, 'page.html'), out = join(dir, 'output.mov');
    const media = Buffer.alloc((1 << 20) + 1, 37);
    writeFileSync(source, media); writeFileSync(dependency, 'first');
    let cache = draftCache(dir, 'test-v1'); const key = cache.keyOf({ clip: 'a' });
    await cache.put(key, source, [dependency], { durationFrames: 30 });
    assert.deepEqual(await cache.get(key, out), { durationFrames: 30 });
    assert.deepEqual(readFileSync(out), media);
    const original = statSync(dependency); writeFileSync(dependency, 'other'); utimesSync(dependency, original.atime, original.mtime);
    cache = draftCache(dir, 'test-v1'); assert.equal(await cache.get(key, out), null);
    writeFileSync(dependency, 'first');
    media[media.length - 1] ^= 1;
    writeFileSync(source, media);
    cache = draftCache(dir, 'test-v1'); assert.equal(await cache.get(key, out), null);
    assert.equal(await draftCache(dir, 'test-v2').get(key, out), null);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('a draft\'s picture kept once a picture at 25 fps keeps its clock: each picture until the next, the last one frame long', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'of-draft-sparse-clock-'));
  try {
    const file = join(dir, 'still.mov'), out = join(dir, 'out.mov');
    execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=black@0:s=320x180:r=25:d=1,format=rgba,drawbox=x=20:y=20:w=40:h=40:color=red:t=fill:replace=1',
      '-vf', 'select=eq(n\\,0)+eq(n\\,24)', '-fps_mode', 'passthrough', '-c:v', 'png', file]);
    const before = frames(file);
    const crop = draftCrop((await draftAlpha(file, new AbortController().signal, 25)).crop, { w: 320, h: 180 });
    assert.deepEqual(crop, { x: 20, y: 20, w: 40, h: 40 });
    for (const codec of ['png', 'qtrle']) {
      await finishDraftPicture(file, out, { fps: 25, crop, premultiply: true, codec, signal: new AbortController().signal });
      assert.deepEqual(frames(out, 'format=rgba,pad=320:180:20:20:color=black@0'), before, codec);
      const probe = JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'packet=pts_time,duration_time:format=duration', '-of', 'json', out]));
      assert.equal(Number(probe.format.duration), 1);
      assert.deepEqual(probe.packets.map((p) => [Number(p.pts_time), Number(p.duration_time)]), [[0, 0.96], [0.96, 0.04]], codec);
    }
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('mixed-alpha pages split into pixel-identical PNG and lossless RGB runs, with the original frame clock', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'of-draft-split-'));
  try {
    const file = join(dir, 'page.mov');
    execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', "testsrc2=s=160x90:r=30:d=3,noise=alls=10:allf=u,format=rgba,colorchannelmixer=aa=0.5:enable=lt(t\\,0.1)", '-c:v', 'png', file]);
    const before = frames(file).map((s) => s.split(',').at(-1));
    const analysis = await draftAlpha(file, new AbortController().signal);
    const parts = await splitDraftPng(file, analysis, { fps: 30, frames: 90, signal: new AbortController().signal });
    assert.ok(parts, 'the exact RGB representation earns its size');
    assert.deepEqual(parts.map((p) => [p.from, p.to, p.opaque]), [[0, 3, false], [3, 90, true]]);
    const after = parts.flatMap((p) => frames(draftPartPath(file, p.suffix)).map((s) => s.split(',').at(-1)));
    assert.deepEqual(after, before);
    assert.equal(await draftRgbProfile('capcut'), null, 'unverified target editors retain PNG');
    assert.equal(await draftRgbProfile('jianying', 'win32'), null, 'unverified platforms retain PNG');
    assert.equal(await draftRgbProfile('jianying', 'darwin', 'x64'), null, 'unverified decoder architectures retain PNG');
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('an incorrect alpha classification cannot publish opaque RGB over translucent pixels', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'of-draft-refuse-'));
  try {
    const file = join(dir, 'page.mov');
    execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=s=160x90:r=30:d=2,format=rgba,colorchannelmixer=aa=0.5', '-c:v', 'png', file]);
    const before = readFileSync(file);
    const parts = await splitDraftPng(file, { spans: [{ from: 0, to: 3, opaque: false }, { from: 3, to: 60, opaque: true }] }, { fps: 30, frames: 60, signal: new AbortController().signal });
    assert.equal(parts, null);
    assert.deepEqual(readFileSync(file), before);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('a split cache restores every part and refuses a damaged part before copying any media', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'of-draft-parts-cache-'));
  try {
    const source = join(dir, 'source.mov'), dependency = join(dir, 'page.html'), out = join(dir, 'output.mov');
    writeFileSync(source, 'alpha'); writeFileSync(draftPartPath(source, '.part-1'), 'opaque'); writeFileSync(dependency, 'page');
    const result = { durationFrames: 90, crop: null, parts: [{ from: 0, to: 3, opaque: false, suffix: '' }, { from: 3, to: 90, opaque: true, suffix: '.part-1' }] };
    let cache = draftCache(dir, 'test-parts'); const key = cache.keyOf({ clip: 'a' });
    await cache.put(key, source, [dependency], result, source, ['', '.part-1']);
    assert.deepEqual(await cache.get(key, out), result);
    assert.equal(readFileSync(out, 'utf8'), 'alpha');
    assert.equal(readFileSync(draftPartPath(out, '.part-1'), 'utf8'), 'opaque');
    rmSync(out); rmSync(draftPartPath(out, '.part-1'));
    writeFileSync(draftPartPath(source, '.part-1'), 'broken');
    cache = draftCache(dir, 'test-parts'); assert.equal(await cache.get(key, out), null);
    assert.throws(() => statSync(out), { code: 'ENOENT' });
    assert.throws(() => statSync(draftPartPath(out, '.part-1')), { code: 'ENOENT' });
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('an edit made during export cannot label old pixels as the new source, and hash memoization observes later edits', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'of-draft-edit-race-'));
  try {
    const source = join(dir, 'source.mov'), dependency = join(dir, 'page.html'), out = join(dir, 'out.mov');
    writeFileSync(source, 'media'); writeFileSync(dependency, 'first');
    const cache = draftCache(dir, 'race-v1'), key = cache.keyOf('drawn-before-edit');
    const snapshots = new Map([[dependency, signature(dependency)]]);
    writeFileSync(dependency, 'other');
    await cache.put(key, source, [dependency], { durationFrames: 30 }, source, [''], snapshots);
    assert.equal(await cache.get(key, out), null);
    const a = cache.keyOf('a'), b = cache.keyOf('b');
    await cache.put(a, source, [dependency], { durationFrames: 30 });
    writeFileSync(dependency, 'third');
    await cache.put(b, source, [dependency], { durationFrames: 30 });
    assert.deepEqual(await draftCache(dir, 'race-v1').get(b, out), { durationFrames: 30 });
    assert.equal(await draftCache(dir, 'race-v1').get(a, out), null);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});


test('Windows draft pages keep all 256 alpha values and their frame times through RGB premultiplication', { skip: process.platform !== 'win32' }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'of-draft-alpha-ramp-'));
  try {
    const file = join(dir, 'source.mov'), raw = Buffer.alloc(3 * 256 * 4);
    for (let a = 0; a < 256; a++) {
      raw.set([0, 255, 0, a], a * 4);
      raw.set([a, 255 - a, (a * 79) % 256, a], (256 + a) * 4);
      raw.set([a, 255 - a, (a * 43) % 256, 255], (512 + a) * 4);
    }
    execFileSync('ffmpeg', ['-v', 'error', '-f', 'rawvideo', '-pix_fmt', 'rgba', '-s', '16x16', '-r', '30000/1001', '-i', '-',
      '-vf', 'setpts=2*PTS', '-fps_mode', 'passthrough', '-c:v', 'png', file], { input: raw, windowsHide: true });
    for (const codec of ['png', 'qtrle']) {
      const out = join(dir, codec + '.mov');
      await finishDraftPicture(file, out, { fps: 29.97, crop: null, premultiply: true, codec, signal: new AbortController().signal });
      assert.equal(codecOf(out), codec);
      assert.equal(clockOf(out), clockOf(file), codec);
      const pixels = execFileSync('ffmpeg', ['-v', 'error', '-i', out, '-pix_fmt', 'rgba', '-fps_mode', 'passthrough', '-f', 'rawvideo', '-'], { windowsHide: true });
      assert.equal(pixels.length, raw.length);
      for (let i = 0; i < raw.length; i += 4) {
        const a = raw[i + 3];
        assert.equal(pixels[i + 3], a, `${codec}: alpha ${a}`);
        for (let c = 0; c < 3; c++) {
          const expected = Math.round(raw[i + c] * a / 255);
          assert.ok(Math.abs(pixels[i + c] - expected) <= (a === 0 || a === 255 ? 0 : 1), `${codec}: channel ${c} at alpha ${a}`);
        }
      }
    }
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('a draft\'s transparent picture is written premultiplied: a half-clear shadow\'s color times its alpha, opaque and clear pixels as they were, every frame kept, in either codec', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'of-draft-premultiply-'));
  try {
    const file = join(dir, 'shadow.mov'), out = join(dir, 'out.mov');
    /* a straight-alpha red shadow at alpha 0x3a (as the browser gives a soft shadow), an opaque blue card, clear around */
    execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=black@0:s=64x32:r=30:d=1,format=rgba,drawbox=x=0:y=0:w=32:h=32:color=0xd739303a:t=fill:replace=1,drawbox=x=40:y=8:w=16:h=16:color=0x2f6bdfff:t=fill:replace=1', '-c:v', 'png', file]);
    for (const codec of ['png', 'qtrle']) {
      await finishDraftPicture(file, out, { fps: 30, crop: null, premultiply: true, codec, signal: new AbortController().signal });
      assert.equal(codecOf(out), codec);
      const pixel = (x, y) => [...execFileSync('ffmpeg', ['-v', 'error', '-ss', '0.5', '-i', out, '-frames:v', '1', '-vf', `crop=1:1:${x}:${y},format=rgba`, '-f', 'rawvideo', '-'])];
      /* 0xd7 × 0x3a / 255 = 48.9: what 剪映 adds onto what is under it, so the shadow darkens it as it does in Studio */
      assert.deepEqual(pixel(10, 10), [49, 13, 11, 0x3a], codec);
      assert.deepEqual(pixel(48, 16), [0x2f, 0x6b, 0xdf, 255], `${codec}: an opaque pixel keeps its color exactly`);
      assert.deepEqual(pixel(60, 2), [0, 0, 0, 0], codec);
      assert.equal(clockOf(out), clockOf(file), codec);
    }
    assert.deepEqual(readdirSync(dir).sort(), ['out.mov', 'shadow.mov'], 'no file of its own left');
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('Mac draft pictures retain all 256 alpha levels while premultiplying the colors', { skip: process.platform !== 'darwin' }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'of-draft-alpha-ramp-'));
  try {
    const input = join(dir, 'ramp.mov'), out = join(dir, 'picture.mov');
    const pixels = Buffer.alloc(256 * 2 * 4);
    for (let a = 0; a < 256; a++) {
      pixels.set([255, 0, 67, a], a * 4);
      pixels.set([42, 177, 128, a], (256 + a) * 4);
    }
    execFileSync('ffmpeg', ['-v', 'error', '-f', 'rawvideo', '-pix_fmt', 'rgba', '-s', '256x2', '-r', '30', '-i', '-', '-c:v', 'png', input], { input: pixels });
    for (const codec of ['png', 'qtrle']) {
      await finishDraftPicture(input, out, { fps: 30, crop: null, premultiply: true, codec, signal: new AbortController().signal });
      const frame = execFileSync('ffmpeg', ['-v', 'error', '-i', out, '-pix_fmt', 'rgba', '-f', 'rawvideo', '-']);
      assert.equal(frame.length, pixels.length);
      for (let i = 0; i < frame.length; i += 4) {
        const alpha = pixels[i + 3];
        assert.equal(frame[i + 3], alpha, `${codec}: alpha ${alpha}`);
        for (let k = 0; k < 3; k++) assert.ok(Math.abs(frame[i + k] - Math.round(pixels[i + k] * alpha / 255)) <= 1);
      }
    }
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
