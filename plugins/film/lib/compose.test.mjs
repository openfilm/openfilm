import { test } from 'node:test';
import assert from 'node:assert/strict';
import child, { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { runInNewContext } from 'node:vm';
import { crc32, deflateSync } from 'node:zlib';
import { blocksEveryRun, composeFrames, COMPOSE_INPUTS, backdropConflicts, composable, compose, composeFilm, composeGraph, composeInputs, composeLayers, composeParts, composePlan, composeRuns, composeWindow, continuousFootage, hasCompositionWindow, linesOf, movedPiece, nv12Footage, p010Turn, pageStates, placed, positionOf, sparseRecording, uprightRaster } from './compose.mjs';
import { FootageDecodeError } from './encoder-wait.mjs';
import { straight } from './direct.mjs';
import { lookFilter, lookKind, looksDir } from './browser-color.mjs';
import { filmHtml } from './film-doc.mjs';
import { FRAMES_709 } from 'openfilm/kernel/encoders';
import { framing } from '../server/exports.mjs';
import { phoneWorkers, render } from './render.mjs';
import { open } from './shared.mjs';

const hasFfmpeg = (() => { try { execFileSync('ffmpeg', ['-version'], { stdio: 'ignore' }); return true; } catch { return false; } })();
const ffmpeg = { skip: !hasFfmpeg && 'no ffmpeg', timeout: 300_000 };

test('composeLayers probes selected files once in bounded parallel and keeps layer order and fallback checks', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'film-layer-probes-'));
  const asked = [];
  let busy = 0, peak = 0;
  const mock = t.mock.method(child, 'execFile', (name, args, { signal }, reply) => {
    assert.equal(name, 'ffprobe');
    const file = basename(args.at(-1));
    asked.push(file);
    assert.equal(args.includes('-read_intervals'), file === 'photo.png');
    peak = Math.max(peak, ++busy);
    const done = setImmediate(() => {
      busy--;
      signal?.removeEventListener('abort', abort);
      if (file === 'unreadable.mp4') { reply(new Error('ffprobe failed')); return; }
      const streams = file === 'song.mp4' ? [] : [{ codec_name: 'unsupported' }];
      reply(null, JSON.stringify({ streams, frames: [{ side_data_list: [{ side_data_type: 'ICC profile' }] }] }));
    });
    const abort = () => { clearImmediate(done); busy--; reply(signal.reason); };
    signal?.addEventListener('abort', abort, { once: true });
  });
  t.after(() => {
    mock.mock.restore();
    syncBuiltinESMExports();
    rmSync(root, { recursive: true, force: true });
  });
  syncBuiltinESMExports();
  const grade = { src: 'original.mp4', style: '--of-lut: url(look.cube);' };
  const clips = [
    { id: 'before', at: 0, end: 1 }, { id: 'first', at: 0, end: 1.01 }, { id: 'repeat', src: './first.mp4' },
    { id: 'photo', src: 'photo.png' }, { id: 'again', src: './photo.png' }, { id: 'song' },
    { id: 'page', src: 'title.html' }, { id: 'last', at: 1.5 }, { id: 'after', at: 1.51 },
    { id: 'remote', src: 'https://example.invalid/local.mp4' }, { id: 'missing' },
    { id: 'graded', ...grade }, { id: 'gradedAgain', ...grade }, { id: 'unreadable' },
  ].map(c => ({ src: c.id + '.mp4', at: 1, end: 3, ...c }));
  for (const file of ['before.mp4', 'first.mp4', 'photo.png', 'song.mp4', 'last.mp4', 'after.mp4', 'local.mp4', 'original.mp4', 'unreadable.mp4']) {
    writeFileSync(join(root, file), '');
  }
  const timeline = filmHtml({ stage: { w: 640, h: 360 }, tracks: [{ clips: clips.map(({ id, src, style }) => ({ id, src, style, time: [0, 3] })) }] });
  const layers = clips.map(({ id, src, at, end }, order) => ({
    id, track: 1, order, at, end, kind: src.endsWith('.png') ? 'still' : src.endsWith('.html') ? 'page' : 'video',
    rect: [0, 0, 640, 360], w: 640, h: 360, fit: 'cover', position: '50% 50%', filter: 'none', why: [],
  }));
  const film = { page: { evaluate: async () => ({ depth: 'none', picture: 'none', ground: 'rgb(0, 0, 0)', layers }) } };
  const run = options => composeLayers(film, {
    root, entry: 'film.html', timeline, rate: { fps: 2, num: 2, den: 1 }, duration: 3, f0: 2, f1: 4,
    cameraCopies: new Map([[join(root, 'last.mp4'), join(root, 'copy.mp4')]]),
    graded: () => ({ file: join(root, 'graded.mp4'), from: 0 }), ...options,
  });
  const cancel = new AbortController();
  const stopped = run({ signal: cancel.signal });
  await new Promise(setImmediate);
  cancel.abort();
  await assert.rejects(stopped, { name: 'AbortError' });
  assert.deepEqual(asked, ['first.mp4', 'photo.png', 'song.mp4']);
  assert.equal(busy, 0);
  asked.length = 0;
  const progress = [];
  const result = await run({ onLayer: (index, total) => progress.push([index, total]) });
  assert.equal(peak, 3);
  assert.deepEqual(progress, clips.map((_, i) => [i, clips.length]));
  assert.deepEqual(asked, ['first.mp4', 'photo.png', 'song.mp4', 'copy.mp4', 'original.mp4', 'unreadable.mp4', 'graded.mp4']);
  assert.deepEqual(result.layers.map(l => l.id), ['first', 'repeat', 'photo', 'again', 'page', 'last', 'remote', 'missing', 'graded', 'gradedAgain', 'unreadable']);
  assert.deepEqual(result.layers.find(l => l.id === 'unreadable').why, ['a video not read']);
  assert.deepEqual(result.layers.find(l => l.id === 'photo').why, ['a still with an embedded color profile']);
  for (const id of ['remote', 'missing']) assert.deepEqual(result.layers.find(l => l.id === id).why, ['a file not here']);
  assert.equal(await run({ cameraCopies: new Map([[join(root, 'last.mp4'), join(root, 'song.mp4')]]) }), null);
  const whole = await run({ f0: undefined, f1: undefined });
  assert.ok(whole.layers.some(l => l.id === 'before') && whole.layers.some(l => l.id === 'after'));
  if (process.platform === 'win32') {
    // A page behind the only visible footage makes any grade or chart work
    // fruitless. Move it above the footage but below an audio-only MP4.
    const page = { ...layers.find(l => l.id === 'page'), track: 2 };
    const song = { ...layers.find(l => l.id === 'song'), track: 0 };
    layers.splice(0, layers.length, page, song, layers.find(l => l.id === 'graded'));
    asked.length = 0;
    const blocked = await run({ grid: 2 });
    assert.deepEqual(blocked.layers.map(l => l.id), ['page', 'graded']);
    assert.deepEqual(asked, ['song.mp4', 'original.mp4']);
    let closed = 0;
    const fallback = [];
    assert.equal(await composeFilm({
      calibration: { ...film, close: async () => { closed++; } }, root, entry: 'film.html', timeline,
      f0: 2, f1: 4, rate: { fps: 2, num: 2, den: 1 }, end: 3, second: 2, workers: 1,
      onFallback: (at, end, reason) => fallback.push([at, end, reason]),
    }), null);
    assert.equal(closed, 1);
    assert.deepEqual(fallback, [[1, 3, 'authored-page']]);
    page.track = 0;
    asked.length = 0;
    await run({ grid: 2 });
    assert.deepEqual(asked, ['song.mp4', 'original.mp4', 'graded.mp4']);
  }
});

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

test('moving pages over footage stop planning only after the grid is too expensive to compose', async () => {
  const fps = 30000 / 1001, f0 = 43, f1 = f0 + 125, duration = f1 / fps;
  const title = layer({ id: 'title', kind: 'page', track: 0, look: null });
  const film = { stage: { w: 640, h: 360 }, ground: '0x000000', layers: [title, layer({})] };
  const how = { grid: 30, least: 30, pixels: 640 * 360, workers: 3 };
  const plan = { ...how, film, overFootage: true };
  // Run the actual browser callback in its own realm. Five moving frames and a previously
  // drawn title still fit. Six moving frames alone exceed the budget, even if the rest stand.
  const read = async (options, failAt = -1) => {
    const calls = [];
    let f, moving, markup = 0, captions = 0;
    const doc = {
      querySelector: () => moving && f % 2 === 0,
      getAnimations: () => moving ? [{ effect: { getComputedTiming: () => ({ progress: 0 }) } }] : [],
      documentElement: { get outerHTML() { markup++; return f >= 66 && f !== 89 ? 'B' : 'A'; } },
    };
    const clip = { ...title, el: { style: { visibility: 'visible' }, getAttribute: () => '' }, win: { document: doc } };
    const window = {
      __filmEditor: { stage: { clips: () => [clip] } },
      film: { frame(t) {
        f = Math.round(t * fps) - f0;
        if (f === failAt) throw new Error('page failed at ' + f);
        moving = (f >= 30 && f < 35) || (f >= 60 && f < 66) || f >= 120;
      } },
      filmHost: { settle: () => calls.push(f) },
    };
    const document = { querySelectorAll: () => { captions++; return []; } };
    const page = { evaluate: (fn, groups) => runInNewContext(`(${fn})(groups)`, { window, document, groups }) };
    const states = await pageStates({ page }, f0, f1, fps, duration, options);
    return { states, calls, markup, captions, runs: composeRuns(film, states, f0, f1, fps, duration, how) };
  };
  const full = await read(undefined), fast = await read(plan);
  assert.equal(full.calls.length, 125);
  assert.deepEqual(fast.runs, full.runs);
  assert.deepEqual(fast.runs.map(r => [r.a - f0, r.b - f0, r.composed]), [
    [0, 60, true], [60, 90, false], [90, 120, true], [120, 125, false],
  ]);
  // Settle the last time of both the full grid and the five-frame tail.
  assert.deepEqual(fast.calls, full.calls.filter(f => f < 66 || (f >= 89 && f <= 120) || f === 124));
  assert.equal(fast.markup, 86);
  assert.equal(fast.captions, fast.markup);
  assert.equal(new Set(fast.states.subarray(60, 89)).size, 29);
  assert.equal(fast.states[89], fast.states[0]);
  assert.notEqual(fast.states[90], fast.states[0]);
  assert.equal(fast.states[90], fast.states[119]);
  assert.deepEqual((await read({ ...plan, overFootage: false })).calls, full.calls);
  await assert.rejects(read(plan, 89), /page failed at 89/);
});

test('a caption\'s CSS animation is a different picture while it runs and one picture once it settles', async () => {
  const fps = 10, f0 = 0, f1 = 30, duration = 3;
  const word = { id: 'word' };
  let frame = 0, captionHtml = '', animations = [];
  const caption = {
    get outerHTML() { return captionHtml; },
    querySelectorAll: () => [word],
    getAnimations: ({ subtree } = {}) => { assert.equal(subtree, true); return animations; },
  };
  const window = {
    __filmEditor: { stage: { clips: () => [] } },
    film: { frame(t) {
      frame = Math.round(t * fps);
      const on = frame >= 2 && frame < 20;
      captionHtml = on ? '<div class="cue"><span class="cue-text"><span class="cue-words">Animated caption</span></span></div>' : '';
      if (!on) { animations = []; return; }
      // An entrance fade over frames 2..7, then held at its end (as fill: both does).
      const progress = Math.min(1, (frame - 2) / 5);
      animations = [{ animationName: 'fade', effect: { target: word, pseudoElement: null,
        getComputedTiming: () => ({ progress, currentIteration: 0 }) } }];
    } },
  };
  const document = { querySelectorAll: (sel) => (sel === '[data-film-captions]' && captionHtml ? [caption] : []) };
  const page = { evaluate: (fn, groups) => runInNewContext(`(${fn})(groups)`, { window, document, groups }) };
  const states = await pageStates({ page }, f0, f1, fps, duration);
  assert.equal(new Set(states.subarray(2, 8)).size, 6, 'each frame of the fade is its own picture');
  assert.equal(new Set(states.subarray(7, 20)).size, 1, 'the rest of the cue is one picture');
  assert.equal(states[0], 0);
  assert.equal(states[1], 0);
  assert.equal(states[20], 0, 'no caption again once it is gone');
});

test('caption motion digests every layer, target and loop iteration, while still captions stay one picture', async () => {
  const fps = 10, f0 = 0, f1 = 12, duration = 1.2;
  const wordA = { id: 'a' }, wordB = { id: 'b' }, other = { id: 'c' };
  const captionA = {
    outerHTML: '<div class="cue"><span class="cue-text"><span class="cue-words"><span>A</span><span>B</span></span></span></div>',
    querySelectorAll: () => [wordA, wordB],
    getAnimations: () => animationsA,
  };
  const captionB = {
    outerHTML: '<div class="cue"><span class="cue-text"><span class="cue-words">Other</span></span></div>',
    querySelectorAll: () => [other],
    getAnimations: () => animationsB,
  };
  let animationsA = [], animationsB = [];
  const anim = (target, name, progress, iteration) => ({ animationName: name,
    effect: { target, pseudoElement: null, getComputedTiming: () => ({ progress, currentIteration: iteration }) } });
  const same = () => [anim(wordA, 'wave', 0.5, 1), anim(wordB, 'wave', 0.5, 1)];
  const animationAt = (frame) => {
    animationsA = [];
    animationsB = [];
    if (frame === 0) animationsA = [anim(wordA, 'wave', 0.2, 0), anim(wordB, 'wave', 0.8, 0)];
    else if (frame === 1) animationsA = [anim(wordA, 'wave', 0.8, 0), anim(wordB, 'wave', 0.2, 0)];
    else if (frame === 2) animationsA = [anim(wordA, 'wave', 0.5, 0), anim(wordB, 'wave', 0.5, 0)];
    else if (frame <= 4) animationsA = same();
    else if (frame <= 7) {
      animationsA = same();
      animationsB = [anim(other, 'loop', frame === 5 ? 0.1 : 0.9, 0)];
    }
  };
  const window = {
    __filmEditor: { stage: { clips: () => [] } },
    film: { frame(t) { animationAt(Math.round(t * fps)); } },
  };
  const document = { querySelectorAll: (sel) => (sel === '[data-film-captions]' ? [captionA, captionB] : []) };
  const page = { evaluate: (fn, groups) => runInNewContext(`(${fn})(groups)`, { window, document, groups }) };
  const states = await pageStates({ page }, f0, f1, fps, duration);
  assert.notEqual(states[0], states[1], 'the same progress on two targets is not the same picture');
  assert.notEqual(states[2], states[3], 'a loop\'s next iteration is a different picture');
  assert.equal(states[3], states[4], 'the same loop progress and iteration is one picture');
  assert.notEqual(states[5], states[4], 'a second caption track\'s animation changes the picture');
  assert.notEqual(states[5], states[6], 'its progress changes the picture');
  assert.equal(states[6], states[7], 'its settled loop is one picture');
  assert.equal(new Set(states.subarray(8, 12)).size, 1, 'captions with no animations are one picture');
});

test('an animated caption keeps its animation in composed frames instead of freezing at its first frame', { ...ffmpeg }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'of-animated-caption-'));
  try {
    mkdirSync(join(dir, 'captions'));
    /* A dark still gradient behind the caption, so its growing brightness can be read from the frames. */
    execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'gradients=size=320x180:c0=0x1a2a3a:c1=0x24384a',
      '-frames:v', '1', '-pix_fmt', 'rgb24', join(dir, 'base.png')]);
    writeFileSync(join(dir, 'captions', 'c.vtt'), ['WEBVTT', '', 'STYLE', '@keyframes cueIn { from { opacity: 0 } }',
      '::cue { font: 700 24px sans-serif; color: #ffffff; background: rgba(0, 0, 0, 0.6); padding: 3px 8px; animation: cueIn 0.3s linear both; }',
      '', '00:00:00.200 --> 00:00:01.200', 'Animated caption', ''].join('\n'));
    writeFileSync(join(dir, 'film.html'), filmHtml({ stage: { w: 320, h: 180 }, tracks: [
      { captions: { src: 'captions/c.vtt', kind: 'captions' } },
      { clips: [{ id: 'base', src: 'base.png', time: [0, 1.5] }] },
    ] }));
    const routes = [];
    const result = await render([dir], { fps: 10, workers: 1, hardware: false, silent: true, out: join(dir, 'out.mp4'),
      onProgress() {}, onChunkRoute: (r) => { if (r) routes.push(r); } });
    assert.ok(result.composed > 0, 'the film went through composition');
    assert.ok(routes.some((r) => r.route === 'composition' && r.state === 'completed'), JSON.stringify(routes));
    const raw = execFileSync('ffmpeg', ['-v', 'error', '-i', result.out, '-vf', 'format=gray', '-f', 'rawvideo', '-'], { maxBuffer: 20 * 1024 * 1024 });
    const W = 320, H = 180, N = W * H;
    /* The brightest caption pixel of a frame, in the band the caption sits in. */
    const brightest = (/** @type {number} */ n) => {
      let max = 0;
      for (let y = 110; y < 172; y++) for (let x = 20; x < 300; x++) max = Math.max(max, raw[n * N + y * W + x]);
      return max;
    };
    /* cue at 0.2s, fade over 0.3s at 10 fps: frame 2 is transparent, 3 and 4 grow, 5 is whole, 12 is gone */
    const at = [2, 3, 4, 5, 10, 12].map(brightest);
    assert.ok(at[0] < 80, `caption invisible at its first frame: ${at[0]}`);
    assert.ok(at[1] > at[0] + 30 && at[2] > at[1] + 30, `the fade grows in composed frames: ${at.slice(0, 3)}`);
    assert.ok(at[3] > 200 && at[4] > 200, `the caption reaches its full opacity: ${at.slice(3, 5)}`);
    assert.ok(at[5] < 80, `the caption leaves after its cue: ${at[5]}`);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('a looping animation on a caption word keeps moving in composed frames', { ...ffmpeg }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'of-looping-caption-'));
  try {
    mkdirSync(join(dir, 'captions'));
    execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'gradients=size=320x180:c0=0x1a2a3a:c1=0x24384a',
      '-frames:v', '1', '-pix_fmt', 'rgb24', join(dir, 'base.png')]);
    writeFileSync(join(dir, 'captions', 'c.vtt'), ['WEBVTT', '', 'STYLE', '@keyframes twinkle { 0%, 100% { opacity: 0.25 } 50% { opacity: 1 } }',
      '::cue { font: 700 24px sans-serif; color: #ffffff; background: rgba(0, 0, 0, 0.6); padding: 3px 8px; }',
      '::cue(.twinkle) { animation: twinkle 0.2s linear infinite; }', '', '00:00:00.200 --> 00:00:01.200', '<c.twinkle>Looping</c>', ''].join('\n'));
    writeFileSync(join(dir, 'film.html'), filmHtml({ stage: { w: 320, h: 180 }, tracks: [
      { captions: { src: 'captions/c.vtt', kind: 'captions' } },
      { clips: [{ id: 'base', src: 'base.png', time: [0, 1.5] }] },
    ] }));
    const routes = [];
    const result = await render([dir], { fps: 10, workers: 1, hardware: false, silent: true, out: join(dir, 'out.mp4'),
      onProgress() {}, onChunkRoute: (r) => { if (r) routes.push(r); } });
    assert.ok(result.composed > 0, 'the film went through composition');
    assert.ok(routes.some((r) => r.route === 'composition' && r.state === 'completed'), JSON.stringify(routes));
    const raw = execFileSync('ffmpeg', ['-v', 'error', '-i', result.out, '-vf', 'format=gray', '-f', 'rawvideo', '-'], { maxBuffer: 20 * 1024 * 1024 });
    const W = 320, H = 180, N = W * H;
    const brightest = (/** @type {number} */ n) => {
      let max = 0;
      for (let y = 110; y < 172; y++) for (let x = 20; x < 300; x++) max = Math.max(max, raw[n * N + y * W + x]);
      return max;
    };
    /* The word's loop is 0.2 s: at 10 fps its frames alternate between 25% and full opacity. */
    const at = Array.from({ length: 10 }, (_, i) => brightest(2 + i));
    assert.ok(Math.max(...at) > 180, `the loop reaches full opacity: ${at}`);
    assert.ok(Math.min(...at) < 120, `the loop returns to its faint phase: ${at}`);
    assert.ok(new Set(at).size >= 2, `the loop never freezes at its first frame: ${at}`);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('a cropped page picture is scaled to its box and laid over the stage at that offset', () => {
  const size = { w: 160, h: 90 };
  const film = { stage: size, ground: '0x000000', layers: [] };
  const plan = { frames: 8, pieces: [], pictures: [{ state: 3, at: 0, runs: [[0, 8]] }] };
  const box = { x: 12, y: 46, w: 100, h: 24 };
  const how = { size, scale: 1, rate: { fps: 24, num: 24, den: 1 } };
  const cropped = composeGraph(plan, film, { ...how, pictures: new Map([[3, { file: '/tmp/caption.png', box }]]) });
  assert.deepEqual(cropped.inputs, ['-i', '/tmp/caption.png']);
  assert.match(cropped.graph, /\[0:v:0\]scale=100:24,format=gbrap\[q0\]/);
  assert.match(cropped.graph, /\[b0\]\[q0\]overlay=x=12:y=46:format=gbrp:eof_action=repeat:enable='between\(n,0,7\)'\[b1\]/);
  const full = composeGraph(plan, film, { ...how, pictures: new Map([[3, '/tmp/caption.png']]) });
  assert.match(full.graph, /\[0:v:0\]scale=160:90,format=gbrap\[q0\]/);
  assert.match(full.graph, /\[b0\]\[q0\]overlay=format=gbrp/);
});

test('a cropped caption PNG lands at its box on the composed frame', { ...ffmpeg }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'of-crop-picture-'));
  try {
    const size = { w: 64, h: 36 }, file = join(dir, 'caption.png');
    execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=red:s=30x8', '-frames:v', '1', '-pix_fmt', 'rgba', file]);
    const box = { x: 10, y: 20, w: 30, h: 8 };
    const plan = { frames: 1, pieces: [], pictures: [{ state: 1, at: 0, runs: [[0, 1]] }] };
    const film = { stage: size, ground: '0x000000', layers: [] };
    const { data } = await composeFrames(plan, film, { size, scale: 1, rate: { fps: 30, num: 30, den: 1 },
      pictures: new Map([[1, { file, box }]]) });
    const N = size.w * size.h;
    assert.equal(data.length, N * 3);
    const at = (x, y) => ({ g: data[y * size.w + x], b: data[N + y * size.w + x], r: data[2 * N + y * size.w + x] });
    const inside = at(box.x + box.w - 1, box.y + box.h - 1), outside = at(box.x - 1, box.y);
    assert.ok(inside.r > 200 && inside.g < 40 && inside.b < 40, JSON.stringify(inside));
    assert.ok(outside.r < 20 && outside.g < 20 && outside.b < 20, JSON.stringify(outside));
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('a composed caption frame is captured from its caption band, not the whole stage', { ...ffmpeg, timeout: 120_000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'of-caption-band-'));
  let composed = null, session = null;
  try {
    mkdirSync(join(dir, 'captions'));
    /* a still background (not moving footage): the layer plan validates without a colour cache from an earlier run */
    execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'gradients=size=320x180:c0=0x1a2a3a:c1=0x24384a',
      '-frames:v', '1', '-pix_fmt', 'rgb24', join(dir, 'base.png')]);
    writeFileSync(join(dir, 'captions', 'c.vtt'), ['WEBVTT', '', 'STYLE', '@keyframes cueIn { from { opacity: 0 } }',
      '::cue { font: 700 16px sans-serif; color: #ffffff; background: rgba(0, 0, 0, 0.6); animation: cueIn 0.3s linear both; }',
      '', '00:00:00.200 --> 00:00:01.200', 'Animated caption', ''].join('\n'));
    writeFileSync(join(dir, 'film.html'), filmHtml({ stage: { w: 320, h: 180 }, tracks: [
      { captions: { src: 'captions/c.vtt', kind: 'captions' } },
      { clips: [{ id: 'base', src: 'base.png', time: [0, 1.5] }] },
    ] }));
    session = await open(dir);
    const size = { w: 320, h: 180 }, rate = { fps: 10, num: 10, den: 1 };
    const renderer = await session.film.gpu().catch(() => '');
    composed = await composeFilm({ browser: session.browser, site: session.site, entry: session.entry, root: session.root, dir: session.dir,
      renderer, scale: 1, size, rate, f0: 0, f1: 15, end: 1.5, second: 10, workers: 1, graded: () => null });
    assert.ok(composed, 'the film composes');
    const state = composed.states[3];
    assert.ok(state > 0, 'the animated caption has a picture');
    const pic = await composed.picture(3, state);
    assert.equal(typeof pic, 'object');
    assert.ok(pic.box.x >= 0 && pic.box.y >= 0 && pic.box.x + pic.box.w <= size.w && pic.box.y + pic.box.h <= size.h);
    assert.ok(pic.box.w * pic.box.h < size.w * size.h * 0.75, `the picture is cropped: ${JSON.stringify(pic.box)}`);
    const png = readFileSync(pic.file);
    assert.ok(Math.abs(png.readUInt32BE(16) - pic.box.w) <= 1 && Math.abs(png.readUInt32BE(20) - pic.box.h) <= 1,
      `the PNG is the box's size: ${png.readUInt32BE(16)}x${png.readUInt32BE(20)} vs ${JSON.stringify(pic.box)}`);
    await composed.close();
    composed = null;
    /* 4/3 of 320×180 rounds to 427×240 and 426×240 written: the whole capture is scaled, so the crop would shift */
    const rounded = { w: 426, h: 240 };
    composed = await composeFilm({ browser: session.browser, site: session.site, entry: session.entry, root: session.root, dir: session.dir,
      renderer, scale: 4 / 3, size: rounded, rate, f0: 0, f1: 15, end: 1.5, second: 10, workers: 1, graded: () => null });
    assert.ok(composed, 'the film composes at a rounded output size');
    const whole = await composed.picture(3, composed.states[3]);
    assert.equal(typeof whole, 'string', 'a rounded output keeps the whole-stage picture instead of shifting a crop');
  } finally {
    await composed?.close();
    await session?.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('a visible page clip above captions keeps the whole-stage picture', { ...ffmpeg, timeout: 120_000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'of-caption-page-'));
  let composed = null, session = null;
  try {
    mkdirSync(join(dir, 'captions'));
    execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'gradients=size=320x180:c0=0x1a2a3a:c1=0x24384a',
      '-frames:v', '1', '-pix_fmt', 'rgb24', join(dir, 'base.png')]);
    writeFileSync(join(dir, 'captions', 'c.vtt'), ['WEBVTT', '', 'STYLE',
      '::cue { font: 700 16px sans-serif; color: #ffffff; background: rgba(0, 0, 0, 0.6); }',
      '', '00:00:00.200 --> 00:00:01.200', 'Caption over page', ''].join('\n'));
    writeFileSync(join(dir, 'title.html'), '<!doctype html><style>html,body{margin:0;background:transparent}#t{position:absolute;left:18px;top:18px;width:120px;height:60px;background:#d22}</style><div id="t"></div>'
      + '<script>window.film = { duration: 1.5, width: 320, height: 180, frame() {} };</script>');
    writeFileSync(join(dir, 'film.html'), filmHtml({ stage: { w: 320, h: 180 }, tracks: [
      { captions: { src: 'captions/c.vtt', kind: 'captions' } },
      { clips: [{ id: 'title', src: 'title.html', time: [0, 1.5] }] },
      { clips: [{ id: 'base', src: 'base.png', time: [0, 1.5] }] },
    ] }));
    session = await open(dir);
    const renderer = await session.film.gpu().catch(() => '');
    composed = await composeFilm({ browser: session.browser, site: session.site, entry: session.entry, root: session.root, dir: session.dir,
      renderer, scale: 1, size: { w: 320, h: 180 }, rate: { fps: 10, num: 10, den: 1 }, f0: 0, f1: 15, end: 1.5,
      second: 10, workers: 1, graded: () => null });
    assert.ok(composed, 'a page clip and captions compose together');
    const pic = await composed.picture(3, composed.states[3]);
    assert.equal(typeof pic, 'string', 'the page clip keeps the overlay as a whole-stage picture');
  } finally {
    await composed?.close();
    await session?.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('two caption tracks on screen together keep both inside the cropped picture', { ...ffmpeg, timeout: 120_000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'of-caption-tracks-'));
  let composed = null, session = null;
  try {
    mkdirSync(join(dir, 'captions'));
    execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'gradients=size=320x180:c0=0x1a2a3a:c1=0x24384a',
      '-frames:v', '1', '-pix_fmt', 'rgb24', join(dir, 'base.png')]);
    const vtt = (/** @type {string} */ settings, /** @type {string} */ text) => ['WEBVTT', '', 'STYLE',
      '::cue { font: 700 14px sans-serif; color: #ffffff; background: rgba(0, 0, 0, 0.6); }',
      '', `00:00:00.200 --> 00:00:01.200 ${settings}`, text, ''].join('\n');
    writeFileSync(join(dir, 'captions', 'top.vtt'), vtt('line:10%', 'Top caption'));
    writeFileSync(join(dir, 'captions', 'bottom.vtt'), vtt('', 'Bottom caption'));
    writeFileSync(join(dir, 'film.html'), filmHtml({ stage: { w: 320, h: 180 }, tracks: [
      { captions: { src: 'captions/top.vtt', kind: 'captions' } },
      { captions: { src: 'captions/bottom.vtt', kind: 'captions' } },
      { clips: [{ id: 'base', src: 'base.png', time: [0, 1.5] }] },
    ] }));
    session = await open(dir);
    const renderer = await session.film.gpu().catch(() => '');
    composed = await composeFilm({ browser: session.browser, site: session.site, entry: session.entry, root: session.root, dir: session.dir,
      renderer, scale: 1, size: { w: 320, h: 180 }, rate: { fps: 10, num: 10, den: 1 }, f0: 0, f1: 15, end: 1.5,
      second: 10, workers: 1, graded: () => null });
    assert.ok(composed, 'two caption tracks compose together');
    const pic = await composed.picture(3, composed.states[3]);
    assert.equal(typeof pic, 'object');
    assert.ok(pic.box.y < 40 && pic.box.y + pic.box.h > 140 && pic.box.h > 90, `both tracks are inside the crop: ${JSON.stringify(pic.box)}`);
  } finally {
    await composed?.close();
    await session?.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('Windows backdrop conflicts require simultaneous footage in front on the actual frame clock', () => {
  const fps = 30000 / 1001, grid = 30, f0 = 13, f1 = f0 + 90, duration = f1 / fps;
  const clip = layer({ at: f0 / fps, end: duration, track: 2, order: 4 });
  const page = (a, b, track = 3, order = 0) => layer({
    kind: 'page', at: (f0 + a) / fps, end: (f0 + b) / fps, track, order, look: null,
  });
  const check = (pages, expected, video = clip) => {
    const layers = [video, ...pages];
    const runs = composeRuns({ layers }, new Int32Array(f1 - f0), f0, f1, fps, duration,
      { grid, least: grid, pixels: 640 * 360, workers: 1 });
    assert.equal(runs.some(r => r.composed), expected);
    assert.equal(hasCompositionWindow(backdropConflicts(layers), f0, f1, fps, duration, grid), expected);
  };
  check([page(0, 90)], false);
  check([page(0, 90, 1)], true);
  check([page(0, 90, 2, 3)], false);
  check([page(0, 90, 2, 5)], true);
  check([page(-1, 30), page(60, 91), page(45.1, 45.9)], true);
  check([page(-1, 30), page(60, 91), page(45, 45.9)], false);
  check([page(0, 90)], true, { ...clip, kind: 'still', at: (f0 + 30) / fps });
});

test('hasCompositionWindow agrees with composeRuns at fractional rates, cut edges and short tails', () => {
  // With one composable background and no overlay costs, the known blockers alone decide the result.
  const check = (fps, f0, frames, spans, expected, duration = (f0 + frames) / fps) => {
    const grid = Math.round(fps), f1 = f0 + frames;
    const blockers = spans.map(([a, b]) => layer({ at: (f0 + a) / fps, end: (f0 + b) / fps, look: null, why: ['mask'] }));
    const film = { stage: { w: 640, h: 360 }, ground: '0x000000', layers: [layer({ end: duration }), ...blockers] };
    const runs = composeRuns(film, new Int32Array(frames), f0, f1, fps, duration, { grid, least: grid, pixels: 640 * 360, workers: 1 });
    const composed = runs.some(run => run.composed);
    const context = JSON.stringify({ fps, f0, frames, spans, duration, runs });
    assert.equal(composed, expected, context);
    assert.equal(hasCompositionWindow(blockers, f0, f1, fps, duration, grid), composed, context);
  };
  for (const fps of [29.97, 30000 / 1001, 30]) {
    for (const f0 of [0, 43]) {
      check(fps, f0, 1, [], false);
      check(fps, f0, 29, [], false);
      check(fps, f0, 30, [[-3, 0], [30, 31]], true);
      check(fps, f0, 30, [[13.1, 13.9]], true); // Entirely between sampled frames.
      check(fps, f0, 30, [[29, 30]], false);
      check(fps, f0, 59, [[0, 1]], false); // The 29-frame tail cannot start its own run.
      check(fps, f0, 59, [[30, 31]], true);
      check(fps, f0, 60, [[-2, 30]], true);
      check(fps, f0, 60, [[29, 30.1]], false);
      check(fps, f0, 95, [[60, 95], [3, 25], [0, 30]], true); // Unsorted, overlapping blockers.
      check(fps, f0, 95, [[60, 95], [30, 31], [0, 30]], false);
      // The renderer clamps its last sample to just before the end of a short source.
      check(fps, f0, 30, [[29, 30]], true, (f0 + 29) / fps + 0.00005);
    }
  }
  check(1, 7, 1, [], true);
  check(1, 7, 1, [[0, 1]], false);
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

test('Main10 device surfaces are downloaded only after frame selection and before rotation and grading', () => {
  const own = { w: 2160, h: 3840 };
  const matrix = { side_data_type: 'Display Matrix', rotation: -90,
    displaymatrix: '\n00000000: 0 65536 0\n00000001: -65536 0 0\n00000002: 141557760 0 1073741824\n' };
  const stream = { codec_name: 'hevc', pix_fmt: 'yuv420p10le', width: 3840, height: 2160, side_data_list: [matrix] };
  assert.equal(p010Turn(stream, own), 'clock');
  const reverse = { ...matrix, rotation: 90, displaymatrix: matrix.displaymatrix.replace('0 65536', '0 -65536').replace(': -65536 0 0', ': 65536 0 0') };
  assert.equal(p010Turn({ ...stream, side_data_list: [reverse] }, own), 'cclock');
  for (const change of [{ pix_fmt: 'yuv420p' }, { codec_name: 'h264' }, { width: 1920 },
    { sample_aspect_ratio: '2:1' }, { side_data_list: [] }, { side_data_list: [matrix, matrix] },
    { side_data_list: [{ ...matrix, displaymatrix: matrix.displaymatrix.replace('-65536', '65536') }] },
    { side_data_list: [{ ...matrix, rotation: 90 }] }]) assert.equal(p010Turn({ ...stream, ...change }, own), undefined);
  const video = layer({ own, p010Turn: 'clock', speed: 1.375, look: { kind: lookKind({
    ...stream, color_space: 'bt2020nc', color_range: 'tv', color_transfer: 'arib-std-b67', color_primaries: 'bt2020',
  }), cube: 'test.cube' } });
  const size = { w: 640, h: 360 }, film = { stage: size, ground: '0x000000', layers: [video] };
  const plan = composePlan(film, new Int32Array(30), 0, 0, 30, 30, 1);
  const options = { rate: { num: 30, den: 1, fps: 30 }, size, scale: 1, decoding: ['-hwaccel', 'd3d11va'] };
  const result = composeGraph(plan, film, { ...options, surfaces: true });
  assert.equal(result.surfaceFrames, 30);
  assert.ok(result.inputs.includes('-noautorotate'));
  assert.match(result.graph, /fps=30.*trim=start_frame=.*hwdownload,format=p010le,format=yuv420p10le,transpose=clock,scale=.*lut3d/);
  const second = composeGraph(plan, film, {
    ...options, decoding: [...options.decoding, '-hwaccel_device', '1'], surfaces: true,
  });
  assert.deepEqual(second.inputs, result.inputs.flatMap(v => v === 'd3d11va' ? [v, '-hwaccel_device', '1'] : [v]));
  assert.equal(second.graph, result.graph, 'the adapter changes neither the sample clock nor any colour operation');
  assert.equal(second.surfaceFrames, result.surfaceFrames);
  const cuda = { ...options, decoding: ['-hwaccel', 'cuda'] };
  const selected = composeGraph(plan, film, { ...cuda, surfaces: true });
  assert.equal(selected.surfaceFrames, result.surfaceFrames);
  assert.deepEqual(selected.inputs, result.inputs.map(s => s === 'd3d11va' || s === 'd3d11' ? 'cuda' : s));
  assert.equal(selected.graph, result.graph);
  const accelerated = { ...cuda, surfaces: true, cudaFit: 'scale' };
  const rotated = composeGraph(plan, film, accelerated);
  assert.match(rotated.graph, /trim=start_frame=.*transpose_cuda=clock,hwdownload,format=p010le,format=yuv420p10le,scale=.*lut3d/);
  assert.deepEqual([rotated.cudaTurns, rotated.cudaScales], [30, 0]);
  assert.equal(composeGraph(plan, film, { ...accelerated, decoding: options.decoding }).graph, result.graph);
  const portrait = { ...video, box: { x: 0, y: 0, w: 1080, h: 960 } };
  const half = { ...film, stage: { w: 1080, h: 1920 }, layers: [portrait] };
  const selectedHalf = composePlan(half, new Int32Array(30), 0, 0, 30, 30, 1);
  const scaled = composeGraph(selectedHalf, half, { ...accelerated, size: half.stage });
  assert.deepEqual([scaled.cudaTurns, scaled.cudaScales], [30, 30]);
  assert.match(scaled.graph, /trim=start_frame=.*transpose_cuda=clock,scale_cuda=1080:1920:.*format=p016le,hwdownload,format=p016le,format=yuv420p10le,crop=1080:960:0:480,.*lut3d/);
  assert.doesNotMatch(composeGraph(selectedHalf, half, { ...accelerated, cudaFit: 'turn' }).graph, /scale_cuda/);
  for (const fallback of [options, cuda, { ...options, decoding: [], surfaces: true }, { ...options, decoding: ['-hwaccel', 'qsv'], surfaces: true }]) {
    const graph = composeGraph(plan, film, fallback);
    assert.equal(graph.surfaceFrames, undefined);
    assert.ok(!graph.inputs.includes('-noautorotate'));
    assert.doesNotMatch(graph.graph, /hwdownload|transpose/);
  }
  const plenty = { cores: 8, available: 5 * 1024 ** 3 };
  const busy = { ...plan, pieces: Array(4).fill(plan.pieces[0]) };
  assert.equal(phoneWorkers(1, [plan, busy], plenty), 2);
  assert.equal(phoneWorkers(1, [busy, busy], { ...plenty, available: 3 * 1024 ** 3 }), 1);
  assert.equal(phoneWorkers(1, [plan, busy], { ...plenty, cores: 4 }), 1);
  assert.equal(phoneWorkers(1, [plan, { ...plan, pieces: [{ layer: layer({}) }] }], plenty), 1);
});

test('Upright and inverted Main10 use display axes, exact 2:1 scaling and a post-fit crop', () => {
  const own = { w: 3840, h: 2160 };
  const stream = { codec_name: 'hevc', pix_fmt: 'yuv420p10le', width: own.w, height: own.h,
    color_space: 'bt2020nc', color_range: 'tv', color_transfer: 'arib-std-b67', color_primaries: 'bt2020' };
  const metadata = (rotation, x, y, translation = '0 0') => [{ side_data_type: 'Display Matrix', rotation,
    displaymatrix: '\n00000000: ' + x + ' 0 0\n00000001: 0 ' + y + ' 0\n00000002: ' + translation + ' 1073741824\n' }];
  const infer = (changes, size = own) => p010Turn({ ...stream, ...changes }, size);
  assert.equal(infer({}), 'upright');
  assert.equal(infer({ side_data_list: metadata(0, 65536, 65536) }), 'upright');
  assert.equal(infer({ side_data_list: metadata(-180, -65536, -65536) }), 'reversal');
  assert.equal(infer({ side_data_list: metadata(180, -65536, -65536, '251658240 141557760') }), 'reversal');
  assert.equal(infer({}, { w: own.h, h: own.w }), undefined);
  for (const sides of [metadata(180, -65536, 65536), metadata(-180, 65536, -65536), metadata(0, -65536, -65536),
    metadata(180, -65536, -65536, '1 2'), metadata(180, -65536, -65536, 'NaN 0')]) assert.equal(infer({ side_data_list: sides }), undefined);
  for (const bad of [{ sample_aspect_ratio: '4:3' }, { field_order: 'tt' }, { tags: { ROTATE: 180 } },
    { pix_fmt: 'yuv422p10le' }, { codec_name: 'h264' }]) assert.equal(infer(bad), undefined);
  const options = { size: { w: 1456, h: 1080 }, scale: 1, rate: { num: 30, den: 1, fps: 30 },
    decoding: ['-hwaccel', 'cuda'], surfaces: true, cudaFit: 'scale' };
  for (const orientation of ['upright', 'reversal']) {
    const camera = layer({ own, p010Turn: orientation, speed: 1.375, box: { x: 0, y: 0, ...options.size },
      position: positionOf('25% 50%'), look: { kind: lookKind(stream), cube: 'test.cube' } });
    const film = { stage: options.size, ground: '0x000000', layers: [camera] };
    const plan = composePlan(film, new Int32Array(30), 0, 0, 30, 30, 1);
    const draw = over => composeGraph(plan, film, { ...options, ...over });
    const scaled = draw({});
    assert.deepEqual([scaled.surfaceFrames, scaled.cudaTurns, scaled.cudaScales], [30, orientation === 'upright' ? 0 : 30, 30]);
    assert.match(scaled.graph, /trim=start_frame=.*scale_cuda=1920:1080:.*format=p016le,hwdownload,format=p016le,format=yuv420p10le,crop=1456:1080:116:0,.*in_color_matrix=bt2020.*lut3d=file=test.cube/);
    assert.ok(scaled.inputs.includes('-noautorotate'));
    const ordinary = draw({ decoding: ['-hwaccel', 'd3d11va'] });
    assert.doesNotMatch(ordinary.graph, /_cuda/);
    assert.doesNotMatch(draw({ cudaFit: 'turn' }).graph, /scale_cuda/);
    assert.doesNotMatch(draw({ scale: 0.5 }).graph, /scale_cuda/);
    assert.doesNotMatch(draw({ surfaces: false }).graph, /hwdownload|_cuda|hflip/);
    if (orientation === 'reversal') {
      assert.match(scaled.graph, /transpose_cuda=reversal,scale_cuda/);
      assert.match(ordinary.graph, /format=yuv420p10le,hflip,vflip,scale=1920:1080/);
    } else assert.doesNotMatch(scaled.graph, /transpose|flip/);
  }
});

test('Windows selects UHD pictures on CUDA or D3D11 before downloading, then shares only identical full-stage downscales', () => {
  const own = { w: 3840, h: 2160 }, size = { w: 1920, h: 1080 };
  const stream = { codec_name: 'hevc', width: own.w, height: own.h, pix_fmt: 'yuv420p', field_order: 'progressive',
    color_range: 'tv', color_space: 'bt709', color_transfer: 'bt709', color_primaries: 'bt709' };
  assert.ok(nv12Footage(stream, own));
  assert.ok(nv12Footage({ ...stream, codec_name: 'h264', sample_aspect_ratio: '1:1' }, own));
  for (const change of [{ codec_name: 'av1' }, { pix_fmt: 'yuv420p10le' }, { field_order: 'tt' }, { width: 2160 },
    { sample_aspect_ratio: '4:3' }, { tags: { rotate: '90' } }, { side_data_list: [{ side_data_type: 'Display Matrix' }] }]) {
    assert.equal(nv12Footage({ ...stream, ...change }, own), false);
  }
  const look = { kind: lookKind(stream), cube: 'test.cube' };
  const video = layer({ own, nv12: true, look, box: { x: 0, y: 0, ...size } });
  const film = { stage: size, ground: '0x000000', layers: [video] };
  const pieces = Array.from({ length: 8 }, (_, i) => ({ layer: { ...video, order: i }, first: 24 * i, frames: 24, want: (i * 3) % 5 }));
  const plan = { frames: 192, pieces, pictures: [] };
  const how = { rate: { num: 24, den: 1, fps: 24 }, size, scale: 1, surfaces: true };
  for (const [device, surface] of [['cuda', 'cuda'], ['d3d11va', 'd3d11']]) {
    const options = { ...how, decoding: ['-hwaccel', device] };
    const result = composeGraph(plan, film, options);
    assert.equal(result.surfaceFrames, 192);
    assert.equal(result.inputs.filter((v, i, all) => v === surface && all[i-1] === '-hwaccel_output_format').length, 8);
    assert.ok(Number(result.inputs[1]) >= 2 && Number(result.inputs[1]) <= 8);
    assert.equal(result.graph.match(/hwdownload,format=nv12/g)?.length, 8);
    assert.match(result.graph, /fps=24.*trim=start_frame=.*hwdownload,format=nv12.*concat=n=8.*scale=1920:1080/);
    assert.equal(result.graph.match(/lut3d=/g)?.length, 1);
    for (const change of [{ file: 'other.mp4' }, { nv12: false }, { look: { ...look, cube: 'other.cube' } },
      { box: { x: 1, y: 0, ...size } }]) {
      const changed = { ...plan, pieces: pieces.with(1, { ...pieces[1], layer: { ...video, ...change } }) };
      assert.match(composeGraph(changed, film, options).graph, /overlay=/);
    }
    const gap = { ...plan, pieces: pieces.with(0, { ...pieces[0], frames: 23 }) };
    assert.match(composeGraph(gap, film, options).graph, /overlay=/);
    const pip = { layer: layer({ track: 0, file: 'corner.mp4', box: { x: 72, y: 150, w: 544, h: 306 } }),
      first: 0, frames: plan.frames, want: 0 };
    const layered = items => ({ ...plan, pieces: [pip, ...items.map(p => ({ ...p, layer: { ...p.layer, track: 1 } }))] });
    const layeredGraph = composeGraph(layered(pieces), film, options);
    assert.equal(layeredGraph.count, 9);
    assert.equal(layeredGraph.surfaceFrames, 192);
    assert.equal(layeredGraph.graph.match(/overlay=/g)?.length, 1);
    assert.match(layeredGraph.graph, /concat=n=8.*settb=expr=1\/24,setpts=N\[b8\];\[8:v:0\]/);
    assert.match(layeredGraph.graph, /\[b8\]\[p8\]overlay=x=72:y=150/);
    const fractional = composeGraph(layered(pieces), film, { ...options, rate: { num: 30000, den: 1001, fps: 30000 / 1001 } });
    assert.match(fractional.graph, /settb=expr=1001\/30000,setpts=N\[b8\]/);
    assert.doesNotMatch(composeGraph(layered(gap.pieces), film, options).graph, /concat=/);
    assert.doesNotMatch(composeGraph(layered(pieces), film, { ...options, surfaces: false }).graph, /concat=/);
    for (const fallback of [{ ...options, surfaces: false }, how]) {
      const ordinary = composeGraph(plan, film, fallback);
      assert.equal(ordinary.surfaceFrames, undefined);
      assert.doesNotMatch(ordinary.graph, /hwdownload|concat=/);
      assert.ok(!ordinary.inputs.includes('-hwaccel_output_format'));
    }
  }
});

test('continuous AVC pieces share an input only at exact source ticks with unchanged placement and look', () => {
  const rate = { num: 30, den: 1, fps: 30 };
  const pieces = [0, 1, 2, 3].map(i => ({ layer: layer({ id: String(i), order: i, regularAVC: true }),
    first: 3 * i, frame: 30 + 3 * i, frames: 3, want: (i % 3) / 10 }));
  const plan = { frames: 12, pieces, pictures: [] };
  const merged = continuousFootage(plan, rate, 1);
  assert.deepEqual(merged.pieces, [{ ...pieces[0], frames: 9 }, pieces[3]]);
  assert.deepEqual(pieces.map(p => p.frames), [3, 3, 3, 3]);
  assert.equal(merged.frames, plan.frames);
  for (const change of [{ regularAVC: false }, { file: 'other.mp4' }, { track: 2 }, { speed: 0.5 }, { motion: {} },
    { packetClock: {} }, { box: { x: 1, y: 0, w: 640, h: 360 } }, { look: { ...pieces[0].layer.look, cube: 'other.cube' } }]) {
    const altered = { ...plan, pieces: pieces.with(1, { ...pieces[1], layer: layer({ regularAVC: true, ...change }) }) };
    assert.equal(continuousFootage(altered, rate, 1), altered);
  }
  for (const change of [{ first: 2 }, { first: 4 }, { want: 0.100001 }]) {
    const altered = { ...plan, pieces: pieces.with(1, { ...pieces[1], ...change }) };
    assert.equal(continuousFootage(altered, rate, 1), altered);
  }
  const overlay = { ...plan, pictures: [{ state: 1, runs: [[0, 12]], at: 30 }] };
  assert.equal(continuousFootage(overlay, rate, 1), overlay);
  const fractional = { ...plan, pieces: [{ ...pieces[0], frames: 1 }, { ...pieces[1], first: 1, want: 1 / 30 }] };
  assert.equal(continuousFootage(fractional, rate, 1), fractional);
  const layers = Array.from({ length: 50 }, (_, i) => layer({ id: String(i), at: i / 10, end: (i + 1) / 10, from: i / 10, regularAVC: true }));
  const film = { stage: { w: 640, h: 360 }, ground: '0x000000', layers };
  const parts = composeParts(film, new Int32Array(150), 0, 0, 150, 30, 5, { rate, scale: 1 });
  assert.deepEqual(parts.map(p => [p.a, p.b, composeInputs(p.plan), p.plan.pieces[0].frames]), [[0, 150, 1, 150]]);
});

test('dense cuts split by input count and preserve the source frame and repeating page at every boundary', () => {
  const fps = 30, from = 60;
  for (const count of [COMPOSE_INPUTS - 1, COMPOSE_INPUTS, COMPOSE_INPUTS + 1, 120]) {
    const layers = Array.from({ length: count }, (_, i) => layer({
      id: String(i), at: (from + 3 * i) / fps, end: (from + 3 * (i + 1)) / fps, from: i % 7 / fps, speed: 2,
    }));
    const film = { stage: { w: 640, h: 360 }, ground: '0x000000', layers };
    const end = from + 3 * count, duration = end / fps;
    const states = new Int32Array(end - from);
    const plain = composeParts(film, states, from, from, end, fps, duration);
    assert.equal(plain.length === 1, count <= COMPOSE_INPUTS);
    for (let f = 0; f < states.length; f++) states[f] = f % 8 < 4 ? 1 : 2;
    const parts = composeParts(film, states, from, from, end, fps, duration);
    const frames = [];
    for (const { a, b, plan } of parts) {
      assert.ok(composeInputs(plan) <= COMPOSE_INPUTS);
      assert.equal(plan.frames, b - a);
      for (let f = a; f < b; f++) {
        const active = plan.pieces.filter((p) => p.first <= f - a && f - a < p.first + p.frames);
        assert.equal(active.length, 1);
        const p = active[0], i = Math.floor((f - from) / 3);
        assert.equal(p.layer.id, String(i));
        assert.ok(Math.abs(p.want + (f - p.frame) * p.layer.speed / fps - (i % 7 + 2 * ((f - from) % 3)) / fps) < 1e-9);
        assert.deepEqual(plan.pictures.filter((pic) => pic.runs.some(([lo, hi]) => lo <= f - a && f - a < hi)).map((pic) => pic.state), [states[f - from]]);
        frames.push(f);
      }
    }
    assert.deepEqual(frames, Array.from({ length: end - from }, (_, i) => from + i));
    const settings = { size: film.stage, scale: 1, rate: { fps, num: fps, den: 1 }, pictures: new Map() };
    if (count > COMPOSE_INPUTS) assert.throws(() => composeGraph(composePlan(film, new Int32Array(end - from), from, from, end, fps, duration), film, settings), /inputs, the limit/);
    const { inputs } = composeGraph(plain[0].plan, film, settings);
    assert.ok(inputs.includes('-filter_complex_threads'));
    assert.equal(inputs.filter((a) => a === '-threads:v').length, inputs.filter((a) => a === '-i').length);
  }
});

test('excess simultaneous layers are drawn between otherwise composable intervals', () => {
  const layers = Array.from({ length: COMPOSE_INPUTS }, (_, i) => layer({ id: String(i), track: i, at: i ? 1 : 0, end: i ? 2 : 3 }));
  const film = { stage: { w: 640, h: 360 }, ground: '0x000000', layers };
  assert.deepEqual(composeRuns(film, new Int32Array(90), 0, 90, 30, 3, { grid: 30, least: 30, pixels: 640 * 360, workers: 1 }),
    [{ a: 0, b: 30, composed: true }, { a: 30, b: 60, composed: false }, { a: 60, b: 90, composed: true }]);
});

test('a dense cut and an uncut reference deliver the same decoded frames, exact timestamps and audio', ffmpeg, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'of-dense-cuts-'));
  try {
    const run = (/** @type {string[]} */ args) => execFileSync('ffmpeg', ['-v', 'error', '-nostdin', '-y', ...args], { cwd: dir });
    run(['-f', 'lavfi', '-i', 'testsrc2=size=640x360:rate=30:duration=2', '-an', '-c:v', 'libx264', '-pix_fmt', 'yuv420p',
      '-vf', 'setparams=range=tv:color_primaries=bt709:color_trc=bt709:colorspace=bt709',
      '-bsf:v', 'h264_metadata=colour_primaries=1:transfer_characteristics=1:matrix_coefficients=1', 'picture.mp4']);
    // Six grey bars encode the source frame without the sharp chroma edges that can make the software
    // browser decline the composition probe. Check the numbers as well as comparing both decoded streams.
    run(['-f', 'lavfi', '-i', "nullsrc=s=640x360:r=30:d=2,geq=lum='16+219*mod(floor(N/pow(2,floor(X/112))),2)':cb=128:cr=128",
      '-an', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-vf', 'setsar=1,setparams=range=tv:color_primaries=bt709:color_trc=bt709:colorspace=bt709',
      '-bsf:v', 'h264_metadata=sample_aspect_ratio=1/1:colour_primaries=1:transfer_characteristics=1:matrix_coefficients=1', 'clock.mp4']);
    // Keep the full-color target reference. A separate smooth, frame-varying picture exercises enlargement
    // without high-frequency edges that the existing browser/ffmpeg spatial comparison can legitimately reject.
    run(['-f', 'lavfi', '-i', "nullsrc=s=320x180:r=30:d=2,geq=lum='16+219*if(between(X,32,192)*between(Y,24,156),mod(N,2),gte(mod(N,4),2))':cb='128':cr='128'",
      '-an', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-vf', 'setsar=1,setparams=range=tv:color_primaries=bt709:color_trc=bt709:colorspace=bt709',
      '-bsf:v', 'h264_metadata=sample_aspect_ratio=1/1:colour_primaries=1:transfer_characteristics=1:matrix_coefficients=1', 'small.mp4']);
    run(['-f', 'lavfi', '-i', 'sine=frequency=880:sample_rate=48000:duration=1.3', 'tone.wav']);
    const format = { video: ['-c:v', 'libx264', '-preset', 'ultrafast', '-qp', '0'], pix: 'scale=out_color_matrix=bt709:out_range=tv,format=yuv420p', tag: [] };
    const draw = async (/** @type {string} */ name, /** @type {number} */ count, partSeconds = 1, target = false, composed = 39, encoderTimeoutMs = 60_000, enlarge = false) => {
      const clips = Array.from({ length: count }, (_, i) => ({ id: 'clip' + i, src: enlarge ? 'small.mp4' : target ? 'picture.mp4' : 'clock.mp4', at: i / 10, time: [i / 10, count === 1 ? 1.3 : (i + 1) / 10], volume: 0 }));
      const timeline = filmHtml({ stage: enlarge ? { w: 320, h: 180 } : { w: 640, h: 360 }, tracks: [{ clips }, { clips: [{ id: 'tone', src: 'tone.wav', time: [0, 1.3] }] }] });
      writeFileSync(join(dir, 'film.html'), timeline);
      const box = { w: 640, h: 360 };
      const desktopPix = `${framing(box, 'native', 'contain', box, false).vf},setsar=1,${format.pix},${FRAMES_709}`;
      const encoding = target ? { ...format, pix: desktopPix, video: ['-c:v', 'libx264', '-preset', 'medium', '-b:v', '1000k', '-maxrate', '1200k', '-bufsize', '1000k'] } : format;
      const result = await render([dir], { out: join(dir, name), fps: 30, scale: enlarge ? 2 : 1, workers: 1, onProgress() {}, format: encoding, partSeconds, encoderTimeoutMs });
      assert.equal(result.composed ?? 0, composed, JSON.stringify(result));
      const probe = JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=time_base:frame=best_effort_timestamp', '-of', 'json', name], { cwd: dir, encoding: 'utf8' }));
      const [num, den] = probe.streams[0].time_base.split('/').map(Number);
      assert.equal(probe.frames.length, 39);
      for (const [i, f] of probe.frames.entries()) assert.equal(f.best_effort_timestamp, Math.round(i * den / (30 * num)));
      return ['0:v:0', '0:a:0'].map((stream) => run(['-i', name, '-map', stream, '-f', 'hash', '-hash', 'sha256', '-']).toString());
    };
    const reference = await draw('uncut.mp4', 1);
    assert.deepEqual(await draw('cuts.mp4', 13), reference);
    const bars = run(['-i', 'cuts.mp4', '-vf', 'crop=624:16:0:160,scale=6:1:flags=neighbor,format=gray', '-f', 'rawvideo', '-']);
    assert.equal(bars.length, 39 * 6);
    for (let frame = 0; frame < 39; frame++) {
      const id = bars.subarray(frame * 6, frame * 6 + 6).reduce((n, value, bit) => n + ((value > 127 ? 1 : 0) << bit), 0);
      assert.equal(id, frame);
    }
    // Preserve a requested minimum encoder window even when its cuts cannot all enter one graph.
    const held = await draw('held.mp4', 13, 5, false, process.platform === 'win32' ? 39 : 0);
    if (process.platform === 'win32') assert.equal(held[0], reference[0]);
    assert.equal(held[1], reference[1]);
    if (process.platform === 'darwin') {
      // An uncut, rate-limited reference and a dense window containing the same footage and tone.
      const target = await draw('target-reference.mp4', 1, 5, true);
      assert.equal((await draw('target-dense.mp4', 13, 5, true))[1], target[1]);
      assert.ok(Math.min(...psnrFrames(dir, 'target-reference.mp4', 'target-dense.mp4')) > 38);
      const enlarged = await draw('enlarged-reference.mp4', 1, 5, true, 39, 60_000, true);
      // The second subgraph never produces a frame. The inactivity deadline stops it, then the browser redraws the whole window.
      const bin = join(dir, 'bin');
      mkdirSync(bin);
      writeFileSync(join(bin, 'ffmpeg'), `#!/bin/sh
case "$*" in
  *'-threads:v 1 -f rawvideo -pix_fmt gbrp pipe:1')
    if [ -f "$0.first" ]; then
      case "$*" in *concat=n=*) touch "$0.joined";; esac
      echo "$$" > "$0.failed"; exec sleep 30
    fi
    touch "$0.first";;
esac
PATH=\${PATH#*:} exec ffmpeg "$@"
`, { mode: 0o755 });
      const before = process.env.PATH;
      process.env.PATH = bin + ':' + before;
      try {
        assert.equal((await draw('target-recovered.mp4', 13, 5, true, 0, 2500, true))[1], enlarged[1]);
        assert.ok(existsSync(join(bin, 'ffmpeg.joined')), 'a joined full-stage subgraph took the injected failure path');
        assert.throws(() => process.kill(Number(readFileSync(join(bin, 'ffmpeg.failed'), 'utf8')), 0), { code: 'ESRCH' });
        assert.ok(Math.min(...psnrFrames(dir, 'enlarged-reference.mp4', 'target-recovered.mp4')) > 32);
      } finally {
        process.env.PATH = before;
      }
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('an opaque full-stage camera, caption and cutaway preserve every clocked RGB frame and an exhausted source shows the ground', ffmpeg, () => {
  const dir = mkdtempSync(join(tmpdir(), 'of-camera-ground-'));
  try {
    const size = { w: 160, h: 90 }, file = join(dir, 'camera.mp4'), foreground = join(dir, 'title.png');
    execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=160x90:rate=24:duration=4',
      '-vf', 'setsar=4/3', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', file]);
    execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=c=black@0.0:s=160x90,format=rgba,drawbox=x=8:y=8:w=40:h=14:color=yellow@0.5:t=fill:replace=1',
      '-frames:v', '1', '-threads', '1', foreground]);
    writeFileSync(join(dir, 'identity.cube'), 'LUT_3D_SIZE 2\n0 0 0\n1 0 0\n0 1 0\n1 1 0\n0 0 1\n1 0 1\n0 1 1\n1 1 1\n');
    const look = { cube: 'identity.cube', kind: lookKind({ codec_name: 'h264', pix_fmt: 'yuv420p', height: 90,
      color_space: 'bt709', color_primaries: 'bt709', color_transfer: 'bt709', color_range: 'tv' }) };
    const camera = layer({ file, track: 2, own: size, box: { x: 0, y: 0, ...size }, fit: 'fill', look });
    const cutaway = { layer: { ...camera, track: 1 }, first: 4, frames: 7, want: 1.25, frame: 4 };
    const film = { stage: size, ground: '0x913c77', layers: [] };
    for (const rate of [{ fps: 24, num: 24, den: 1 }, { fps: 30000 / 1001, num: 30000, den: 1001 }]) {
      const how = { size, scale: 1, rate, pictures: new Map([[1, foreground]]) };
      for (const want of [0.08331, 16]) {
        const original = { layer: camera, first: 0, frames: 20, want, frame: 0 };
        const plan = { frames: 20, pieces: [original, cutaway], pictures: [{ state: 1, at: 2, runs: [[2, 8], [12, 18]] }] };
        // The same calibration, fitting and source file on the generic path. A format outside the camera shortcut
        // selects the full overlay graph, without altering the matrix or its look table.
        const generic = { ...original, layer: { ...camera, look: { ...look, kind: { ...look.kind, codec: 'hevc' } } } };
        const actual = composeGraph(plan, film, how);
        assert.ok(!composeGraph(plan, film, { ...how, size: { w: 3840, h: 2160 }, scale: 24 }).graph.includes('[camera][b0]'));
        const reference = composeGraph({ ...plan, pieces: [generic, cutaway] }, film, how);
        assert.equal(actual.graph.includes('[camera][b0]'), process.platform === 'darwin');
        assert.ok(!reference.graph.includes('[camera][b0]'));
        const hashes = ({inputs, graph}) => execFileSync('ffmpeg', ['-v', 'error', ...inputs, '-filter_complex_threads', '1',
          '-filter_complex', graph, '-map', '[film]', '-c:v', 'rawvideo', '-threads', '1', '-pix_fmt', 'gbrp',
          '-fps_mode', 'passthrough', '-f', 'framehash', '-hash', 'sha256', '-'], { cwd: dir, encoding: 'utf8' })
          .split('\n').filter(row => row.startsWith('0,'));
        const frames = hashes(actual);
        assert.equal(frames.length, plan.frames);
        assert.deepEqual(frames, hashes(reference));
      }
      for (const base of [{ first: 1, frames: 19 }, { first: 0, frames: 19 },
        { first: 0, frames: 20, layer: { ...camera, box: { x: 2, y: 0, ...size } } }]) {
        const bad = { layer: camera, want: 0, ...base };
        assert.ok(!composeGraph({ frames: 20, pieces: [bad], pictures: [] }, film, how).graph.includes('[camera][b0]'));
      }
    }
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('only a confirmed untransformed square raster selects the upscaling graph', () => {
  const own = { w: 1366, h: 768 };
  const stream = { width: own.w, height: own.h, sample_aspect_ratio: '1:1' };
  assert.equal(uprightRaster(stream, own), true);
  assert.equal(uprightRaster({ ...stream, tags: { ROTATE: '0' } }, own), true);
  for (const facts of [null, { ...stream, sample_aspect_ratio: undefined }, { ...stream, sample_aspect_ratio: '4:3' },
    { ...stream, width: 768, height: 1366 }, { ...stream, side_data_list: [{ side_data_type: 'Display Matrix' }] },
    { ...stream, tags: { ROTATE: '180' } }, { ...stream, tags: { rotate: 'unknown' } }, { ...stream, tags: { Rotate: '' } }]) {
    assert.equal(uprightRaster(facts, own), false);
  }
});

test('full-stage cuts in one bitrate window keep each visible source frame and calibrated color', ffmpeg, () => {
  const dir = mkdtempSync(join(tmpdir(), 'of-joined-cuts-'));
  try {
    const size = { w: 320, h: 180 };
    const rate = { fps: 30000 / 1001, num: 30000, den: 1001 };
    const file = join(dir, 'source.mp4');
    execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=160x90:rate=30:duration=2',
      '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-color_primaries', 'bt709', '-colorspace', 'bt709', '-color_trc', 'bt709', file]);
    writeFileSync(join(dir, 'look.cube'), 'LUT_3D_SIZE 2\n0 0 0\n1 0 0\n0 1 0\n1 1 0\n0 0 1\n1 0 1\n0 1 1\n1 1 1\n');
    const look = { cube: 'look.cube', kind: lookKind({ codec_name: 'h264', pix_fmt: 'yuv420p', height: 180,
      color_space: 'bt709', color_primaries: 'bt709', color_transfer: 'bt709', color_range: 'tv' }) };
    const film = { stage: size, ground: '0x000000', layers: [] };
    const cuts = [[0, 7, .53, 1], [6, 4, .22, .5], [10, 8, .41, 2]].map(([first, frames, want, speed], order) => ({
      layer: layer({ file, order, speed, look, fit: 'fill', pixelSizeVerified: true, own: { w: 160, h: 90 }, box: { x: 0, y: 0, w: 320, h: 181 } }), first, frames, want, frame: first,
    }));
    const plan = { pieces: cuts, pictures: [], frames: 18 };
    const how = { size, rate, scale: 1, joinCuts: true };
    const ordinary = composeGraph(plan, film, { ...how, joinCuts: false }), joined = composeGraph(plan, film, how);
    assert.match(joined.graph, /concat=n=3/);
    assert.equal(joined.graph.match(/lut3d=/g)?.length, 1);
    const hashes = (/** @type {typeof joined} */ part) => execFileSync('ffmpeg', [
      '-v', 'error', ...part.inputs, '-filter_complex', part.graph, '-map', '[film]', '-threads:v', '1',
      '-fps_mode', 'passthrough', '-f', 'framehash', '-hash', 'sha256', '-',
    ], { cwd: dir, encoding: 'utf8' }).split('\n').filter(s => s.startsWith('0,')).map(s => s.split(',').at(-1)?.trim());
    const expected = hashes(ordinary);
    assert.equal(expected.length, plan.frames);
    assert.deepEqual(hashes(joined), expected);
    // A 1920x1080 phone source already fills a native 1920x1080 delivery, including when probing confirms square pixels.
    const native = { w: 1920, h: 1080 };
    const nativePlan = { ...plan, pieces: cuts.map(c => ({ ...c, layer: { ...c.layer, own: native, box: { x: 0, y: 0, ...native } } })) };
    assert.deepEqual(composeGraph(nativePlan, film, { ...how, size: native }), composeGraph(nativePlan, film, { ...how, size: native, joinCuts: false }));
    // A crop retaining the source raster, a downscale, and unverified display dimensions also retain the original graph.
    for (const change of [{ own: { w: 320, h: 181 } }, { own: { w: 640, h: 360 } }, { pixelSizeVerified: false }]) {
      const pieces = cuts.map(c => ({ ...c, layer: { ...c.layer, ...change } }));
      assert.deepEqual(composeGraph({ ...plan, pieces }, film, how), composeGraph({ ...plan, pieces }, film, { ...how, joinCuts: false }));
    }
    // A hole, a clip behind the overlapping end, a differently placed picture and two different looks all need layers.
    for (const pieces of [
      [{ ...cuts[0], frames: 5 }, ...cuts.slice(1)],
      [{ ...cuts[0], layer: { ...cuts[0].layer, order: 2 } }, ...cuts.slice(1)],
      [cuts[0], { ...cuts[1], layer: { ...cuts[1].layer, box: { x: 1, y: 0, w: 159, h: 90 } } }, cuts[2]],
      [cuts[0], { ...cuts[1], layer: { ...cuts[1].layer, look: { ...look, cube: 'other.cube' } } }, cuts[2]],
    ]) assert.match(composeGraph({ ...plan, pieces }, film, how).graph, /overlay=/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('a stalled window encoder and a cancelled packet count release every subprocess', {
  ...ffmpeg, skip: ffmpeg.skip || process.platform !== 'darwin',
}, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'of-window-stop-'));
  const before = process.env.PATH;
  const bin = join(dir, 'bin');
  const ff = join(bin, 'ffmpeg'), probe = join(bin, 'ffprobe');
  const size = { w: 320, h: 180 };
  const film = { stage: size, ground: '0x000000', layers: [] };
  const plan = { frames: 30, pieces: [], pictures: [] };
  const format = { video: ['-c:v', 'libx264', '-threads:v', '1', '-qp', '0'], pix: 'format=yuv420p' };
  const how = { size, rate: { fps: 30, num: 30, den: 1 }, scale: 1, format, pictures: new Map() };
  const gone = (/** @type {string} */ marker) => assert.throws(() => process.kill(Number(readFileSync(marker, 'utf8')), 0), { code: 'ESRCH' });
  try {
    mkdirSync(bin);
    mkdirSync(looksDir(), { recursive: true });
    process.env.PATH = bin + ':' + before;
    writeFileSync(ff, `#!/bin/sh
case "$*" in
  *'-pixel_format gbrp -video_size '*) echo "$$" > "$0.encoder"; exec sleep 30;;
  *'-threads:v 1 -f rawvideo -pix_fmt gbrp pipe:1') echo "$$" > "$0.producer";;
esac
PATH=\${PATH#*:} exec ffmpeg "$@"
`, { mode: 0o755 });
    await assert.rejects(composeWindow([{ plan }], film, join(dir, 'stuck.mp4'), {
      ...how, signal: AbortSignal.timeout(10_000), encoderTimeoutMs: 2500,
    }), { code: 'ENCODER_STALLED' });
    gone(ff + '.encoder');
    gone(ff + '.producer');
    rmSync(ff);
    writeFileSync(probe, `#!/bin/sh
case "$*" in *'-count_packets '*) echo "$$" > "$0.count"; exec sleep 30;; esac
PATH=\${PATH#*:} exec ffprobe "$@"
`, { mode: 0o755 });
    const source = join(dir, 'footage.mp4');
    execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=320x180:rate=30:duration=1', '-c:v', 'libx264', source]);
    /** @type {import('./direct.mjs').Plan} */
    const footage = { frames: 30, files: [source], overlays: [], segments: [
      { file: source, range: 'tv', matrix: 'bt709', tone: 'none', fit: 'contain', bars: false, want: 0, speed: 1, frames: 30 },
    ] };
    /** @type {Array<(out: string, signal: AbortSignal) => Promise<void>>} */
    const encodes = [
      (out, signal) => straight(footage, out, { ...how, ground: film.ground, signal }),
      (out, signal) => compose(plan, film, out, { ...how, signal }),
      (out, signal) => composeWindow([{ plan }], film, out, { ...how, signal }),
    ];
    // Both file-to-file routes must reap an encoder even if it keeps reporting the same frame.
    writeFileSync(ff, `#!/bin/sh
case "$*" in *'/stalled-route.mp4')
  echo "$$" >> "$0.pids"
  exec "${process.execPath}" -e "setInterval(() => console.log('frame=1'), 40)"
  ;;
esac
PATH=\${PATH#*:} exec ffmpeg "$@"
`, { mode: 0o755 });
    const noFrames = { ...how, encoderTimeoutMs: 650, signal: AbortSignal.timeout(10_000) };
    const stalledFile = join(dir, 'stalled-route.mp4');
    await assert.rejects(compose(plan, film, stalledFile, noFrames), { code: 'ENCODER_STALLED' });
    await assert.rejects(straight(footage, stalledFile, { ...noFrames, ground: film.ground }), { code: 'ENCODER_STALLED' });
    const stopped = readFileSync(ff + '.pids', 'utf8').trim().split('\n');
    assert.ok(stopped.length >= 2);
    for (const pid of stopped) assert.throws(() => process.kill(Number(pid), 0), { code: 'ESRCH' });
    rmSync(ff);
    for (const [i, encode] of encodes.entries()) {
      const stop = new AbortController();
      const signal = AbortSignal.any([stop.signal, AbortSignal.timeout(10_000)]);
      const count = setInterval(() => { if (existsSync(probe + '.count')) stop.abort(); }, 10);
      try {
        const file = join(dir, `encoded-${i}.mp4`);
        await assert.rejects(encode(file, signal), /cancelled/);
        assert.ok(stop.signal.aborted, 'the packet count was reached');
        gone(probe + '.count');
        rmSync(probe + '.count');
      } finally {
        clearInterval(count);
      }
    }
  } finally {
    process.env.PATH = before;
    rmSync(dir, { recursive: true, force: true });
  }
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

test('an embedded Display P3 still uses its profile while an untagged still keeps its own RGB values', {
  skip: !hasFfmpeg || !existsSync('/System/Library/ColorSync/Profiles/Display P3.icc'), timeout: 120_000,
}, async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'of-compose-icc-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const pixels = Buffer.alloc(16 * 16 * 3, Buffer.from([194, 68, 56]));
  const plain = execFileSync('ffmpeg', ['-v', 'error', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-s', '16x16', '-i', 'pipe:0',
    '-frames:v', '1', '-c:v', 'png', '-f', 'image2pipe', '-'], { input: pixels });
  // PNG's iCCP chunk contains the profile name, compression method and compressed ICC bytes.
  const profile = readFileSync('/System/Library/ColorSync/Profiles/Display P3.icc');
  const content = Buffer.concat([Buffer.from('iCCPDisplay P3\0\0'), deflateSync(profile)]);
  const length = Buffer.alloc(4), checksum = Buffer.alloc(4);
  length.writeUInt32BE(content.length - 4);
  checksum.writeUInt32BE(crc32(content));
  const tagged = Buffer.concat([plain.subarray(0, 33), length, content, checksum, plain.subarray(33)]);
  for (const { name, bytes, expected } of [
    { name: 'plain', bytes: plain, expected: [194, 68, 56] },
    { name: 'p3', bytes: tagged, expected: [210, 55, 48] },
  ]) {
    writeFileSync(join(dir, `${name}.png`), bytes);
    writeFileSync(join(dir, 'film.html'), filmHtml({ stage: { w: 320, h: 180 }, tracks: [{ clips: [{ id: 'photo', src: `${name}.png`, time: [0, 1] }] }] }));
    const result = await render([dir], { fps: 24, workers: 1, hardware: false, silent: true, out: join(dir, `${name}.mp4`), onProgress() {} });
    const sample = execFileSync('ffmpeg', ['-v', 'error', '-i', result.out, '-frames:v', '1', '-vf', 'crop=8:8,scale=1:1', '-pix_fmt', 'rgb24', '-f', 'rawvideo', '-']);
    assert.equal(sample.length, 3);
    assert.ok(expected.every((level, i) => Math.abs(sample[i] - level) <= 6), `${name}: ${[...sample]}`);
  }
});


test('only sparse, fully signaled progressive HD recordings fit before UHD frame repetition', () => {
  const stream = { width: 1920, height: 1080, field_order: 'progressive', codec_name: 'h264', pix_fmt: 'yuv420p',
    color_range: 'tv', color_space: 'bt709', color_transfer: 'bt709', color_primaries: 'bt709',
    avg_frame_rate: '301275/27061', r_frame_rate: '88/3' };
  assert.ok(sparseRecording(stream));
  for (const changed of [{ codec_name: 'hevc' }, { color_transfer: 'iec61966-2-1' }, { color_space: undefined },
    { field_order: 'tt' }, { avg_frame_rate: '60/1', r_frame_rate: '60/1' }, { r_frame_rate: '60/1' },
    { avg_frame_rate: '0/0' }, { r_frame_rate: 'N/A' }, { avg_frame_rate: '8/1', r_frame_rate: '8/1' }]) {
    assert.equal(sparseRecording({ ...stream, ...changed }), false);
  }
  const look = { kind: lookKind(stream), cube: 'calibration.cube' }, stage = { w: 1920, h: 1080 };
  const camera = layer({ file: 'source.mov', box: { x: 0, y: 0, ...stage }, own: stage, fit: 'fill', look, repeatsCaptureFrames: true });
  const film = { stage, ground: '#000000', layers: [] };
  const draw = (l = camera, frames = 120, w = 3840, fps = 24) => composeGraph(
    { frames, pieces: [{ layer: l, first: 0, frames, want: 1.25, frame: 0 }], pictures: [] }, film,
    { size: { w, h: w * 9 / 16 }, scale: w / 1920, rate: { fps, num: fps, den: 1 } }).graph;
  const beforeFps = graph => graph.indexOf('lut3d=') < graph.indexOf('fps=');
  assert.equal(beforeFps(draw()), process.platform === 'darwin');
  for (const graph of [draw({ ...camera, repeatsCaptureFrames: false }), draw({ ...camera, speed: 2 }),
    draw(camera, 94), draw(camera, 120, 1920), draw(camera, 120, 3840, 30)]) assert.equal(beforeFps(graph), false);
});

test('captioned verified SDR retains eligible cut edges and preserves the ordinary grid for other inputs', { skip: process.platform !== 'darwin' }, () => {
  const stage = { w: 640, h: 360 };
  const states = new Int32Array(80).fill(2);
  const rejected = (/** @type {number} */ at, /** @type {number} */ end) => layer({ id: 'refused', at, end, look: null });
  const sdr = layer({ id: 'camera', at: 1.5, end: 6.2,
    look: { kind: lookKind({ codec_name: 'h264', pix_fmt: 'yuv420p', color_space: 'bt709', color_transfer: 'bt709', color_primaries: 'bt709' }), cube: 'camera.cube' } });
  const timeline = (/** @type {Record<string, any>} */ over = {}, /** @type {ReturnType<typeof layer>[]} */ extra = [], hasOverlays = true, f0 = 0, f1 = 80) => composeRuns({
    stage, ground: '0x000000', hasOverlays,
    layers: [rejected(0, 1.5), { ...sdr, ...over }, rejected(over.end ?? 6.2, 8), ...extra],
  }, states.subarray(f0, f1), f0, f1, 10, 8, { grid: 10, least: 10, pixels: stage.w * stage.h, workers: 2 });
  const spans = (/** @type {number} */ a, /** @type {number} */ b) => [{ a: 0, b: a, composed: false }, { a, b, composed: true }, { a: b, b: 80, composed: false }];
  assert.deepEqual(timeline(), spans(15, 62));
  const hlg = { kind: lookKind({ codec_name: 'hevc', pix_fmt: 'yuv420p10le', color_space: 'bt2020nc',
    color_primaries: 'bt2020', color_transfer: 'arib-std-b67' }), cube: 'phone.cube' };
  assert.deepEqual(timeline({ look: hlg }), spans(20, 60));
  assert.deepEqual(timeline({ played: hlg }), spans(20, 60));
  assert.deepEqual(timeline({}, [], false), spans(20, 60));
  assert.deepEqual(timeline({}, [layer({ id: 'page', kind: 'page', track: -1, at: 0, end: 8 })]), spans(20, 60));
  assert.deepEqual(timeline({ end: 2.6 }), [{ a: 0, b: 80, composed: false }]);
  assert.deepEqual(timeline({}, [], true, 21, 59), [{ a: 21, b: 59, composed: true }]);
});

test('a dropped H.264 packet cannot become a repeated frame in a Mac raw composition graph', {
  ...ffmpeg, skip: process.platform !== 'darwin' || ffmpeg.skip,
}, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'of-packet-'));
  const cube = basename(dir) + '.cube';
  const file = join(dir, 'source.mp4');
  const size = { w: 320, h: 180 };
  mkdirSync(looksDir(), { recursive: true });
  try {
    writeFileSync(join(looksDir(), cube), 'LUT_3D_SIZE 2\n0 0 0\n1 0 0\n0 1 0\n1 1 0\n0 0 1\n1 0 1\n0 1 1\n1 1 1\n');
    execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=320x180:rate=24:duration=1',
      '-an', '-c:v', 'libx264', '-bf', '0', '-g', '1', '-pix_fmt', 'yuv420p', file]);
    const look = { cube, kind: lookKind({ codec_name: 'h264', pix_fmt: 'yuv420p', height: size.h }) };
    const film = { stage: size, ground: '0x000000', layers: [layer({ file, own: size, end: 1, box: { x: 0, y: 0, ...size }, look })] };
    const plan = composePlan(film, new Int32Array(24), 0, 0, 24, 24, 1);
    const how = { size, scale: 1, rate: { fps: 24, num: 24, den: 1 }, pictures: new Map(), signal: new AbortController().signal,
      format: { video: ['-c:v', 'libx264', '-threads', '1', '-qp', '0'], pix: 'format=yuv444p' } };
    assert.equal((await composeFrames(plan, film, how)).data.length, size.w * size.h * 3 * 24);
    await composeWindow([{ plan }], film, join(dir, 'good.mkv'), how);
    // Break the ninth sample without changing its MP4 index, timestamps or the remaining pictures.
    const { packets } = JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-show_packets', '-of', 'json', file], { encoding: 'utf8' }));
    const bytes = readFileSync(file);
    bytes.writeUInt32BE(0x7fffffff, Number(packets[8].pos));
    writeFileSync(file, bytes);
    await assert.rejects(composeFrames(plan, film, how), FootageDecodeError);
    await assert.rejects(composeWindow([{ plan }], film, join(dir, 'bad.mkv'), how), FootageDecodeError);
  } finally {
    rmSync(join(looksDir(), cube), { force: true });
    rmSync(dir, { recursive: true, force: true });
  }
});

test('Mac calibration keeps a full second on either side of an unsupported edit', () => {
  for (const fps of [24, 25, 30000 / 1001, 30, 60000 / 1001]) {
    for (const first of [0, 17]) {
      const least = Math.round(fps), last = first + 4 * least;
      const check = (at, end) => blocksEveryRun({ at, end }, first, last, fps, last / fps, least);
      const left = (first + least - 1) / fps, right = (last - least) / fps;
      assert.equal(check(left, right + 1e-6), true);
      assert.equal(check(left + 1e-6, right + 1), false);
      assert.equal(check(left, right), false);
      assert.equal(check(left, right - 1e-6), false);
      assert.equal(blocksEveryRun({ at: 0, end: 8 }, first, first + least, fps, 10, least), false);
    }
  }
});

test('Mac repeated footage keeps the inset outline and the painted bars of a later cut', {
  ...ffmpeg, skip: process.platform !== 'darwin' || ffmpeg.skip,
}, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'of-paint-'));
  try {
    execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=c=0x808080:size=320x180:rate=12:duration=4',
      '-an', '-c:v', 'libx264', '-g', '1', '-pix_fmt', 'yuv420p', '-colorspace', 'bt709',
      '-color_primaries', 'bt709', '-color_trc', 'iec61966-2-1', join(dir, 'shot.mp4')]);
    const styles = ['', 'outline:16px solid red;outline-offset:-20px', 'background-image:linear-gradient(lime,lime)', ''];
    const clips = styles.map((style, i) =>
      `<video id="clip${i}" src="shot.mp4#t=${i},${i + 1}" at="${i}" muted style="${style}"></video>`);
    writeFileSync(join(dir, 'film.html'), `<meta name="viewport" content="width=320,height=240"><section>${clips.join('')}</section>`);
    for (const compose of [true, false]) {
      const result = await render([dir], {
        out: join(dir, `paint-${compose}.mp4`), workers: 1, fps: 12, silent: true, fine: true, compose,
        format: { video: ['-c:v', 'libx264', '-preset', 'ultrafast', '-qp', '0'], pix: 'scale=out_color_matrix=bt709:out_range=tv,format=yuv420p', tag: [] }, onProgress() {},
      });
      assert.equal((result.straight ?? 0) + (result.composed ?? 0), 24, 'both unchanged cuts retain accelerated decoding');
      const pixels = execFileSync('ffmpeg', ['-v', 'error', '-i', result.out, '-map', '0:v', '-pix_fmt', 'rgb24',
        '-fps_mode', 'passthrough', '-f', 'rawvideo', '-'], { maxBuffer: 12 * 1024 * 1024 });
      assert.equal(pixels.length, 48 * 320 * 240 * 3);
      for (let i = 0; i < 48; i++) {
        const pos = ((i * 240 + 12) * 320 + 160) * 3;
        const [red, green, blue] = pixels.subarray(pos, pos + 3);
        const expected = i < 12 || i >= 36 ? red < 35 && green < 35
          : i < 24 ? red > 200 && green < 35 : green > 200 && red < 35;
        assert.ok(expected && blue < 35, `compose=${compose} frame=${i}: ${red}, ${green}, ${blue}`);
      }
    }
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
