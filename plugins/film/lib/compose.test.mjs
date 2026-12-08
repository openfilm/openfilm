import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { composable, composePlan, composeRuns, linesOf, movedPiece, placed, positionOf } from './compose.mjs';
import { lookFilter, lookKind } from './browser-color.mjs';
import { filmHtml } from './film-doc.mjs';
import { render } from './render.mjs';
import { open } from './shared.mjs';

const hasFfmpeg = (() => { try { execFileSync('ffmpeg', ['-version'], { stdio: 'ignore' }); return true; } catch { return false; } })();
const ffmpeg = { skip: !hasFfmpeg && 'no ffmpeg', timeout: 300_000 };

/**
 * Each frame's PSNR between two renders, in dB (99 where they are the same). The test's lossless format tags no colour,
 * so footage read straight from its file keeps the file's tags and the browser's frames have none: a render whose tags
 * change partway. ffmpeg 9 builds its filters again at such a change, and psnr's log starts over with it; read without
 * that (`-reinit_filter 0`), every frame is compared.
 * @param {string} dir @param {string} a @param {string} b @returns {number[]}
 */
function psnrFrames(dir, a, b) {
  execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-reinit_filter', '0', '-i', a, '-reinit_filter', '0', '-i', b, '-lavfi', 'psnr=stats_file=psnr.log', '-f', 'null', '-'], { cwd: dir });
  return readFileSync(join(dir, 'psnr.log'), 'utf8').trim().split('\n').map((l) => (/psnr_avg:inf/.test(l) ? 99 : Number(/psnr_avg:([\d.]+)/.exec(l)?.[1])));
}

/** A layer as composeLayers makes one: composed (a look) unless `why`. */
const layer = (/** @type {Record<string, any>} */ over) => ({ id: 'v', kind: 'video', track: 1, order: 0, at: 0, end: 10, file: '/v.mp4', from: 0, speed: 1,
  box: { x: 0, y: 0, w: 640, h: 360 }, own: { w: 1280, h: 720 }, fit: 'cover', position: positionOf('50% 50%'), filter: '', why: [],
  look: { kind: lookKind({ codec_name: 'h264', pix_fmt: 'yuv420p', height: 720 }), cube: 'x.cube' }, ...over });

test('a clip\'s colors are learned through the CSS filters that change each pixel alone; a blur or a shadow is not a look', () => {
  assert.equal(lookFilter('none'), '');
  assert.equal(lookFilter('brightness(1.02) contrast(1.04) saturate(1.07)'), 'brightness(1.02) contrast(1.04) saturate(1.07)');
  assert.equal(lookFilter('grayscale(0.5) hue-rotate(30deg)'), 'grayscale(0.5) hue-rotate(30deg)');
  assert.equal(lookFilter('blur(2px)'), null);
  assert.equal(lookFilter('brightness(1.1) drop-shadow(rgb(0, 0, 0) 0px 4px 6px)'), null);
  assert.equal(lookFilter('url("#grade")'), null);
  /* a kind is the file's colors: an iPhone's HLG, and SD footage told by its size; 4:2:2 and 10-bit H.264 are not learned */
  assert.deepEqual(lookKind({ codec_name: 'hevc', pix_fmt: 'yuv420p10le', height: 3840, color_space: 'bt2020nc', color_primaries: 'bt2020', color_transfer: 'arib-std-b67', color_range: 'tv' }),
    { source: 'video', codec: 'hevc', depth: 10, matrix: 'bt2020nc', primaries: 'bt2020', transfer: 'arib-std-b67', range: 'tv' });
  assert.equal(lookKind({ codec_name: 'h264', pix_fmt: 'yuv420p', width: 640, height: 480 }, 'video', 'linux')?.matrix, 'smpte170m');
  assert.equal(lookKind({ codec_name: 'h264', pix_fmt: 'yuv420p', width: 854, height: 480 }, 'video', 'linux')?.matrix, 'smpte170m');
  /* on a Mac, footage that says no colors is learned in those its decoder takes, all three said: patches that left
     them unsaid would be guessed for by their own size and codec, not the footage's */
  const untagged = (/** @type {string} */ codec_name, /** @type {number} */ width, /** @type {number} */ height) => lookKind({ codec_name, pix_fmt: 'yuv420p', width, height }, 'video', 'darwin');
  const kind = (/** @type {string} */ codec, /** @type {string} */ primaries, /** @type {string} */ matrix) => ({ source: 'video', codec, depth: 8, matrix, primaries, transfer: 'bt709', range: 'tv' });
  assert.deepEqual(untagged('h264', 640, 480), kind('h264', 'smpte170m', 'smpte170m'));
  assert.deepEqual(untagged('h264', 854, 480), kind('h264', 'bt709', 'bt709'), 'between SD and HD the Mac\'s decoder takes BT.709\'s');
  assert.deepEqual(untagged('h264', 704, 576), kind('h264', 'bt470bg', 'smpte170m'), 'PAL\'s primaries at 704×576');
  assert.deepEqual(untagged('hevc', 854, 480), kind('hevc', 'smpte170m', 'smpte170m'), 'an HEVC by its height');
  assert.deepEqual(untagged('hevc', 1280, 720), kind('hevc', 'bt709', 'bt709'));
  /* one that says some keeps them, its matrix guessed by its height if unsaid, as before */
  assert.deepEqual(lookKind({ codec_name: 'h264', pix_fmt: 'yuv420p', width: 854, height: 480, color_transfer: 'bt709' }, 'video', 'darwin'),
    { source: 'video', codec: 'h264', depth: 8, matrix: 'smpte170m', primaries: null, transfer: 'bt709', range: 'tv' });
  assert.equal(lookKind({ codec_name: 'h264', pix_fmt: 'yuv422p', height: 1080 }), null);
  assert.equal(lookKind({ codec_name: 'h264', pix_fmt: 'yuv420p10le', height: 1080 }), null);
  /* AV1 (a screen recorder's, OBS's) and VP9 are learned too, of 8 bits or 10 */
  assert.deepEqual(lookKind({ codec_name: 'av1', pix_fmt: 'yuv420p', height: 1080, color_space: 'bt709', color_primaries: 'bt709', color_transfer: 'bt709', color_range: 'tv' }),
    { source: 'video', codec: 'av1', depth: 8, matrix: 'bt709', primaries: 'bt709', transfer: 'bt709', range: 'tv' });
  assert.deepEqual(lookKind({ codec_name: 'av1', pix_fmt: 'yuv420p10le', height: 2160, color_space: 'bt2020nc', color_primaries: 'bt2020', color_transfer: 'smpte2084', color_range: 'tv' }),
    { source: 'video', codec: 'av1', depth: 10, matrix: 'bt2020nc', primaries: 'bt2020', transfer: 'smpte2084', range: 'tv' });
  assert.deepEqual(lookKind({ codec_name: 'vp9', pix_fmt: 'yuv420p', height: 1080, color_space: 'bt709', color_range: 'pc' }),
    { source: 'video', codec: 'vp9', depth: 8, matrix: 'bt709', primaries: null, transfer: null, range: 'pc' });
  assert.deepEqual(lookKind({ codec_name: 'vp9', pix_fmt: 'yuv420p10le', height: 2160, color_space: 'bt2020nc', color_primaries: 'bt2020', color_transfer: 'arib-std-b67', color_range: 'tv' }),
    { source: 'video', codec: 'vp9', depth: 10, matrix: 'bt2020nc', primaries: 'bt2020', transfer: 'arib-std-b67', range: 'tv' });
  assert.equal(lookKind({ codec_name: 'vp9', pix_fmt: 'yuva420p', height: 1080 }), null, 'an alpha is drawn by the browser');
  assert.equal(lookKind({ codec_name: 'vp8', pix_fmt: 'yuv420p', height: 1080 }), null);
  /* on a Mac an AV1 or a VP9 that says no colors is learned in BT.709's at any size, as its decoder shows it */
  assert.deepEqual(untagged('av1', 640, 360), kind('av1', 'bt709', 'bt709'));
  assert.deepEqual(untagged('vp9', 854, 480), kind('vp9', 'bt709', 'bt709'));
  /* a still as its file says it: a frame taken from HLG footage, 16 bits and its cICP saying BT.2020 and HLG, is
     learned as such (the browser tone-maps it); a plain JPEG has no colors said */
  assert.deepEqual(lookKind({ pix_fmt: 'rgb48be', color_space: 'gbr', color_transfer: 'arib-std-b67', color_primaries: 'bt2020' }, 'image'),
    { source: 'image', codec: 'png', depth: 16, matrix: 'rgb', primaries: 'bt2020', transfer: 'arib-std-b67', range: 'pc' });
  assert.deepEqual(lookKind({ pix_fmt: 'yuvj420p', color_space: 'bt470bg' }, 'image'),
    { source: 'image', codec: 'png', depth: 8, matrix: 'rgb', primaries: null, transfer: null, range: 'pc' });
});

test('a picture lands where CSS fits it in its box: cover crops at its position, contain and fill fit inside', () => {
  assert.deepEqual(positionOf('50% 10%'), [{ kind: 'pct', v: 0.5 }, { kind: 'pct', v: 0.1 }]);
  assert.deepEqual(positionOf('12px -4px'), [{ kind: 'px', v: 12 }, { kind: 'px', v: -4 }]);
  assert.equal(positionOf('calc(50% + 2px) 0%'), null);
  /* a 2160 × 3840 phone clip covering a 1080 × 960 box, 15% down, at twice the stage's size (the user's film) */
  const phone = layer({ own: { w: 2160, h: 3840 }, box: { x: 0, y: 960, w: 1080, h: 960 }, position: positionOf('50% 15%') });
  assert.deepEqual(placed(phone, 2), { w: 2160, h: 3840, cx: 0, cy: 288, cw: 2160, ch: 1920, x: 0, y: 1920 });
  /* contained: smaller than the box, laid at its position in the room left */
  const wide = layer({ own: { w: 1920, h: 1080 }, box: { x: 100, y: 0, w: 400, h: 400 }, fit: 'contain', position: positionOf('50% 100%') });
  assert.deepEqual(placed(wide, 1), { w: 400, h: 225, cx: 0, cy: 0, cw: 400, ch: 225, x: 100, y: 175 });
  const stretched = layer({ own: { w: 100, h: 100 }, box: { x: 0, y: 0, w: 300, h: 150 }, fit: 'fill' });
  assert.deepEqual(placed(stretched, 1), { w: 300, h: 150, cx: 0, cy: 0, cw: 300, ch: 150, x: 0, y: 0 });
});

test('composed where every picture on is composed with pages only over them, and where that costs less than drawing', () => {
  const page = layer({ id: 'title', kind: 'page', track: 0, look: null });
  const video = layer({});
  const film = { stage: { w: 640, h: 360 }, ground: '0x000000', layers: [page, video] };
  assert.equal(composable(film, 1), true);
  /* a page under the footage, or a clip with an effect: drawn */
  assert.equal(composable({ ...film, layers: [{ ...page, track: 2 }, video] }, 1), false);
  assert.equal(composable({ ...film, layers: [page, { ...video, look: null, why: ['mask'] }] }, 1), false);
  const fps = 10, frames = 100;
  /* the pages a still title (one picture for all of it): every frame composed */
  const still = new Int32Array(frames).fill(1);
  assert.deepEqual(composeRuns(film, still, 0, frames, fps, 10, { grid: 10, least: 10, pixels: 640 * 360, workers: 1 }), [{ a: 0, b: 100, composed: true }]);
  /* pages that change on every frame of the second half: those drawn, their pictures cost what the frames do */
  const moving = Int32Array.from({ length: frames }, (_, f) => (f < 50 ? 1 : f + 2));
  assert.deepEqual(composeRuns(film, moving, 0, frames, fps, 10, { grid: 10, least: 10, pixels: 640 * 360, workers: 3 }), [{ a: 0, b: 50, composed: true }, { a: 50, b: 100, composed: false }]);
  /* a short last stretch whose pictures are drawn for the stretches before costs only its frames: composed */
  const tail = Int32Array.from({ length: 95 }, (_, f) => (f < 60 ? 1 : 2));
  assert.deepEqual(composeRuns(film, tail, 0, 95, fps, 9.5, { grid: 30, least: 30, pixels: 2160 * 3840, workers: 3 }), [{ a: 0, b: 95, composed: true }]);
});

test('a plan: each clip on its frames from the second it shows, the pages\' pictures over the frames each is on', () => {
  const a = layer({ id: 'a', at: 0, end: 1.5, from: 2, speed: 2 });
  const b = layer({ id: 'b', at: 1.5, end: 10, from: 0, order: 1 });
  const film = { stage: { w: 640, h: 360 }, ground: '0x000000', layers: [layer({ id: 'title', kind: 'page', track: 0, look: null, at: 0, end: 10 }), a, b] };
  const states = Int32Array.from({ length: 30 }, (_, f) => (f < 12 ? 1 : f < 20 ? 0 : 1));
  const plan = composePlan(film, states, 0, 10, 30, 10, 3);
  assert.equal(plan.frames, 20);
  assert.deepEqual(plan.pieces.map((p) => [p.layer.id, p.first, p.frames, Number(p.want.toFixed(3))]), [['a', 0, 5, 4], ['b', 5, 15, 0]]);
  assert.deepEqual(plan.pictures, [{ state: 1, runs: [[0, 2], [10, 20]], at: 10 }]);
});

test('a picture that moves is mapped by perspective from where its box is to where its motion puts it, each frame', () => {
  /* doubled about its middle, all along: fitted at twice the size (its file has the pixels), output pixel 0's center
     taken from the doubled picture's pixel 320 (2 past the clear margin), its frames one mapping (eval=init) */
  const zoomed = layer({ box: { x: 0, y: 0, w: 640, h: 360 }, motion: { runs: [[0, 30, -320, -180, 1280, 720, 1]], fade: null, length: 1, duration: 1 } });
  const doubled = movedPiece({ layer: zoomed, first: 0, frames: 30, want: 0, frame: 0 }, 1, { w: 640, h: 360 }, 30, 0);
  assert.deepEqual(doubled && { size: doubled.size, x: doubled.x, y: doubled.y }, { size: placed(zoomed, 2), x: 0, y: 0 });
  assert.equal(doubled?.once, 'format=gbrap,pad=1284:724:2:2:color=black@0');
  assert.equal(doubled?.each, "perspective=x0='322':y0='182':x1='1606':y1='182':x2='322':y2='906':x3='1606':y3='906':interpolation=linear:sense=source:eval=init,crop=640:360:0:0");
  /* moved right by 0 to 29 px over its frames, and faded in over its first 10: sampled from its file's own pixels
     (four times its box), a line of `in` a corner (frame 0 shows nothing, and keeps frame 1's), the mixer told each
     new amount at its frame's time; cropped to where it shows */
  const sliding = layer({ box: { x: 100, y: 100, w: 320, h: 180 }, motion: { runs: Array.from({ length: 30 }, (_, g) => [g, g + 1, 100 + g, 100, 320, 180, 1]), fade: [1 / 3, 0], length: 1, duration: 1 } });
  const slid = movedPiece({ layer: sliding, first: 0, frames: 30, want: 0, frame: 0 }, 1, { w: 640, h: 360 }, 30, 4);
  assert.deepEqual([slid?.x, slid?.y, slid?.size.w], [100, 99, 1280]);
  assert.match(slid?.each ?? '', /^perspective=x0='if\(lt\(in,3\),\(-0\.5\),7\.5\+\(-4\)\*in\)':y0='\(-0\.5\)':/);
  assert.match(slid?.each ?? '', /eval=frame,crop=350:182:0:0,sendcmd=c='0\.016667 colorchannelmixer@o4 aa 0\.1;0\.050000 colorchannelmixer@o4 aa 0\.2;/);
  assert.match(slid?.each ?? '', /,colorchannelmixer@o4=aa=0$/);
  /* its corner at 99.6 drawn at 100, as the browser snaps a held layer's place, its size kept (×1.5) */
  const snap = layer({ box: { x: 100, y: 100, w: 320, h: 180 }, motion: { runs: [[0, 30, 99.6, 100, 480, 270, 1]], fade: null, length: 1, duration: 1 } });
  const snappedPiece = movedPiece({ layer: snap, first: 0, frames: 30, want: 0, frame: 0 }, 1, { w: 640, h: 360 }, 30, 0);
  assert.match(snappedPiece?.each ?? '', /^perspective=x0='0\.166667':y0='0\.166667':x1='[\d.]+':y1='0\.166667'/);
  /* off the stage all along: nothing to lay */
  const gone = layer({ box: { x: 0, y: 0, w: 640, h: 360 }, motion: { runs: [[0, 30, 700, 0, 640, 360, 1]], fade: null, length: 1, duration: 1 } });
  assert.equal(movedPiece({ layer: gone, first: 0, frames: 30, want: 0, frame: 0 }, 1, { w: 640, h: 360 }, 30, 0), null);
  /* lines within a 512th: a constant, one line, two lines told apart by an if; counted from 1, as perspective counts
     its frames */
  assert.equal(linesOf([2, 2, 2], 1 / 512), '2');
  assert.equal(linesOf([1, 1.5, 2, 2.5], 1 / 512), '1+0.5*in');
  assert.equal(linesOf([0, 1, 2, 2, 2], 1 / 512), 'if(lt(in,3),0+1*in,2)');
  assert.equal(linesOf([0, 1, 2, 2, 2], 1 / 512, 1), 'if(lt(in,4),(-1)+1*in,2)');
});

test('pictures that move, scale and fade are composed by ffmpeg as the page draws them; one that turns is drawn', ffmpeg, async () => {
  const dir = process.env.KEEP_DIR || mkdtempSync(join(tmpdir(), 'of-compose-motion-'));
  try {
    mkdirSync(join(dir, 'assets'), { recursive: true });
    execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=size=1280x720:rate=30', '-t', '3', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '12',
      '-pix_fmt', 'yuv420p', '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', join(dir, 'assets', 'a.mp4')]);
    execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'gradients=size=400x300:seed=3', '-frames:v', '1', '-pix_fmt', 'rgb24', join(dir, 'assets', 'b.png')]);
    execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'gradients=size=300x200:seed=9', '-frames:v', '1', '-pix_fmt', 'rgb24', join(dir, 'assets', 'd.png')]);
    writeFileSync(join(dir, 'film.html'), filmHtml({ stage: { w: 640, h: 360 }, keyframes: {
      /* a slow push in across the clip, as a Ken Burns */
      kb: 'from { scale: 1; translate: 0 0 } to { scale: 1.15; translate: -24px 10px }',
      /* in from the left, growing, eased */
      slide: 'from { translate: -300px 0; scale: .6 } to { translate: 0 0; scale: 1 }',
      /* popping up past its size and back, coming into sight */
      pop: 'from { scale: .3; opacity: 0 } to { scale: 1; opacity: 1 }',
      spin: 'to { rotate: 30deg }',
    }, tracks: [
      { clips: [
        { id: 'c', src: 'assets/a.mp4', time: [0.5, 1.5], volume: 0, style: 'left: 40px; top: 200px; width: 240px; height: 135px; object-fit: cover; animation: pop .6s cubic-bezier(.2, .8, .2, 1.2) both' },
        { id: 'd', src: 'assets/d.png', at: 1.4, time: [0, 0.6], style: 'left: 400px; top: 220px; width: 200px; height: 120px; object-fit: cover; animation: spin 1s linear both' },
      ] },
      { clips: [{ id: 'b', src: 'assets/b.png', at: 0.2, time: [0, 0.8], overrides: [{ fade: [0.25, 0.25] }],
        style: 'left: 380px; top: 20px; width: 240px; height: 160px; object-fit: cover; filter: contrast(1.2); animation: slide .5s ease-out both' }] },
      { clips: [{ id: 'a', src: 'assets/a.mp4', time: [0, 2], volume: 0, style: 'left: 0px; top: 0px; width: 640px; height: 360px; object-fit: cover; animation: kb var(--clip-length) linear both' }] },
    ] }));
    const LOSSLESS = { video: ['-c:v', 'libx264', '-preset', 'ultrafast', '-qp', '0'], pix: 'scale=out_color_matrix=bt709:out_range=tv,format=yuv420p', tag: [] };
    const quiet = { silent: true, onProgress() {}, workers: 1, fps: 30, format: LOSSLESS };
    const made = await render([dir], { ...quiet, out: join(dir, 'composed.mp4') });
    const drawn = await render([dir], { ...quiet, out: join(dir, 'drawn.mp4'), compose: false });
    /* the first second composed, moving pictures and all; the second, where a picture turns, drawn (counted on a Mac,
       as the test above) */
    if (process.platform === 'darwin') assert.equal(made.composed, 30, made.lines.join('\n'));
    const frames = psnrFrames(dir, made.out, drawn.out);
    assert.equal(frames.length, 60);
    /* a picture in the wrong place by a pixel, a size or a fade off is far under this */
    assert.ok(Math.min(...frames) > 35, `the frame furthest apart: ${Math.min(...frames)} dB at ${frames.indexOf(Math.min(...frames))}; ${frames.map((v) => v.toFixed(1)).join(' ')}`);
  } finally {
    if (!process.env.KEEP_DIR) rmSync(dir, { recursive: true, force: true });
  }
});

test('a film of footage in boxes, a still and a title composed by ffmpeg is the film its page draws, frame by frame', ffmpeg, async () => {
  const dir = process.env.KEEP_DIR || mkdtempSync(join(tmpdir(), 'of-compose-film-'));
  try {
    mkdirSync(join(dir, 'assets'));
    execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=size=1280x720:rate=30', '-t', '3', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '12',
      '-pix_fmt', 'yuv420p', '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', join(dir, 'assets', 'a.mp4')]);
    execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'gradients=size=400x300:seed=3', '-frames:v', '1', '-pix_fmt', 'rgb24', join(dir, 'assets', 'b.png')]);
    /* an iPhone's kind of footage, HDR (HLG, 10 bits, BT.2020): where this browser plays HEVC */
    const hdr = process.platform === 'darwin';
    if (hdr) {
      execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=size=960x540:rate=30', '-t', '3', '-vf', 'format=yuv420p10le,setparams=color_primaries=bt2020:color_trc=arib-std-b67:colorspace=bt2020nc:range=tv',
        '-c:v', 'libx265', '-crf', '12', '-x265-params', 'log-level=error:colorprim=bt2020:transfer=arib-std-b67:colormatrix=bt2020nc:range=limited', '-tag:v', 'hvc1', join(dir, 'assets', 'c.mp4')]);
    }
    /* a title whose words change once, at a second */
    writeFileSync(join(dir, 'title.html'), '<!doctype html><body style="margin:0;background:transparent"><div id="t" style="position:absolute;left:40px;top:40px;font:bold 40px sans-serif;color:#fd2;-webkit-text-stroke:4px #000;paint-order:stroke fill">One</div>'
      + '<script>window.film = { duration: 3, width: 640, height: 360, frame(t) { document.getElementById("t").textContent = t < 1 ? "One" : "Two"; } };</script>');
    writeFileSync(join(dir, 'film.html'), filmHtml({ stage: { w: 640, h: 360 }, tracks: [
      { clips: [{ id: 'title', src: 'title.html', time: [0, 2] }] },
      { clips: [
        { id: 'a', src: 'assets/a.mp4', time: [0.4, 2.4], volume: 0, style: 'left: 0px; top: 0px; width: 320px; height: 180px; object-fit: cover; object-position: 30% 50%; filter: brightness(0.9) saturate(1.3)' },
        { id: 'b', src: 'assets/b.png', time: [0, 2], style: 'left: 320px; top: 0px; width: 320px; height: 180px; object-fit: cover; filter: contrast(1.2)' },
      ] },
      { clips: hdr ? [{ id: 'c', src: 'assets/c.mp4', time: [0.2, 2.2], volume: 0, style: 'left: 0px; top: 180px; width: 640px; height: 180px; object-fit: cover; object-position: 50% 20%' }] : [] },
    ] }));
    const LOSSLESS = { video: ['-c:v', 'libx264', '-preset', 'ultrafast', '-qp', '0'], pix: 'scale=out_color_matrix=bt709:out_range=tv,format=yuv420p', tag: [] };
    const quiet = { silent: true, onProgress() {}, workers: 1, fps: 30, format: LOSSLESS };
    /** @type {number[]} */
    const told = [];
    const made = await render([dir], { ...quiet, out: join(dir, 'composed.mp4'), onProgress: (/** @type {number} */ done) => told.push(done) });
    /* its frames told as ffmpeg writes them, not a part at a time, and never going back */
    assert.ok(told.some((n) => n > 0 && n < 60), `progress on the way: ${told.join(',')}`);
    assert.deepEqual(told, [...told].sort((a, b) => a - b));
    assert.equal(told.at(-1), 60);
    const drawn = await render([dir], { ...quiet, out: join(dir, 'drawn.mp4'), compose: false });
    assert.equal(drawn.composed, undefined);
    assert.equal(made.composed, 60, made.lines.join('\n'));
    /* the title's two pictures, each drawn once */
    assert.ok(made.lines.some((l) => /60 of them composed by ffmpeg, the pages over them drawn 2 times/.test(l)), made.lines.join('\n'));
    const frames = psnrFrames(dir, made.out, drawn.out);
    assert.equal(frames.length, 60);
    /* a picture missing, a frame a cut off or the wrong title is under 25 dB */
    assert.ok(Math.min(...frames) > 35, `the frame furthest apart: ${Math.min(...frames)} dB at ${frames.indexOf(Math.min(...frames))}`);
  } finally {
    if (!process.env.KEEP_DIR) rmSync(dir, { recursive: true, force: true });
  }
});

/** The video encoders this ffmpeg has. */
const encodersHere = hasFfmpeg ? execFileSync('ffmpeg', ['-hide_banner', '-encoders'], { encoding: 'utf8' }) : '';

test('AV1 and VP9 footage composed by ffmpeg is the footage its page draws: each learned in its own codec', {
  ...ffmpeg, skip: ffmpeg.skip || (!/libsvtav1|libaom-av1/.test(encodersHere) && 'no AV1 encoder') || (!/libvpx-vp9/.test(encodersHere) && 'no VP9 encoder'),
}, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'of-compose-av1-'));
  try {
    mkdirSync(join(dir, 'assets'));
    const av1 = /libsvtav1/.test(encodersHere) ? ['-c:v', 'libsvtav1', '-preset', '10', '-crf', '20'] : ['-c:v', 'libaom-av1', '-cpu-used', '8', '-crf', '20', '-b:v', '0'];
    /* a screen recording's kind: AV1 of 8 bits, BT.709; and a VP9 of 10 bits (profile 2) */
    execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=size=640x360:rate=30', '-t', '2', ...av1,
      '-pix_fmt', 'yuv420p', '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', join(dir, 'assets', 'a.mp4')]);
    execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=size=640x360:rate=30', '-t', '2', '-c:v', 'libvpx-vp9', '-crf', '20', '-b:v', '0',
      '-row-mt', '1', '-deadline', 'realtime', '-cpu-used', '8', '-pix_fmt', 'yuv420p10le', '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', join(dir, 'assets', 'b.webm')]);
    writeFileSync(join(dir, 'film.html'), filmHtml({ stage: { w: 640, h: 360 }, tracks: [{ clips: [
      { id: 'a', src: 'assets/a.mp4', time: [0, 1], volume: 0, style: 'left: 0px; top: 0px; width: 640px; height: 360px; object-fit: cover' },
      { id: 'b', src: 'assets/b.webm', time: [1, 2], at: 1, volume: 0, style: 'left: 0px; top: 0px; width: 640px; height: 360px; object-fit: cover; filter: saturate(1.2)' },
    ] }] }));
    /* what the browser reads of each file: each clip its own second of the film (one it cannot read says so here) */
    const s = await open(dir);
    try {
      const read = await s.film.page.evaluate(() => ({
        spans: window.__filmSpans().map((c) => [c.id, c.at, c.end, c.native]),
        av1: document.createElement('video').canPlayType('video/mp4; codecs="av01.0.04M.08"'),
        vp9: document.createElement('video').canPlayType('video/webm; codecs="vp09.02.10.10"'),
      }));
      assert.deepEqual(read.spans.map(([id, at, end]) => [id, at, end]), [['a', 0, 1], ['b', 1, 2]], JSON.stringify(read));
    } finally { await s.close(); }
    const LOSSLESS = { video: ['-c:v', 'libx264', '-preset', 'ultrafast', '-qp', '0'], pix: 'scale=out_color_matrix=bt709:out_range=tv,format=yuv420p', tag: [] };
    const quiet = { silent: true, onProgress() {}, workers: 1, fps: 30, format: LOSSLESS };
    const made = await render([dir], { ...quiet, out: join(dir, 'composed.mp4') });
    const drawn = await render([dir], { ...quiet, out: join(dir, 'drawn.mp4'), compose: false });
    const said = `composed: ${made.lines.join(' / ')}\ndrawn: ${drawn.lines.join(' / ')}`;
    /* composed where the browser's probe lets it, as the test above: on a Mac both; every frame composed is the
       browser's, below */
    if (process.platform === 'darwin') assert.ok((made.composed ?? 0) >= 30, said);
    const frames = psnrFrames(dir, made.out, drawn.out);
    assert.equal(frames.length, 60, said);
    assert.ok(Math.min(...frames) > 35, `the frame furthest apart: ${Math.min(...frames)} dB at ${frames.indexOf(Math.min(...frames))}`);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('composed from the film a host serves (its edit), not the film.html on disk', ffmpeg, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'of-compose-timeline-'));
  try {
    mkdirSync(join(dir, 'assets'));
    execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=size=640x360:rate=30', '-t', '2', '-c:v', 'libx264', '-crf', '12', '-pix_fmt', 'yuv420p', join(dir, 'assets', 'a.mp4')]);
    const film = (/** @type {number[]} */ time, /** @type {string} */ style) => filmHtml({ stage: { w: 640, h: 360 }, tracks: [{ clips: [{ id: 'a', src: 'assets/a.mp4', time, volume: 0, style }] }] });
    /* on disk the clip plays its first second in the left half; the edit being exported plays from half a second on,
       in the right half, darker */
    writeFileSync(join(dir, 'film.html'), film([0, 1], 'left: 0px; top: 0px; width: 320px; height: 360px; object-fit: cover'));
    const timeline = film([0.5, 1.5], 'left: 320px; top: 0px; width: 320px; height: 360px; object-fit: cover; filter: brightness(0.6)');
    const LOSSLESS = { video: ['-c:v', 'libx264', '-preset', 'ultrafast', '-qp', '0'], pix: 'scale=out_color_matrix=bt709:out_range=tv,format=yuv420p', tag: [] };
    const quiet = { silent: true, onProgress() {}, workers: 1, fps: 30, format: LOSSLESS, timeline };
    const made = await render([dir], { ...quiet, out: join(dir, 'composed.mp4') });
    const drawn = await render([dir], { ...quiet, out: join(dir, 'drawn.mp4'), compose: false });
    /* ffmpeg composes where the browser's probe lets it: on the CI's Linux and Windows (software WebGL) it declines and the
       browser draws, which the comparison below still holds. Counted on a Mac (to look into: why the probe declines there) */
    if (process.platform === 'darwin') assert.equal(made.composed, 30, made.lines.join('\n'));
    const frames = psnrFrames(dir, made.out, drawn.out);
    assert.ok(Math.min(...frames) > 35, `the frame furthest apart: ${Math.min(...frames)} dB`);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
