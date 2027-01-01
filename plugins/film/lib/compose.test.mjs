import { test } from 'node:test';
import assert from 'node:assert/strict';
import child, { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { runInNewContext } from 'node:vm';
import { crc32, deflateSync } from 'node:zlib';
import { amfCamera, blocksEveryRun, composeFrames, COMPOSE_INPUTS, paintedBox, backdropConflicts, composable, compose, composeFilm, composeGraph, composeInputs, composeLayers, composeParts, composePlan, composeRuns, composeWindow, continuousFootage, hasCompositionWindow, linesOf, movedPiece, nv12Footage, p010Turn, pageStates, placed, positionOf, sparseRecording, uprightRaster } from './compose.mjs';
import { FootageDecodeError } from './encoder-wait.mjs';
import { straight } from './direct.mjs';
import { lookFilter, lookKind, looksDir } from './browser-color.mjs';
import { filmHtml } from './film-doc.mjs';
import { FRAMES_709 } from 'openfilm/kernel/encoders';
import { framing } from '../server/exports.mjs';
import { composeMemory, decoderMemory, phoneWorkers, render } from './render.mjs';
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
    const clip = { ...title, el: { style: { visibility: 'visible' }, getAttribute: () => '', getAnimations: () => [] }, win: { document: doc } };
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

test('new DOM poses can rule out a grid but reuse across planning batches still counts', async () => {
  const fps = 30, frames = 301;
  const title = layer({ id: 'title', kind: 'page', track: 0, look: null, end: 11 });
  const film = { stage: { w: 640, h: 360 }, ground: '0x000000', layers: [title] };
  const how = { grid: fps, least: fps, pixels: 640 * 360, workers: 3 };
  const read = async (plan) => {
    const calls = [];
    const doc = { querySelector: () => null, documentElement: { outerHTML: '' } };
    const clip = { ...title, el: { style: { visibility: 'visible' }, getAttribute: () => '', getAnimations: () => [] }, win: { document: doc } };
    const window = {
      __filmEditor: { stage: { clips: () => [clip] } },
      film: { frame(t) {
        const f = Math.round(t * fps);
        calls.push(f);
        // The first five poses were already paid for in the first grid. The next
        // batch can combine those with five more, but not six additional poses.
        const pose = f < 240 ? f % 5 : f < 270 ? f % 10 : f;
        doc.documentElement.outerHTML = '<b>' + pose + '</b>';
      } },
    };
    const document = { querySelectorAll: () => [] };
    const page = { evaluate: (fn, groups) => runInNewContext(`(${fn})(groups)`, { window, document, groups: structuredClone(groups) }) };
    const states = await pageStates({ page }, 0, frames, fps, 11, plan);
    return { states, calls, runs: composeRuns(film, states, 0, frames, fps, 11, how) };
  };
  const full = await read(), fast = await read({ ...how, film });
  assert.deepEqual(fast.runs, full.runs);
  assert.deepEqual(fast.runs[0], { a: 0, b: 270, composed: true });
  assert.deepEqual(fast.states.slice(0, 270), full.states.slice(0, 270));
  assert.deepEqual(fast.calls.slice(-2), [299, 300]);
  assert.ok(fast.calls.length < full.calls.length - 15);
});

test('caption motion changes the FFmpeg overlay even while the cue markup stays the same', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'of-caption-motion-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  writeFileSync(join(dir, 'bg.html'), '<!doctype html><body><script>window.film={duration:2,width:320,height:180,frame(){}}</script></body>');
  writeFileSync(join(dir, 'text.vtt'), 'WEBVTT\n\nSTYLE\n::cue { --in: fade; --in-time: 1s; }\n\n00:00:00.000 --> 00:00:02.000\nFading words\n');
  const timeline = filmHtml({ stage: { w: 320, h: 180 }, tracks: [
    { clips: [], captions: { src: 'text.vtt' } }, { clips: [{ id: 'bg', src: 'bg.html' }] },
  ] });
  const source = await open(dir, { timeline });
  t.after(() => source.close());
  const states = await pageStates(source.film, 0, 8, 4, 2);
  await source.film.seek(0);
  const opacity = () => source.film.page.locator('.cue-words').evaluate(el => getComputedStyle(el).opacity);
  assert.equal(await opacity(), '0');
  await source.film.seek(1);
  assert.equal(await opacity(), '1');
  assert.equal(new Set(states.slice(0, 5)).size, 5);
  assert.equal(new Set(states.slice(4)).size, 1, 'the finished fade can still be held');
});

test('a page clip coming in and going out by its own animation is a new overlay at each frame it moves', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'of-page-clip-motion-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  writeFileSync(join(dir, 'sticker.html'), '<!doctype html><body style="margin:0;background:transparent"><div style="width:80px;height:40px;background:#f0c"></div>'
    + '<script>window.film={duration:2,width:80,height:40,frame(){}}</script></body>');
  /* as Cut's Animation writes them (clip-motion withPreset): its In filling backwards, its Out timed from its end */
  const style = 'left: 120px; top: 70px; width: 80px; height: 40px; animation: motion-in-zoom 0.5s linear backwards, '
    + 'motion-out-fade 0.5s linear calc(var(--clip-length) - 0.5s) forwards';
  const timeline = filmHtml({ stage: { w: 320, h: 180 }, keyframes: {
    'motion-in-zoom': 'from { scale: .3; opacity: 0 }', 'motion-out-fade': 'to { opacity: 0 }',
  }, tracks: [{ clips: [{ id: 'sticker', src: 'sticker.html', at: 1, time: [0, 2], style }] }] });
  const source = await open(dir, { timeline });
  t.after(() => source.close());
  /* four frames a second: off [0, 1), coming in at 1 and 1.25, resting [1.5, 2.5), going out at 2.5 and 2.75 */
  const states = await pageStates(source.film, 0, 12, 4, 3);
  const opacity = async (s) => {
    await source.film.seek(s);
    return Number(await source.film.page.locator('iframe').evaluate((el) => getComputedStyle(el).opacity));
  };
  assert.ok(await opacity(1) < 0.01 && await opacity(2) > 0.99 && await opacity(2.75) < 0.6, 'the clip itself comes in and goes out');
  const rest = states[6];
  assert.deepEqual([...states.slice(6, 10)], [rest, rest, rest, rest], 'the pose it rests in is drawn once');
  assert.equal(new Set([states[4], states[5], rest, states[10], states[11]]).size, 5, `each frame of its way in and out is its own picture: ${[...states]}`);
});

test('FFmpeg never flattens a caption over a cut in front of its track', ffmpeg, async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'of-caption-order-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=gray:s=320x180:r=8:d=1',
    '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', join(root, 'shot.mp4')]);
  writeFileSync(join(root, 'text.vtt'), 'WEBVTT\n\n00:00:00.000 --> 00:00:02.000\nOne line\n');
  const caption = { clips: [], captions: { src: 'text.vtt' } };
  const timeline = filmHtml({ stage: { w: 320, h: 180 }, tracks: [
    { clips: [{ id: 'cover', src: 'shot.mp4', time: [0, 1] }] },
    caption,
    { clips: [{ id: 'back', src: 'shot.mp4', at: 1, time: [0, 1] }] },
    { ...caption, hidden: true },
  ] });
  const source = await open(root, { timeline });
  t.after(() => source.close());
  const layers = await composeLayers(source.film, { root, timeline, entry: source.entry, browser: source.browser });
  assert.equal(composable(layers, 0.5), false, 'the video covers the caption');
  assert.equal(composable(layers, 1.5), true, 'the visible caption is on top, the hidden track does not block it');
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
  const full = { ...half, fullChroma: true };
  const reduced = composeGraph(selectedHalf, full, { ...accelerated, cudaFit: 'scale444', size: half.stage });
  assert.deepEqual([reduced.cudaTurns, reduced.cudaScales], [30, 30]);
  assert.match(reduced.graph, /trim=start_frame=.*scale_cuda=1920:1080:.*format=yuv444p16le,transpose_cuda=clock,hwdownload,format=yuv444p16le,crop=1080:960:0:480,.*lut3d/);
  assert.doesNotMatch(reduced.graph, /format=yuv420p10le/);
  for (const fallback of [{ ...options, surfaces: true }, { ...cuda, surfaces: true }, { ...options, decoding: [] }]) {
    const graph = composeGraph(selectedHalf, full, { ...fallback, size: half.stage }).graph;
    assert.match(graph, /scale=1080:1920:flags=bilinear,format=yuv444p16le,crop=1080:960:0:480,.*lut3d/);
    assert.doesNotMatch(graph, /scale_cuda/);
  }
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
    const full = draw({ cudaFit: 'scale444' });
    assert.match(full.graph, /scale_cuda=1920:1080:.*format=yuv444p16le,.*hwdownload,format=yuv444p16le,crop=1456:1080:116:0,.*in_color_matrix=bt2020/);
    if (orientation === 'reversal') assert.match(full.graph, /scale_cuda=.*transpose_cuda=reversal,hwdownload/);
    assert.doesNotMatch(draw({ cudaFit: 'scale444', scale: 0.5 }).graph, /scale_cuda|yuv444p16le/);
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

test('AMF camera selection preserves existing UHD and calibrated non-AVC paths', () => {
  const shot = layer({ own: { w: 1920, h: 1080 }, regularAVC: true, pixelSizeVerified: true, look: { kind: { codec: 'h264' } } });
  assert.equal(amfCamera(shot, 'h264_amf', 'win32'), true);
  assert.equal(amfCamera(shot, 'h264_amf', 'linux'), false);
  for (const encoder of ['h264_nvenc', 'hevc_amf', 'libx264', 'h264_qsv']) assert.equal(amfCamera(shot, encoder, 'win32'), false);
  for (const diff of [{ motion: {} }, { nv12: true }, { regularAVC: false }, { pixelSizeVerified: false },
    { own: { w: 1919, h: 1080 } }, { look: null }, { look: { kind: { codec: 'hevc' } } }]) {
    assert.equal(amfCamera({ ...shot, ...diff }, 'h264_amf', 'win32'), false);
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
    const { inputs, graph } = composeGraph(plain[0].plan, film, settings);
    assert.ok(inputs.includes('-filter_complex_threads'));
    assert.equal(inputs.filter((a) => a === '-threads:v').length, inputs.filter((a) => a === '-i').length);
    // Where the memory holds its threads, the same graph runs with as many as it likes.
    const free = composeGraph(plain[0].plan, film, { ...settings, roomy: true });
    assert.equal(free.graph, graph);
    assert.deepEqual(free.inputs, inputs.filter((a, i) => !/^-(filter_complex_threads|threads:v)$/.test(a) && !/^-(filter_complex_threads|threads:v)$/.test(inputs[i - 1])));
  }
});

test('excess simultaneous layers are drawn between otherwise composable intervals', () => {
  const layers = Array.from({ length: COMPOSE_INPUTS }, (_, i) => layer({ id: String(i), track: i, at: i ? 1 : 0, end: i ? 2 : 3 }));
  const film = { stage: { w: 640, h: 360 }, ground: '0x000000', layers };
  assert.deepEqual(composeRuns(film, new Int32Array(90), 0, 90, 30, 3, { grid: 30, least: 30, pixels: 640 * 360, workers: 1 }),
    [{ a: 0, b: 30, composed: true }, { a: 30, b: 60, composed: false }, { a: 60, b: 90, composed: true }]);
});

// Exercise real process cancellation without putting shell wrappers ahead of every media tool.
// A busy machine can time out before the wrapper has even written its PID.
const rawDecoder = args => args.slice(-7).join(' ') === '-threads:v 1 -f rawvideo -pix_fmt gbrp pipe:1';
function interceptMedia(t, route) {
  const active = new Set();
  for (const [method, tool] of [['spawn', 'ffmpeg'], ['execFile', 'ffprobe']]) {
    const start = child[method];
    const mock = t.mock.method(child, method, (command, args, ...rest) => {
      const replacement = command === tool && Array.isArray(args) && route(command, args);
      if (!replacement) return start(command, args, ...rest);
      const { record, program = 'sleep', argv = ['60'] } = replacement;
      const proc = start(program, argv, ...rest);
      record.push(proc);
      active.add(proc);
      proc.once('close', () => active.delete(proc));
      return proc;
    });
    t.after(() => { mock.mock.restore(); syncBuiltinESMExports(); });
  }
  syncBuiltinESMExports();
  t.after(() => { for (const proc of active) proc.kill(); });
}
function gone(proc) {
  assert.ok(proc?.pid, 'the expected child started');
  assert.throws(() => process.kill(proc.pid, 0), { code: 'ESRCH' });
}

test('a dense cut and an uncut reference deliver the same decoded frames, exact timestamps and audio', ffmpeg, async (t) => {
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
      // The second joined decoder stalls. Wait for the real first graph on a busy host.
      const stalled = [];
      let decoders = 0;
      interceptMedia(t, (tool, args) => {
        if (tool === 'ffmpeg' && rawDecoder(args) && ++decoders === 2 && args.some(arg => arg.includes('concat=n='))) {
          return { record: stalled };
        }
      });
      assert.equal((await draw('target-recovered.mp4', 13, 5, true, 0, 8000, true))[1], enlarged[1]);
      assert.equal(stalled.length, 1, 'the second joined subgraph took the injected failure path');
      assert.ok(stalled[0].signalCode, 'the inactivity deadline stopped the blocked decoder');
      gone(stalled[0]);
      assert.ok(Math.min(...psnrFrames(dir, 'enlarged-reference.mp4', 'target-recovered.mp4')) > 32);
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
        // on every system and at every size (#646)
        assert.ok(composeGraph(plan, film, { ...how, size: { w: 3840, h: 2160 }, scale: 24 }).graph.includes('[camera][b0]'));
        const reference = composeGraph({ ...plan, pieces: [generic, cutaway] }, film, how);
        assert.ok(actual.graph.includes('[camera][b0]'));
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

test('a picture of the pages is laid over only where it paints, frame for frame the same (#646)', ffmpeg, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'of-painted-'));
  try {
    const size = { w: 160, h: 90 }, file = join(dir, 'camera.mp4');
    const caption = join(dir, 'caption.png'), opaque = join(dir, 'opaque.png'), clear = join(dir, 'clear.png'), small = join(dir, 'small.png');
    execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=160x90:rate=24:duration=1', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', file]);
    const still = (/** @type {string} */ to, /** @type {string} */ vf, s = '160x90') => execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi',
      '-i', `color=c=black@0.0:s=${s},format=rgba`, '-frames:v', '1', '-vf', vf, '-threads', '1', to]);
    /* a soft edge: its faintest pixels are inside the box too */
    still(caption, 'drawbox=x=21:y=61:w=100:h=20:color=black@0.5:t=fill:replace=1,drawbox=x=20:y=60:w=1:h=1:color=white@0.01:t=fill:replace=1');
    still(clear, 'null');
    still(small, 'drawbox=x=4:y=4:w=10:h=10:color=red:t=fill:replace=1', '80x45');
    execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=c=red:s=160x90', '-frames:v', '1', '-pix_fmt', 'rgb24', opaque]);
    writeFileSync(join(dir, 'identity.cube'), 'LUT_3D_SIZE 2\n0 0 0\n1 0 0\n0 1 0\n1 1 0\n0 0 1\n1 0 1\n0 1 1\n1 1 1\n');
    const look = { cube: 'identity.cube', kind: lookKind({ codec_name: 'h264', pix_fmt: 'yuv420p', height: 90,
      color_space: 'bt709', color_primaries: 'bt709', color_transfer: 'bt709', color_range: 'tv' }) };
    const camera = layer({ file, track: 1, own: size, box: { x: 0, y: 0, ...size }, fit: 'fill', look });
    const film = { stage: size, ground: '0x000000', layers: [] };
    const plan = { frames: 20, pieces: [{ layer: camera, first: 0, frames: 20, want: 0, frame: 0 }],
      pictures: [{ state: 1, at: 0, runs: [[2, 9]] }, { state: 2, at: 0, runs: [[9, 15]] }] };
    const how = { size, scale: 1, rate: { fps: 24, num: 24, den: 1 }, pictures: new Map([[1, caption], [2, small]]) };
    const hashes = (/** @type {{ inputs: string[], graph: string }} */ { inputs, graph }) => execFileSync('ffmpeg', ['-v', 'error', ...inputs,
      '-filter_complex_threads', '1', '-filter_complex', graph, '-map', '[film]', '-c:v', 'rawvideo', '-threads', '1', '-pix_fmt', 'gbrp',
      '-fps_mode', 'passthrough', '-f', 'framehash', '-hash', 'sha256', '-'], { cwd: dir, encoding: 'utf8' }).split('\n').filter(row => row.startsWith('0,'));
    const whole = composeGraph(plan, film, how);
    assert.doesNotMatch(whole.graph, /crop=100/);
    assert.deepEqual(await paintedBox(caption), { x: 20, y: 60, w: 101, h: 21, of: size });
    assert.deepEqual(await paintedBox(small), { x: 4, y: 4, w: 10, h: 10, of: { w: 80, h: 45 } });
    /* nothing painted, or no alpha to tell by: laid over whole */
    assert.equal(await paintedBox(clear), null);
    assert.equal(await paintedBox(opaque), null);
    assert.equal(await paintedBox(join(dir, 'missing.png')), null);
    const only = composeGraph(plan, film, how);
    assert.match(only.graph, /\[1:v:0\]crop=101:21:20:60,format=gbrap\[q1\];\[b1\]\[q1\]overlay=x=20:y=60:format=gbrp:/);
    /* a picture drawn at another size than the film's is sized to it whole */
    assert.match(only.graph, /\[2:v:0\]scale=160:90,format=gbrap\[q2\];\[b2\]\[q2\]overlay=format=gbrp:/);
    const frames = hashes(only);
    assert.equal(frames.length, plan.frames);
    assert.deepEqual(frames, hashes(whole));
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('the memory of a composed part: its readers, its frames and each picture over it (#646)', () => {
  const size = { w: 2160, h: 2880 }, px = size.w * size.h;
  const camera = layer({ own: size }), photo = layer({ kind: 'still', own: { w: 1000, h: 800 } });
  const plan = (/** @type {any[]} */ pieces, pictures = 0) => ({ frames: 30, pieces: pieces.map((l) => ({ layer: l, first: 0, frames: 30, want: 0, frame: 0 })),
    pictures: Array.from({ length: pictures }, (_, i) => ({ state: i + 1, at: 0, runs: [[0, 30]] })) });
  assert.equal(composeMemory(plan([camera]), size), 56 * px + decoderMemory(size));
  assert.equal(composeMemory(plan([camera, photo], 8), size), (56 + 80) * px + decoderMemory(size) + 1000 * 800 * 8);
  /* a 4K part with eight captions comes to about 1.2 GB: three of them at once do not fit beside two 4K browsers on 16 GB */
  assert.ok(composeMemory(plan([camera], 8), size) > 1.1 * 2 ** 30 && composeMemory(plan([camera], 8), size) < 1.3 * 2 ** 30);
  const cut = plan([camera, camera, photo], 8);
  cut.pieces[0].frames = 15;
  Object.assign(cut.pieces[1], { first: 15, frames: 15 });
  const graph = composeMemory(cut, size);
  assert.equal(composeMemory(cut, size, true), graph - decoderMemory(size), 'Main 10 releases the previous decoder at the cut');
  cut.pieces[0].frames++;
  assert.equal(composeMemory(cut, size, true), graph, 'even a single frame of overlap needs both decoders');
  assert.equal(composeMemory(cut, size), graph, 'the FFmpeg graph keeps both readers');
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
}, async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'of-window-stop-'));
  const size = { w: 320, h: 180 };
  const film = { stage: size, ground: '0x000000', layers: [] };
  const plan = { frames: 30, pieces: [], pictures: [] };
  const format = { video: ['-c:v', 'libx264', '-threads:v', '1', '-qp', '0'], pix: 'format=yuv420p' };
  const how = { size, rate: { fps: 30, num: 30, den: 1 }, scale: 1, format, pictures: new Map() };
  const encoder = [], producer = [], stopped = [], counts = [];
  const stalledFile = join(dir, 'stalled-route.mp4');
  let stop;
  interceptMedia(t, (tool, args) => {
    if (tool === 'ffprobe') {
      if (stop && args.includes('-count_packets')) {
        queueMicrotask(() => stop.abort());
        return { record: counts };
      }
    } else if (args.at(-1) === stalledFile) {
      return { record: stopped, program: process.execPath, argv: ['-e', "setInterval(() => console.log('frame=1'), 40)"] };
    } else if (!stop && args.includes('-pixel_format') && args.includes('gbrp')) {
      return { record: encoder };
    } else if (!stop && rawDecoder(args)) {
      return { record: producer, program: tool, argv: args };
    }
  });
  try {
    mkdirSync(looksDir(), { recursive: true });
    await assert.rejects(composeWindow([{ plan }], film, join(dir, 'stuck.mp4'), {
      ...how, signal: AbortSignal.timeout(10_000), encoderTimeoutMs: 2500,
    }), { code: 'ENCODER_STALLED' });
    gone(encoder[0]);
    gone(producer[0]);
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
    const noFrames = { ...how, encoderTimeoutMs: 650, signal: AbortSignal.timeout(10_000) };
    await assert.rejects(compose(plan, film, stalledFile, noFrames), { code: 'ENCODER_STALLED' });
    await assert.rejects(straight(footage, stalledFile, { ...noFrames, ground: film.ground }), { code: 'ENCODER_STALLED' });
    assert.ok(stopped.length >= 2);
    for (const proc of stopped) gone(proc);
    for (const [i, encode] of encodes.entries()) {
      stop = new AbortController();
      const signal = AbortSignal.any([stop.signal, AbortSignal.timeout(10_000)]);
      await assert.rejects(encode(join(dir, `encoded-${i}.mp4`), signal), /cancelled/);
      assert.ok(stop.signal.aborted, 'the packet count was reached');
      gone(counts[i]);
    }
  } finally {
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

test('a photo pans by fractions of a pixel through both perspective and the integer overlay', ffmpeg, () => {
  // A ramp of eight levels per pixel in each axis. At (15, 7) a quarter-pixel move changes each channel by two.
  const own = { w: 32, h: 18 };
  for (const [x, y] of [[0, 0], [15, 9]]) {
    const runs = [-0.25, 0, 0.25].map((dx, i) => [i, i + 1, x + dx, y - dx, own.w, own.h, 1]);
    const photo = layer({ kind: 'still', own, box: { x, y, ...own }, motion: { runs, fade: null, length: 1, duration: 1 } });
    const pan = movedPiece({ layer: photo, first: 0, frames: 3, want: 0, frame: 0 }, 1, { w: 64, h: 36 }, 3, 0);
    assert.ok(pan);
    const graph = `[1:v]${pan.once},${pan.each}[photo];[0:v][photo]overlay=x=${pan.x}:y=${pan.y}:format=gbrp,crop=1:1:${x + 15}:${y + 7}`;
    const pixels = execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=s=64x36:r=3:d=1,format=gbrp',
      '-f', 'lavfi', '-i', 'nullsrc=s=32x18:r=3:d=1,format=gbrp,geq=r=8*X:g=8*Y:b=100',
      '-filter_complex', graph, '-pix_fmt', 'rgb24', '-f', 'rawvideo', '-']);
    assert.deepEqual([...pixels], [122, 54, 100, 120, 56, 100, 118, 58, 100]);
  }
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
