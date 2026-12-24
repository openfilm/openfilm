// Run once per revision, alternating order between trials. Example:
// node plugins/film/scripts/bench-windows-export.mjs . auto 18 3
// The project is synthetic. The optional encoder mask affects only this
// process. CPU requests software encoding and leaves decoder choice intact.
import assert from 'node:assert/strict';
import child, { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { subscribe, unsubscribe } from 'node:diagnostics_channel';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { filmHtml } from '../lib/film-doc.mjs';

const [root = '.', mode = 'auto', duration = '3', runs = '1'] = process.argv.slice(2);
const seconds = Number(duration), count = Number(runs);
assert.ok(['auto', 'no-nvenc', 'amd', 'intel', 'cpu', 'software'].includes(mode), 'Expected auto, no-nvenc, amd, intel, cpu or software');
assert.ok(Number.isInteger(seconds) && seconds > 0 && Number.isInteger(count) && count > 0);
const load = path => import(pathToFileURL(resolve(root, path)).href);
const sha256 = data => createHash('sha256').update(data).digest('hex');
const dir = mkdtempSync(join(tmpdir(), 'film-export-bench-'));
try {
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=s=1920x1080:r=30:d=' + seconds,
    '-pix_fmt', 'yuv420p', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '18',
    '-color_primaries', 'bt709', '-color_trc', 'bt709', '-colorspace', 'bt709', '-color_range', 'tv',
    join(dir, 'scene.mp4')]);
  const sourceSha256 = sha256(readFileSync(join(dir, 'scene.mp4')));
  writeFileSync(join(dir, 'film.html'), filmHtml({ stage: { w: 1920, h: 1080 },
    tracks: [{ clips: [{ id: 'video', src: 'scene.mp4', time: [0, seconds] }] }] }));
  // Isolate a software-only diagnostic without changing the machine's drivers
  // or the production device selector. Keep its timings separate from CPU.
  if (mode === 'software') {
    process.env.OPENFILM_ANGLE = 'swiftshader';
    const { execFile, spawn } = child;
    child.execFile = (exe, args, ...rest) => {
      if (exe === 'ffmpeg' && args.includes('-hwaccels')) {
        const done = rest.pop();
        return execFile(exe, args, ...rest, error => done(error, 'Hardware acceleration methods:\n'));
      }
      return execFile(exe, args, ...rest);
    };
    child.spawn = (exe, args, ...rest) => {
      if (Array.isArray(args) && args.some(arg => arg.startsWith('--openfilm-browser='))) {
        args = [...args, '--disable-gpu', '--disable-accelerated-video-decode', '--disable-accelerated-video-encode'];
      }
      return spawn(exe, args, ...rest);
    };
    syncBuiltinESMExports();
  }
  const before = performance.now();
  const { render } = await load('plugins/film/lib/render.mjs');
  const importMs = Math.round(performance.now() - before);
  if (['no-nvenc', 'amd', 'intel'].includes(mode)) {
    const { encoders } = await load('packages/openfilm/src/encoders.mjs');
    const available = await encoders();
    available.delete('h264_nvenc');
    if (mode !== 'no-nvenc') available.delete('h264_mf');
    if (mode === 'amd') available.delete('h264_qsv');
    if (mode === 'intel') available.delete('h264_amf');
  }
  for (let i = 0; i < count; i++) {
    const out = join(dir, 'output-' + i + '.mp4');
    const decoders = new Set();
    const record = ({ process }) => process.once('spawn', () => {
      const args = process.spawnargs;
      if (args.includes('-hwaccel') && args.includes('-c:v')) decoders.add(args[args.indexOf('-hwaccel') + 1]);
    });
    subscribe('child_process', record);
    const start = performance.now();
    const elapsed = () => Math.round(performance.now() - start);
    let ready, mux;
    const result = await render([dir], { out, fps: 30, workers: 1, silent: true, hardware: !['cpu', 'software'].includes(mode),
      onProgress() {}, onPrepare(p) { if (p === 1) ready = elapsed(); },
      onPhase(phase) { if (phase === 'muxing') mux = elapsed(); } });
    const ms = elapsed();
    unsubscribe('child_process', record);
    if (mode === 'software') assert.equal(decoders.size, 0, 'Unexpected hardware decoder');
    const probe = JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-count_packets',
      '-show_entries', 'stream=width,height,color_range,color_space,color_transfer,color_primaries,r_frame_rate,nb_read_packets:packet=pts_time',
      '-of', 'json', out], { encoding: 'utf8' }));
    assert.deepEqual(probe.streams, [{ width: 1920, height: 1080, color_range: 'tv', color_space: 'bt709',
      color_transfer: 'bt709', color_primaries: 'bt709', r_frame_rate: '30/1', nb_read_packets: String(30 * seconds) }]);
    const pts = probe.packets.map(p => Number(p.pts_time)).sort((a, b) => a - b);
    assert.equal(pts.length, 30 * seconds);
    assert.ok(pts.every((t, n) => Math.abs(t - n / 30) < 0.000001), 'Unexpected presentation timestamp');
    const frames = execFileSync('ffmpeg', ['-v', 'error', '-i', out, '-map', '0:v:0', '-f', 'framehash', '-hash', 'sha256', '-'],
      { encoding: 'utf8', maxBuffer: 16 * 1024 ** 2 }).split(/\r?\n/).filter(line => line && !line.startsWith('#'));
    assert.equal(frames.length, pts.length);
    console.log(JSON.stringify({ mode, seconds, run: i + 1, encoder: result.encoder, decoderAttempts: [...decoders],
      importMs: i ? 0 : importMs, ms, ready, mux, pictureMs: mux - ready, composed: result.composed,
      sourceSha256, framesSha256: sha256(frames.join('\n')), sha256: sha256(readFileSync(out)) }));
  }
} finally {
  if (process.env.OPENFILM_BENCH_KEEP === '1') console.error('Retained temporary benchmark folder', dir);
  else rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
}
