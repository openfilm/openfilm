import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { FRAMES_709 } from 'openfilm/kernel/encoders';
import { alike, amfGraph, apart, footageOf, layersOf, repeatedPlans, settle, straight, straightGraph, straightPlan, straightRuns, straightStarts } from './direct.mjs';
import { filmHtml } from './film-doc.mjs';
import { FilmPage } from './host.mjs';
import { exactRate } from './rate.mjs';
import { render } from './render.mjs';
import { repeatMedia } from './repeat-media.mjs';

const hasFfmpeg = (() => { try { execFileSync('ffmpeg', ['-version'], { stdio: 'ignore' }); return true; } catch { return false; } })();
const ffmpeg = { skip: !hasFfmpeg && 'no ffmpeg', timeout: 180_000 };

const STREAM = { codec_name: 'h264', pix_fmt: 'yuv420p', width: 1920, height: 1080, sample_aspect_ratio: '1:1', field_order: 'progressive', color_space: 'bt709', color_transfer: 'bt709', color_primaries: 'bt709', color_range: 'tv' };

test('footage read straight is 8-bit 4:2:0 in BT.709 or BT.601, whole frames, square pixels; HDR, ten bits and fields are the browser\'s', () => {
  assert.deepEqual(footageOf(STREAM), { codec: 'h264', pix: 'yuv420p', w: 1920, h: 1080, range: 'tv', matrix: 'bt709', srgb: false, tone: 'none' });
  /* nothing said: a browser takes 720 lines and more for BT.709, fewer for BT.601; a Mac's, as the decoder it gives
     the file to: an H.264 between SD and HD on the chip for BT.709, an AV1 for BT.709 at any size */
  const unsaid = { ...STREAM, color_space: 'unknown', color_transfer: 'unknown', color_primaries: 'unknown', color_range: 'unknown' };
  for (const platform of ['darwin', 'linux']) {
    assert.equal(footageOf(unsaid, platform)?.matrix, 'bt709', platform);
    assert.equal(footageOf({ ...unsaid, width: 640, height: 480 }, platform)?.matrix, 'bt601', platform);
  }
  assert.equal(footageOf({ ...unsaid, width: 854, height: 480 }, 'darwin')?.matrix, 'bt709');
  assert.equal(footageOf({ ...unsaid, width: 854, height: 480 }, 'linux')?.matrix, 'bt601');
  assert.equal(footageOf({ ...unsaid, width: 854, height: 480, codec_name: 'hevc' }, 'darwin')?.matrix, 'bt601');
  assert.equal(footageOf({ ...unsaid, width: 640, height: 360, codec_name: 'av1' }, 'darwin')?.matrix, 'bt709');
  assert.equal(footageOf({ ...unsaid, width: 854, height: 480, color_transfer: 'bt709' }, 'darwin')?.matrix, 'bt601', 'some said: by its height, as before');
  assert.equal(footageOf({ ...STREAM, color_space: 'bt470bg' })?.matrix, 'bt601');
  /* a screen recording: sRGB's transfer; a phone's full range */
  assert.equal(footageOf({ ...STREAM, color_transfer: 'iec61966-2-1' })?.srgb, true);
  assert.equal(footageOf({ ...STREAM, pix_fmt: 'yuvj420p', color_range: 'pc' })?.range, 'pc');
  for (const other of [{ pix_fmt: 'yuv420p10le' }, { pix_fmt: 'yuva420p' }, { pix_fmt: 'yuv422p' }, { color_transfer: 'arib-std-b67' }, { color_transfer: 'smpte2084' },
    { color_space: 'bt2020nc' }, { color_primaries: 'bt2020' }, { field_order: 'tt' }, { sample_aspect_ratio: '4:3' }, { width: 0 }]) {
    assert.equal(footageOf({ ...STREAM, ...other }), null, JSON.stringify(other));
  }
  assert.equal(footageOf(null), null);
});

const FOOTAGE = { codec: 'h264', pix: 'yuv420p', w: 1920, h: 1080, range: 'tv', matrix: 'bt709', srgb: false, tone: 'none' };
const video = (id, track, at, end, more = {}) => ({ id, kind: 'video', track, at, end, from: 0, speed: 1, file: `/f/${id}.mp4`, fit: 'contain', own: { w: 1920, h: 1080 }, footage: { ...FOOTAGE }, ...more });
const film = (layers, more = {}) => ({ stage: { w: 1920, h: 1080 }, ground: '0x000000', layers, captions: { tracks: [], still: true }, ...more });

test('AMF keeps only native SDR camera frames on the AMD adapter and preserves the verified frame clock', () => {
  const rate = exactRate(29.97);
  const cut = film([video('a', 0, 0, 4)]);
  const plan = straightPlan(cut, 30, 90, rate.fps, 4);
  const format = { video: ['-c:v', 'h264_amf'], pix: 'scale=out_color_matrix=bt709:out_range=tv,format=yuv420p,' + FRAMES_709 };
  const run = (p = plan, f = format, size = cut.stage, platform = 'win32') => amfGraph(p, size, rate, f, platform);
  const { inputs, graph } = run();
  assert.ok(inputs.includes('d3d11va=amd:,vendor_id=0x1002'));
  assert.equal(inputs[inputs.indexOf('-hwaccel_output_format') + 1], 'd3d11');
  assert.doesNotMatch(graph, /hwdownload|scale=|format=yuv/);
  const original = straightGraph(plan, { size: cut.stage, rate, ground: null });
  assert.equal(graph.split(',setsar=1')[0], original.graph.split(',scale=')[0]);
  assert.equal(run(plan, format, cut.stage, 'linux'), null);
  assert.equal(run(plan, format, { w: 1280, h: 720 }), null);
  assert.equal(run(plan, { ...format, video: ['-c:v', 'h264_nvenc'] }), null);
  assert.equal(run(plan, { ...format, pix: 'format=p010le' }), null);
  assert.equal(run({ ...plan, overlays: [{ key: 'logo' }] }), null);
  assert.equal(run({ ...plan, segments: [...plan.segments, ...plan.segments] }), null);
  for (const diff of [{ bars: true }, { tone: 'dark' }, { range: 'pc' }, { matrix: 'bt601' }, { source: undefined },
    { source: { ...FOOTAGE, codec: 'hevc' } }, { source: { ...FOOTAGE, srgb: true } }]) {
    assert.equal(run({ ...plan, segments: [{ ...plan.segments[0], ...diff }] }), null);
  }
});

test('a plan: one plain video filling the stage with nothing over it, cut where its clips are; the bare stage between them', () => {
  /* two clips that touch, the second from 2 s into its file at double speed, then nothing, at 30 fps */
  const cut = film([video('a', 0, 0, 2), video('b', 0, 2, 3, { from: 2, speed: 2 })]);
  const plan = straightPlan(cut, 30, 120, 30, 4);
  assert.deepEqual(plan.segments.map((s) => ('gap' in s ? 'gap' : s.file.slice(3))), ['a.mp4', 'b.mp4', 'gap']);
  assert.deepEqual(plan.segments.map((s) => s.frames), [30, 30, 30]);
  assert.equal(plan.frames, 90);
  /* each segment's first frame shows its file's second for that moment: 1 s into a, the start of b's part */
  assert.equal(plan.segments[0].want, 1);
  assert.equal(plan.segments[1].want, 2);
  assert.equal(plan.segments[1].speed, 2);
  assert.deepEqual(plan.files, ['/f/a.mp4', '/f/b.mp4']);
  /* clips that touch to a rounding are both on for a moment: the later one is the picture, as the page paints it */
  const touching = film([video('a', 0, 0, 2.0000000000000004), video('b', 0, 2, 3)]);
  assert.equal(straightPlan(touching, 60, 61, 30, 3).segments[0].file, '/f/b.mp4');
  /* a stage that is not a plain color is drawn where no clip covers it */
  assert.equal(straightPlan({ ...cut, ground: null }, 90, 120, 30, 4), null);
  assert.ok(straightPlan({ ...cut, ground: null }, 0, 90, 30, 4));
});

test('what a browser has to draw: a clip that is not plain footage, anything over the footage, bars with something behind them', () => {
  const page = { id: 'title', kind: 'page', track: 0, at: 1, end: 2, from: 0, speed: 1, file: null, fit: 'contain', own: { w: 1920, h: 1080 }, footage: null };
  const under = film([page, video('a', 1, 0, 3)]);
  assert.ok(straightPlan(under, 0, 30, 30, 3));
  assert.equal(straightPlan(under, 0, 60, 30, 3), null, 'a title over it');
  /* footage on top hides what is under it, when it covers the stage */
  const over = film([video('a', 0, 0, 3), { ...page, track: 1 }]);
  assert.ok(straightPlan(over, 0, 90, 30, 3));
  /* a picture that leaves bars shows what is behind them: alone it is read straight, with its bars the stage's color */
  const tall = video('tall', 0, 0, 3, { own: { w: 1080, h: 1920 } });
  assert.equal(straightPlan(film([tall]), 0, 30, 30, 3).segments[0].bars, true);
  assert.equal(straightPlan(film([tall, { ...page, track: 1 }]), 30, 60, 30, 3), null);
  assert.equal(straightPlan(film([tall], { ground: null }), 0, 30, 30, 3), null);
  /* cropped to cover, it hides everything */
  const covering = { ...tall, fit: 'cover' };
  assert.equal(straightPlan(film([covering, { ...page, track: 1 }]), 30, 60, 30, 3).segments[0].bars, false);
  /* footage a browser shows its own way (its file refused) */
  assert.equal(straightPlan(film([video('a', 0, 0, 3, { footage: null })]), 0, 30, 30, 3), null);
});

test('captions over the footage: the cues on are one picture for as long as they are; cues that move, or under a clip, are drawn', () => {
  const cues = [{ start: 0.5, end: 1.5 }, { start: 1.5, end: 2 }, { start: 2.5, end: 2.8 }];
  const said = film([video('a', 1, 0, 3)], { captions: { tracks: [{ track: 0, cues }], still: true } });
  const plan = straightPlan(said, 0, 90, 30, 3);
  assert.deepEqual(plan.overlays, [
    { key: '0:0', runs: [[15, 45]], at: 15 },
    { key: '0:1', runs: [[45, 60]], at: 45 },
    { key: '0:2', runs: [[75, 84]], at: 75 },
  ]);
  /* a plan from the film's 30th frame counts its own frames, and draws each picture at the film's */
  assert.deepEqual(straightPlan(said, 30, 60, 30, 3).overlays, [{ key: '0:0', runs: [[0, 15]], at: 30 }, { key: '0:1', runs: [[15, 30]], at: 45 }]);
  /* two tracks on at once are one picture */
  const two = film([video('a', 2, 0, 3)], { captions: { tracks: [{ track: 0, cues: [cues[0]] }, { track: 1, cues: [{ start: 1, end: 2 }] }], still: true } });
  assert.deepEqual(straightPlan(two, 0, 90, 30, 3).overlays.map((o) => o.key), ['0:0', '0:0 1:0', '1:0']);
  /* words lit as they are said: every frame is another picture */
  assert.equal(straightPlan({ ...said, captions: { ...said.captions, still: false } }, 0, 90, 30, 3), null);
  assert.ok(straightPlan({ ...said, captions: { ...said.captions, still: false } }, 0, 15, 30, 3), 'the frames with no cue on are still read straight');
  /* a caption track under the footage is not over it */
  assert.equal(straightPlan(film([video('a', 0, 0, 3)], { captions: { tracks: [{ track: 1, cues }], still: true } }), 0, 90, 30, 3), null);
});

test('direct boundaries use the exact playback clock for overlapping tracks, fractional cuts and the clamped last frame', () => {
  const fps = 30000 / 1001;
  const at = n => n / fps;
  const duration = at(61) + 0.00005;
  const after = at(30) + Number.EPSILON;
  const cut = film([video('a', 2, 0, after), video('b', 2, at(30), at(60), { from: 8, speed: 2 }),
    video('c', 2, at(60), duration)], { captions: { still: true, tracks: [
    { track: 0, cues: [{ start: at(15), end: at(60) }, { start: after, end: at(45) }, { start: at(61), end: duration }] },
    { track: 1, cues: [{ start: at(30), end: at(45) }, { start: duration - 1e-4, end: duration }] },
  ] } });
  const args = [cut, 5, 62, fps, duration];
  assert.ok(at(15) * fps > 15);
  assert.deepEqual(straightStarts(...args), [5, 15, 30, 31, 45, 60, 61]);
  assert.deepEqual(straightStarts(cut, 5, 5, fps, duration), []);
  const plan = straightPlan(...args);
  assert.deepEqual(plan.segments.map(s => [s.file, s.frames, s.want]), [
    ['/f/a.mp4', 25, at(5)], ['/f/b.mp4', 30, 8], ['/f/c.mp4', 2, 0],
  ]);
  assert.deepEqual(plan.overlays, [
    { key: '0:0', runs: [[10, 25], [40, 55]], at: 15 },
    { key: '0:0 1:0', runs: [[25, 26]], at: 30 },
    { key: '0:0,1 1:0', runs: [[26, 40]], at: 31 },
    { key: '1:1', runs: [[56, 57]], at: 61 },
  ]);
  cut.captions.still = false;
  assert.equal(straightPlan(...args), null);
  assert.deepEqual(straightRuns(...args, { grid: 1, least: 1 }), [
    { a: 5, b: 15, straight: true }, { a: 15, b: 60, straight: false },
    { a: 60, b: 61, straight: true }, { a: 61, b: 62, straight: false },
  ]);
});

test('Studio caption motion prevents direct reuse only while cues are visible', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'of-direct-caption-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const timeline = filmHtml({ stage: { w: 320, h: 180 }, tracks: [{ clips: [], captions: { src: 'text.vtt' } }] });
  const page = { evaluate: async () => ({ depth: 'none', picture: 'none', ground: 'rgb(0, 0, 0)', spans: [], tracks: [[]] }) };
  for (const [style, still] of [
    ['--in: fade; --in-time: 0.5s;', false], ['--out:fade-out', false], ['--loop:var(--motion)', false],
    ['--in: none; --out:none; --loop: none; --loop-time: 1s;', true],
  ]) {
    writeFileSync(join(dir, 'text.vtt'), `WEBVTT\n\nSTYLE\n::cue { ${style} }\n\n00:00:00.500 --> 00:00:02.000\nOne line\n`);
    const layers = await layersOf({ page }, dir, 'film.html', undefined, timeline);
    assert.ok(straightPlan(layers, 0, 2, 4, 2), 'before the cue');
    assert.equal(Boolean(straightPlan(layers, 2, 8, 4, 2)), still, style);
  }
});

test('a film in runs: footage alone from one whole second to another, the rest drawn; a short stretch of footage drawn with it', () => {
  const page = { id: 'title', kind: 'page', track: 0, at: 4.4, end: 6.2, from: 0, speed: 1, file: null, fit: 'contain', own: { w: 1920, h: 1080 }, footage: null };
  const cut = film([page, video('a', 1, 0, 12)]);
  const runs = straightRuns(cut, 0, 360, 30, 12, { grid: 30, least: 30 });
  /* the title is on over frames 132 to 185: drawn from second 4 to second 7 */
  assert.deepEqual(runs, [{ a: 0, b: 120, straight: true }, { a: 120, b: 210, straight: false }, { a: 210, b: 360, straight: true }]);
  /* a render from the 3rd second counts its seconds from there, and ends where it ends */
  assert.deepEqual(straightRuns(cut, 100, 355, 30, 12, { grid: 30, least: 30 }),
    [{ a: 100, b: 130, straight: true }, { a: 130, b: 190, straight: false }, { a: 190, b: 355, straight: true }]);
  /* footage for less than a second between two titles is drawn with them */
  const busy = film([page, { ...page, id: 'title2', at: 6.8, end: 8 }, video('a', 1, 0, 12)]);
  assert.deepEqual(straightRuns(busy, 0, 360, 30, 12, { grid: 30, least: 30 }).map((r) => [r.a, r.b, r.straight]), [[0, 120, true], [120, 240, false], [240, 360, true]]);
  assert.deepEqual(straightRuns(film([page]), 0, 360, 30, 12, { grid: 30, least: 30 }).filter((r) => !r.straight), [{ a: 120, b: 210, straight: false }]);
});

/** A file of footage whose every frame says its own number: a gray that brightens by two levels a frame (up to 109 frames: a video's white). */
function numbered(file, fps, frames, size = '1280x720') {
  /* Declare the source's color space too: an implicit YUV conversion can change the levels that identify frames. */
  execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', `color=gray:s=${size}:r=${fps},format=yuv420p,geq=lum='16+2*N':cb=128:cr=128,setparams=colorspace=bt709:color_primaries=bt709:color_trc=bt709:range=tv`,
    '-frames:v', String(frames), '-c:v', 'libx264', '-preset', 'ultrafast', '-qp', '0', '-g', '12', '-bf', '2', '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', file]);
}
/** The number each frame of a file says (see numbered). */
function numbers(file) {
  const out = execFileSync('ffmpeg', ['-hide_banner', '-i', file, '-vf', 'signalstats,metadata=print:key=lavfi.signalstats.YAVG:file=-', '-f', 'null', '-'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
  return [...out.matchAll(/YAVG=([\d.]+)/g)].map((m) => Math.round((Number(m[1]) - 16) / 2));
}
const LOSSLESS = { video: ['-c:v', 'libx264', '-preset', 'ultrafast', '-qp', '0'], pix: 'scale=out_color_matrix=bt709:out_range=tv,format=yuv420p' };

test('direct calibration seeks within the export and reads the corresponding frames in a short graded copy', ffmpeg, async t => {
  const dir = mkdtempSync(join(tmpdir(), 'of-direct-grade-window-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, 'grade-79-85.mp4');
  const stage = { w: 320, h: 180 };
  numbered(file, 12, 72, '320x180');
  const cut = film([video('before', 0, 0, 10), video('graded', 0, 10, 100, {
    file, own: stage, from: 10 - 79, footage: { ...FOOTAGE, srgb: true },
  })], { stage });
  const selected = { first: 80 * 12, last: 84 * 12 };
  const seeks = [];
  const page = {
    async seek(time) { seeks.push(time); },
    async capture() {
      return execFileSync('ffmpeg', ['-v', 'error', '-ss', String(seeks.at(-1) - 79), '-i', file,
        '-frames:v', '1', '-vf', 'scale=in_color_matrix=bt709:in_range=tv:out_range=pc:flags=accurate_rnd+full_chroma_int,format=rgb24',
        '-f', 'image2pipe', '-c:v', 'png', '-']);
    },
  };
  await settle(page, cut, exactRate(12), 100, selected);
  assert.deepEqual(seeks, [81, 81, 83]);
  assert.equal(cut.layers[1].footage?.tone, 'none');
  const plan = straightPlan(cut, selected.first, selected.last, 12, 100);
  assert.deepEqual(plan.segments.map(s => [s.file, s.want, s.frames]), [[file, 1, 48]]);
  assert.equal(cut.layers[0].footage, null);
});

test('a one-frame NTSC selection only calibrates its active clip and cannot admit an unverified picture', async () => {
  const rate = exactRate(29.97), start = 15 / rate.fps;
  const cut = film([video('before', 0, 0, start), video('clip', 0, start, 2), video('later', 0, 2, 3)]);
  const seeks = [];
  const page = { async seek(t) { seeks.push(t); }, async capture() { throw new Error('unavailable'); } };
  await settle(page, cut, rate, 3, { first: 15, last: 16 });
  assert.deepEqual(seeks, [start]);
  assert.equal(straightPlan(cut, 15, 16, rate.fps, 3), null);
});

test('Windows reads the active NTSC packet across an integer-rate delivery, a split and a speed change', {
  skip: process.platform !== 'win32' || !hasFfmpeg, timeout: 60_000,
}, async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'of-ntsc-tick-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, 'source.mp4');
  numbered(file, '30000/1001', 60, '160x90');
  const info = JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_streams', '-show_format', '-show_frames', '-of', 'json', file]));
  const stream = info.streams[0];
  const footage = footageOf({ ...stream, container: info.format.format_name, containerStart: info.format.start_time });
  const [num, den] = stream.time_base.split('/').map(Number);
  const pts = info.frames.map(f => f.pts * num / den);
  const source = film([video('a', 0, 0, 2, { file, footage })]);
  for (const [fps, first, count, speed] of [[30, 0, 60, 1], [30, 30, 30, 1], [29.97, 0, 60, 1], [30, 0, 60, 0.5]]) {
    source.layers[0].speed = speed;
    const rate = exactRate(fps);
    const plan = straightPlan(source, first, first + count, rate.fps, 2);
    const out = join(dir, `out-${fps}-${first}-${speed}.mp4`);
    await straight(plan, out, { size: { w: 160, h: 90 }, rate, ground: '0x000000', format: LOSSLESS });
    assert.deepEqual(numbers(out), Array.from({ length: count }, (_, n) =>
      pts.findLastIndex(t => t <= (n + first) * speed / rate.fps + 1e-9)), `${fps} fps at ${speed}x from frame ${first}`);
  }
});

test('read straight, each of the film\'s frames is the footage\'s frame on screen at that moment: across rates, speeds and cuts', ffmpeg, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'of-straight-'));
  try {
    const at24 = join(dir, '24.mp4'), at60 = join(dir, '60.mp4');
    const at30 = join(dir, '30.mp4');
    for (const [file, fps, frames] of [[at24, 24, 96], [at60, 60, 100], [at30, 30, 100]]) {
      numbered(file, fps, frames);
      assert.deepEqual(numbers(file), Array.from({ length: frames }, (_, n) => n), `${fps} fps fixture preserves its frame numbers`);
    }
    const segment = (file, want, speed, frames) => ({ file, range: 'tv', matrix: 'bt709', tone: 'none', fit: 'contain', bars: false, want, speed, frames });
    /* the frame on screen immediately inside the moment asked (host.mjs SEEK_INSIDE_FRAME), as a browser shows it */
    const shown = (want, speed, n, fps, of) => Math.floor((want + (n / fps) * speed + (process.platform === 'darwin' ? 0.000001 : 0.001)) * of);
    for (const [name, rate, plan, expected] of [
      ['24 fps footage in a 30 fps film, from its start', 30, [segment(at24, 0, 1, 40)], (n) => shown(0, 1, n, 30, 24)],
      ['a trim just before the next source frame', 30, [segment(at30, 0.466, 1, 8)],
        (n) => n + (process.platform === 'darwin' ? 13 : 14)],
      ['from the middle of a group of pictures', 30, [segment(at24, 1.3, 1, 30)], (n) => shown(1.3, 1, n, 30, 24)],
      ['60 fps footage at double speed', 30, [segment(at60, 0.25, 2, 20)], (n) => shown(0.25, 2, n, 30, 60)],
      ['at half speed, in a 29.97 fps film', 29.97, [segment(at24, 0.5, 0.5, 45)], (n) => shown(0.5, 0.5, n, 30000 / 1001, 24)],
      ['a cut from one file to another', 30, [segment(at24, 2, 1, 15), segment(at60, 1, 1, 15)], (n) => (n < 15 ? shown(2, 1, n, 30, 24) : shown(1, 1, n - 15, 30, 60))],
      ['held on its last frame past its end', 30, [segment(at24, 3.8, 1, 12)], (n) => Math.min(95, shown(3.8, 1, n, 30, 24))],
      /* 30 fps footage in a 29.97 fps film: its 56th frame begins at the very moment the film's 10th asks for, and a
         browser still shows the one before */
      ['a frame that begins at the moment asked is not on screen yet', 29.97, [segment(at30, 1.532, 1, 12)], (n) => (n === 10 ? 55 : shown(1.532, 1, n, 30000 / 1001, 30))],
    ]) {
      const frames = plan.reduce((n, s) => n + s.frames, 0);
      const out = join(dir, 'out.mp4');
      await straight({ segments: plan, frames, files: [...new Set(plan.map((s) => s.file))], overlays: [] }, out, { size: { w: 1280, h: 720 }, rate: exactRate(rate), ground: '0x000000', format: LOSSLESS });
      assert.deepEqual(numbers(out), Array.from({ length: frames }, (_, n) => expected(n)), name);
    }
    /* the bare stage, in the stage's color, between two clips */
    const gap = join(dir, 'gap.mp4');
    await straight({ segments: [segment(at24, 0, 1, 3), { gap: true, frames: 4 }, segment(at24, 1, 1, 3)], frames: 10, files: [at24], overlays: [] }, gap,
      { size: { w: 1280, h: 720 }, rate: exactRate(30), ground: '0x000000', format: LOSSLESS });
    assert.deepEqual(numbers(gap), [0, 0, 1, 0, 0, 0, 0, 24, 24, 25]);
    /* a file that is not there is an error, for the part to be drawn in a browser */
    await assert.rejects(straight({ segments: [segment(join(dir, 'none.mp4'), 0, 1, 3)], frames: 3, files: [], overlays: [] }, join(dir, 'no.mp4'),
      { size: { w: 1280, h: 720 }, rate: exactRate(30), ground: '0x000000', format: LOSSLESS }), /ffmpeg/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('a picture is fitted to the stage as CSS fits it, and a frame drawn another way is told apart', ffmpeg, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'of-straight-fit-'));
  try {
    /* a picture taller than the stage: a quarter of it white, the rest gray */
    const tall = join(dir, 'tall.mp4');
    execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'color=gray:s=720x1280:r=30,drawbox=x=0:y=0:w=720:h=320:color=white:t=fill',
      '-frames:v', '10', '-c:v', 'libx264', '-preset', 'ultrafast', '-qp', '0', '-pix_fmt', 'yuv420p', '-colorspace', 'bt709', tall]);
    const one = (fit, bars) => ({ segments: [{ file: tall, range: 'tv', matrix: 'bt709', tone: 'none', fit, bars, want: 0, speed: 1, frames: 1 }], frames: 1, files: [tall], overlays: [] });
    const how = { stage: { w: 1280, h: 720 }, rate: exactRate(30), ground: '0x204060' };
    /* the frame as RGB, rounded exactly: the fast conversions on some processors are a level off everywhere */
    const png = (plan, more = '') => {
      const { inputs, graph } = straightGraph(plan, { size: how.stage, rate: how.rate, ground: how.ground });
      return execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', ...inputs, '-filter_complex', `${graph};[film]scale=in_color_matrix=bt709:in_range=tv:out_range=pc:flags=accurate_rnd+full_chroma_int,format=rgb24${more}[out]`,
        '-map', '[out]', '-frames:v', '1', '-f', 'image2pipe', '-c:v', 'png', '-'], { maxBuffer: 1 << 26 });
    };
    /* contained, it stands in the middle with the stage's color beside it; covering, its middle fills the stage */
    const contained = png(one('contain', true), ',crop=8:8:8:8');
    const pixel = (buf) => [...execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-f', 'image2pipe', '-i', '-', '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'], { input: buf }).subarray(0, 3)];
    assert.deepEqual(pixel(contained).map((v) => Math.round(v / 4)), [0x20, 0x40, 0x60].map((v) => Math.round(v / 4)), 'the bars are the stage\'s color');
    assert.equal(pixel(png(one('contain', true), ',crop=8:8:636:8'))[0] > 240, true, 'its top, white, in the middle');
    assert.equal(Math.abs(pixel(png(one('cover', false), ',crop=8:8:8:8'))[0] - 128) < 6, true, 'covering: the gray of its middle, edge to edge');
    /* the frame as a browser would draw it is the same picture; with a corner rounded, a tint or a fade it is another */
    const drawn = png(one('cover', false));
    assert.equal(await alike(one('cover', false), drawn, how), true);
    assert.deepEqual(await apart(one('cover', false), drawn, how).then((far) => far && [far.most < 3, far.mean < 1]), [true, true]);
    for (const [look, filter] of [['a corner cut', ',drawbox=x=0:y=0:w=40:h=40:color=black:t=fill'], ['dimmed', ',lutrgb=r=val*0.93:g=val*0.93:b=val*0.93'], ['another fit', null]]) {
      const other = filter ? png(one('cover', false), filter) : png(one('contain', true));
      assert.equal(await alike(one('cover', false), other, how), false, look);
    }
    /* captions laid over it: a picture with alpha, on at the frames its cues are */
    const cue = join(dir, 'cue.png');
    execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', "color=white:s=1280x720,format=rgba,geq=r=255:g=255:b=255:a='255*between(X,320,960)*between(Y,600,660)'", '-frames:v', '1', cue]);
    const captioned = { segments: [{ ...one('cover', false).segments[0], frames: 6 }], frames: 6, files: [tall], overlays: [{ key: '0:0', runs: [[2, 4]], at: 2 }] };
    const out = join(dir, 'captioned.mp4');
    await straight(captioned, out, { size: how.stage, rate: how.rate, ground: how.ground, format: LOSSLESS, pictures: new Map([['0:0', cue]]) });
    const band = execFileSync('ffmpeg', ['-hide_banner', '-i', out, '-vf', 'crop=600:40:340:610,signalstats,metadata=print:key=lavfi.signalstats.YAVG:file=-', '-f', 'null', '-'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
    assert.deepEqual([...band.matchAll(/YAVG=([\d.]+)/g)].map((m) => Number(m[1]) > 200), [false, false, true, true, false, false]);
    await assert.rejects(straight(captioned, out, { size: how.stage, rate: how.rate, ground: how.ground, format: LOSSLESS }), /no picture for the captions/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('a film of footage, a title and captions renders to the same frames with its footage read straight as with every frame drawn', ffmpeg, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'of-straight-film-'));
  try {
    mkdirSync(join(dir, 'assets'));
    mkdirSync(join(dir, 'captions'));
    /* footage that moves: a pattern, and the same slid along; a title for a second over the first */
    for (const [name, source] of [['a', 'testsrc2=size=1280x720:rate=24'], ['b', 'testsrc=size=1280x720:rate=30']]) {
      execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', source, '-t', '4', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '12', '-pix_fmt', 'yuv420p',
        '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'iec61966-2-1', join(dir, 'assets', `${name}.mp4`)]);
    }
    writeFileSync(join(dir, 'title.html'), '<!doctype html><body style="margin:0"><div id="t" style="position:absolute;left:80px;top:80px;width:400px;height:120px;background:#e33"></div>'
      + '<script>window.film = { duration: 1, width: 1280, height: 720, frame(t) { document.getElementById("t").style.left = `${80 + t * 300}px`; } };</script>');
    writeFileSync(join(dir, 'captions', 'en.vtt'), 'WEBVTT\n\nSTYLE\n::cue { font: 40px sans-serif; color: #fff; background: #000; }\n\n00:00:00.500 --> 00:00:01.400\nOne line\n\n00:00:03.200 --> 00:00:04.600\nAnother, over the cut\n');
    writeFileSync(join(dir, 'film.html'), filmHtml({ stage: { w: 1280, h: 720 }, tracks: [
      { captions: { src: 'captions/en.vtt', kind: 'captions' }, clips: [] },
      { clips: [{ id: 'title', src: 'title.html', at: 2 }] },
      { clips: [{ id: 'a', src: 'assets/a.mp4', time: [0.5, 4], volume: 0 }, { id: 'b', src: 'assets/b.mp4', time: [1, 3], at: 3.5, speed: 2, volume: 0 }] },
    ] }));
    const quiet = { silent: true, onProgress() {}, workers: 1, fine: true, format: { ...LOSSLESS, tag: [] } };
    /* footage read straight, not composed (compose.mjs, which this film would take first) */
    const read = await render([dir], { ...quiet, out: join(dir, 'straight.mp4'), compose: false });
    const drawn = await render([dir], { ...quiet, out: join(dir, 'drawn.mp4'), straight: false });
    assert.equal(drawn.straight, undefined);
    assert.ok(drawn.lines.every((l) => !/read straight/.test(l)));
    /* a browser that shows this footage in a way not known here draws it all, and the film is the same film */
    if (process.platform === 'darwin') assert.equal(read.straight, 105, 'every second but the title\'s: 0 to 2 and 3 to 4.5');
    if (read.straight) assert.ok(read.lines.includes(`  ${read.straight} of them read straight from the footage`), read.lines.join('\n'));
    const log = join(dir, 'psnr.log');
    /* named from its folder: a filter's argument would take a Windows path's drive colon and backslashes as its own */
    execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-i', read.out, '-i', drawn.out, '-lavfi', 'psnr=stats_file=psnr.log', '-f', 'null', '-'], { cwd: dir });
    const frames = readFileSync(log, 'utf8').trim().split('\n').map((l) => (/psnr_avg:inf/.test(l) ? 99 : Number(/psnr_avg:([\d.]+)/.exec(l)?.[1])));
    assert.equal(frames.length, 135);
    /* another frame of this footage, a caption missing or a cut a frame off is under 25 dB */
    assert.ok(Math.min(...frames) > 30, `the frame furthest apart: ${Math.min(...frames)} dB at ${frames.indexOf(Math.min(...frames))}`);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('composed footage skips direct checks and its fallback reads the frozen edit when the color table cannot be saved', ffmpeg, async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'of-render-planners-'));
  const previousHome = process.env.OPENFILM_SHARED_HOME;
  try {
    process.env.OPENFILM_SHARED_HOME = join(dir, 'shared');
    const source = 'testsrc2=size=640x360:rate=12,setparams=range=tv:colorspace=bt709:color_primaries=bt709:color_trc=iec61966-2-1';
    const sample = (name, filters = []) => execFileSync('ffmpeg', ['-loglevel', 'error', '-f', 'lavfi', '-i', source,
      '-t', '2', ...filters, '-c:v', 'libx264', '-g', '1', '-crf', '17', '-pix_fmt', 'yuv420p', '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'iec61966-2-1', join(dir, name)]);
    sample('footage.mp4');
    const film = (src) => filmHtml({ stage: { w: 640, h: 360 }, tracks: [{ clips: [{ id: 'shot', src, time: [0, 2], volume: 0 }] }] });
    writeFileSync(join(dir, 'film.html'), film('footage.mp4'));
    const options = { workers: 1, fps: 12, silent: true, fine: true, format: { ...LOSSLESS, tag: [] }, onProgress() {} };

    const open = FilmPage.open;
    let captures, seeks;
    t.mock.method(FilmPage, 'open', async (...args) => {
      const page = await open(...args);
      captures = t.mock.method(page, 'capture').mock;
      seeks = t.mock.method(page, 'seek').mock;
      return page;
    }, { times: 1 });
    const made = await render([dir], { ...options, out: join(dir, 'composed.mp4') });
    if (process.platform === 'darwin') assert.equal(made.composed, 24, made.lines.join('\n'));
    if (made.composed) {
      // Windows gives the metadata tab to composeChecked. This fresh color cache needs the
      // compositor's warm-up and quarter-point sample, with no extra direct comparisons.
      if (process.platform === 'win32') assert.deepEqual(seeks.calls.map(call => call.arguments[0]), [5 / 12, 6 / 12]);
      assert.equal(captures.callCount(), process.platform === 'win32' ? 2 : 0);
    }

    /* A regular file in place of the cache directory prevents the compositor from saving any LUT. */
    process.env.OPENFILM_SHARED_HOME = join(dir, 'unwritable');
    mkdirSync(process.env.OPENFILM_SHARED_HOME);
    writeFileSync(join(process.env.OPENFILM_SHARED_HOME, 'cache'), 'occupied');
    /* The disk edit uses a different source with exactly the same frames at the direct planner's sample times.
       The queued edit shows a blue frame between them, which must survive both direct paths. */
    // Limited-range BT.709 blue. drawbox's named blue uses the BT.601 coefficients on a YUV input.
    sample('queued.mp4', ['-vf', "lutyuv=y=32:u=240:v=118:enable='between(t,0.9,1.1)'"]);
    const timeline = film('queued.mp4');
    const fallback = await render([dir], { ...options, timeline, out: join(dir, 'fallback.mp4') });
    const direct = await render([dir], { ...options, timeline, compose: false, out: join(dir, 'direct.mp4') });
    assert.equal(fallback.composed, undefined);
    assert.equal(fallback.straight, direct.straight);
    if (process.platform === 'darwin') assert.equal(fallback.straight, 24, fallback.lines.join('\n'));
    const decoded = (file) => execFileSync('ffmpeg', ['-v', 'error', '-i', file, '-map', '0:v', '-f', 'framemd5', '-'], { encoding: 'utf8' });
    assert.equal(decoded(fallback.out), decoded(direct.out));
    const [r, g, b] = execFileSync('ffmpeg', ['-v', 'error', '-ss', '1', '-i', fallback.out, '-vf', 'scale=1:1:in_color_matrix=bt709:in_range=tv,format=rgb24', '-frames:v', '1', '-f', 'rawvideo', '-']);
    assert.ok(r < 10 && g < 10 && b > 240, `the queued edit is blue at 1s, got RGB ${r},${g},${b}`);
  } finally {
    if (previousHome === undefined) delete process.env.OPENFILM_SHARED_HOME;
    else process.env.OPENFILM_SHARED_HOME = previousHome;
    rmSync(dir, { recursive: true, force: true });
  }
});

test('long direct renders select repeated source windows without indexing packet timestamps', () => {
  const clip = { file: 'A.mov', frames: 24, want: 0.1, speed: 1, tone: 'none', fit: 'contain', bars: false, range: 'tv', matrix: 'bt709' };
  const window = (changes = {}) => ({
    segments: [{ gap: true, frames: 2 }, { ...clip, ...changes }], frames: 26, files: [clip.file], overlays: [],
  });
  const first = window({ packetClock: { toJSON() { throw new Error('unbounded clock'); } } });
  const second = window({ want: 60.1 - 60 });
  const third = window();
  const unique = [window({ file: 'B.mov' }), window({ speed: 2 }), window({ frames: 23 }), window({ want: 0.100002 }),
    window({ fit: 'cover' }), window({ tone: 'srgb' })];
  assert.deepEqual([...repeatedPlans([first, ...unique, second, third])], [first, second, third]);
  assert.equal(repeatedPlans(unique).size, 0);
});

test('short native repeated footage reuses the checked frames and caption pixels, and rechecks missing media', { ...ffmpeg, skip: process.platform !== 'darwin' || ffmpeg.skip }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'of-straight-repeat-'));
  try {
    const source = join(dir, 'source.mp4'), output = join(dir, 'delivery.mp4');
    numbered(source, 24, 12, '96x64');
    const cache = await repeatMedia('native-test/project', join(dir, 'cache'));
    assert.ok(cache);
    const pictures = new Map();
    const plan = {
      segments: [{ file: source, range: 'tv', matrix: 'bt709', tone: 'none', fit: 'contain', bars: false, want: 0, speed: 1, frames: 6 }],
      frames: 6, files: [], overlays: [{ key: 'caption', runs: [[0, 6]], at: 0 }],
    };
    const how = { size: { w: 96, h: 64 }, rate: exactRate(24), ground: '0x000000', format: LOSSLESS, repeat: cache, pictures };
    const draw = (name, color) => {
      const file = join(dir, name);
      execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'color=' + color + ':s=96x64', '-frames:v', '1', file]);
      pictures.set('caption', file);
    };
    draw('original.png', 'red');
    assert.equal(await straight(plan, output, how), false);
    const before = readFileSync(output);
    draw('another-temp-name.png', 'red');
    assert.equal(await straight(plan, output, how), true);
    assert.deepEqual(readFileSync(output), before);
    const controller = new AbortController();
    controller.abort();
    await assert.rejects(straight(plan, output, { ...how, signal: controller.signal }), /abort|cancel/i);
    draw('edited.png', 'green');
    assert.equal(await straight(plan, output, how), false);
    assert.notDeepEqual(readFileSync(output), before);
    rmSync(source);
    await assert.rejects(straight(plan, output, how), /ffmpeg/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('a Mac fallback keeps the crop and single-edge borders on later cuts of a calibrated file', {
  ...ffmpeg, skip: process.platform !== 'darwin' || ffmpeg.skip,
}, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'of-direct-box-'));
  const shared = process.env.OPENFILM_SHARED_HOME;
  try {
    // Prevent LUT writes so the direct planner handles all four cuts of one source.
    process.env.OPENFILM_SHARED_HOME = join(dir, 'shared');
    mkdirSync(process.env.OPENFILM_SHARED_HOME);
    writeFileSync(join(process.env.OPENFILM_SHARED_HOME, 'cache'), 'occupied');
    execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i',
      'color=c=0x909090:size=320x180:rate=12:duration=4,drawbox=x=80:y=44:w=160:h=92:c=0x202020:t=fill',
      '-an', '-c:v', 'libx264', '-g', '1', '-crf', '17', '-pix_fmt', 'yuv420p', '-colorspace', 'bt709',
      '-color_primaries', 'bt709', '-color_trc', 'iec61966-2-1', join(dir, 'shot.mp4')]);
    const styles = ['', 'object-view-box:inset(25%);', 'border-right:40px solid lime;', 'border-bottom:30px solid yellow;'];
    const clips = styles.map((style, i) =>
      `<video id="clip${i}" src="shot.mp4#t=${i},${i + 1}" at="${i}" muted style="box-sizing:border-box;${style}"></video>`);
    writeFileSync(join(dir, 'film.html'), `<meta name="viewport" content="width=320,height=180"><section>${clips.join('')}</section>`);
    const result = await render([dir], {
      out: join(dir, 'out.mp4'), workers: 1, fps: 12, silent: true, fine: true, format: { ...LOSSLESS, tag: [] }, onProgress() {},
    });
    const pixels = execFileSync('ffmpeg', ['-v', 'error', '-i', result.out, '-map', '0:v', '-pix_fmt', 'rgb24',
      '-fps_mode', 'passthrough', '-f', 'rawvideo', '-'], { maxBuffer: 10 * 1024 * 1024 });
    assert.equal(pixels.length, 48 * 320 * 180 * 3);
    for (let i = 0; i < 48; i++) {
      const pixel = (x, y) => pixels.subarray(((i * 180 + y) * 320 + x) * 3, ((i * 180 + y) * 320 + x) * 3 + 3);
      if (i < 12) assert.ok(pixel(20, 20).every(c => c > 120 && c < 165), 'uncropped ' + i);
      else if (i < 24) assert.ok(pixel(20, 20).every(c => c < 55), 'crop ' + i);
      else {
        const [r, g, b] = i < 36 ? pixel(308, 90) : pixel(160, 170);
        assert.ok((i < 36 ? r < 35 : r > 210) && g > 210 && b < 35, 'border ' + i);
      }
    }
    assert.equal(result.straight, 12, 'only the plain first cut should be decoded directly');
  } finally {
    if (shared === undefined) delete process.env.OPENFILM_SHARED_HOME;
    else process.env.OPENFILM_SHARED_HOME = shared;
    rmSync(dir, { recursive: true, force: true });
  }
});
