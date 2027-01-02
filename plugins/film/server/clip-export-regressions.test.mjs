import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import childProcess, { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';
import { mkdtempSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { createServer } from 'node:http';
import { dirname, join } from 'node:path';
import { filmHtml } from '../lib/film-doc.mjs';
import { createExports, framing } from './exports.mjs';
import { JIANYING_DRAFT_PATH, draftFile } from './jianying.mjs';
import { draftRasterFilter } from '../scripts/draft-bench-frames.mjs';

const haveFfmpeg = spawnSync('ffmpeg', ['-version'], { stdio: 'ignore' }).status === 0;
const ffmpeg = { skip: !haveFfmpeg, timeout: 180_000 };
let scratch;
before(() => {
  scratch = mkdtempSync(join(tmpdir(), 'of-export-regression-'));
  process.env.OPENFILM_HOME = join(scratch, 'home');
  process.env.OPENFILM_EXPORTS = join(scratch, 'exports');
});
after(() => rmSync(scratch, { recursive: true, force: true }));
function observeDraftWork(t) {
  const starts = t.mock.method(childProcess, 'spawn');
  const probes = t.mock.method(childProcess, 'execFile');
  const scans = t.mock.method(fs, 'readdir');
  syncBuiltinESMExports();
  t.after(() => { t.mock.restoreAll(); syncBuiltinESMExports(); });
  return () => ({
    pools: starts.mock.calls.filter((c) => c.arguments[1]?.includes('--pool')).length,
    recounts: probes.mock.calls.filter((c) => c.arguments[1]?.includes('-count_packets') && c.arguments[1].at(-1)?.endsWith('.drawn.mov')).length,
    engineScans: scans.mock.calls.filter((c) => c.arguments[0]?.href === new URL('./', import.meta.url).href).length,
  });
}
async function exported(root, ask, onChange = () => {}) {
  const exports = createExports({ drafts: () => null, onChange });
  const job = exports.start({ id: 'p', name: 'Regression', path: root }, ask);
  const deadline = Date.now() + 150_000;
  for (;;) {
    const state = exports.list('p').find((j) => j.id === job.id);
    if (['done', 'failed', 'cancelled'].includes(state.status)) {
      assert.equal(state.status, 'done', state.error);
      return state.out;
    }
    assert.ok(Date.now() < deadline, 'export timed out');
    await new Promise((done) => setTimeout(done, 50));
  }
}
function pixel(file, seconds = 0, vp9 = false) {
  const raw = execFileSync('ffmpeg', ['-v', 'error', ...(vp9 ? ['-c:v', 'libvpx-vp9'] : []), '-i', file,
    '-vf', 'fps=30', '-ss', String(seconds), '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'rgba', '-']);
  const at = (45 * 160 + 80) * 4;
  return [...raw.subarray(at, at + 4)];
}

test('changing a remote stylesheet is rendered again instead of reusing stale draft media', ffmpeg, async () => {
  const root = join(scratch, 'remote-style'); mkdirSync(root);
  let color = 'red';
  const server = createServer((_req, res) => { res.setHeader('Content-Type', 'text/css'); res.end(`body{margin:0;background:${color}}`); });
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  try {
    const url = `http://127.0.0.1:${server.address().port}/style.css`;
    writeFileSync(join(root, 'page.html'), `<link rel="stylesheet" href="${url}"><script>window.film={width:160,height:90,duration:1,frame(){}}</script>`);
    writeFileSync(join(root, 'film.html'), filmHtml({ stage: { w: 160, h: 90 }, tracks: [{ clips: [{ id: 'page', src: 'page.html', time: [0, 1] }] }] }));
    const first = dirname(await exported(root, { kind: 'nle', format: 'capcut', alpha: 'png', fps: 30, subtitles: false }));
    assert.deepEqual(pixel(join(first, 'media', 'page.mov')), [255, 0, 0, 255]);
    color = 'lime';
    const second = dirname(await exported(root, { kind: 'nle', format: 'capcut', alpha: 'png', fps: 30, subtitles: false }));
    assert.deepEqual(pixel(join(second, 'media', 'page.mov')), [0, 255, 0, 255]);
  } finally { await new Promise((done) => server.close(done)); }
});

test('completed local pages hit the draft cache and editing a dependency invalidates them', ffmpeg, async (t) => {
  const work = observeDraftWork(t);
  const root = join(scratch, 'local-cache'); mkdirSync(root);
  const source = join(root, 'page.html');
  const html = (color) => `<!doctype html><body style="margin:0;background:${color}"><script>window.film={width:160,height:90,duration:1,frame(){}}</script>`;
  writeFileSync(source, html('red'));
  writeFileSync(join(root, 'film.html'), filmHtml({ stage: { w: 160, h: 90 }, tracks: [{ clips: [{ id: 'page', src: 'page.html', time: [0, 1] }] }] }));
  let last;
  const ask = { kind: 'nle', format: 'capcut', alpha: 'png', fps: 30, subtitles: false };
  await exported(root, ask, (job) => { last = job; });
  assert.equal(last.mediaStats[0].cached, false);
  assert.equal(last.mediaStats[0].frames, 30, 'dropping repeated PNG packets must not shorten the page');
  assert.ok(last.mediaStats[0].keptFrames < 30);
  assert.deepEqual(work(), { pools: 1, recounts: 0, engineScans: 1 });
  const warm = dirname(await exported(root, ask, (job) => { last = job; }));
  assert.equal(last.mediaStats[0].cached, true);
  assert.equal(work().pools, 1, 'a cache hit must not start another render process');
  assert.equal(JSON.parse(readFileSync(join(warm, draftFile()), 'utf8')).duration, 1_000_000);
  assert.deepEqual(pixel(join(warm, 'media', 'page.mov')), [255, 0, 0, 255]);
  writeFileSync(join(root, 'film.html'), filmHtml({ stage: { w: 160, h: 90 }, tracks: [
    { clips: [{ id: 'page', src: 'page.html', time: [0, 1], at: 1 }] },
  ] }));
  const moved = JSON.parse(readFileSync(await exported(root, ask, (job) => { last = job; }), 'utf8'));
  assert.equal(last.mediaStats[0].cached, true, 'a change of placement preserves an isolated layer');
  assert.equal(moved.tracks.find(t => t.type === 'video').segments[0].target_timerange.start, 1_000_000);
  writeFileSync(source, html('lime'));
  const edited = dirname(await exported(root, ask, (job) => { last = job; }));
  assert.equal(last.mediaStats[0].cached, false);
  assert.deepEqual(pixel(join(edited, 'media', 'page.mov')), [0, 255, 0, 255]);
});

test('draft exports keep original audio when video is only scaled, with native placement or CSS', ffmpeg, async () => {
  const root = join(scratch, 'scaled-audio'); mkdirSync(root);
  const source = join(root, 'source.mp4');
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=160x90:rate=30:duration=3',
    '-f', 'lavfi', '-i', 'sine=frequency=330:duration=3', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', source]);
  writeFileSync(join(root, 'film.html'), filmHtml({ stage: { w: 160, h: 90 }, tracks: [{ clips: [
    { id: 'native-scale', src: 'source.mp4', time: [0, 1], volume: 0.6, box: { x: -40, y: -22.5, w: 240, h: 135 } },
    { id: 'fill-frame', src: 'source.mp4', at: 1, time: [1, 2], volume: 0.5, box: { x: 0, y: 0, w: 140, h: 90 }, style: 'object-fit: cover' },
    { id: 'class-fit', src: 'source.mp4', at: 2, time: [2, 3], volume: 0.7, class: 'fill-frame' },
  ] }] }, '<style>.fill-frame { object-fit: cover; }</style>'));
  for (const format of ['jianying', 'capcut']) {
    const folder = dirname(await exported(root, { kind: 'nle', format, fps: 30, subtitles: false }));
    const info = JSON.parse(readFileSync(join(folder, draftFile()), 'utf8'));
    assert.equal(info.tracks.filter((t) => t.type === 'audio').length, 0, `${format}: scaling must not detach the recorded sound`);
    const clips = info.tracks.find((t) => t.type === 'video').segments;
    assert.deepEqual(clips.map((c) => c.volume), [0.6, 0.5, 0.7]);
    assert.deepEqual(clips[0].clip.scale, { x: 1.5, y: 1.5 });
    for (const c of clips) {
      const material = info.materials.videos.find((m) => m.id === c.material_id);
      const file = material.path.replace(JIANYING_DRAFT_PATH, folder);
      const audio = JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-select_streams', 'a', '-show_streams', '-of', 'json', file], { encoding: 'utf8' }));
      assert.equal(audio.streams.length, 1, `${material.material_name}: its original sound is in the video`);
    }
  }
});

test('a Jianying draft retains untouched sources, full processed video handles, native speed and disabled clips', ffmpeg, async () => {
  const root = join(scratch, 'editable'); mkdirSync(root);
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=c=red:size=160x90:rate=30:duration=6',
    '-f', 'lavfi', '-i', 'sine=frequency=220:duration=6', '-shortest', '-pix_fmt', 'yuv420p', join(root, 'source.mp4')]);
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=6', join(root, 'voice.wav')]);
  writeFileSync(join(root, 'under.html'), '<!doctype html><body style="margin:0;background:navy"><script>window.film={duration:6,width:160,height:90,frame(){}}</script>');
  writeFileSync(join(root, 'film.html'), filmHtml({ stage: { w: 160, h: 90 }, keyframes: { reveal: 'from { opacity: 0.2 } to { opacity: 1 }' }, tracks: [
    { clips: [
      { id: 'processed', src: 'source.mp4', time: [2, 4], speed: 2, style: 'filter: brightness(0.7)', overrides: [{ fade: [0.2, 0.2] }] },
      { id: 'slow', src: 'source.mp4', at: 1, time: [1, 3], speed: 0.5, volume: 0.4 },
      { id: 'disabled', src: 'source.mp4', at: 5, time: [0, 1], disabled: true, volume: 0.3 },
      { id: 'animated', src: 'source.mp4', at: 6, time: [2, 4], speed: 2, style: 'animation: reveal 1s linear both' },
    ] },
    { clips: [{ id: 'under', src: 'under.html', time: [0, 7] }] },
    { clips: [{ id: 'voice', src: 'voice.wav', time: [2, 4], speed: 0.5, volume: 0.35, overrides: [{ fade: [0.3, 0.2] }] }] },
  ] }));
  const folder = dirname(await exported(root, { kind: 'nle', format: 'jianying', fps: 30, subtitles: false, footage: 'render' }));
  const info = JSON.parse(readFileSync(join(folder, draftFile()), 'utf8'));
  const top = info.tracks.filter((t) => t.type === 'video').at(-1);
  const [processed, slow, disabled, animated] = top.segments;
  assert.deepEqual(processed.source_timerange, { start: 2_000_000, duration: 2_000_000 });
  assert.equal(processed.target_timerange.duration, 1_000_000);
  assert.equal(processed.speed, 2);
  const material = info.materials.videos.find((m) => m.id === processed.material_id);
  assert.equal(material.duration, 6_000_000);
  const footage = material.path.replace(JIANYING_DRAFT_PATH, folder);
  assert.equal(processed.volume, 1, 'the rendered picture plays its own original sound');
  const fadeSound = info.materials.audio_fades.find((f) => processed.extra_material_refs.includes(f.id));
  assert.deepEqual([fadeSound?.fade_in_duration, fadeSound?.fade_out_duration], [200_000, 200_000]);
  const streams = JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-show_streams', '-of', 'json', footage], { encoding: 'utf8' })).streams;
  assert.ok(streams.some((s) => s.codec_type === 'audio'), 'the rendered media contains the original audio');
  const before = pixel(footage, 1), fade = pixel(footage, 2.1), middle = pixel(footage, 2.8), after = pixel(footage, 4.2);
  assert.ok(before[3] > 250 && middle[3] > 250 && after[3] > 250, `both source handles remain: ${before}; ${middle}; ${after}`);
  assert.ok(fade[3] > 20 && fade[3] < 120, `the original cut's fade remains at its source in point: ${fade}`);
  assert.equal(slow.speed, 0.5);
  assert.equal(slow.volume, 0.4);
  assert.equal(disabled.visible, false);
  assert.equal(disabled.volume, 0);
  assert.equal(disabled.last_nonzero_volume, 0.3);
  const moving = info.materials.videos.find((m) => m.id === animated.material_id);
  const movingAlpha = pixel(moving.path.replace(JIANYING_DRAFT_PATH, folder), 2.8)[3];
  assert.ok(movingAlpha > 125 && movingAlpha < 145, `CSS motion stays on film time after native speed is restored: ${movingAlpha}`);
  const original = info.materials.videos.find((m) => m.path.endsWith('source.mp4'));
  assert.deepEqual(readFileSync(original.path.replace(JIANYING_DRAFT_PATH, folder)), readFileSync(join(root, 'source.mp4')));
  const voice = info.materials.audios.find((m) => m.path.endsWith('voice.wav'));
  assert.equal(info.tracks.filter((t) => t.type === 'audio').flatMap((t) => t.segments).length, 1, 'voice-over stays separate, footage sound stays with its video');
  assert.deepEqual(readFileSync(voice.path.replace(JIANYING_DRAFT_PATH, folder)), readFileSync(join(root, 'voice.wav')));
  assert.equal(voice.duration, 6_000_000);
});

test('Jianying keeps a mask, the complete original and editable caption styles by default', ffmpeg, async () => {
  const root = join(scratch, 'masked-original'); mkdirSync(root);
  const original = join(root, 'source.mp4');
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=c=red:size=160x90:rate=30:duration=6',
    '-f', 'lavfi', '-i', 'aevalsrc=sin(2*PI*(220+220*floor(t/2))*t):s=48000:d=6', '-shortest', '-pix_fmt', 'yuv420p', original]);
  writeFileSync(join(root, 'caption.vtt'), `WEBVTT

STYLE
::cue { --size: 5cqmin; --weight: 700; --color: #ff8000; --stroke: 0.055em; --stroke-color: rgba(0,0,0,0.84); }
::cue(#c2) { --size: 8cqmin; --italic: italic; }

c1
00:00:01.000 --> 00:00:02.000
First

c2
00:00:02.000 --> 00:00:03.000 align:end
Second
`);
  writeFileSync(join(root, 'film.html'), filmHtml({ stage: { w: 160, h: 90 }, tracks: [
    { clips: [], captions: { src: 'caption.vtt' } },
    { clips: [
      { id: 'mask', src: 'source.mp4', at: 1, time: [2, 4], speed: 2,
        style: 'mask-image: radial-gradient(circle 28px at center, black 100%, transparent 100%)' },
      { id: 'plain', src: 'source.mp4', at: 2, time: [4, 6], speed: 2 },
    ] },
  ] }));
  const beforeRename = dirname(await exported(root, { kind: 'nle', format: 'jianying', fps: 30, subtitles: false }));
  const folder = `${beforeRename} renamed`;
  renameSync(beforeRename, folder);
  const info = JSON.parse(readFileSync(join(folder, draftFile()), 'utf8'));
  const [mask, plain] = info.tracks.find((t) => t.type === 'video').segments;
  const rendered = info.materials.videos.find((m) => m.id === mask.material_id);
  const untouched = info.materials.videos.find((m) => m.id === plain.material_id);
  assert.deepEqual(mask.target_timerange, { start: 1_000_000, duration: 1_000_000 });
  assert.deepEqual(mask.source_timerange, { start: 0, duration: 1_000_000 });
  assert.equal(rendered.duration, 1_000_000, 'only the used masked range is drawn');
  assert.equal(rendered.path, `${JIANYING_DRAFT_PATH}/media/mask.mov`);
  assert.equal(untouched.path, `${JIANYING_DRAFT_PATH}/media/source.mp4`);
  const meta = JSON.parse(readFileSync(join(folder, 'draft_meta_info.json'), 'utf8'));
  assert.ok(meta.draft_materials[0].value.some((m) => m.file_Path === './media/mask.mov'));
  const rgba = execFileSync('ffmpeg', ['-v', 'error', '-i', rendered.path.replace(JIANYING_DRAFT_PATH, folder), '-vf', draftRasterFilter(info, mask), '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'rgba', '-']);
  assert.equal(rgba[3], 0, 'the corner outside the mask is transparent even on the bottom track');
  assert.equal(rgba[(45 * 160 + 80) * 4 + 3], 255, 'the middle of the mask remains visible');
  assert.equal(plain.speed, 2);
  assert.deepEqual(plain.source_timerange, { start: 4_000_000, duration: 2_000_000 });
  assert.deepEqual(readFileSync(untouched.path.replace(JIANYING_DRAFT_PATH, folder)), readFileSync(original));
  assert.equal(untouched.duration, 6_000_000);
  assert.equal(mask.volume, 1, 'the rendered mask plays its original sound');
  assert.equal(info.tracks.filter((t) => t.type === 'audio').length, 0, 'neither video has detached audio');
  const pcm = execFileSync('ffmpeg', ['-v', 'error', '-ss', '0.2', '-i', rendered.path.replace(JIANYING_DRAFT_PATH, folder),
    '-t', '0.5', '-map', '0:a:0', '-ac', '1', '-ar', '48000', '-f', 'f32le', '-']);
  const samples = new Float32Array(pcm.buffer.slice(pcm.byteOffset, pcm.byteOffset + pcm.length));
  let crossings = 0;
  for (let i = 1; i < samples.length; i++) if (samples[i - 1] < 0 && samples[i] >= 0) crossings++;
  const frequency = crossings / (samples.length / 48000);
  assert.ok(Math.abs(frequency - 440) < 8, `original seconds 2–4, at double speed without changing pitch: ${frequency} Hz`);
  const [first, second] = info.materials.texts;
  const glyphs = [first, second].map((line) => JSON.parse(line.content).styles[0]);
  assert.deepEqual(glyphs.map((s) => [s.size, s.bold, s.italic]), [[4.8656, true, false], [7.785, true, true]]);
  assert.deepEqual(glyphs[0].fill.content.solid.color, [1, 128 / 255, 0]);
  assert.equal(glyphs[0].strokes[0].content.solid.alpha, 0.84);
  assert.equal(second.alignment, 2);
  assert.deepEqual(info.tracks.find((t) => t.type === 'text').segments.map((s) => s.target_timerange.start), [1_000_000, 2_000_000]);
});

test('positioned captions with backgrounds and shadows remain visible native subtitles in both drafts', ffmpeg, async () => {
  const root = join(scratch, 'positioned-captions'); mkdirSync(root);
  writeFileSync(join(root, 'under.html'), '<!doctype html><body style="margin:0;background:navy"><script>window.film={duration:1,width:160,height:90,frame(){}}</script>');
  writeFileSync(join(root, 'caption.vtt'), `WEBVTT

STYLE
::cue { font-size: 12px; background: #ff0000; text-shadow: 0 2px 3px #000; }

first
00:00:00.100 --> 00:00:00.700 line:25% position:40% size:70% align:center
Caption
`);
  writeFileSync(join(root, 'film.html'), filmHtml({ stage: { w: 160, h: 90 }, tracks: [
    { clips: [], captions: { src: 'caption.vtt' } },
    { clips: [{ id: 'under', src: 'under.html', time: [0, 1] }] },
  ] }));
  for (const format of ['jianying', 'capcut']) {
    const folder = dirname(await exported(root, { kind: 'nle', format, fps: 30 }));
    const info = JSON.parse(readFileSync(join(folder, draftFile()), 'utf8'));
    const text = info.tracks.find((t) => t.type === 'text');
    assert.equal(text.attribute, 0);
    assert.equal(text.flag, 1);
    const [cue] = text.segments;
    assert.equal(cue.visible, true);
    assert.deepEqual(cue.target_timerange, { start: 100_000, duration: 600_000 });
    const material = info.materials.texts.find((m) => m.id === cue.material_id);
    assert.equal(material.type, 'subtitle');
    const { text: words, styles } = JSON.parse(material.content);
    assert.equal(words, 'Caption');
    assert.equal(styles[0].shadows.length, 1);
    assert.ok(Math.abs(cue.clip.transform.x + 0.2) < 0.001);
    /* 33 of 90 px down, as the film's picture has them: on one this small the line around the words is higher than they are */
    assert.ok(Math.abs(cue.clip.transform.y - (1 - 33 / 45)) < 0.001, `${cue.clip.transform.y}`);
    assert.equal(info.tracks.filter((t) => t.type === 'video').length, 1);
    assert.deepEqual(info.materials.videos.map((m) => m.material_name), ['under.mov']);
    assert.deepEqual(await fs.readdir(join(folder, 'media')), ['under.mov']);
  }
});

test('off-screen clips retain filters from tag and ID selectors in a Jianying draft', ffmpeg, async () => {
  const root = join(scratch, 'draft-selectors'); mkdirSync(root);
  const original = join(root, 'red.mp4');
  // Tag the frames themselves. With just encoder flags ffmpeg can leave only the matrix,
  // and some decoders then infer SD colors for this tiny clip before applying the CSS.
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=c=red:size=160x90:rate=30:duration=1',
    '-vf', 'scale=in_color_matrix=bt601:out_color_matrix=bt709,setparams=color_primaries=bt709:color_trc=bt709:colorspace=bt709:range=tv',
    '-pix_fmt', 'yuv420p', original]);
  const tags = JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries',
    'stream=color_space,color_transfer,color_primaries', '-of', 'json', original], { encoding: 'utf8' })).streams[0];
  assert.deepEqual(tags, { color_space: 'bt709', color_transfer: 'bt709', color_primaries: 'bt709' });
  const clips = ['plain', 'gray', 'inverse', 'bar'].map((id, i) => ({ id, src: 'red.mp4', at: i / 5, time: [0.1, 0.3] }));
  writeFileSync(join(root, 'film.html'), filmHtml({ stage: { w: 160, h: 90 }, tracks: [{ clips }] }, `<style>
    video { filter: grayscale(1) }
    #plain { filter: none }
    #inverse { filter: invert(1) }
    #bar { filter: opacity(50%); clip-path: inset(38% 14%) }
  </style>`));
  // Keep the filtered pixels lossless so reading them back tests the CSS without a second YUV conversion.
  const folder = dirname(await exported(root, { kind: 'nle', format: 'jianying', fps: 30, subtitles: false, media: 'link', alpha: 'png' }));
  const info = JSON.parse(readFileSync(join(folder, draftFile()), 'utf8'));
  const [plain, gray, inverse, bar] = info.tracks[0].segments;
  const media = (s) => info.materials.videos.find((m) => m.id === s.material_id).path.replace(JIANYING_DRAFT_PATH, folder);
  assert.equal(media(plain), original);
  const [r, g, b] = pixel(media(gray));
  assert.ok(r > 20 && Math.max(r, g, b) - Math.min(r, g, b) < 8, 'the video selector turns red to gray');
  const [red, green, blue] = pixel(media(inverse));
  assert.ok(red < 20 && green > 230 && blue > 230, `the ID selector turns red to cyan, got ${red},${green},${blue} from ${media(inverse)}`);
  assert.equal(media(bar), original);
  assert.equal(bar.clip.alpha, 0.5);
  assert.ok(bar.extra_material_refs.includes(info.materials.common_mask[0].id));
  assert.deepEqual(bar.source_timerange, { start: 100000, duration: 200000 });
});

test('Jianying exports native controls for opacity, rotation and a hard rectangle mask', ffmpeg, async () => {
  const root = join(scratch, 'native-draft'); mkdirSync(root);
  const original = join(root, 'source.mp4');
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=c=red:size=160x90:rate=30:duration=3',
    '-pix_fmt', 'yuv420p', original]);
  const rect = 'linear-gradient(90deg, transparent 45%, #000 45%, #000 80%, transparent 80%), linear-gradient(180deg, transparent 32.5%, #000 32.5%, #000 92.5%, transparent 92.5%)';
  writeFileSync(join(root, 'film.html'), filmHtml({ stage: { w: 160, h: 90 }, tracks: [{ clips: [
    { id: 'adjust', src: 'source.mp4', time: [0, 1], style: 'opacity: 0.45', box: { x: 0, y: 0, w: 160, h: 90, r: 25 } },
    { id: 'rect', src: 'source.mp4', at: 1, time: [1, 2], style: `mask-image: ${rect}; mask-composite: intersect` },
    { id: 'soft', src: 'source.mp4', at: 2, time: [2, 3], style: `mask-image: ${rect.replace('#000 45%', '#000 47%')}; mask-composite: intersect` },
  ] }] }));
  let last;
  const folder = dirname(await exported(root, { kind: 'nle', format: 'jianying', fps: 30, subtitles: false, media: 'link' }, (job) => { last = job; }));
  assert.deepEqual(Object.keys(last.draftPictures ?? {}), ['soft'], 'only the soft edge needs a motion probe');
  const info = JSON.parse(readFileSync(join(folder, draftFile()), 'utf8'));
  const [adjust, rectangle, soft] = info.tracks[0].segments;
  assert.equal(adjust.clip.alpha, 0.45);
  assert.equal(adjust.clip.rotation, 25);
  assert.equal(adjust.material_id, rectangle.material_id);
  const video = info.materials.videos.find((m) => m.id === rectangle.material_id);
  assert.equal(video.path, original);
  assert.equal(video.duration, 3_000_000);
  assert.deepEqual(rectangle.source_timerange, { start: 1_000_000, duration: 1_000_000 });
  const [mask] = info.materials.common_mask;
  assert.ok(rectangle.extra_material_refs.includes(mask.id));
  assert.equal(info.materials.masks[0].id, mask.id);
  assert.deepEqual([mask.config.centerX, mask.config.centerY, mask.config.width, mask.config.height], [0.25, -0.25, 0.35, 0.6]);
  assert.notEqual(soft.material_id, adjust.material_id, 'a soft edge continues to render');
  assert.ok(!soft.extra_material_refs.includes(mask.id));
});

test('a Jianying draft reads footage the browser does not decode through the copy a video export plays', ffmpeg, async () => {
  /* ProRes, which no browser decodes: as HEVC on a Windows computer without its decoder (a person's report,
     2026-12-09: the draft failed, "this browser can't play its video (PipelineStatus::PIPELINE_ERROR_DECODE)", where
     a video export of the same film worked) */
  const root = join(scratch, 'undecodable-draft'); mkdirSync(join(root, 'assets'), { recursive: true });
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=c=red:size=160x90:rate=30:duration=2',
    '-c:v', 'prores_ks', '-profile:v', '1', join(root, 'assets', 'pour.mov')]);
  writeFileSync(join(root, 'film.html'), filmHtml({ stage: { w: 160, h: 90 }, tracks: [{ clips: [
    /* a fade: its picture is looked at frame by frame as the draft's editor is to move it */
    { id: 's5', src: 'assets/pour.mov', time: [0, 2], overrides: [{ fade: [0.5, 0.5] }] },
  ] }] }));
  const folder = dirname(await exported(root, { kind: 'nle', format: 'jianying', fps: 30, subtitles: false, media: 'link' }));
  const info = JSON.parse(readFileSync(join(folder, draftFile()), 'utf8'));
  assert.equal(info.tracks[0].segments.length, 1);
});

test('a talking head filling a vertical frame, or styled as CSS does anyway, stays one Jianying clip with its sound', ffmpeg, async (t) => {
  const work = observeDraftWork(t);
  const root = join(scratch, 'talking-head'); mkdirSync(root);
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc=size=144x320:rate=30:duration=2',
    '-f', 'lavfi', '-i', 'sine=frequency=220:duration=2', '-shortest', '-pix_fmt', 'yuv420p', join(root, 'talk.mp4')]);
  writeFileSync(join(root, 'film.html'), filmHtml({ stage: { w: 180, h: 320 }, tracks: [{ clips: [
    { id: 'filled', src: 'talk.mp4', time: [0, 1], style: 'object-fit: cover; object-position: 50% 30%' },
    { id: 'fitted', src: 'talk.mp4', at: 1, time: [1, 2], style: 'object-fit: contain; opacity: 1' },
  ] }] }));
  let last;
  const folder = dirname(await exported(root, { kind: 'nle', format: 'jianying', fps: 30, subtitles: false, media: 'link' }, (job) => { last = job; }));
  assert.deepEqual(last.draftPictures ?? {}, {}, 'neither native placement needs a motion probe');
  assert.equal(last.renderWorkers, 0);
  assert.deepEqual(work(), { pools: 0, recounts: 0, engineScans: 0 });
  const info = JSON.parse(readFileSync(join(folder, draftFile()), 'utf8'));
  assert.deepEqual(info.tracks.map((t) => t.type), ['video'], 'no sound split off its picture');
  const [filled, fitted] = info.tracks[0].segments;
  for (const s of [filled, fitted]) {
    assert.equal(info.materials.videos.find((m) => m.id === s.material_id).path, join(root, 'talk.mp4'));
    assert.equal(s.volume, 1);
  }
  assert.equal(filled.clip.scale.x, 1.25);
  assert.equal(filled.clip.transform.y, -0.1, '30% of the 80 px it spills goes above: 16 px down of a half-frame of 160');
  assert.equal(fitted.clip.scale.x, 1);
});

test('transparent resizing weights bright pixels by their opacity', ffmpeg, () => {
  const pixels = Buffer.alloc(16 * 16 * 4);
  for (let y = 0; y < 16; y++) for (let x = 0; x < 16; x++) {
    pixels.set(x % 2 ? [0, 170, 255, 255] : [255, 255, 255, 1], (y * 16 + x) * 4);
  }
  const { vf } = framing({ w: 16, h: 16 }, 'native', 'contain', { w: 8, h: 8 }, true);
  const scaled = execFileSync('ffmpeg', ['-v', 'error', '-f', 'rawvideo', '-pixel_format', 'rgba', '-video_size', '16x16',
    '-i', '-', '-vf', vf, '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'rgba', '-'], { input: pixels });
  const [r, g, b, a] = scaled.subarray((4 * 8 + 4) * 4, (4 * 8 + 4) * 4 + 4);
  assert.ok(r < 4 && Math.abs(g - 170) <= 2 && b >= 253 && Math.abs(a - 128) <= 2, `${r},${g},${b},${a}`);
});

test('transparent ProRes and WebM blur keeps nearly transparent white from becoming a luminous blue edge', ffmpeg, async () => {
  const root = join(scratch, 'alpha'); mkdirSync(root);
  writeFileSync(join(root, 'edge.html'), '<!doctype html><body style="margin:0"><div id="fill" style="position:absolute;inset:0"></div><script>window.film={duration:2,width:160,height:90,frame(t){document.getElementById("fill").style.background=t<1?"rgba(255,255,255,0.004)":"rgb(0,170,255)"}}</script>');
  writeFileSync(join(root, 'film.html'), filmHtml({ stage: { w: 160, h: 90 }, tracks: [{ clips: [{ id: 'edge', src: 'edge.html' }] }] }));
  for (const codec of ['prores4444', 'vp9']) {
    const out = await exported(root, { kind: 'video', codec, scale: 1, fps: 1, samples: 2, shutter: 0.5, range: [1, 2], audio: false, hardware: false });
    const [r, g, b, a] = pixel(out, 0, codec === 'vp9');
    assert.ok(r < 10 && g > 160 && g < 180 && b > 245 && a > 120 && a < 138, `${codec}: ${r},${g},${b},${a}`);
    /* The same straight-alpha pixel must composite correctly over both dark and light backgrounds. */
    const black = r * a / 255, white = black + 255 - a;
    assert.ok(black < 6 && Math.abs(white - (255 - a)) < 6, `${codec}: black ${black}, white ${white}`);
  }
});

test('a page at a speed is drawn for an editor as the film plays it: all its seconds, that much faster', ffmpeg, async () => {
  const root = join(scratch, 'page-speed'); mkdirSync(root);
  /* red for its first second, lime after: at 2× its second second shows from half a second on the film */
  writeFileSync(join(root, 'page.html'), '<!doctype html><body style="margin:0"><div id="fill" style="position:absolute;inset:0"></div><script>window.film={duration:2,width:160,height:90,frame(t){document.getElementById("fill").style.background=t<1?"red":"lime"}}</script>');
  writeFileSync(join(root, 'film.html'), filmHtml({ stage: { w: 160, h: 90 }, tracks: [{ clips: [{ id: 'page', src: 'page.html', time: [0, 2], speed: 2 }] }] }));
  const out = dirname(await exported(root, { kind: 'nle', format: 'capcut', alpha: 'png', fps: 30, subtitles: false }));
  const media = join(out, 'media', 'page.mov');
  assert.deepEqual(pixel(media, 0.2), [255, 0, 0, 255]);
  assert.deepEqual(pixel(media, 0.8), [0, 255, 0, 255]);
  const seconds = Number(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', media]).toString());
  assert.ok(Math.abs(seconds - 1) < 0.05, `${seconds} s`);
});

test('a clip whose color or finish moves is in an editor\'s project as the film draws it, frame by frame', ffmpeg, async () => {
  const root = join(scratch, 'moving-numbers'); mkdirSync(root);
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=c=0x808080:size=160x90:rate=30:duration=3', '-pix_fmt', 'yuv420p', join(root, 'grey.mp4')]);
  execFileSync('ffmpeg', ['-v', 'error', '-i', join(root, 'grey.mp4'), '-frames:v', '1', join(root, 'grey.png')]);
  const up = (name) => `animation: ${name} 1s linear both`;
  writeFileSync(join(root, 'film.html'), filmHtml({ stage: { w: 160, h: 90 },
    keyframes: { brighter: '0% { --color-exposure: 0 } 100% { --color-exposure: 1.5 }', darker: '0% { --of-vignette: 0 } 100% { --of-vignette: 1 }' },
    tracks: [{ clips: [
      { id: 'graded', src: 'grey.mp4', time: [1, 2], style: up('brighter') },
      { id: 'finished', src: 'grey.mp4', at: 1, time: [0, 1], style: up('darker') },
      { id: 'photo', src: 'grey.png', at: 2, time: [0, 1], style: up('brighter') },
    ] }] }));
  for (const format of ['jianying', 'xml']) {
    const out = await exported(root, { kind: 'nle', format, fps: 30, subtitles: false });
    const folder = dirname(out);
    /** The file each clip plays, and the second of it its first frame is. */
    const played = {};
    if (format === 'jianying') {
      const info = JSON.parse(readFileSync(join(folder, draftFile()), 'utf8'));
      for (const segment of info.tracks.filter((t) => t.type === 'video').flatMap((t) => t.segments)) {
        const material = info.materials.videos.find((m) => m.id === segment.material_id);
        played[['graded', 'finished', 'photo'][Math.round(segment.target_timerange.start / 1e6)]] = [material.path.replace(JIANYING_DRAFT_PATH, folder), segment.source_timerange.start / 1e6];
      }
    } else for (const id of ['graded', 'finished', 'photo']) played[id] = [join(folder, 'media', readdirSync(join(folder, 'media')).find((f) => f.startsWith(id)) ?? `${id}: none`), 0];
    const grey = ([file, from], at, [x, y]) => {
      const raw = execFileSync('ffmpeg', ['-v', 'error', '-i', file, '-vf', 'fps=30', '-ss', String(from + at), '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'gray', '-']);
      const w = JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-select_streams', 'v', '-show_entries', 'stream=width', '-of', 'json', file], { encoding: 'utf8' })).streams[0].width;
      return raw[y * w + x];
    };
    for (const id of ['graded', 'photo']) {
      const seen = [0, 0.5, 0.9].map((s) => grey(played[id], s, [80, 45]));
      assert.ok(Math.abs(seen[0] - 128) < 6 && seen[1] > seen[0] + 20 && seen[2] > seen[1] + 20, `${format}, ${id}: ${seen}`);
    }
    const corner = [0, 0.5, 0.9].map((s) => grey(played.finished, s, [2, 2]));
    assert.ok(Math.abs(corner[0] - 128) < 6 && corner[1] < corner[0] - 8 && corner[2] < corner[1] - 8, `${format}, finished: ${corner}`);
  }
});

test('a compound clip in parts/ keeps its inner audio and volume keyframes in a 剪映 draft (#996)', ffmpeg, async () => {
  const root = join(scratch, 'compound-draft-sound');
  mkdirSync(join(root, 'parts', 'intro'), { recursive: true });
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=c=0x1e293b:size=160x90:rate=30:duration=2', '-pix_fmt', 'yuv420p', join(root, 'shot.mp4')]);
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=4', '-ar', '48000', '-c:a', 'pcm_s16le', join(root, 'bed.wav')]);
  writeFileSync(join(root, 'parts', 'intro', 'film.html'), filmHtml({
    stage: { w: 160, h: 90 },
    tracks: [
      { clips: [{ id: 'shot', src: '../../shot.mp4', time: [0, 2] }] },
      { clips: [{ id: 'bed', src: '../../bed.wav', time: [1, 3], volume: 0.8, overrides: [{ volume: [[1, 1], [2, 0.25], [3, 1]] }] }] },
    ],
  }));
  writeFileSync(join(root, 'film.html'), filmHtml({
    stage: { w: 160, h: 90 },
    tracks: [{ clips: [{ id: 'intro', src: 'parts/intro/film.html', at: 0.5, time: [0, 2] }] }],
  }));
  for (const format of /** @type {const} */ (['jianying', 'capcut'])) {
    const out = await exported(root, { kind: 'nle', format, alpha: 'png', fps: 30, subtitles: false });
    const info = JSON.parse(readFileSync(out, 'utf8'));
    const audioTracks = info.tracks.filter((t) => t.type === 'audio');
    assert.equal(audioTracks.length, 1, `${format}: compound inner sound is exported on an audio track`);
    const seg = audioTracks[0].segments[0];
    assert.deepEqual(seg.target_timerange, { start: 500_000, duration: 2_000_000 });
    const keys = seg.common_keyframes.find((k) => k.property_type === 'KFTypeVolume')?.keyframe_list ?? [];
    assert.ok(keys.length >= 3);
    assert.equal(keys[0].values[0], 0.8);
    assert.equal(keys.find((k) => k.time_offset === 2_000_000)?.values[0], 0.2);
    assert.equal(keys.at(-1).values[0], 0.8);
  }
  const fcpOut = await exported(root, { kind: 'nle', format: 'fcpxml', alpha: 'prores4444', fps: 30, subtitles: false });
  const fcpXml = readFileSync(fcpOut, 'utf8');
  assert.match(fcpXml, /name="intro\/bed"/);
  assert.match(fcpXml, /<keyframeAnimation>/);
});

test('ducked music in a 剪映 draft ignores speech on muted or hidden tracks (#996)', ffmpeg, async () => {
  const root = join(scratch, 'duck-muted-track');
  mkdirSync(root, { recursive: true });
  const rate = 48_000;
  const makeWav = (seconds, fn) => {
    const n = seconds * rate, data = Buffer.alloc(44 + n * 2);
    data.write('RIFF', 0); data.writeUInt32LE(36 + n * 2, 4); data.write('WAVEfmt ', 8); data.writeUInt32LE(16, 16);
    data.writeUInt16LE(1, 20); data.writeUInt16LE(1, 22); data.writeUInt32LE(rate, 24); data.writeUInt32LE(rate * 2, 28);
    data.writeUInt16LE(2, 32); data.writeUInt16LE(16, 34); data.write('data', 36); data.writeUInt32LE(n * 2, 40);
    for (let i = 0; i < n; i++) data.writeInt16LE(Math.round(Math.max(-1, Math.min(1, fn(i / rate))) * 32767), 44 + i * 2);
    return data;
  };
  const harmonics = [[140, 1], [280, 0.7], [420, 0.6], [560, 0.8], [700, 0.7], [980, 0.4], [1120, 0.3], [2240, 0.2]];
  const speech = (t) => (t > 1 && t < 2.5
    ? 0.175 * (0.55 + 0.45 * Math.sin(2 * Math.PI * 4 * t)) * harmonics.reduce((n, [hz, a]) => n + a * Math.sin(2 * Math.PI * hz * t), 0)
    : 0);
  writeFileSync(join(root, 'voice.wav'), makeWav(4, speech));
  writeFileSync(join(root, 'bed.wav'), makeWav(4, (t) => 0.2 * Math.sin(2 * Math.PI * 277 * t)));

  for (const [trackFlags, shouldDuck] of [[{ muted: true }, false], [{ hidden: true }, false], [{}, true]]) {
    writeFileSync(join(root, 'film.html'), filmHtml({
      stage: { w: 160, h: 90 },
      tracks: [
        { ...trackFlags, clips: [{ id: 'voice', src: 'voice.wav' }] },
        { clips: [{ id: 'bed', src: 'bed.wav', volume: 0.8, overrides: [{ audio: { duck: 20 } }] }] },
      ],
    }));
    const out = await exported(root, { kind: 'nle', format: 'jianying', fps: 30, subtitles: false });
    const info = JSON.parse(readFileSync(out, 'utf8'));
    const bedSeg = info.tracks.filter((t) => t.type === 'audio').flatMap((t) => t.segments).find((s) => s.volume === 0.8);
    assert.ok(bedSeg);
    const keys = bedSeg.common_keyframes.find((k) => k.property_type === 'KFTypeVolume')?.keyframe_list ?? [];
    if (shouldDuck) {
      assert.ok(keys.some((k) => k.values[0] < 0.15), 'audible speech ducks the bed');
    } else {
      assert.equal(keys.length, 0, `${JSON.stringify(trackFlags)} speech must not generate ducking keyframes`);
    }
  }
});

test('EOF sub-frame audio trims and fullSource rendered video preserve short volume peaks in a 剪映 draft (#996)', ffmpeg, async () => {
  const root = join(scratch, 'eof-subframe-peaks');
  mkdirSync(root, { recursive: true });
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=2.01', '-ar', '48000', '-c:a', 'flac', join(root, 'bed.flac')]);
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=c=0x2266aa:size=160x90:rate=30:duration=5',
    '-f', 'lavfi', '-i', 'sine=frequency=330:duration=5', '-shortest', '-pix_fmt', 'yuv420p', '-c:a', 'aac', join(root, 'shot.mp4')]);
  writeFileSync(join(root, 'film.html'), filmHtml({
    stage: { w: 160, h: 90 },
    tracks: [
      { clips: [{ id: 'shot', src: 'shot.mp4', time: [2.01, 4.01], speed: 0.1, style: 'filter: grayscale(1)',
        overrides: [{ volume: [[4, 0], [4.003, 1], [4.007, 0]] }] }] },
      { clips: [{ id: 'bed', src: 'bed.flac', time: [0.01, 2.01], speed: 0.1,
        overrides: [{ volume: [[2, 0], [2.003, 1], [2.007, 0]] }] }] },
    ],
  }));
  const out = await exported(root, { kind: 'nle', format: 'jianying', footage: 'render', alpha: 'png', fps: 30, subtitles: false });
  const info = JSON.parse(readFileSync(out, 'utf8'));
  const vidSeg = info.tracks.find((t) => t.type === 'video').segments[0];
  assert.deepEqual(vidSeg.source_timerange, { start: 2_010_000, duration: 2_000_000 });
  const vidKeys = vidSeg.common_keyframes.find((k) => k.property_type === 'KFTypeVolume')?.keyframe_list ?? [];
  assert.equal(vidKeys.find((k) => k.time_offset === 4_003_000)?.values[0], 1);

  const audSeg = info.tracks.find((t) => t.type === 'audio').segments[0];
  assert.deepEqual(audSeg.source_timerange, { start: 10_000, duration: 2_000_000 });
  const audKeys = audSeg.common_keyframes.find((k) => k.property_type === 'KFTypeVolume')?.keyframe_list ?? [];
  assert.equal(audKeys.find((k) => k.time_offset === 2_003_000)?.values[0], 1);
});
