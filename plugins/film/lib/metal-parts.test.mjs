import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { holdsQuality } from 'openfilm/kernel/encoders';
import { metalExecutable, readable } from 'openfilm/kernel/macos-metal';
import { metalParams } from './metal.mjs';
import { filmHtml } from './film-doc.mjs';
import { nativeTogether, render } from './render.mjs';

const GB = 2 ** 30;
const mac = process.platform === 'darwin' && process.arch === 'arm64'
  && spawnSync('ffmpeg', ['-version']).status === 0 && spawnSync('xcrun', ['-f', 'swiftc']).status === 0;
const native = { skip: !mac && 'the Mac compositor', timeout: 150_000 };
const bt709 = ['-pix_fmt', 'yuv420p', '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709'];
const ffmpeg = args => execFileSync('ffmpeg', ['-v', 'error', ...args], { maxBuffer: 2 ** 28 });
const scratch = (t, name) => {
  const dir = mkdtempSync(join(tmpdir(), name));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
};

test('as many native parts at once as the picture and the free memory allow', () => {
  const hd = { w: 1080, h: 1920 }, uhd = { w: 3840, h: 2160 };
  assert.equal(nativeTogether(hd, 18, { available: 9 * GB }), 3);
  assert.equal(nativeTogether(hd, 2, { available: 9 * GB }), 2, 'never more than there are');
  assert.equal(nativeTogether(hd, 18, { available: 3 * GB }), 2, 'a small Mac');
  assert.equal(nativeTogether(hd, 18, { available: GB }), 1, 'memory short: one after another, never none');
  assert.equal(nativeTogether(uhd, 18, { available: 32 * GB }), 2);
  assert.equal(nativeTogether(uhd, 18, { available: 3.5 * GB }), 1);
});

test('automatic Metal reads preroll across a lossless trim and only the strict job demands VideoToolbox', native, async t => {
  const dir = scratch(t, 'of-metal-preroll-'), source = join(dir, 'source.mp4'), trim = join(dir, 'trim.mp4');
  ffmpeg(['-f', 'lavfi', '-i', 'testsrc2=s=320x180:r=25:d=2', '-c:v', 'libx264', '-g', '50', '-bf', '3',
    '-sc_threshold', '0', ...bt709, source]);
  // The first visible frame is ten frames after the first (and only) sync sample.
  ffmpeg(['-ss', '0.4', '-i', source, '-c', 'copy', trim]);
  assert.deepEqual([...await readable([source, trim])], [source, trim]);
  const exe = await metalExecutable();
  const params = metalParams({ box: [0, 0, 320, 180], position: [0.5, 0.5], scale: 1, opacity: 1,
    blend: 'normal', filter: 'none', clip: 'none', mask: 'none' });
  const draw = (file, start, requireHardwareDecoder) => {
    const times = Array.from({ length: 8 }, (_, i) => start + i * 40000);
    const input = JSON.stringify({ width: 320, height: 180, requireHardwareDecoder,
      movies: [{ file, times }], frames: times.map(() => [{ movie: 0, params, matrix: 709 }]) });
    const result = spawnSync(exe, [], { input, maxBuffer: 2 ** 23, env: { ...process.env, OPENFILM_VT_AUDIT: '1' } });
    assert.equal(result.status, 0, String(result.stderr));
    assert.equal(result.stdout.length, 320 * 180 * 4 * times.length);
    assert.equal(String(result.stderr).includes('UsingHardwareAcceleratedVideoDecoder=true'), !!requireHardwareDecoder);
    return result.stdout;
  };
  const original = draw(source, 400000);
  assert.ok(draw(trim, 0).equals(original), 'the cut starts on the same eight pictures');
  const strict = await readable([source, trim], undefined, true);
  assert.ok(!strict.has(trim), 'the hardware reader cannot start before the edit');
  if (strict.has(source)) draw(source, 400000, true);
});

test('footage a phone turned a quarter, a half or three is composed natively, as the browser shows it', native, async t => {
  if (!await holdsQuality('h264_videotoolbox')) return t.skip('no hardware H.264 quality mode');
  const dir = scratch(t, 'of-metal-turned-');
  // Four colors and a white corner: no turn and no mirror image of it is another.
  ffmpeg(['-f', 'lavfi', '-i', 'color=red:s=160x96:r=8:d=1', '-vf',
    'drawbox=80:0:80:48:green:fill,drawbox=0:48:80:48:blue:fill,drawbox=80:48:80:48:yellow:fill,drawbox=0:0:24:16:white:fill,'
      + 'scale=out_color_matrix=bt709:out_range=tv,setparams=colorspace=bt709:color_primaries=bt709:color_trc=bt709',
    '-c:v', 'libx264', '-crf', '4', ...bt709, join(dir, 'flat.mp4')]);
  const turned = (name, ...how) => ffmpeg([...how, '-i', join(dir, 'flat.mp4'), '-c', 'copy', join(dir, name + '.mp4')]);
  turned('right', '-display_rotation', '-90');
  turned('left', '-display_rotation', '90');
  turned('over', '-display_rotation', '180');
  turned('mirror', '-display_hflip');
  const draw = async (name, clips, how = {}) => {
    const timeline = filmHtml({ stage: { w: 180, h: 200 }, tracks: clips });
    writeFileSync(join(dir, 'film.html'), timeline);
    const out = join(dir, name + '.mp4');
    const { drawing } = await render([dir], { timeline, out, fps: 8, workers: 1, silent: true, verifyDolbyPicture: { burn: false }, onProgress() {}, ...how });
    return { drawing, pixels: ffmpeg(['-i', out, '-vf', 'scale=45:50:flags=area', '-pix_fmt', 'rgb24', '-f', 'rawvideo', '-']) };
  };
  const browser = { metal: false, compose: false, straight: false };
  const same = (a, b, what) => {
    assert.equal(a.length, b.length, what);
    const size = 45 * 50 * 3;
    for (let f = 0; f < a.length / size; f++) {
      let sum = 0;
      for (let i = f * size; i < (f + 1) * size; i++) sum += Math.abs(a[i] - b[i]);
      assert.ok(sum / size < 3, `${what}: frame ${f} is ${(sum / size).toFixed(1)} levels off`);
    }
  };
  // Filling the stage, whole with bars, cropped in a box, and one above another.
  const turns = ['right', 'left', 'over'];
  const film = [
    { clips: [{ id: 'inset', src: 'left.mp4', at: 0.5, time: [0, 1], box: { x: 100, y: 110, w: 60, h: 70 }, style: 'object-fit: cover; object-position: 20% 80%' }] },
    { clips: turns.flatMap((name, i) => ['cover', 'contain', 'fill'].map((fit, j) => ({ id: name + fit, src: name + '.mp4', at: (3 * i + j) / 2, time: [0, 0.5], style: 'object-fit: ' + fit }))) },
  ];
  const [composed, drawn] = [await draw('native', film), await draw('browser', film, browser)];
  assert.equal(composed.drawing.metalFrames, 36);
  assert.equal(composed.drawing.metalFallbacks, 0);
  assert.equal(drawn.drawing?.metalFrames, undefined);
  same(composed.pixels, drawn.pixels, 'turned');

  // A mirrored track is no quarter turn: whatever draws it, it is not the compositor.
  const mirrored = [{ clips: [{ id: 'mirror', src: 'mirror.mp4', time: [0, 1], style: 'object-fit: contain' }] }];
  const [kept, reference] = [await draw('mirrored', mirrored), await draw('mirrored-browser', mirrored, browser)];
  assert.equal(kept.drawing?.metalFrames, undefined);
  same(kept.pixels, reference.pixels, 'mirrored');
});

/* eleven boxes lit or not write each frame's number in it, read back from a movie of it */
const counted = (file, seconds, fps) => ffmpeg(['-f', 'lavfi', '-i', `color=black:s=176x96:r=${fps}:d=${seconds}`, '-vf',
  "geq=lum='if(bitand(floor(N/pow(2,floor(X/16))),1),235,16)':cb=128:cr=128,setparams=colorspace=bt709:color_primaries=bt709:color_trc=bt709:range=tv",
  '-c:v', 'libx264', ...bt709, file]);
const numbers = file => {
  const lit = ffmpeg(['-i', file, '-an', '-vf', 'scale=11:1:flags=area,format=gray', '-f', 'rawvideo', '-']);
  return Array.from({ length: lit.length / 11 }, (_, f) => lit.subarray(f * 11, f * 11 + 11).reduce((n, v, i) => n + (v > 127 ? 2 ** i : 0), 0));
};

test('native parts are composed side by side while memory lasts, joined in order, one that fails taken by FFmpeg', native, async t => {
  if (!await holdsQuality('h264_videotoolbox')) return t.skip('no hardware H.264 quality mode');
  const dir = scratch(t, 'of-metal-parts-');
  // Eight parts, and long enough for the direct encoder: a shorter film does not win back its check.
  const fps = 8, seconds = 80, total = fps * seconds;
  counted(join(dir, 'shot.mp4'), seconds, fps);
  const timeline = filmHtml({ stage: { w: 176, h: 96 }, tracks: [{ clips: [{ id: 'shot', src: 'shot.mp4', time: [0, seconds] }] }] });
  writeFileSync(join(dir, 'film.html'), timeline);
  const run = async (name, available, how = {}) => {
    let open = 0, most = 0;
    const result = await render([dir], { timeline, fps, silent: true, out: join(dir, name + '.mp4'), verifyDolbyPicture: { burn: false },
      machine: () => ({ cores: 4, efficiencyCores: 4, available, physical: available }), onProgress() {},
      onChunkRoute(e) {
        if (!e) return;
        assert.equal(e.reason, 'metal');
        open += e.state === 'started' ? 1 : -1;
        most = Math.max(most, open);
      }, ...how });
    assert.equal(open, 0);
    assert.equal(result.drawing.metalFrames, total);
    assert.equal(result.drawing.metalFallbacks, 0);
    assert.equal(result.workerLimitUsed, 1, 'one browser, however many parts');
    assert.deepEqual(numbers(result.out), Array.from({ length: total }, (_, i) => i));
    return most;
  };
  assert.equal(await run('three', 12 * GB), 3);
  assert.equal(await run('one', 2.2 * GB), 1, 'little memory: one after another');
  assert.equal(await run('after-memory-ran-out', 12 * GB, { startWith: 1 }), 1);

  // The direct encoder checks itself once, then refuses the second of the eight parts: FFmpeg writes that one, and
  // the parts of both still join into one movie.
  const runtime = join(dir, 'Contents', 'Resources', 'runtime'), helper = join(runtime, 'openfilm-metal');
  mkdirSync(runtime, { recursive: true });
  writeFileSync(helper, `#!/bin/sh\nif [ "$1" = --metal-vt-3 ]; then\n  for n in 1 2 3 4 5 6 7 8 9 10; do mkdir "$0.$n" 2>/dev/null && break; done\n`
    + `  [ "$n" = 3 ] && exit 1\nfi\nexec '${await metalExecutable()}' "$@"\n`);
  chmodSync(helper, 0o755);
  const install = process.env.OPENFILM_INSTALL_DIR;
  try {
    process.env.OPENFILM_INSTALL_DIR = dir;
    assert.equal(await run('one-by-ffmpeg', 12 * GB), 3);
    assert.ok(existsSync(helper + '.9') && !existsSync(helper + '.10'), 'one check and eight parts');
    const short = await render([dir, '0-20'], { timeline, fps, silent: true, out: join(dir, 'short.mp4'), verifyDolbyPicture: { burn: false }, onProgress() {} });
    assert.equal(short.drawing.metalFrames, 20 * fps);
    assert.ok(!existsSync(helper + '.10'), 'nor is it checked for a short film');
  } finally {
    if (install == null) delete process.env.OPENFILM_INSTALL_DIR;
    else process.env.OPENFILM_INSTALL_DIR = install;
  }
});

test('a native movie past its size ceiling is encoded once more as its parts are joined, every frame in place', native, async t => {
  if (!await holdsQuality('h264_videotoolbox')) return t.skip('no hardware H.264 quality mode');
  const dir = scratch(t, 'of-metal-ceiling-');
  // Eleven seconds, two parts, of a noise no encoder holds small, with the frames' numbers over it.
  ffmpeg(['-f', 'lavfi', '-i', 'color=gray:s=704x384:r=30:d=11', '-vf',
    "noise=alls=90:allf=t,drawbox=0:0:704:96:black:fill,geq=lum='if(lt(Y,96),if(bitand(floor(N/pow(2,floor(X/64))),1),235,16),lum(X,Y))':cb=128:cr=128,"
      + 'setparams=colorspace=bt709:color_primaries=bt709:color_trc=bt709:range=tv',
    '-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '12', ...bt709, join(dir, 'noise.mp4')]);
  const timeline = filmHtml({ stage: { w: 704, h: 384 }, tracks: [{ clips: [{ id: 'noise', src: 'noise.mp4', time: [0, 11] }] }] });
  writeFileSync(join(dir, 'film.html'), timeline);
  const { out, drawing } = await render([dir], { timeline, fps: 30, silent: true, out: join(dir, 'capped.mp4'), verifyDolbyPicture: { burn: false }, onProgress() {} });
  assert.equal(drawing.metalFrames, 330);
  assert.equal(drawing.videoToolboxRateFrames, 330, 'encoded again');
  const lit = ffmpeg(['-i', out, '-an', '-vf', 'crop=704:64:0:16,scale=11:1:flags=area,format=gray', '-f', 'rawvideo', '-']);
  const seen = Array.from({ length: lit.length / 11 }, (_, f) => lit.subarray(f * 11, f * 11 + 11).reduce((n, v, i) => n + (v > 127 ? 2 ** i : 0), 0));
  assert.deepEqual(seen, Array.from({ length: 330 }, (_, i) => i));
});
