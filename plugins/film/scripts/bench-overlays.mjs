#!/usr/bin/env node
// Offline end-to-end check for the film renderer. From the repo root, run
// node plugins/film/scripts/bench-overlays.mjs OUTPUT_FOLDER [--seconds 60] [--workers 2]
// Options: --scene mixed|title|captions, --render PATH_TO_ANOTHER_CHECKOUT/plugins/film/lib/render.mjs
// Pass --media PREVIOUS_RUN_FOLDER to reuse the exact same two prepared recordings on another machine.
import assert from 'node:assert/strict';
import { parseFfprobeJson } from 'openfilm/kernel/ffprobe-json';
import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { cpus, totalmem } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';

const { positionals, values } = parseArgs({ allowPositionals: true, options: {
  seconds: { type: 'string', default: '60' }, workers: { type: 'string' },
  scene: { type: 'string', default: 'mixed' }, render: { type: 'string' }, media: { type: 'string' },
} });
const seconds = Number(values.seconds), workers = values.workers && Number(values.workers), scene = values.scene;
assert.equal(positionals.length, 1, 'Provide an output folder for the generated project and movie');
assert.ok(Number.isInteger(seconds) && seconds >= 10 && seconds <= 3600 && seconds % 10 === 0, 'Choose a multiple of 10 seconds up to 3600');
assert.ok(workers == null || (Number.isInteger(workers) && workers >= 1 && workers <= 8), 'Choose 1–8 workers or omit for Auto');
assert.ok(['mixed', 'title', 'captions'].includes(scene));
const renderer = values.render ? pathToFileURL(resolve(values.render)) : new URL('../lib/render.mjs', import.meta.url);
const { render } = await import(renderer);
const { filmHtml } = await import(new URL('./film-doc.mjs', renderer));
const folder = resolve(positionals[0]);
mkdirSync(folder, { recursive: true });
const dir = mkdtempSync(join(folder, scene + '-'));
const put = (name, text) => writeFileSync(join(dir, name), text);
const fps = 24, w = 1920, h = 1080;
console.log(dir);

// Keep generation and verification outside the timer. Each recording has a different
// tone, and the unused left margin of the letterbox gives the title a known black ground.
const names = ['cut', 'canvas'];
for (const [i, name] of names.entries()) {
  if (values.media) {
    copyFileSync(resolve(values.media, name + '.mp4'), join(dir, name + '.mp4'));
    continue;
  }
  execFileSync('ffmpeg', ['-v', 'error', '-i', resolve(import.meta.dirname, '../../', name, 'recording.mp4'),
    '-f', 'lavfi', '-i', 'sine=frequency=' + (330 + 110 * i) + ':sample_rate=48000:duration=10',
    '-t', '10', '-vf', 'scale=1728:1080:in_color_matrix=bt601:out_color_matrix=bt709:out_range=tv,'
      + 'pad=1920:1080:96:0,setsar=1,fps=24,setparams=range=tv:colorspace=bt709:color_primaries=bt709:color_trc=bt709',
    '-c:v', 'libx264', '-preset', 'veryfast', '-pix_fmt', 'yuv420p', '-g', '6',
    '-c:a', 'aac', join(dir, name + '.mp4')]);
}
const clips = Array.from({ length: seconds / 10 }, (_, i) =>
  ({ id: 'shot' + i, src: names[i % 2] + '.mp4', at: i * 10, time: [0, 10] }));
const tracks = [{ clips }];
if (scene !== 'captions') {
  put('title.html', `<!doctype html><style>
    div{position:absolute;left:24px;top:48px;background:#1288ff;padding:12px 32px;color:white;
      font:600 44px sans-serif;animation:enter .5s linear both}
    @keyframes enter{from{opacity:0}to{opacity:1}}</style><div>OpenFilm</div>
    <script>window.film={width:1920,height:1080,duration:4,frame(t){}}</script>`);
  tracks.unshift({ clips: clips.filter((_, i) => i % 2 === 0).map((_, i) =>
    ({ id: 'title' + i, src: 'title.html', at: i * 20, time: [0, 4] })) });
}
if (scene !== 'title') {
  const tc = t => new Date(t * 1000).toISOString().slice(11, 23);
  const cues = Array.from({ length: seconds / 2 }, (_, i) => {
    const t = i * 2;
    return tc(t + .25) + ' --> ' + tc(t + 1.75) + '\nOpenFilm <' + tc(t + 1) + '>Demo ' + (i + 1);
  });
  put('words.vtt', 'WEBVTT\n\nSTYLE\n::cue { font: 60px sans-serif; color: white; background: black; }\n'
    + '::cue(:future) { color: #ff45d0; }\n\n' + cues.join('\n\n') + '\n');
  tracks.unshift({ clips: [], captions: { src: 'words.vtt', kind: 'captions' } });
}
const timeline = filmHtml({ stage: { w, h }, tracks });
put('film.html', timeline);
const out = join(dir, 'movie.mp4'), routes = [];
const start = performance.now();
const result = await render([dir], { out, timeline, fps, workers, verifyDolbyPicture: { burn: false }, onProgress() {},
  onChunkRoute(e) {
    if (!e) routes.length = 0;
    else if (e.state !== 'started') routes.push(e);
  } });
const elapsed = (performance.now() - start) / 1000;
const { streams } = parseFfprobeJson(execFileSync('ffprobe', ['-v', 'error', '-show_entries',
  'stream=codec_type,codec_name,width,height,duration,nb_frames,avg_frame_rate', '-of', 'json', out], { encoding: 'utf8' }));
const frames = {};
for (const { state, reason, from, to } of routes) if (state === 'completed') frames[reason] = (frames[reason] ?? 0) + to - from;
const report = { scene, seconds, fps, elapsed, platform: process.platform, arch: process.arch,
  cpu: cpus()[0]?.model, memoryGiB: totalmem() / 2 ** 30, workers: result.workerLimitUsed, encoder: result.encoder,
  gpu: result.gpu, drawing: result.drawing, frames, streams, routes };
put('result.json', JSON.stringify(report, null, 2) + '\n');
console.log({ elapsed, workers: report.workers, encoder: report.encoder, frames, drawing: report.drawing });
const video = streams.find(s => s.codec_type === 'video'), audio = streams.find(s => s.codec_type === 'audio');
assert.ok(video?.width === w && video.height === h && Number(video.nb_frames) === seconds * fps);
assert.equal(video.avg_frame_rate, fps + '/1');
assert.ok(audio?.codec_name === 'aac' && Math.abs(Number(audio.duration) - seconds) < 1 / fps);
assert.ok(Math.abs(Number(video.duration) - seconds) < 1 / fps);
// Decode without frame rate conversion. Sample the blue plate before, during and after
// every entrance, including where caption words appear and disappear over the same video.
const patch = execFileSync('ffmpeg', ['-v', 'error', '-xerror', '-i', out, '-vf', 'crop=8:8:32:56,scale=2:2:flags=area',
  '-fps_mode', 'passthrough', '-pix_fmt', 'rgb24', '-f', 'rawvideo', '-'], { maxBuffer: 4 << 20 });
assert.equal(patch.length, seconds * fps * 12);
for (let i = 0; i < seconds * fps; i++) {
  const t = (i / fps) % 20;
  const blue = scene !== 'captions' && t < 4 ? 255 * Math.min(1, t * 2) : 0;
  assert.ok(Math.abs(patch[12 * i + 2] - blue) < 20, 'Unexpected title at frame ' + i);
}
if (scene !== 'title') {
  // Invert the key's alpha to measure how much pink text is present in each tile.
  const pink = execFileSync('ffmpeg', ['-v', 'error', '-xerror', '-i', out, '-vf',
    'crop=400:144:818:936,format=rgba,colorkey=0xff45d0:0.14:0,alphaextract,negate,scale=8:4:flags=area',
    '-fps_mode', 'passthrough', '-pix_fmt', 'gray', '-f', 'rawvideo', '-'], { maxBuffer: 4 << 20 });
  assert.equal(pink.length, seconds * fps * 32);
  for (let i = 0; i < seconds * fps; i++) {
    const t = (i / fps) % 2;
    const lit = pink.subarray(32 * i, 32 * (i + 1)).some(x => x > 12);
    assert.equal(lit, t >= .25 && t < 1, 'Unexpected word highlight at frame ' + i);
  }
}
put('result.json', JSON.stringify({ ...report, verified: true }, null, 2) + '\n');
console.log('Verified ' + seconds * fps + ' video frames and ' + seconds + ' seconds of AAC.');
