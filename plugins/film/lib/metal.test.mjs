import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { holdsQuality } from 'openfilm/kernel/encoders';
import { filmHtml } from './film-doc.mjs';
import { metalParams, metalPlan } from './metal.mjs';
import { render } from './render.mjs';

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
});

const mac = process.platform === 'darwin' && process.arch === 'arm64'
  && spawnSync('ffmpeg', ['-version']).status === 0 && spawnSync('xcrun', ['-f', 'swiftc']).status === 0;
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

      // A missing helper must restore browser preparation for the affected window.
      const install = process.env.OPENFILM_INSTALL_DIR;
      routes.length = 0;
      try {
        process.env.OPENFILM_INSTALL_DIR = dir;
        await render([dir], { ...options, out: join(dir, 'fallback.mp4') });
      } finally {
        if (install == null) delete process.env.OPENFILM_INSTALL_DIR;
        else process.env.OPENFILM_INSTALL_DIR = install;
      }
      assert.ok(routes.some(e => e.reason === 'metal' && e.state === 'fallback'));
      assert.ok(routes.some(e => e.route === 'browser' && e.state === 'completed'));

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
