import assert from 'node:assert/strict';
import { test } from 'node:test';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { holdsQuality, mp4ChipDelivery } from 'openfilm/kernel/encoders';
import { filmHtml } from './film-doc.mjs';
import { open } from './shared.mjs';
import { FilmPage } from './host.mjs';
import { pagesAlone } from './compose.mjs';
import { metalWindows } from './metal-layers.mjs';
import { metalPages } from './metal-pages.mjs';
import { metalChunks, planMetal } from './metal-timeline.mjs';
import { render } from './render.mjs';

const media = spawnSync('ffmpeg', ['-version']).status === 0;
const mac = process.platform === 'darwin' && process.arch === 'arm64' && media && spawnSync('xcrun', ['-f', 'swiftc']).status === 0;
const caption = { clips: [], captions: { src: 'text.vtt', kind: 'captions' } };
const video = { clips: [{ id: 'video', src: 'clip.mp4', time: [0, 1] }] };
const timed = `WEBVTT

STYLE
::cue { font: 28px sans-serif; color: white; background: #000; }
::cue(:past) { color: lime; }
::cue(:future) { color: red; }

00:00:00.125 --> 00:00:00.875
A <00:00:00.500><b>word</b>
`;

function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), 'of-metal-captions-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=gray:s=320x180:r=24:d=1',
    '-vf', 'setparams=colorspace=bt709:color_primaries=bt709:color_trc=bt709', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', join(dir, 'clip.mp4')]);
  const put = (file, text) => writeFileSync(join(dir, file), text);
  const edit = (tracks, text = timed) => {
    const timeline = filmHtml({ stage: { w: 320, h: 180 }, tracks });
    put('text.vtt', text);
    put('film.html', timeline);
    return timeline;
  };
  return { dir, put, edit };
}

test('caption states use the sampled clock, including equality, overlapping cues, empty frames and multiple tracks', { skip: !media }, async t => {
  const { dir, put, edit } = fixture(t);
  put('other.vtt', 'WEBVTT\n\n00:00:00.250 --> 00:00:00.750 line:10%\nA second track\n');
  const timeline = edit([caption, { clips: [], captions: { src: 'other.vtt' } }, video],
    timed + '\n00:00:00.250 --> 00:00:00.375\nAn overlap\n');
  const source = await open(dir, { timeline });
  t.after(() => source.close());
  const { browser, site, entry } = source;
  const windows = await metalWindows(source.film.page, 0, 16, 16, 1, true);
  assert.deepEqual(windows[0].changes, [2, 4, 6, 8, 9, 14]);
  assert.deepEqual(windows[1].changes, [4, 12]);
  let captured = 0;
  const options = { browser, site, entry, scale: 1, fps: 16, end: 1, expected: { first: 0, last: 16, windows }, onCapture() { captured++; } };
  const tab = await metalPages(options);
  t.after(() => tab.close());
  const actual = await tab.draw(0, 16, true);
  assert.deepEqual(actual.overlayIndices, [-1, -1, 0, 0, 1, 1, 2, 2, 3, 4, 4, 4, 5, 5, -1, -1]);
  assert.equal(captured, 6);
  const reference = await FilmPage.open(browser, site.url, entry, { transparent: true });
  t.after(() => reference.close());
  await pagesAlone(reference);
  for (let f = 0; f < 16; f++) {
    await reference.seek(f / 16);
    const index = actual.overlayIndices[f];
    if (index < 0) assert.equal(await reference.page.locator('.cue').count(), 0);
    else assert.equal(actual.overlays[index], (await reference.capture()).toString('base64'), 'frame ' + f);
  }
  const middle = await tab.draw(7, 11, true);
  assert.deepEqual(middle.overlayIndices, [0, 1, 2, 2]);
  assert.deepEqual(middle.overlays, actual.overlays.slice(2, 5));
  put('text.vtt', timed.replace('00:00:00.500', '00:00:00.600'));
  assert.equal(await metalPages(options), null, 'another tab read a different caption clock');
});

test('a caption word between ticks changes once on the fractional frame grid', { skip: !media }, async t => {
  const { dir, edit } = fixture(t);
  const timeline = edit([caption, video], timed.replace('00:00:00.500', '00:00:00.501'));
  const source = await open(dir, { timeline });
  t.after(() => source.close());
  const windows = await metalWindows(source.film.page, 2, 28, 30000 / 1001, 1, true);
  assert.deepEqual(windows[0].changes, [4, 16, 27], 'between frames the past and future states change together');
});

test('title motion, page cuts and timed words each invalidate the combined picture', { skip: !media }, async t => {
  const { dir, put, edit } = fixture(t);
  const title = '<style>body{margin:0}div{width:50px;height:20px;background:#08f;animation:enter .25s linear both}'
    + '@keyframes enter{from{opacity:0}to{opacity:1}}</style><div></div>'
    + '<script>window.film={width:320,height:180,duration:1,frame(){}}</script>';
  put('title.html', title);
  put('badge.html', '<style>body{margin:0}div{width:12px;height:12px;background:red}</style><div></div>'
    + '<script>window.film={width:320,height:180,duration:1,frame(){}}</script>');
  const pages = { clips: [
    { id: 'title', src: 'title.html', time: [0, .75] },
    { id: 'badge', src: 'badge.html', at: .8, time: [0, .125] },
  ] };
  // Looking ahead to the end of the title removes the shorter cue, which must
  // return to its original place in the stack when drawing the next frame.
  const timeline = edit([caption, pages, video],
    timed.replace('00:00:00.125 -->', '00:00:00.000 --> 00:00:00.375\nFirst\n\n00:00:00.000 -->'));
  const source = await open(dir, { timeline });
  t.after(() => source.close());
  const { browser, site, entry } = source;
  const windows = await metalWindows(source.film.page, 0, 16, 16, 1, true);
  assert.deepEqual(windows[0].changes, [0, 6, 8, 9, 14]);
  let captures = 0;
  const options = { browser, site, entry, fps: 16, end: 1, scale: 1, expected: { first: 0, last: 16, windows } };
  const tab = await metalPages({ ...options, onCapture() { captures++; } });
  t.after(() => tab.close());
  const motion = await tab.draw(0, 12);
  assert.equal(captures, 8); // Frames 0–4, 6, 8 and 9.
  const still = await tab.draw(12, 16, true);
  assert.equal(captures, 11); // No page, then badge with and without its caption.
  const reference = await metalPages(options);
  t.after(() => reference.close());
  for (let f = 0; f < 16; f++) {
    const group = f < 12 ? motion : still;
    const picture = group.overlays[group.overlayIndices[f < 12 ? f : f - 12]];
    assert.equal(picture, (await reference.draw(f, f + 1)).overlay, 'frame ' + f);
  }
});

test('a styled caption without word effects only needs one PNG, even when the transcript contains timestamps', { skip: !media }, async t => {
  const { dir, edit } = fixture(t);
  const timeline = edit([caption, video], `WEBVTT

STYLE
::cue { --in: none; --out: none; --loop: none; --color: white; --size: 7cqmin; }
::cue(#c1) { --color: yellow; }

c1
00:00:00.000 --> 00:00:01.000
<00:00:00.000>Just <00:00:00.250>one <00:00:00.500>caption
`);
  const source = await open(dir, { timeline });
  t.after(() => source.close());
  const { browser, site, entry } = source;
  const windows = await metalWindows(source.film.page, 0, 120, 120, 1, true);
  assert.deepEqual(windows[0].changes, [0, 120]);
  assert.equal(await metalWindows(source.film.page, 0, 120, 120, 1), null, 'other compositors must opt in');
  let captured = 0;
  const tab = await metalPages({ browser, site, entry, scale: 1, fps: 120, end: 1,
    expected: { first: 0, last: 120, windows }, onCapture() { captured++; } });
  t.after(() => tab.close());
  const first = await tab.draw(0, 80, true);
  assert.ok(first.overlay);
  assert.deepEqual(await tab.draw(80, 120), first);
  assert.equal(captured, 1);
});

test('the native plan requires foreground captions with only discrete changes', { skip: !media }, async t => {
  const { dir, edit } = fixture(t);
  for (const [tracks, text] of [
    [[video, caption], timed],
    [[{ ...caption, hidden: true }, video], timed],
    [[caption, video], timed.replace('color: lime', 'mix-blend-mode: multiply')],
    [[caption, video], timed.replace('color: lime', 'animation: pulse 0.1s both')],
    [[caption, video], timed.replace('color: lime', 'transition: opacity 0.2s')],
    [[caption, video], timed.replace('color: lime', '--in: of-in-fade')],
  ]) {
    const session = await open(dir, { timeline: edit(tracks, text) });
    try {
      assert.equal(await metalWindows(session.film.page, 0, 8, 8, 1, true), null, text);
    } finally { await session.close(); }
  }
});

test('dense highlights are split before reaching the overlay limit', () => {
  const changes = Array.from({ length: 240 }, (_, i) => i);
  const chunks = metalChunks([{ kind: 'captions', track: 0, changes, a: 0, b: 240 },
    { kind: 'video', track: 1, a: 0, b: 240, file: 'clip.mp4' }], 0, 240, 24);
  assert.ok(chunks.every(c => c.pages && c.mode === 'metal' && c.b - c.a <= 40));
  assert.deepEqual(chunks.flatMap(c => changes.slice(c.a, c.b)), changes);
});

test('a scripted title between captioned cuts sends only its own frames to the browser', { skip: !mac }, async t => {
  if (!await holdsQuality('h264_videotoolbox')) return t.skip('no hardware H.264 quality mode');
  const { dir, put, edit } = fixture(t);
  put('mark.html', '<div style="background:blue;width:40px;height:40px"></div>'
    + '<script>window.film={width:320,height:180,duration:1,frame(t){document.querySelector("div").style.opacity=t<.1?1:.5}}</script>');
  const timeline = edit([caption, { clips: [{ id: 'mark', src: 'mark.html', at: .375, time: [0, .25] }] }, video]);
  const routes = [];
  const result = await render([dir], { timeline, out: join(dir, 'mixed.mp4'), fps: 8, silent: true, workers: 1,
    verifyDolbyPicture: { burn: false }, onProgress() {},
    onChunkRoute(e) { if (e?.state === 'completed') routes.push([e.from, e.to, e.route]); } });
  // The app's own browser watches what the script reaches for, and hands its pictures over instead.
  const watched = !!result.drawing.appBrowser;
  assert.deepEqual(routes, watched ? [[0, 8, 'composition']] : [[0, 3, 'composition'], [3, 5, 'browser'], [5, 8, 'composition']]);
  assert.equal(result.composed, watched ? 8 : 6);
  const patch = execFileSync('ffmpeg', ['-v', 'error', '-i', result.out, '-vf', 'crop=4:4:16:16',
    '-pix_fmt', 'rgb24', '-f', 'rawvideo', '-']);
  const blue = Array.from({ length: 8 }, (_, f) => patch[f * 48 + 2]);
  assert.ok(blue[3] > 230 && blue[4] > 160 && blue[4] < 215, String(blue));
  assert.ok(blue.filter((_, f) => f < 3 || f >= 5).every(n => Math.abs(n - 128) < 12), String(blue));
});

test('H.264 over Metal captures a timed caption only at changes and keeps the browser word colors', { skip: !mac }, async t => {
  if (!await holdsQuality('h264_videotoolbox')) return t.skip('no hardware H.264 quality mode');
  const { dir, edit } = fixture(t);
  const timeline = edit([caption, video]);
  const options = { timeline, verifyDolbyPicture: { burn: false }, fps: 8, silent: true, workers: 1, onProgress() {} };
  const result = await render([dir], { ...options, out: join(dir, 'gpu.mp4') });
  assert.equal(result.composed, 8);
  assert.equal(result.drawing?.overlayCaptures, 3, result.lines.join('\n'));
  const prefix = await render([dir], { ...options, out: join(dir, 'prefix.mp4'), ranges: [[0, .375], [.375, .75]] });
  assert.equal(prefix.drawing?.metalFrames, 6, 'adjacent spans from zero retain the source clock');
  const reordered = await render([dir], { ...options, out: join(dir, 'reordered.mp4'), ranges: [[.375, .75], [0, .375]] });
  assert.equal(reordered.drawing?.metalFrames, undefined, 'remapped spans keep their selected clock');
  const reference = await render([dir], { ...options, straight: false, out: join(dir, 'browser.mp4') });
  const colors = path => {
    const rgb = execFileSync('ffmpeg', ['-v', 'error', '-i', path, '-vf', 'crop=120:42:100:135', '-pix_fmt', 'rgb24', '-f', 'rawvideo', '-']);
    const stride = 120 * 42 * 3;
    return Array.from({ length: rgb.length / stride }, (_, f) => {
      let red = 0, green = 0, black = 0;
      for (let i = f * stride; i < (f + 1) * stride; i += 3) {
        if (rgb[i] - rgb[i + 1] > 100) red++;
        if (rgb[i + 1] - rgb[i] > 100) green++;
        if (rgb[i] + rgb[i + 1] + rgb[i + 2] < 90) black++;
      }
      return green > 80 ? 'past' : red > 80 ? 'future' : black > 80 ? 'now' : 'empty';
    });
  };
  assert.deepEqual(colors(result.out), ['empty', 'future', 'future', 'future', 'now', 'past', 'past', 'empty']);
  assert.deepEqual(colors(prefix.out), ['empty', 'future', 'future', 'future', 'now', 'past']);
  assert.deepEqual(colors(reordered.out), ['future', 'now', 'past', 'empty', 'future', 'future']);
  assert.deepEqual(colors(result.out), colors(reference.out));
});

// The whole-film planner checks stream metadata on Windows and macOS. No GPU encoder is needed.
const canPlan = media && ['win32', 'darwin'].includes(process.platform)
  && spawnSync('ffprobe', ['-version'], { windowsHide: true }).status === 0;

test('Windows overlaps the next transparent title with encoding without dropping the cut or changing output',
  { skip: !canPlan || process.platform !== 'win32', timeout: 60_000 }, async t => {
    if (!await holdsQuality('h264_nvenc', { w: 320, h: 180 })) return t.skip('no NVENC quality mode');
    const { dir, put, edit } = fixture(t);
    execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=gray:s=320x180:r=24:d=4',
      '-vf', 'setparams=colorspace=bt709:color_primaries=bt709:color_trc=bt709', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', join(dir, 'long.mp4')]);
    put('title.html', '<style>div{animation:fade 4s both;color:red}@keyframes fade{from{opacity:0}to{opacity:1}}</style>'
      + '<div>hello</div><script>window.film={width:320,height:180,duration:4,frame(){}}</script>');
    const timeline = edit([{ clips: [{ id: 'title', src: 'title.html', time: [0, 4] }] },
      { clips: [{ id: 'base', src: 'long.mp4', time: [0, 4] }] }]);
    const format = mp4ChipDelivery('h264_nvenc', 2e6, { gop: 32, quality: 'high' });
    const run = (name, available) => render([dir], { timeline, fps: 16, silent: true, workers: 1, out: join(dir, name),
      format, cudaComposite: false, machine: () => ({ cores: 4, available }), onProgress() {} });
    const a = await run('ahead.mp4', 8 * 1024 ** 3);
    if (!a.drawing?.webgpuFrames) return t.skip('no hardware WebGPU adapter');
    assert.equal(a.drawing.overlayPrefetches, 1);
    assert.equal(a.drawing.webgpuFrames, 64);
    const b = await run('serial.mp4', 2 * 1024 ** 3);
    assert.equal(b.drawing.overlayPrefetches, undefined);
    const decoded = file => execFileSync('ffmpeg', ['-v', 'error', '-i', file, '-map', '0:v', '-f', 'hash', '-'], { windowsHide: true, encoding: 'utf8' });
    assert.equal(decoded(a.out), decoded(b.out));
  });

test('Windows NVENC rerenders original WebGPU layers only if the finished quality pass exceeds its ceiling',
  { skip: !canPlan || process.platform !== 'win32', timeout: 60_000 }, async t => {
    if (!await holdsQuality('h264_nvenc', { w: 320, h: 180 })) return t.skip('no NVENC quality mode');
    const { dir, put, edit } = fixture(t);
    put('title.html', '<style>div{animation:fade .25s both;color:red}@keyframes fade{from{opacity:0}to{opacity:1}}</style>'
      + '<div>hello</div><script>window.film={width:320,height:180,duration:1,frame(){}}</script>');
    const timeline = edit([caption, { clips: [{ id: 'title', src: 'title.html', time: [0, 1] }] }, video]);
    const format = mp4ChipDelivery('h264_nvenc', 2e6, { gop: 32, quality: 'high' });
    const run = async (bits, name) => {
      const routes = [];
      const result = await render([dir], { timeline, fps: 16, silent: true, workers: 1, out: join(dir, name),
        cudaComposite: false, format: { ...format, ceiling: { ...format.ceiling, bits } }, onProgress() {},
        onChunkRoute(e) { if (e?.state === 'completed') routes.push(e.reason); } });
      return { routes, result };
    };
    const normal = await run(format.ceiling.bits, 'normal.mp4');
    if (!normal.result.drawing?.webgpuFrames) return t.skip('no hardware WebGPU adapter');
    assert.deepEqual(normal.routes, ['webgpu']);
    const limited = await run(1, 'limited.mp4');
    assert.deepEqual(limited.routes, ['webgpu', 'webgpu']);
    const frames = execFileSync('ffprobe', ['-v', 'error', '-select_streams', 'v', '-show_entries', 'stream=nb_frames',
      '-of', 'csv=p=0', limited.result.out], { windowsHide: true, encoding: 'utf8' });
    assert.equal(Number(frames), 16);
  });

test('whole-film CSS overlays keep the title delay, animation and caption ticks on the same clock', { skip: !canPlan }, async t => {
  const { dir, put, edit } = fixture(t);
  put('title.html', '<style>body{margin:0}div{width:50px;height:20px;background:#08f;animation:enter .25s linear .125s both}'
    + '@keyframes enter{from{opacity:.25}to{opacity:1}}</style><div></div>'
    + '<script>window.film={width:320,height:180,duration:1,frame(){}}</script>');
  edit([caption, { clips: [{ id: 'title', src: 'title.html', time: [0, 1] }] }, video]);
  const probe = await open(dir, { launch: { args: ['--disable-threaded-animation'] } });
  t.after(() => probe.close());
  const { browser, site, entry } = probe;
  const plan = await planMetal({ probe, first: 0, last: 16, fps: 16, end: 1, scale: 1,
    size: { w: 320, h: 180 }, plain: new Set([join(dir, 'clip.mp4')]) }, true);
  assert.ok(plan);
  assert.deepEqual(plan.expected.cssPaths, ['/title.html']);
  assert.deepEqual(plan.chunks.map(c => [c.a, c.b, c.mode, c.pages]), [[0, 16, 'motion', true]]);
  let captures = 0;
  const tab = await metalPages({ browser, site, entry, scale: 1, fps: 16, end: 1, measured: probe.film.page,
    expected: plan.expected, onCapture() { captures++; } });
  assert.ok(tab);
  t.after(() => tab.close());
  const actual = await tab.draw(0, 16);
  // The cue starts as the delay ends. Its word changes twice after the title has stopped.
  assert.deepEqual(actual.overlayIndices, [0, 0, 1, 2, 3, 4, 5, 5, 6, 7, 7, 7, 7, 7, 8, 8]);
  assert.equal(captures, 9);
  const reference = await FilmPage.open(browser, site.url, entry, { transparent: true });
  t.after(() => reference.close());
  await pagesAlone(reference);
  for (let f = 0; f < 16; f++) {
    await reference.seek(f / 16);
    assert.equal(actual.overlays[actual.overlayIndices[f]], (await reference.capture()).toString('base64'), 'frame ' + f);
  }
});

test('whole-film planning rejects an unsafe title even between two eligible video spans', { skip: !canPlan }, async t => {
  const { dir, put, edit } = fixture(t);
  const title = '<style>div{animation:enter .25s linear both}@keyframes enter{from{opacity:0}to{opacity:1}}</style>'
    + '<div>Title</div><script>window.film={width:320,height:180,duration:1,frame(){}}</script>';
  put('title.html', title);
  const timeline = edit([{ clips: [{ id: 'title', src: 'title.html', at: .25, time: [0, .5] }] }, video]);
  const probe = await open(dir, { timeline });
  t.after(() => probe.close());
  const context = { probe, first: 0, last: 16, fps: 16, end: 1, scale: 1,
    size: { w: 320, h: 180 }, plain: new Set([join(dir, 'clip.mp4')]) };
  assert.ok(await planMetal(context, true));
  const unavailable = { async get() { throw new Error('unsupported AVC sample index'); } };
  assert.equal(await planMetal({ ...context, windowsIndex: unavailable }, true), null);
  // A frozen edit can still reference a page that changed on disk after the metadata pass.
  for (const unsafe of [
    title.replace('frame(){}', 'frame(t){document.body.style.opacity=String(t)}'),
    title.replace('<div>', '<canvas></canvas><div>'),
    title.replace('div{animation:', 'div{transition:opacity .1s;animation:'),
  ]) {
    put('title.html', unsafe);
    assert.equal(await planMetal(context, true), null, unsafe);
  }
});
