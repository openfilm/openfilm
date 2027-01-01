import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { execFileSync, spawnSync } from 'node:child_process';
import { render } from './render.mjs';
import { captureEvents, eventFilter, pageEvents, pageSourceType, svgCapturePage } from './windows-pages.mjs';

const hasFFmpeg = spawnSync('ffmpeg', ['-version'], { windowsHide: true }).status === 0;

function movie(root, timeline, out, compose) {
  return render([root], { timeline, compose, out: join(root, out + '.mp4'), fps: 29.97, workers: 1,
    silent: true, onProgress() {}, format: { video: ['-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '0'], pix: 'format=yuv420p' } });
}

function sums(file) {
  return execFileSync('ffmpeg', ['-v', 'error', '-i', file, '-an', '-f', 'framemd5', '-'], { encoding: 'utf8', windowsHide: true })
    .trim().split(/\r?\n/).filter(line => line && !line.startsWith('#'));
}

test('Windows HTML cuts reach the encoder once per event, preserve a one-frame card and decline moving pages', {
  skip: process.platform !== 'win32' || !hasFFmpeg, timeout: 90000,
}, async () => {
  const root = mkdtempSync(join(tmpdir(), 'of-page-clock-'));
  try {
    const timeline = '<meta name="viewport" content="width=320,height=180"><section>'
      + '<iframe src="red.html#t=0,0.411"></iframe>'
      + '<iframe src="gold.html#t=0,0.033" at="0.411"></iframe>'
      + '<iframe src="blue.html#t=0,1.556" at="0.444"></iframe></section>';
    writeFileSync(join(root, 'film.html'), timeline);
    const card = (color, script = '') => writeFileSync(join(root, color + '.html'),
      '<!doctype html><style>body{background:' + color + '}</style><script>window.film={width:320,height:180,duration:2,frame(t){' + script + '}}</script>');
    for (const color of ['red', 'gold', 'blue']) card(color);
    const reference = await movie(root, timeline, 'all', false);
    const sparse = await movie(root, timeline, 'events', true);
    const frames = sums(reference.out);
    assert.equal(frames.length, 60);
    assert.equal(new Set(frames.map(l => l.split(',').at(-1))).size, 3);
    assert.deepEqual(sums(sparse.out), frames);
    assert.equal(sparse.drawing.eventFrames, 60);
    assert.ok(sparse.drawing.pageEvents < 8 && sparse.drawing.captures < 20);
    card('blue', "document.body.style.opacity=String(t/2)");
    const moving = await movie(root, timeline, 'moving', true);
    assert.equal(moving.drawing.eventFrames, undefined);
    assert.ok(moving.drawing.captures >= 60);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('Windows reuses static inline SVG but preserves motion between identical endpoints', {
  skip: process.platform !== 'win32' || !hasFFmpeg, timeout: 90000,
}, async () => {
  const root = mkdtempSync(join(tmpdir(), 'of-page-svg-'));
  try {
    const timeline = '<meta name="viewport" content="width=320,height=180"><section><iframe src="logo.html#t=0,1"></iframe></section>';
    writeFileSync(join(root, 'film.html'), timeline);
    for (const mode of ['static', 'moving']) {
      const script = mode === 'static' ? '' : 'document.querySelector("rect").setAttribute("x", t >= .25 && t < .75 ? 128 : 0)';
      writeFileSync(join(root, 'logo.html'), '<!doctype html><style>body{margin:0;background:#151515}</style>'
        + '<svg xmlns="http://www.w3.org/2000/svg" width="320" height="90"><rect width="160" height="90" fill="white"/></svg>'
        + '<script>window.film={width:320,height:180,duration:1,frame(t){' + script + '}}</script>');
      const reference = await movie(root, timeline, mode + '-all', false);
      const candidate = await movie(root, timeline, mode, true);
      const frames = sums(reference.out);
      assert.equal(frames.length, 30);
      assert.deepEqual(sums(candidate.out), frames);
      const hashes = frames.map(line => line.split(',').at(-1));
      if (mode === 'static') {
        assert.equal(new Set(hashes).size, 1);
        assert.equal(candidate.drawing.eventFrames, 30);
        assert.ok(candidate.drawing.captures < 10);
      } else {
        assert.equal(hashes[0], hashes.at(-1));
        assert.notEqual(hashes[0], hashes[15]);
        assert.equal(candidate.drawing.eventFrames, undefined);
        assert.ok(candidate.drawing.captures >= 30);
      }
    }
  } finally { rmSync(root, { recursive: true, force: true }); }
});

const svgTimeline = '<meta name="viewport" content="width=640,height=360"><section><iframe src="mark.html#t=0,2"></iframe></section>';
const videoTrack = '<section><video src="video.mp4#t=0,2"></video></section>';
const move = 'const g=document.getElementById("mark");g.setAttribute("transform","translate("+(33.5+128*t)+" 59.25) scale("+(.65+t/2)+")");g.setAttribute("opacity",1-.35*t)';
const slide = 'g{animation:slide 2s linear both}@keyframes slide{from{transform:translate(12px,45px) scale(.67);opacity:.13}to{transform:translate(254px,89px) scale(1.5);opacity:1}}';
function svgPage(script, css = '') {
  return '<!doctype html><style>body{margin:0;background:#151515}svg{display:block}' + css + '</style>'
    + '<svg width="640" height="360"><g id="mark"><rect x="7" y="9" width="145" height="91" rx="15.25" fill="#07bcac"/>'
    + '<path d="M29 62 L93 19 L123 78 Z" fill="#db305e" stroke="white" stroke-width="3.5" opacity=".81"/></g></svg>'
    + '<script>window.film={width:640,height:360,duration:2,frame(t){' + script + '}}</script>';
}

test('SVG capture only selects an isolated local animation with a synchronous clock and optional plain video', () => {
  const root = mkdtempSync(join(tmpdir(), 'of-svg-source-'));
  try {
    const check = (html, timeline = svgTimeline) => {
      writeFileSync(join(root, 'mark.html'), html);
      return svgCapturePage({ root, entry: 'film.html' }, timeline);
    };
    assert.ok(check(svgPage(move)));
    assert.ok(check(svgPage('', slide)));
    const mixed = timeline => svgCapturePage({ root, entry: 'film.html' }, timeline, true);
    assert.equal(mixed(svgTimeline + videoTrack).sharedSeconds, 2);
    for (const track of [videoTrack.replace('0,2', '0,1'), videoTrack.replace('#t=0,2', ''),
      videoTrack.replace('<video ', '<video at=".5" ')]) {
      assert.equal(mixed(svgTimeline + track).sharedSeconds, 0);
    }
    assert.ok(!check(svgPage(move), svgTimeline + videoTrack));
    assert.ok(mixed(svgTimeline + videoTrack));
    for (const film of [svgTimeline, videoTrack + svgTimeline, svgTimeline + videoTrack + videoTrack,
      svgTimeline + videoTrack.replace('video.mp4', 'https://example.org/v.mp4'),
      svgTimeline + videoTrack.replace('<video ', '<video speed-curve="0 1, 2 3" '),
      svgTimeline + videoTrack.replace('<video ', '<video style="filter:blur(1px)" ')]) assert.equal(mixed(film), false);
    for (const html of [svgPage(''), svgPage(move + ';requestAnimationFrame(draw)'), svgPage(move + ';setTimeout(draw,9)'),
      svgPage(move + ';g.setAttribute("style","opacity:0")'), svgPage(move, 'g{filter:blur(2px)}'),
      svgPage(move).replace('<g ', '<animate attributeName="x"/><g '), svgPage(move) + '<canvas></canvas>',
      svgPage(move) + '<script src="extra.js"></script>', svgPage(move) + '<img src="file.png">']) {
      assert.equal(check(html), false, html);
      assert.equal(mixed(svgTimeline + videoTrack), false, html);
    }
    for (const timeline of [svgTimeline.replace('mark.html', 'https://example.org/mark.html'),
      svgTimeline.replace('</section>', '<iframe src="mark.html#t=0,1"></iframe></section>'),
      '<script>requestAnimationFrame(draw)</script>' + svgTimeline]) assert.equal(check(svgPage(move), timeline), false);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('SVG layers check every page, count overlaps once and retain the source clock at each cut', t => {
  const root = mkdtempSync(join(tmpdir(), 'of-svg-stack-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  writeFileSync(join(root, 'mark.html'), svgPage(move));
  const second = join(root, 'other.html');
  writeFileSync(second, svgPage('', slide));
  const check = timeline => svgCapturePage({ root, entry: 'film.html' }, timeline, true);
  const overlay = '<section><iframe src="other.html#t=0,1" at="0.5"></iframe></section>';
  // Order in the file need not be playback order. The second trim uses
  // a different source in-point, starting at the preceding timeline end.
  const cuts = '<section><video src="b.mp4#t=1.1,2.2" at="0.9"></video>'
    + '<video src="a.mp4#t=0.3,1.2"></video></section>';
  const edit = svgTimeline + overlay + cuts;
  assert.deepEqual(check(edit), { single: false, sharedSeconds: 2, cuts: [0.9] });
  assert.equal(svgCapturePage({ root, entry: 'film.html' }, edit, true, false), false);
  assert.deepEqual(check(svgTimeline + cuts).cuts, [0.9]);
  assert.deepEqual(check(svgTimeline + overlay + videoTrack).cuts, []);
  assert.deepEqual(check(edit.replace('</video><video', '</video></section><section><video')).cuts, [0.9]);
  assert.equal(check(svgTimeline + cuts + overlay), false);
  assert.equal(check(edit.replace('b.mp4', 'a.mp4')).sharedSeconds, 2);
  assert.ok(check(edit.replace('at="0.9"', 'data-openfilm-frame-cut="30" at="0.9"')));
  for (const bad of [edit.replace('0.9"', '0.899"'), edit.replace('0.9"', '0.901"'),
    edit.replace('at="0.9"', ''), edit.replace('#t=0.3,1.2', ''), edit.replace('b.mp4', 'https://example.org/b.mp4'),
    edit.replace('src="b.mp4', 'style="opacity:.5" src="b.mp4'), edit.replace('other.html', 'missing.html'),
    edit.replace('0,2"', '0,0.7"').replace('0,1" at="0.5"', '0,0.6" at="0.2"')]) {
    assert.equal(check(bad), false, bad);
  }
  for (const script of [move + ';requestAnimationFrame(draw)', move.replace('document.', 'parent.document.'),
    move + ';g.innerHTML="x"', move.replace('128*t', 'document.timeline.currentTime')]) {
    writeFileSync(second, svgPage(script));
    assert.equal(check(edit), false, script);
  }
});

test('Windows SVG readback keeps every picture and timestamp and warms once per continuous tab', {
  skip: process.platform !== 'win32' || !hasFFmpeg || !!process.env.PLAYWRIGHT_LEGACY_SCREENSHOT, timeout: 90000,
}, async () => {
  const root = mkdtempSync(join(tmpdir(), 'of-svg-readback-'));
  try {
    writeFileSync(join(root, 'film.html'), svgTimeline);
    for (const [name, page] of [['attributes', svgPage(move)], ['css', svgPage('', slide)]]) {
      writeFileSync(join(root, 'mark.html'), page);
      const reference = await movie(root, svgTimeline, name + '-all', false);
      const candidate = await movie(root, svgTimeline, name, true);
      const frames = sums(reference.out);
      assert.equal(frames.length, 60);
      assert.equal(new Set(frames.map(line => line.split(',').at(-1))).size, 60);
      assert.deepEqual(sums(candidate.out), frames);
      assert.equal(reference.drawing.captures, 64);
      assert.equal(candidate.drawing.captures, 62);
    }
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('Windows video and animated SVG retain every decoded frame and tick across a segment boundary', {
  skip: process.platform !== 'win32' || !hasFFmpeg || !!process.env.PLAYWRIGHT_LEGACY_SCREENSHOT, timeout: 90000,
}, async () => {
  const root = mkdtempSync(join(tmpdir(), 'of-svg-video-'));
  try {
    const timeline = svgTimeline + videoTrack;
    writeFileSync(join(root, 'film.html'), timeline);
    // Tag the input to the encoder. A matrix-only SD source can trigger a
    // separate preview remux in the composition planner but not in the control.
    execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=s=640x360:r=30000/1001:d=2',
      '-vf', 'setparams=colorspace=bt709:color_primaries=bt709:color_trc=bt709',
      '-c:v', 'libx264', '-g', '30', '-bf', '2', '-pix_fmt', 'yuv420p', join(root, 'video.mp4')], { windowsHide: true });
    for (const [name, page] of [['attributes', svgPage(move)], ['css', svgPage('', slide)]]) {
      writeFileSync(join(root, 'mark.html'), page.replace('#151515', 'transparent'));
      const before = await movie(root, timeline, name + '-all', false);
      const after = await movie(root, timeline, name, true);
      const frames = sums(before.out);
      assert.equal(frames.length, 60);
      assert.equal(new Set(frames.map(line => line.split(',').at(-1))).size, 60);
      assert.deepEqual(sums(after.out), frames);
      assert.equal(before.drawing.captures, 64);
      assert.equal(after.drawing.captures, 62);
      assert.equal(after.drawing.eventFrames, undefined);
    }
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('Windows WebCodecs draws every SVG pose over packet video and restores paced DOM playback for a styled video', {
  skip: process.platform !== 'win32' || process.env.OPENFILM_REQUIRE_SURFACE !== '1', timeout: 90_000,
}, async t => {
  const root = mkdtempSync(join(tmpdir(), 'of-svg-surface-'));
  t.after(() => rmSync(root, { recursive: true, force: true, maxRetries: 5 }));
  const edit = (svgTimeline + videoTrack).replaceAll('#t=0,2', '#t=0,4');
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=s=640x360:r=24:d=4',
    '-vf', 'setparams=colorspace=bt709:color_primaries=bt709:color_trc=bt709',
    '-c:v', 'libx264', '-g', '24', '-bf', '2', '-pix_fmt', 'yuv420p', join(root, 'video.mp4')], { windowsHide: true });
  const draw = async (name, timeline, page) => {
    writeFileSync(join(root, 'film.html'), timeline);
    writeFileSync(join(root, 'mark.html'), page.replace('#151515', 'transparent').replace('duration:2', 'duration:4'));
    const out = join(root, name + '.mp4');
    const preparation = [];
    const { drawing, encoder } = await render([join(root, 'film.html')], { out, fps: 24, workers: 1, silent: true,
      onPrepare: k => preparation.push(k), onProgress() {} });
    assert.deepEqual(preparation, [...new Set(preparation)].sort((a, b) => a - b));
    assert.equal(encoder, 'h264_webcodecs');
    assert.equal(drawing.surfaceFrames, 96);
    assert.equal(drawing.surfaceChecks, 3);
    const frames = sums(out);
    assert.equal(frames.length, 96);
    assert.equal(new Set(frames.map(line => line.split(',').at(-1))).size, 96);
    return { drawing, frames };
  };
  const page = svgPage('t=t/2;' + move);
  // An equivalent script with a type attribute deliberately misses the launch hint.
  const paced = page.replace('<script>', '<script type="text/javascript">');
  for (const styled of [false, true]) {
    const timeline = styled ? '<style>video{opacity:.9}</style>' + edit : edit;
    const before = await draw('paced-' + styled, timeline, paced);
    const after = await draw('candidate-' + styled, timeline, page);
    assert.ok(!before.drawing.unpacedSurface);
    assert.equal(!!after.drawing.unpacedSurface, !styled);
    assert.equal(after.drawing.surfacePacingFallbacks ?? 0, styled ? 1 : 0);
    assert.equal(after.drawing.surfaceVideoFrames, styled ? 0 : 96);
    assert.equal(after.drawing.surfaceVideoFallbacks, styled ? 1 : 0);
    assert.deepEqual(after.frames, before.frames);
  }
});

test('Windows WebCodecs preserves stacked SVG animations across four trimmed video cuts', {
  skip: process.platform !== 'win32' || process.env.OPENFILM_REQUIRE_SURFACE !== '1', timeout: 90_000,
}, async t => {
  const root = mkdtempSync(join(tmpdir(), 'of-svg-cuts-'));
  t.after(() => rmSync(root, { recursive: true, force: true, maxRetries: 5 }));
  for (const [file, filter] of [['a.mp4', 'hflip'], ['b.mp4', 'vflip']]) {
    execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=s=640x360:r=24:d=3',
      '-vf', filter + ',setparams=colorspace=bt709:color_primaries=bt709:color_trc=bt709',
      '-c:v', 'libx264', '-g', '24', '-bf', '2', '-pix_fmt', 'yuv420p', join(root, file)], { windowsHide: true });
  }
  writeFileSync(join(root, 'film.html'), svgTimeline.replace('#t=0,2', '#t=0,4')
    + '<section><iframe src="slide.html#t=0,1.75" at="0.25"></iframe><iframe src="swap.html#t=0,1.5" at="2"></iframe></section>'
    + '<section><video src="a.mp4#t=0.5,1.5"></video><video src="b.mp4#t=0,1" at="1"></video>'
    + '<video src="a.mp4#t=1.5,2.5" at="2"></video><video src="b.mp4#t=1,2" at="3"></video></section>');
  const page = (name, html) => writeFileSync(join(root, name), html.replace('#151515', 'transparent'));
  page('mark.html', svgPage('t=t/2;' + move).replace('duration:2', 'duration:4'));
  page('swap.html', svgPage(move.replace('59.25', '159.25')));
  const css = svgPage('', slide);
  const draw = async (unpaced, workers) => {
    // The second track alone opts out of the launch hint in the control.
    page('slide.html', unpaced ? css : css.replace('<script>', '<script type="text/javascript">'));
    const out = join(root, (unpaced ? 'candidate-' : 'paced-') + workers + '.mp4');
    const events = [];
    const { encoder, drawing, workerLimitUsed } = await render([root], {
      out, fps: 24, workers, silent: true, onProgress() {},
      onChunkRoute(e) { if (e?.reason === 'webcodecs') events.push(e); },
    });
    assert.equal(encoder, 'h264_webcodecs');
    assert.equal(workerLimitUsed, workers);
    assert.equal(drawing.unpacedSurface ?? false, unpaced);
    assert.equal(drawing.surfaceSharedWorkers, unpaced && !drawing.surfaceD3D12 && workers > 1 ? workers : undefined);
    const ranges = workers === 1 ? [[0, 96]] : [[0, 48], [48, 96]];
    assert.deepEqual(events.map(e => e.state), [...ranges.map(() => 'started'), ...ranges.map(() => 'completed')]);
    assert.deepEqual(events.slice(0, workers).map(e => [e.from, e.to]), ranges);
    assert.equal(drawing.surfaceFrames, 96);
    assert.equal(drawing.surfaceVideoFrames, 96);
    assert.equal(drawing.surfaceChecks, workers === 1 ? 4 : 6);
    assert.equal(drawing.surfaceVideoFallbacks, 0);
    assert.equal(drawing.surfacePacingFallbacks ?? 0, 0);
    assert.equal(drawing.surfaceFallbacks ?? 0, 0);
    const frames = sums(out);
    assert.equal(frames.length, 96);
    assert.equal(new Set(frames.map(line => line.split(',').at(-1))).size, 96);
    return frames;
  };
  for (const workers of [1, 2]) {
    const reference = await draw(false, workers);
    assert.deepEqual(await draw(true, workers), reference);
  }
  // At 60 fps the host can plan three painters and four one-second parts.
  // Auto can run fewer painters without changing a single IDR or checkpoint.
  const parts = async workers => {
    const out = join(root, (workers ?? 'auto') + '-parts.mp4');
    const ranges = [];
    const result = await render([root], {
      out, fps: 60, workers, silent: true, machine: () => ({ cores: 4, available: 16 * 2 ** 30 }),
      onProgress() {}, onChunkRoute(e) {
        if (e?.reason === 'webcodecs' && e.state === 'completed') ranges.push([e.from, e.to]);
      },
    });
    assert.equal(result.encoder, 'h264_webcodecs');
    if (workers) assert.equal(result.workerLimitUsed, workers);
    else assert.ok([1, 2].includes(result.workerLimitUsed));
    assert.equal(result.drawing.surfaceVideoFrames, 240);
    assert.equal(result.drawing.surfaceChecks, 12);
    assert.deepEqual(ranges.sort((a, b) => a[0] - b[0]), [[0, 60], [60, 120], [120, 180], [180, 240]]);
    return sums(out);
  };
  assert.deepEqual(await parts(undefined), await parts(3));
  // Cancelling either active renderer must stop the entire shared job.
  const stop = new AbortController();
  const out = join(root, 'cancelled.mp4');
  const attempts = [];
  await assert.rejects(render([root], {
    out, fps: 24, workers: 2, silent: true, signal: stop.signal,
    onEncoder(name) { attempts.push(name); },
    onProgress(n) { if (n === 5) stop.abort(); },
  }));
  assert.ok(stop.signal.aborted);
  assert.deepEqual(attempts, ['h264_webcodecs']);
  assert.equal(existsSync(out), false);
});

const rate = { num: 30000, den: 1001 };
const at = f => f * rate.den / rate.num;
const spans = [{ id: 'a', at: 0, end: at(80) }, { id: 'b', at: at(46) + 0.001, end: at(53) },
  { id: 'c', at: at(60), end: 12 }];

test('page events use half-open sampled cuts, preserve stacks, gaps and one-frame changes', () => {
  assert.deepEqual(pageEvents(spans, 46, 90, at), [
    { first: 46, count: 1, ids: ['a'] }, { first: 47, count: 6, ids: ['a','b'] },
    { first: 53, count: 7, ids: ['a'] }, { first: 60, count: 20, ids: ['a','c'] },
    { first: 80, count: 10, ids: ['c'] },
  ]);
  assert.equal(pageEvents([{ id: 'x', at: 0, end: NaN }], 0, 90, at), null);
  assert.equal(pageEvents(spans, 46, 54, at), null);
  assert.equal(pageEvents(spans.slice(1), 30, 100, at)[0].ids.length, 0);
  assert.equal(pageEvents(Array.from({ length: 18 }, (_, i) => ({ id: String(i), at: at(10*i), end: 20 })), 0, 200, at), null);
});

test('expanding a sparse image pipe reproduces every frame including one-frame cuts at fractional rates', { skip: !hasFFmpeg }, () => {
  for (const counts of [[90], [1,6,7,20,10], [6,1,1,3,1], [2,28], [29,1]]) {
    const frames = counts.map((_, i) => Buffer.alloc(64 * 3, 10 + 31 * i));
    const expected = Buffer.concat(frames.flatMap((image, i) => Array(counts[i]).fill(image)));
    const filter = eventFilter(counts.map(count => ({ count })), rate);
    const actual = execFileSync('ffmpeg', ['-v', 'error', '-xerror', '-f', 'rawvideo', '-pixel_format', 'rgb24',
      '-video_size', '8x8', '-framerate', '30000/1001', '-i', '-', '-vf', filter, '-r', '30000/1001', '-f', 'rawvideo', '-'],
    { windowsHide: true, input: Buffer.concat(frames) });
    assert.ok(actual.equals(expected), filter);
  }
});

test('a page with a script, CSS motion or external resource cannot authorize event rendering', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'of-events-'));
  const film = '<meta name="viewport" content="width=320,height=180"><section><iframe src="card.html#t=0,2"></iframe></section>';
  const script = '<script>window.film={width:320,height:180,duration:2,frame(){}}</script>';
  try {
    const check = (source, timeline = film) => {
      writeFileSync(join(dir, 'card.html'), source);
      return pageSourceType(dir, 'film.html', timeline).then(type => type === 'static');
    };
    assert.ok(await check(script));
    for (const markup of ['<body onload="tick()">', '<meta http-equiv="refresh" content="1">']) {
      assert.equal(await check(script, markup + film), false);
      assert.equal(await check(markup + script), false);
    }
    for (const prefix of ['<canvas></canvas>', '<img src="a.png">', '<script src="extra.js"></script>', '<style>p{animation:fade 1s}</style>']) {
      assert.equal(await check(prefix + script), false);
    }
    assert.equal(await check(script.replace('{}', '{draw()}')), false);
    assert.equal(await check(script, '<style>iframe{transition:all .2s}</style>' + film), false);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('event capture discards speculative pictures on live-state or endpoint mismatch and propagates cancellation', async () => {
  const timing = [{ id: 'a', at: 0, end: 10 }];
  const shot = () => Promise.resolve(Buffer.from('picture'));
  const take = (frames, capture = shot, signal) => {
    const film = { page: { evaluate: async () => frames.shift() }, problems: [], externalRequests: new Set() };
    return captureEvents(film, 0, 30, at, async () => {}, capture, signal);
  };
  const key = { key: 'fixed' };
  assert.deepEqual(await take([timing, key, key]), [{ count: 30, image: await shot() }]);
  assert.equal(await take([timing, key, { key: 'changed' }]), null);
  let n = 0;
  assert.equal(await take([timing, key, key], async () => Buffer.from(String(n++))), null);
  assert.equal(await take([timing, null]), null);
  await assert.rejects(take([timing], shot, AbortSignal.abort()), { name: 'AbortError' });
});
