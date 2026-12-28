import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { appleSoftwareHevc10, chipDelivery, hardwareDecoding, holdsQuality } from 'openfilm/kernel/encoders';
import { filmHtml } from './film-doc.mjs';
import { hardwareVideoToolbox, render } from './render.mjs';
import { chunkFolder } from './render-resume.mjs';

const GB = 2 ** 30;
const ffmpeg = { skip: (() => { try { execFileSync('ffmpeg', ['-version'], { stdio: 'ignore' }); return false; } catch { return 'no ffmpeg'; } })(), timeout: 300_000 };
/* a page that writes each frame's number in it, as eleven boxes lit or not, and the numbers read back from a movie of it */
const counting = (seconds, fps = 30) => `<!doctype html><body style="margin:0;background:#000"><script>
  const boxes = Array.from({ length: 11 }, (_, i) => Object.assign(document.body.appendChild(document.createElement('i')), { style: \`position:absolute;top:0;left:\${i * 16}px;width:16px;height:90px\` }));
  window.film = { duration: ${seconds}, width: 176, height: 90, async frame(t) {
    const n = Math.round(t * ${fps});
    boxes.forEach((box, i) => { box.style.background = (n >> i) & 1 ? '#fff' : '#000'; });
    await new Promise((r) => setTimeout(r, 4));
  } };</script>`;
const numbers = (file) => {
  const lit = execFileSync('ffmpeg', ['-v', 'error', '-i', file, '-an', '-vf', 'scale=11:1:flags=area,format=gray', '-f', 'rawvideo', '-'], { maxBuffer: 2 ** 26 });
  return Array.from({ length: lit.length / 11 }, (_, f) => lit.subarray(f * 11, f * 11 + 11).reduce((n, v, i) => n + (v > 127 ? 2 ** i : 0), 0));
};

test('Studio hardware formats use the chip budget without counting Apple software HEVC or alpha sessions', () => {
  for (const codec of ['h264', 'hevc']) {
    const chip = chipDelivery(codec + '_videotoolbox', 2e6, { quality: 'high' });
    assert.equal(hardwareVideoToolbox(chip.video), true);
    assert.equal(hardwareVideoToolbox(chip.ceiling.video), true);
    for (const arg of ['-allow_sw', '-require_sw', '-alpha_quality']) assert.equal(hardwareVideoToolbox([...chip.video, arg, '1']), false);
  }
  assert.equal(hardwareVideoToolbox(appleSoftwareHevc10), false);
  assert.equal(hardwareVideoToolbox(['-c:v', 'libx264']), false);
});

test('Mac bitrate re-encoding passes VideoToolbox surfaces directly and keeps every frame across joins', {
  ...ffmpeg, skip: ffmpeg.skip || process.platform !== 'darwin' || process.arch !== 'arm64',
}, async t => {
  if ((await hardwareDecoding())[1] !== 'videotoolbox') return t.skip('no verified hardware decoder');
  const dir = mkdtempSync(join(tmpdir(), 'of-vt-rate-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const fps = 12;
  writeFileSync(join(dir, 'count.html'), counting(2, fps));
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'sine=duration=2', join(dir, 'tone.wav')]);
  const timeline = filmHtml({ stage: { w: 176, h: 90 }, tracks: [
    { clips: [{ src: 'count.html', time: [0, 2] }] }, { clips: [{ src: 'tone.wav', time: [0, 2] }] },
  ] });
  writeFileSync(join(dir, 'film.html'), timeline);
  const expected = Array.from({ length: 24 }, (_, i) => i);
  const run = (name, format) => render([dir], { timeline, format, fps, workers: 1, out: join(dir, name + '.mp4'), onProgress() {} });
  for (const codec of ['h264', 'hevc']) {
    const encoder = codec + '_videotoolbox';
    if (!await holdsQuality(encoder)) continue;
    const format = chipDelivery(encoder, 2e6, { quality: 'high', gop: fps * 2 },
      ['-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', '-color_range', 'tv']);
    format.ceiling.bits = 1;
    if (codec === 'hevc') format.tag = ['-tag:v', 'hvc1'];
    const result = await run(codec, format);
    assert.equal(result.drawing.videoToolboxRateFrames, 24);
    assert.deepEqual(numbers(result.out), expected);
    const info = execFileSync('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries',
      'stream=codec_name,pix_fmt,color_range,color_space,color_transfer,color_primaries', '-of', 'json', result.out]);
    assert.deepEqual(JSON.parse(info).streams[0], { codec_name: codec, pix_fmt: 'yuv420p', color_range: 'tv',
      color_space: 'bt709', color_transfer: 'bt709', color_primaries: 'bt709' });
    const audio = execFileSync('ffprobe', ['-v', 'error', '-select_streams', 'a:0', '-show_entries', 'stream=duration',
      '-of', 'csv=p=0', result.out], { encoding: 'utf8' });
    assert.ok(Math.abs(Number(audio) - 2) < .05);
    if (codec === 'h264') {
      // A software-only filter cannot consume the hardware surface. The regular pass must run.
      format.ceiling.video.push('-vf', 'negate');
      const fallback = await run('filtered', format);
      assert.equal(fallback.drawing.videoToolboxRateFrames, undefined);
      assert.deepEqual(numbers(fallback.out), expected.map(n => 2047 - n));
    }
  }
});

test('a Mac holds a densely cut part to a few threads only while its memory is short, the same picture either way', {
  ...ffmpeg, skip: ffmpeg.skip || process.platform !== 'darwin' || process.arch !== 'arm64',
}, async t => {
  const dir = mkdtempSync(join(tmpdir(), 'of-render-roomy-')), bin = join(dir, 'bin'), path = process.env.PATH;
  t.after(() => { process.env.PATH = path; rmSync(dir, { recursive: true, force: true }); });
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=s=320x180:r=8:d=8', '-vf',
    'scale=out_color_matrix=bt709:out_range=tv,setparams=colorspace=bt709:color_primaries=bt709:color_trc=bt709', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', join(dir, 'shot.mp4')]);
  /* eight cuts in four seconds, one ffmpeg reading each */
  const timeline = filmHtml({ stage: { w: 320, h: 180 }, tracks: [{ clips: Array.from({ length: 8 }, (_, i) => (
    { id: 'cut' + i, src: 'shot.mp4', at: i / 2, time: [7 - i, 7.5 - i], style: 'object-fit: cover' })) }] });
  writeFileSync(join(dir, 'film.html'), timeline);
  mkdirSync(bin);
  writeFileSync(join(bin, 'ffmpeg'), '#!/bin/sh\nprintf "%s\\n" "$*" >> "$0.log"\nPATH=${PATH#*:} exec ffmpeg "$@"\n', { mode: 0o755 });
  process.env.PATH = bin + ':' + path;
  const run = async (name, available) => {
    rmSync(join(bin, 'ffmpeg.log'), { force: true });
    const out = join(dir, name + '.mp4');
    const result = await render([dir], { timeline, fps: 8, out, metal: false, hardware: false, silent: true, machine: () => ({ cores: 4, available, physical: available }), onProgress() {} });
    assert.equal(result.composed, 32);
    const parts = readFileSync(join(bin, 'ffmpeg.log'), 'utf8').split('\n').filter(line => line.split(' -i ').length > 6);
    assert.ok(parts.length > 0);
    return { limited: parts.map(line => line.includes('-filter_complex_threads')), pixels: execFileSync('ffmpeg', ['-v', 'error', '-i', out, '-f', 'rawvideo', '-pix_fmt', 'yuv420p', '-'], { maxBuffer: 2 ** 26 }) };
  };
  const free = await run('free', 12 * GB), held = await run('held', 2 * GB);
  assert.ok(free.limited.every(limited => !limited) && held.limited.every(limited => limited));
  assert.equal(free.pixels.length, 32 * 320 * 180 * 1.5);
  assert.ok(free.pixels.equals(held.pixels));
});

test('Auto draws with fewer browsers while memory is short and with more once it is back, every frame there once', ffmpeg, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'of-render-memory-'));
  try {
    writeFileSync(join(dir, 'index.html'), counting(60));
    let available = 32 * GB;
    const machine = () => ({ cores: 8, efficiencyCores: 0, physical: available, available });
    /** @type {number[]} */
    const browsers = [];
    const { out, workerLimitUsed } = await render([dir], { out: join(dir, 'followed.mp4'), hardware: false, growAfterMs: 300, machine,
      onWorkerLimit: (n) => {
        browsers.push(n);
        /* other apps have taken the memory (below): they let go of it once one browser is left */
        if (n === 1) available = 32 * GB;
      },
      onProgress: (done) => { if (done >= 60 && !browsers.includes(1)) available = GB / 2; } });
    assert.deepEqual(browsers, [4, 3, 2, 1, 2, 3], 'down to one, never none, then up past half of what the processor takes');
    assert.equal(workerLimitUsed, 4);
    assert.deepEqual(numbers(out), Array.from({ length: 1800 }, (_, f) => f));

    available = GB / 2;
    /** @type {number[]} */
    const told = [];
    await render([dir, '0-9'], { out: join(dir, 'asked.mp4'), hardware: false, workers: 2, growAfterMs: 10, machine, onWorkerLimit: (n) => told.push(n), onProgress() {} });
    assert.deepEqual(told, [2], 'as many as asked for, whatever the memory');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('a mixed Metal export releases and restores a browser without losing a frame or skipping the native shot', {
  ...ffmpeg, skip: ffmpeg.skip || process.platform !== 'darwin' || process.arch !== 'arm64'
    || spawnSync('xcrun', ['-f', 'swiftc']).status !== 0,
}, async t => {
  if (!await holdsQuality('h264_videotoolbox')) return t.skip('no hardware H.264 quality mode');
  const dir = mkdtempSync(join(tmpdir(), 'of-metal-memory-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const fps = 4, seconds = 60;
  writeFileSync(join(dir, 'count.html'), counting(seconds, fps));
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=white:s=176x90:r=4:d=1',
    '-vf', 'setparams=colorspace=bt709:color_primaries=bt709:color_trc=bt709', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', join(dir, 'end.mp4')]);
  const timeline = filmHtml({ stage: { w: 176, h: 90 }, tracks: [{ clips: [
    { src: 'count.html', time: [0, seconds] }, { src: 'end.mp4', at: seconds, time: [0, 1] },
  ] }] });
  writeFileSync(join(dir, 'film.html'), timeline);
  const limits = [];
  let available = 12 * GB;
  const result = await render([dir], {
    timeline, fps, verifyDolbyPicture: { burn: false }, out: join(dir, 'mixed.mp4'), growAfterMs: 200,
    machine: () => ({ cores: 3, available, physical: available }),
    onProgress(done) { if (done >= 15 && !limits.includes(1)) available = GB / 2; },
    onWorkerLimit(n) { limits.push(n); if (n === 1) available = 12 * GB; },
  });
  assert.deepEqual(limits, [2, 1, 2]);
  assert.equal(result.drawing.metalFrames, fps);
  assert.equal(result.drawing.metalFallbacks, 0);
  assert.equal(result.drawing.browserFrames, seconds * fps);
  assert.deepEqual(numbers(result.out), [...Array.from({ length: seconds * fps }, (_, i) => i), ...Array(fps).fill(2047)]);
});

test('a render that failed goes on with fewer browsers from every chunk it finished, and says how far it got', ffmpeg, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'of-render-goes-on-'));
  const machine = () => ({ cores: 8, efficiencyCores: 0, physical: 32 * GB, available: 32 * GB });
  /* footage under a title that changes ten times a second: drawn when several browsers share it, composed when one would
     draw it alone, the film cut otherwise */
  try {
    execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=s=320x180:r=30:d=8', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', join(dir, 'shot.mp4')]);
    writeFileSync(join(dir, 'title.html'), `<!doctype html><body style="margin:0;background:transparent;color:#fff"><p id="n"></p><script>window.film = { duration: 8, width: 320, height: 180,
      frame(t) { document.getElementById('n').textContent = Math.floor(t * 10 + 1e-6); } };</script>`);
    const timeline = filmHtml({ stage: { w: 320, h: 180 }, tracks: [
      { clips: [{ id: 'title', src: 'title.html', at: 0, time: [0, 8] }] }, { clips: [{ id: 'shot', src: 'shot.mp4', time: [0, 8], volume: 0 }] },
    ] });
    writeFileSync(join(dir, 'film.html'), timeline);
    const out = join(dir, 'film.mp4');
    const folder = chunkFolder(join(dir, '.openfilm', 'cache', 'render'), out);
    const opts = { out, hardware: false, metal: false, machine, timeline };
    let kept = 0;
    const onKept = (n, where) => { assert.ok(n >= kept && where === folder); kept = n; };
    await assert.rejects(render([dir], { ...opts, onKept, onProgress() { if (kept >= 90) throw new Error('the browser drawing the page closed'); } }), /browser drawing the page closed/);
    assert.ok(kept >= 90 && kept < 240, `${kept} frames kept`);

    const before = kept;
    const told = [];
    const rest = await render([dir], { ...opts, startWith: 1, onKept, onWorkerLimit: (n) => told.push(n), onProgress(done) { told.push(done); } });
    assert.equal(told[0], 1, 'half the browsers');
    assert.ok(told[1] >= before && told[1] % 30 === 0, `goes on from frame ${told[1]}, ${before} kept`);
    assert.equal(kept, 240);
    assert.ok(rest.lines.some((l) => l.includes(`${before / 30} of 8 chunks were drawn by a render that stopped`)), rest.lines.join('\n'));
    assert.equal(existsSync(folder), false);

    const alone = await render([dir], { ...opts, out: join(dir, 'alone.mp4'), startWith: 1, onProgress() {} });
    if (process.platform === 'darwin') assert.equal(alone.composed, 240, 'the film one browser would have composed');
    assert.equal(Number(execFileSync('ffprobe', ['-v', 'error', '-count_frames', '-show_entries', 'stream=nb_read_frames', '-of', 'csv=p=0', rest.out], { encoding: 'utf8' })), 240);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
