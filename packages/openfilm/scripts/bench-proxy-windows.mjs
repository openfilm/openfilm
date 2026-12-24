// Cold Studio cache, one process per run. Use the same inputs on each revision.
// Short clips measure only the full proxy. Use 30 s or more for playhead windows.
// node packages/openfilm/scripts/bench-proxy-windows.mjs 14 camera1.mov camera2.mov ...
import { subscribe } from 'node:diagnostics_channel';
import { execFileSync } from 'node:child_process';
import assert from 'node:assert/strict';
import { copyFileSync, mkdirSync, mkdtempSync, readdirSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, extname, join } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { proxyScan } from '../studio/server/proxies.mjs';

const [, , time, ...sources] = process.argv;
const at = Number(time);
if (!Number.isFinite(at) || at < 0 || !sources.length || sources.length > 6)
  throw new Error('Expected a focus time in seconds and one to six camera files.');

const root = mkdtempSync(join(tmpdir(), 'openfilm-window-bench-'));
try {
  mkdirSync(join(root, 'assets'));
  const files = sources.map((file, i) => {
    const rel = 'assets/camera-' + i + extname(file);
    copyFileSync(file, join(root, rel));
    return rel;
  });
  const focus = files.map(file => [file, at]);
  const scan = proxyScan(root, files, { height: 720, on: true }, new Map(files.map(file => [file, null])));
  const windows = new Map(), complete = new Map(), failures = new Map();
  // Count actual media commands separately from the launch-time hardware trials.
  const processes = { ffprobe: 0, ffmpeg: 0, peak: 0, cudaCompleted: 0, reused: 0 };
  let active = 0;
  subscribe('child_process', ({ process: child }) => child.once('spawn', () => {
    const exe = basename(child.spawnfile).toLowerCase().replace(/\.exe$/, '');
    if (exe === 'ffprobe') processes.ffprobe++;
    const args = child.spawnargs;
    if (exe !== 'ffmpeg' || !args.includes('-map')) return;
    processes.ffmpeg++;
    processes.peak = Math.max(processes.peak, ++active);
    child.once('close', code => {
      active--;
      if (code === 0 && args.includes('-hwaccel_output_format') && args.includes('h264_nvenc')) processes.cudaCompleted++;
      if (code === 0 && args.includes('-auto_convert') && args.includes('copy')) processes.reused++;
    });
  }));
  const start = performance.now();
  for (;;) {
    const answer = await scan([], true, focus);
    const ms = Math.round(performance.now() - start);
    for (const hint of answer.windows) if (!windows.has(hint.path)) windows.set(hint.path, ms);
    for (const path of files) {
      const state = answer.states[path];
      if (!state || state.state === 'failed') failures.set(path, state?.reason ?? 'no proxy requested');
      else if (state.state === 'ready' && !complete.has(path)) complete.set(path, ms);
    }
    if (complete.size + failures.size === files.length) break;
    await wait(20);
  }
  if (failures.size) throw new Error(JSON.stringify(Object.fromEntries(failures)));
  const dir = join(root, '.openfilm', 'cache', 'proxies');
  let windowBytes = 0, fullBytes = 0;
  for (const name of readdirSync(dir).filter(name => /\.(mp4|webm)$/.test(name))) {
    const bytes = statSync(join(dir, name)).size;
    if (name.includes('-w')) windowBytes += bytes;
    else fullBytes += bytes;
  }
  // A missing window is not a fast sample. Report the full copy's time separately.
  const windowMs = files.map(file => windows.get(file) ?? null);
  const fullMs = files.map(file => complete.get(file));
  let verified;
  if (sources.length === 1 && processes.reused === 1) {
    const probe = (file, audio = false) => JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-select_streams',
      audio ? 'a' : 'v', '-show_data_hash', 'sha256', '-show_entries',
      'packet=pts_time,flags,data_hash:stream=color_primaries,color_space,color_transfer,color_range,codec_name,width,height,duration',
      '-of', 'json', file], { maxBuffer: 16 * 1024 ** 2, encoding: 'utf8' }));
    const names = readdirSync(dir).filter(n => n.endsWith('.mp4'));
    const full = join(dir, names.find(n => !n.includes('-w')));
    const source = probe(sources[0]), copy = probe(full), win = probe(join(dir, names.find(n => n.includes('-w'))));
    const pts = p => Number(p.pts_time);
    assert.deepEqual(copy.packets.map(pts), source.packets.map(pts).sort((a, b) => a - b));
    const start = copy.packets.findIndex(p => pts(p) === pts(win.packets[1])) - 1;
    assert.ok(start >= 0);
    const end = start + win.packets.length;
    for (const n of [0, start, end]) if (n < copy.packets.length) assert.ok(copy.packets[n].flags.includes('K'));
    assert.deepEqual(copy.packets.slice(start, end).map(p => p.data_hash), win.packets.map(p => p.data_hash));
    for (const key of ['color_primaries', 'color_space', 'color_transfer', 'color_range'])
      assert.equal(copy.streams[0][key], source.streams[0][key]);
    const sound = probe(full, true), original = probe(sources[0], true);
    assert.equal(sound.streams.length, original.streams.length);
    verified = { frames: copy.packets.length, shared: end - start, start, end,
      audio: sound.streams.length, sameAudio: JSON.stringify(sound.packets) === JSON.stringify(original.packets) };
  }
  console.log(JSON.stringify({ at, windowMs, fullMs, windowBytes, fullBytes, processes, verified }));
} finally {
  rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
}
