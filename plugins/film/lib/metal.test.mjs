import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { holdsQuality } from 'openfilm/kernel/encoders';
import { filmHtml } from './film-doc.mjs';
import { layerCoverage, metalParams, metalPlan } from './metal.mjs';
import { AS_DRAWN, render } from './render.mjs';
import { draftAlpha } from '../server/draft-media.mjs';

const shot = { id: 'base', src: 'a.mp4', time: 1, box: [0, 0, 1080, 1920], position: [0.5, 0.5],
  scale: 1, opacity: 1, blend: 'normal', clip: 'none', filter: 'none', mask: 'none' };

test('Metal keeps CSS operations in order and encloses fractional inset edges in the raster', () => {
  const p = metalParams({ ...shot, clip: 'inset(38% 14%)', filter: 'brightness(0.8) contrast(1.3) hue-rotate(-10deg)' });
  assert.equal(p.length, 56);
  assert.deepEqual(p.slice(12, 16), [151, 729, 929, 1191]);
  assert.deepEqual(metalParams({ ...shot, clip: 'inset(38% 14%)' }, 0.5).slice(12, 16), [75, 364, 465, 596]);
  assert.deepEqual(p.slice(32, 40), [2, 0.8, 0, 0, 1, 1.3, 0, 0]);
  assert.equal(p[40], 5);
  assert.deepEqual(metalParams({ ...shot, clip: 'inset(calc(0% + 766px) calc(0% + 346px))' }).slice(12, 16),
    [346, 766, 734, 1154]);
  const radial = metalParams({ ...shot, blend: 'screen', opacity: 0.6,
    mask: 'radial-gradient(76% 62% at 50% 48%, rgb(0, 0, 0) 48%, rgba(0, 0, 0, 0) 100%)' });
  assert.deepEqual(radial.slice(9, 11), [0.6, 1]);
  assert.deepEqual(radial.slice(28, 30), [0.48, 1]);
  assert.equal(metalParams({ ...shot, clip: 'circle(216px at 58% 56%)' })[30], 2);
  assert.equal(metalParams({ ...shot, clip: 'polygon(0% 58%, 65% 43%, 56% 79%, 0% 94%)' })[30], 3);
  for (const unsupported of [{ blend: 'multiply' }, { mask: 'linear-gradient(black, transparent)' },
    { filter: 'blur(2px)' }, { filter: 'url("#look")' }, { clip: 'inset(10px round 2px)' },
    { clip: 'polygon(0% 0%, 100% 0%, 0% 100%, 100% 100%)' }, { clip: 'circle(25%)' }]) {
    assert.throws(() => metalParams({ ...shot, ...unsupported }));
  }
});

test('Metal shares only contiguous forward reads and checks the source against the frozen edit', () => {
  const root = tmpdir(), file = join(root, 'a.mp4');
  const plan = layers => metalPlan(layers, root, 'film.html', new Set([file]), 25);
  const stamp = time => ({ ...shot, time });
  const result = plan([[shot], [stamp(40001), stamp(500001)], [stamp(540001), stamp(1)], [], [stamp(40001)]]);
  assert.deepEqual(result.movies.map(m => m.times), [[1, 40001], [500001, 540001], [1], [40001]]);
  assert.deepEqual(result.frames.map(frame => frame.map(l => l.movie)), [[0], [0, 1], [1, 2], [], [3]]);
  assert.throws(() => plan([[{ ...shot, src: 'another.mov' }]]));
  assert.throws(() => plan([[shot, shot, shot, shot]]));
  for (const fps of [30, 60, 30000 / 1001]) {
    const frames = Array.from({ length: 240 }, (_, i) => [stamp(Math.floor(i * 2e6 / fps))]);
    assert.equal(metalPlan(frames, root, 'film.html', new Set([file]), fps).movies.length, 1);
  }
});

test('alpha scans cover every window in timeline order or fall back to a full scan', () => {
  const chunks = [{ a: 30, b: 33 }, { a: 33, b: 35 }];
  const covered = new Map([[chunks[1], { frames: 2, spans: [{ from: 0, to: 2, opaque: false }], crop: { x: 12, y: 0, w: 12, h: 6 } }]]);
  assert.equal(layerCoverage(chunks, covered), null);
  covered.set(chunks[0], { frames: 3, spans: [{ from: 0, to: 3, opaque: false }], crop: { x: 0, y: 1, w: 20, h: 11 } });
  assert.deepEqual(layerCoverage(chunks, covered), {
    frames: 5, spans: [{ from: 0, to: 5, opaque: false }], crop: { x: 0, y: 0, w: 24, h: 12 },
  });
  covered.get(chunks[0]).frames--;
  assert.equal(layerCoverage(chunks, covered), null);
});

const mac = process.platform === 'darwin' && process.arch === 'arm64'
  && spawnSync('ffmpeg', ['-version']).status === 0 && spawnSync('xcrun', ['-f', 'swiftc']).status === 0;

test('a CSS title holds across Metal workers while the original video keeps playing',
  { skip: !mac, timeout: 90_000 }, async t => {
    if (!await holdsQuality('h264_videotoolbox')) return t.skip('no hardware H.264 quality mode');
    const dir = mkdtempSync(join(tmpdir(), 'of-metal-title-'));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=black:s=320x180:r=16:d=1.5',
      '-f', 'lavfi', '-i', 'color=blue:s=320x180:r=16:d=1.5', '-filter_complex',
      '[0:v][1:v]concat=n=2:v=1:a=0,setparams=colorspace=bt709:color_primaries=bt709:color_trc=bt709',
      '-c:v', 'libx264', '-pix_fmt', 'yuv420p', join(dir, 'shot.mp4')]);
    writeFileSync(join(dir, 'title.html'), '<!doctype html><style>body{margin:0}div{background:white;width:112px;height:48px;'
      + 'animation:enter .5s linear both}@keyframes enter{from{opacity:0;transform:translateX(-32px)}'
      + 'to{opacity:1;transform:translateX(0px)}}</style><div></div>'
      + '<script>window.film={width:320,height:180,duration:3,frame(t){}}</script>');
    const timeline = filmHtml({ stage: { w: 320, h: 180 }, tracks: [
      { clips: [{ id: 'title', src: 'title.html', time: [0, 3] }] },
      { clips: [{ id: 'base', src: 'shot.mp4', time: [0, 3] }] },
    ] });
    writeFileSync(join(dir, 'film.html'), timeline);
    const out = join(dir, 'movie.mp4');
    const result = await render([dir], { timeline, out, fps: 16, workers: 2, silent: true,
      verifyDolbyPicture: { burn: false }, onProgress() {} });
    assert.equal(result.composed, 48);
    assert.equal(result.workerLimitUsed, 2);
    // Eight moving pictures, then at most one held picture per one-second window.
    assert.ok(result.drawing.overlayCaptures <= 11, JSON.stringify(result.drawing));
    assert.ok(result.drawing.overlayCaptureMs >= 0);
    const pixels = execFileSync('ffmpeg', ['-v', 'error', '-i', out, '-vf', 'scale=40:22',
      '-pix_fmt', 'rgb24', '-f', 'rawvideo', '-']);
    assert.equal(pixels.length, 48 * 40 * 22 * 3);
    for (let f = 0; f < 48; f++) {
      const base = 3 * (40 * 22 * f + 40 * 2);
      assert.ok(Math.abs(pixels[base + 3 * 4] - 255 * Math.min(f / 8, 1)) < 8, 'title at ' + f);
      assert.ok(Math.abs(pixels[base + 3 * 30 + 2] - (f < 24 ? 0 : 255)) < 8, 'footage at ' + f);
    }
  });

test('isolated draft footage keeps straight alpha, clipping and source time, including browser fallback',
  { skip: !mac, timeout: 120_000 }, async () => {
    const dir = mkdtempSync(join(tmpdir(), 'of-metal-layer-'));
    try {
      execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=red:s=320x180:r=16:d=0.5',
        '-f', 'lavfi', '-i', 'color=blue:s=320x180:r=16:d=0.5', '-filter_complex',
        '[0:v][1:v]concat=n=2:v=1:a=0,setparams=colorspace=bt709:color_primaries=bt709:color_trc=bt709',
        '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-color_primaries', 'bt709', '-colorspace', 'bt709', '-color_trc', 'bt709', join(dir, 'shot.mp4')]);
      const draw = async (name, style, staged = true) => {
        const out = join(dir, name + '.mov');
        const timeline = filmHtml({ stage: { w: 320, h: 180 }, tracks: [{ clips: [
          { id: 'shot', src: 'shot.mp4', time: [0.25, 1], style: 'object-fit: cover; ' + style },
        ] }] });
        writeFileSync(join(dir, 'film.html'), timeline);
        const result = await render([dir], { timeline, fps: 8, out, workers: 1, format: AS_DRAWN,
          draftLayer: true, draftStaging: staged, alpha: true, silent: true, holdStill: true, onProgress() {} });
        const data = execFileSync('ffmpeg', ['-v', 'error', '-i', out, '-pix_fmt', 'rgba', '-f', 'rawvideo', '-'], { maxBuffer: 2 << 20 });
        assert.equal(data.length, 320 * 180 * 4 * 6);
        const pixel = (f, x, y) => {
          const start = 4 * ((f * 180 + y) * 320 + x);
          return [...data.subarray(start, start + 4)];
        };
        if (result.layerAlpha) assert.deepEqual(result.layerAlpha, await draftAlpha(out, new AbortController().signal, 8));
        return { result, pixel };
      };
      const style = 'opacity: .5; clip-path: circle(40px at 50% 50%); filter: contrast(1.1)';
      const check = ({ pixel }) => {
        assert.equal(pixel(0, 10, 10)[3], 0);
        for (let f = 0; f < 6; f++) {
          const center = pixel(f, 160, 90);
          assert.ok(Math.abs(center[3] - 128) <= 1);
          assert.ok(center[f < 2 ? 0 : 2] > 220, JSON.stringify(center));
        }
      };
      const isolated = await draw('isolated', style);
      assert.equal(isolated.result.composed, 6);
      check(isolated);
      const full = await draw('compressed', 'filter: brightness(.9)', false);
      assert.deepEqual(full.result.layerAlpha.spans, [{ opaque: true, from: 0, to: 6 }]);
      const polygon = await draw('diagonal', 'clip-path: polygon(0% 58%, 65% 43%, 56% 79%, 0% 94%)');
      assert.ok(polygon.result.layerAlpha.crop.w <= 208);
      const install = process.env.OPENFILM_INSTALL_DIR;
      try {
        process.env.OPENFILM_INSTALL_DIR = dir;
        const fallback = await draw('missing', style);
        assert.equal(fallback.result.layerAlpha, undefined);
        check(fallback);
        const runtime = join(dir, 'Contents', 'Resources', 'runtime');
        mkdirSync(runtime, { recursive: true });
        writeFileSync(join(runtime, 'openfilm-metal'), '#!/bin/sh\ncat >/dev/null\necho . >&2\n', { mode: 0o755 });
        const legacy = await draw('old', style);
        assert.equal(legacy.result.layerAlpha, undefined);
        check(legacy);
      } finally {
        if (install == null) delete process.env.OPENFILM_INSTALL_DIR;
        else process.env.OPENFILM_INSTALL_DIR = install;
      }
      const unsupported = await draw('other', style + '; mix-blend-mode: plus-lighter');
      assert.equal(unsupported.result.composed, undefined);
      check(unsupported);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });
test('Mac delivery preserves cuts, masks, static overlays and the original clock, and can cancel or fall back',
  { skip: !mac, timeout: 120_000 }, async t => {
    if (!await holdsQuality('h264_videotoolbox')) return t.skip('no hardware H.264 quality mode');
    const dir = mkdtempSync(join(tmpdir(), 'of-metal-'));
    try {
      execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=red:s=320x180:r=16:d=0.5',
        '-f', 'lavfi', '-i', 'color=blue:s=320x180:r=16:d=0.5', '-filter_complex', '[0:v][1:v]concat=n=2:v=1:a=0,setparams=colorspace=bt709:color_primaries=bt709:color_trc=bt709',
        '-c:v', 'libx264', '-bf', '2', '-pix_fmt', 'yuv420p', '-color_primaries', 'bt709',
        '-colorspace', 'bt709', '-color_trc', 'bt709', join(dir, 'shot.mp4')]);
      const overlay = join(dir, 'mark.html');
      writeFileSync(overlay, '<style>body{margin:0}div{width:40px;height:40px;background:white}</style><div></div>' +
        '<script>window.film={width:320,height:180,duration:1,frame(){}}</script>');
      const timeline = filmHtml({ stage: { w: 320, h: 180 }, tracks: [
        { clips: [{ id: 'mark', src: 'mark.html', time: [0, 1] }] },
        { clips: [{ id: 'top', src: 'shot.mp4', time: [0.5, 1], style: 'object-fit: cover; clip-path: circle(40px at 50% 50%)' }] },
        { clips: [{ id: 'base', src: 'shot.mp4', time: [0, 1], style: 'object-fit: cover' }] },
      ] });
      writeFileSync(join(dir, 'film.html'), timeline);
      const routes = [];
      const options = { timeline, fps: 8, workers: 1, verifyDolbyPicture: { burn: false },
        onChunkRoute: e => { if (e) routes.push(e); }, onProgress() {} };
      const out = join(dir, 'movie.mp4');
      const result = await render([dir], { ...options, out });
      assert.ok(routes.some(e => e.reason === 'metal' && e.state === 'completed'), JSON.stringify(routes));
      assert.equal(result.composed, 8);
      const data = execFileSync('ffmpeg', ['-v', 'error', '-i', out, '-vf', 'scale=32:18', '-pix_fmt', 'rgb24', '-f', 'rawvideo', '-']);
      assert.equal(data.length, 8 * 32 * 18 * 3);
      const rgb = (frame, x, y) => {
        const i = ((frame * 18 + y) * 32 + x) * 3;
        return data.subarray(i, i + 3);
      };
      assert.ok(rgb(0, 1, 1).every(v => v > 220));
      assert.ok(rgb(0, 16, 9)[2] > 200);
      assert.ok(rgb(3, 6, 9)[0] > 200);
      assert.ok(rgb(4, 6, 9)[2] > 200);
      const cancel = new AbortController();
      const stopped = join(dir, 'cancel.mp4');
      routes.length = 0;
      await assert.rejects(render([dir], { ...options, out: stopped, signal: cancel.signal,
        onProgress(n) { if (n === 1) cancel.abort(); } }));
      assert.equal(existsSync(stopped), false);
      assert.deepEqual(routes.map(e => e.reason), ['metal']);

      // Without a helper the film is planned as it was before there was one. A helper that goes missing after that must
      // restore browser preparation for the affected window.
      const install = process.env.OPENFILM_INSTALL_DIR, runtime = join(dir, 'Contents', 'Resources', 'runtime');
      try {
        process.env.OPENFILM_INSTALL_DIR = dir;
        for (const [name, ran] of [['none.mp4', []], ['fallback.mp4', ['started', 'fallback']]]) {
          routes.length = 0;
          await render([dir], { ...options, out: join(dir, name) });
          assert.equal(execFileSync('ffmpeg', ['-v', 'error', '-i', join(dir, name), '-vf', 'scale=32:18', '-pix_fmt', 'rgb24', '-f', 'rawvideo', '-']).length, data.length);
          assert.deepEqual(routes.filter(e => e.reason === 'metal').map(e => e.state), ran, JSON.stringify(routes));
          if (ran.length) assert.ok(routes.some(e => e.route === 'browser' && e.state === 'completed'));
          mkdirSync(runtime, { recursive: true });
          writeFileSync(join(runtime, 'openfilm-metal'), '#!/bin/sh\nshift\nfor file; do echo yes; done\nrm "$0"\n', { mode: 0o755 });
        }
      } finally {
        if (install == null) delete process.env.OPENFILM_INSTALL_DIR;
        else process.env.OPENFILM_INSTALL_DIR = install;
      }

      // This mark is invisible only in the middle of the edit. Matching first
      // and last pictures alone would incorrectly freeze it onto every frame.
      writeFileSync(overlay, '<style>div{position:absolute;inset:0;background:white}</style><div></div>' +
        '<script>window.film={width:320,height:180,duration:1,frame(t){document.styleSheets[0].cssRules[0].style.opacity=t>.1&&t<.4?0:1}}</script>');
      routes.length = 0;
      const moving = join(dir, 'moving.mp4');
      await render([dir], { ...options, out: moving });
      assert.ok(routes.some(e => e.reason === 'metal-motion' && e.state === 'completed'), JSON.stringify(routes));
      const frames = execFileSync('ffmpeg', ['-v', 'error', '-i', moving, '-vf', 'scale=32:18', '-pix_fmt', 'rgb24', '-f', 'rawvideo', '-']);
      assert.equal(frames.length, data.length);
      for (let f = 0; f < 8; f++) {
        const i = ((f * 18 + 9) * 32 + 6) * 3;
        if (f > 0 && f < 4) assert.ok(frames[i] > 200 && frames[i + 2] < 30);
        else assert.ok(frames.subarray(i, i + 3).every(v => v > 220));
      }
    } finally { rmSync(dir, { force: true, recursive: true }); }
  });

test('of a long file only what the browser draws is copied, a page that plays it too has all of it, and so has a part the chip gives up',
  { skip: !mac, timeout: 120_000 }, async t => {
    if (!await holdsQuality('h264_videotoolbox')) return t.skip('no hardware H.264 quality mode');
    const dir = mkdtempSync(join(tmpdir(), 'of-metal-parts-')), install = process.env.OPENFILM_INSTALL_DIR;
    t.after(() => {
      if (install == null) delete process.env.OPENFILM_INSTALL_DIR; else process.env.OPENFILM_INSTALL_DIR = install;
      rmSync(dir, { recursive: true, force: true });
    });
    const shot = join(dir, 'long.mp4'), bt709 = ['-color_primaries', 'bt709', '-colorspace', 'bt709', '-color_trc', 'bt709'];
    execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc=s=320x180:r=8:d=100', '-vf', 'setparams=colorspace=bt709:color_primaries=bt709:color_trc=bt709',
      '-c:v', 'libx264', '-preset', 'veryfast', '-g', '10000', '-sc_threshold', '0', '-pix_fmt', 'yuv420p', ...bt709, shot]);
    const timeline = filmHtml({ stage: { w: 320, h: 180 }, tracks: [
      { clips: [{ id: 'screen', src: 'screen.html', at: 2, time: [0, 0.5] }] },
      { clips: [{ id: 'a', src: 'long.mp4', time: [80, 81.5] }, { id: 'b', src: 'long.mp4', at: 1.5, time: [40, 41.5], style: 'mix-blend-mode: plus-lighter' },
        { id: 'c', src: 'long.mp4', at: 3, time: [20, 21.5] }] },
    ] });
    const film = async (name, options = {}) => {
      const root = join(dir, name), out = join(root, 'film.mp4');
      mkdirSync(root);
      execFileSync('/bin/cp', [shot, root]);
      writeFileSync(join(root, 'film.html'), timeline);
      writeFileSync(join(root, 'screen.html'), '<style>body{margin:0}video{width:160px}</style><video src="long.mp4" muted></video>'
        + '<script>window.film={width:320,height:180,duration:1,frame(t){document.querySelector("video").currentTime=60+t}}</script>');
      const { drawing } = await render([root], { timeline, out, fps: 8, workers: 1, silent: true, verifyDolbyPicture: { burn: false }, onProgress() {}, ...options });
      const copies = readdirSync(join(root, '.openfilm', 'cache', 'seek')).filter(file => /^[0-9a-f]{12}(?:-p[0-9a-f]{8})?\.mp4$/.test(file));
      return { drawing, copies, raw: execFileSync('ffmpeg', ['-v', 'error', '-i', out, '-vf', 'scale=64:36:flags=area', '-pix_fmt', 'rgb24', '-f', 'rawvideo', '-']) };
    };
    const seen = await film('seen', { metal: false }), native = await film('native');
    assert.deepEqual([native.drawing.metalFrames, native.drawing.browserFrames, native.drawing.metalFallbacks], [24, 12, 0]);
    assert.equal(native.copies.length, 1);
    assert.match(native.copies[0], /-p/, 'the part, not the file');
    const runtime = join(dir, 'Contents', 'Resources', 'runtime');
    mkdirSync(runtime, { recursive: true });
    writeFileSync(join(runtime, 'openfilm-metal'), '#!/bin/sh\nshift\nfor file; do echo yes; done\nrm "$0"\n', { mode: 0o755 });
    process.env.OPENFILM_INSTALL_DIR = dir;
    const given = await film('given');
    assert.deepEqual([given.drawing.metalFrames, given.drawing.browserFrames, given.drawing.metalFallbacks], [0, 36, 1]);
    assert.equal(given.copies.length, 2, 'one more, for the parts given up');
    for (const { raw } of [native, given]) {
      assert.equal(raw.length, 36 * 64 * 36 * 3);
      const bytes = raw.length / 36;
      for (let f = 0; f < 36; f++) {
        let sum = 0;
        for (let i = f * bytes; i < (f + 1) * bytes; i++) sum += Math.abs(raw[i] - seen.raw[i]);
        assert.ok(sum / bytes < 1.5, `frame ${f} is ${(sum / bytes).toFixed(2)} off`);
      }
    }
  });
