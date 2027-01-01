import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { chipDelivery, holdsQuality } from 'openfilm/kernel/encoders';
import { filmHtml } from './film-doc.mjs';
import { metalChunks, pageBehavior, pageFilm } from './metal-timeline.mjs';
import { render } from './render.mjs';

const video = { kind: 'video', a: 0, b: 100, track: 2, file: 'a.mov' };
const page = { kind: 'page', a: 0, b: 100, track: 1 };
const spans = chunks => chunks.map(c => [c.a, c.b, c.mode]);

test('only a single plain empty frame script gets the static page hint', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'openfilm-page-hint-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, 'page.html');
  const frame = '<script>window.film={frame(){}}';
  writeFileSync(path, frame + '</SCRIPT>');
  assert.equal(await pageBehavior(path), 'static');
  // An edit in place may keep both the pathname and byte count. Never reuse the old scheduling hint.
  const empty = '<script>window.film={frame(){   }}</script>';
  writeFileSync(path, empty);
  assert.equal(await pageBehavior(path), 'static');
  writeFileSync(path, empty.replace('   ', 'f()'));
  assert.equal(await pageBehavior(path), 'moving');
  writeFileSync(path, frame + '</script\t\n bar>');
  assert.equal(await pageBehavior(path), 'moving');
  writeFileSync(path, frame + '</script><script>draw()</script\t\n bar>');
  assert.equal(await pageBehavior(path), 'moving');
});

test('plain inline SVG gets the static hint without routing SVG animation to the CSS clock', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'of-svg-hint-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, 'page.html');
  const page = '<svg><g><path d="M0 0h10v10Z"/></g></svg><script>window.film={frame(t){}}</script>';
  writeFileSync(path, page);
  assert.equal(await pageBehavior(path, undefined, true), 'static');
  for (const text of [
    page.replace('</g>', '<animateTransform attributeName="transform" type="rotate" dur="2s"/></g>'),
    page.replace('</g>', '<set attributeName="fill" to="red" begin="5s"/></g>'),
    page.replace('</g>', '<image href="animated.gif"/></g>'),
    page.replace('frame(t){}', 'frame(t){draw(t)}'),
    '<style>g{animation:turn 1s infinite}</style>' + page,
  ]) {
    writeFileSync(path, text);
    assert.equal(await pageBehavior(path, undefined, true, true), 'moving', text);
  }
});

test('a nonzero range keeps local effects, gaps, layer order and overlapping cuts on the global frame grid', () => {
  const chunks = metalChunks([video, { ...page, b: 18 }, { ...page, a: 20, b: 27, moving: true },
    { ...video, a: 40, b: 45, file: 'b.mov', blocked: true }, { ...page, track: 3, a: 45, b: 48 },
    ...[0, 1, 2].map(track => ({ ...video, track, a: 60, b: 70 })),
    { ...page, a: 103, b: 130 }, { kind: 'sound', a: 0, b: 130 }], 12, 125, 30000 / 1001);
  assert.deepEqual(spans(chunks), [[12, 20, 'metal'], [20, 27, 'motion'], [27, 40, 'metal'],
    [40, 48, 'browser'], [48, 60, 'metal'], [60, 70, 'browser'], [70, 100, 'metal'],
    [100, 103, 'browser'], [103, 125, 'metal']]);
  assert.deepEqual([...chunks[3].files], ['a.mov', 'b.mov']);
  assert.deepEqual(chunks.map(c => c.pages), [true, true, false, true, false, false, false, false, true]);
});

test('long runs, dense cuts and moving overlays have bounded windows with no holes or duplicate frames', () => {
  const fps = 60000 / 1001, last = Math.round(3600 * fps);
  const dense = Array.from({ length: 1200 }, (_, i) => ({ ...video, a: i, b: i + 1, file: String(i) }));
  const chunks = metalChunks([...dense, { ...video, a: 1200, b: last }, { ...page, moving: true, a: 1250, b: 1410 }], 0, last, fps);
  let next = 0;
  for (const c of chunks) {
    assert.equal(c.a, next);
    assert.ok(c.b > c.a && c.b - c.a <= (c.mode === 'motion' ? 32 : 600));
    assert.ok(c.files.size <= 40);
    next = c.b;
  }
  assert.equal(next, last);
  assert.equal(chunks.filter(c => c.mode === 'motion').length, 5);
});

test('moving pages drawn as they are composed are divided among the windows, with the still ones between them', () => {
  const clips = [{ ...video, b: 900 }, { ...page, b: 100, moving: true }, { ...page, a: 150, b: 200 }, { ...page, a: 260, b: 900, moving: true }];
  const kept = metalChunks(clips, 0, 900, 30), live = metalChunks(clips, 0, 900, 30, 0, 3, true);
  assert.ok(kept.filter(c => c.mode === 'motion').every(c => c.b - c.a <= 32));
  /* two seconds of what is drawn; what stands costs next to nothing and goes with it */
  assert.deepEqual(spans(live), [[0, 60, 'motion'], [60, 260, 'motion'], ...Array.from({ length: 11 }, (_, i) => [260 + i * 60, Math.min(900, 320 + i * 60), 'motion'])]);
  assert.ok(live.every(c => c.pages));
  /* one that never moves is composed as ever, and what a browser draws whole stays apart */
  const still = [{ ...video, b: 900 }, { ...page, b: 900 }];
  assert.deepEqual(metalChunks(still, 0, 900, 30, 0, 3, true), metalChunks(still, 0, 900, 30));
  assert.deepEqual(spans(metalChunks([...clips, { ...page, a: 300, b: 310, blocked: true }], 0, 900, 30, 0, 3, true)).filter(([a]) => a >= 250 && a < 320),
    [[260, 300, 'motion'], [300, 310, 'browser'], [310, 370, 'motion']]);
});

test('Windows bounds both footage and CSS windows by the NV12 transfer budget', () => {
  const clips = [{ ...video, b: 500 }, { ...page, a: 100, b: 239, moving: true }];
  const chunks = metalChunks(clips, 0, 500, 60, 86);
  assert.deepEqual(spans(chunks).slice(0, 5), [
    [0, 86, 'metal'], [86, 100, 'metal'], [100, 164, 'motion'], [164, 228, 'motion'], [228, 239, 'motion'],
  ]);
  for (const limit of [32, 86, 345]) {
    const parts = metalChunks(clips, 0, 500, 60, limit);
    let next = 0;
    for (const c of parts) {
      assert.equal(c.a, next);
      assert.ok(c.b > c.a && c.b - c.a <= limit);
      next = c.b;
    }
    assert.equal(next, 500);
  }
});

test('long scripted runs share the regular render budget without joining across a native shot', () => {
  const fps = 30, last = 33096;
  const chunks = metalChunks([
    { ...page, b: 32607, blocked: true },
    { ...video, a: 32607, b: 32718 },
    { ...page, a: 32718, b: last, moving: true },
    { ...video, a: 33000, b: last, blocked: true, file: 'tail.mov' },
  ], 0, last, fps);
  assert.equal(chunks.length, 112);
  assert.deepEqual(spans(chunks.slice(-4)), [[32400,32607,'browser'], [32607,32718,'metal'],
    [32718,33018,'browser'], [33018,33096,'browser']]);
  for (const c of chunks.slice(-2)) assert.deepEqual([...c.files], ['tail.mov']);
  assert.equal(chunks.filter(c => c.mode === 'browser').reduce((n,c) => n + c.b - c.a, 0), 32985);
  const mostlyVideo = metalChunks([{ ...video, b: last }, { ...page, blocked: true, b: 300 }], 0, last, fps);
  assert.equal(mostlyVideo.filter(c => c.mode === 'browser').length, 5, 'keep a short effect parallel');
});

const mac = process.platform === 'darwin' && process.arch === 'arm64'
  && spawnSync('ffmpeg', ['-version']).status === 0 && spawnSync('xcrun', ['-f', 'swiftc']).status === 0;
test('a long movie routes one unsupported effect through the browser and resumes Metal on the very next frame',
  { skip: !mac, timeout: 120_000 }, async t => {
    if (!await holdsQuality('h264_videotoolbox')) return t.skip('no hardware H.264 quality mode');
    const dir = mkdtempSync(join(tmpdir(), 'of-metal-mixed-'));
    try {
      for (const [color, duration] of [['red', 65], ['blue', 1]]) {
        execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=' + color + ':s=320x180:r=8:d=' + duration,
          '-vf', 'setparams=colorspace=bt709:color_primaries=bt709:color_trc=bt709', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', join(dir, color + '.mp4')]);
      }
      const stage = { w: 320, h: 180 };
      const routes = [];
      const movie = async (name, tracks, options = {}) => {
        const timeline = filmHtml({ stage, tracks });
        writeFileSync(join(dir, 'film.html'), timeline);
        const out = join(dir, name + '.mp4');
        routes.length = 0;
        await render([dir], { timeline, out, fps: 8, workers: 2, verifyDolbyPicture: { burn: false }, ...options,
          onChunkRoute(e) { if (e?.state === 'completed') routes.push(e); }, onProgress() {} });
        return execFileSync('ffmpeg', ['-v', 'error', '-i', out, '-vf', 'scale=8:4', '-pix_fmt', 'rgb24', '-f', 'rawvideo', '-']);
      };
      const tracks = [
        { clips: [{ id: 'blue', src: 'blue.mp4', at: 30.125, time: [0, 0.75], style: 'clip-path: path("M0 0h320v180h-320z")' }] },
        { clips: [{ id: 'red', src: 'red.mp4', time: [0, 65] }] },
      ];
      assert.equal(pageFilm(filmHtml({ stage, tracks })), false);
      const frames = await movie('mixed', tracks);
      const stride = 8 * 4 * 3;
      assert.equal(frames.length, 520 * stride);
      assert.deepEqual(routes.filter(e => e.route === 'browser').map(e => [e.from, e.to]), [[241, 247]], JSON.stringify(routes));
      assert.equal(routes.filter(e => e.reason === 'metal').reduce((n, e) => n + e.to - e.from, 0), 514);
      for (let i = 0; i < 520; i++) {
        const k = i * stride + (2 * 8 + 4) * 3;
        const blue = i >= 241 && i < 247;
        assert.ok(frames[k + (blue ? 2 : 0)] > 210 && frames[k + (blue ? 0 : 2)] < 40, 'wrong color at frame ' + i);
      }
      writeFileSync(join(dir, 'title.html'), '<style>body{background:white}</style><script>window.film={width:320,height:180,duration:2,frame(){}}</script>');
      const pages = [{ clips: [{ id: 'title', src: 'title.html', time: [0, 2] }] }];
      assert.equal(pageFilm(filmHtml({ stage, tracks: pages })), true);
      const title = await movie('title', pages);
      assert.equal(title.length, 16 * stride);
      assert.ok(title.every(v => v > 225));
      assert.deepEqual(routes.map(e => e.reason), ['metal']);
      if (await holdsQuality('hevc_videotoolbox')) {
        const format = { ...chipDelivery('hevc_videotoolbox', 2e6, { quality: 'high', gop: 16 }), tag: ['-tag:v', 'hvc1'] };
        const hevc = await movie('hevc', tracks, { format });
        assert.equal(hevc.length, frames.length);
        assert.equal(routes.filter(e => e.reason === 'metal').reduce((n, e) => n + e.to - e.from, 0), 514);
        const codec = execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'stream=codec_tag_string',
          '-of', 'csv=p=0', join(dir, 'hevc.mp4')], { encoding: 'utf8' });
        assert.equal(codec.trim(), 'hvc1');
      }
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });
