// node scripts/fixtures/check-shot-edit.mjs <absolute shot.mp4> <new project folder> <first B frame>
// A short, silent, 640x360 or 1920x1080 24 fps H.264 two-camera render. Requires ffmpeg and ffprobe on PATH.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { isAbsolute, join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

const [input, target, frame] = process.argv.slice(2);
assert.ok(process.argv.length === 5 && isAbsolute(input) && isAbsolute(target) && /^\d+$/.test(frame),
  'Usage: node scripts/fixtures/check-shot-edit.mjs <absolute shot.mp4> <absolute new project folder> <first B frame>');
const root = resolve(target);
const cut = Number(frame), trim = 3, fps = 24;
const comparison = { width: 640, height: 360 };
const hash = file => createHash('sha256').update(readFileSync(file)).digest('hex');
const sourcePath = realpathSync.native(input);
assert.ok(lstatSync(sourcePath).isFile() && /\.mp4$/i.test(input), 'Expected an MP4 file');

// Accept a new directory or the exact assets/<input> staging layout. Never open an existing project for editing.
mkdirSync(root, { recursive: true });
assert.ok(lstatSync(root).isDirectory(), 'Project folder must not be a symlink');
assert.ok(readdirSync(root).every(name => name === 'assets'), 'Refusing to modify a non-empty project folder');
const assets = join(root, 'assets');
if (lstatSync(assets, { throwIfNoEntry: false })) {
  assert.ok(lstatSync(assets).isDirectory(), 'Expected a plain assets folder');
  for (const name of readdirSync(assets)) {
    const file = join(assets, name);
    assert.ok(lstatSync(file).isFile() && realpathSync.native(file) === sourcePath, 'Unrelated content in assets/');
  }
}

const run = (bin, args) => execFileSync(bin, ['-v', 'error', ...args], { windowsHide: true, timeout: 60_000, maxBuffer: 128 << 20 });
function inspect(file, expectedSize) {
  const fields = 'stream=codec_type,codec_name,width,height,avg_frame_rate,duration,color_range,color_space,color_transfer,color_primaries:frame=best_effort_timestamp_time';
  const { streams, frames } = JSON.parse(run('ffprobe', ['-show_entries', fields, '-of', 'json', file]));
  assert.deepEqual(streams.map(s => s.codec_type), ['video'], 'The test expects a single silent video stream');
  const [stream] = streams;
  assert.deepEqual([stream.avg_frame_rate, stream.codec_name], ['24/1', 'h264'], file);
  assert.ok((stream.width === 640 && stream.height === 360) || (stream.width === 1920 && stream.height === 1080),
    'Expected 640x360 or 1920x1080: ' + file);
  if (expectedSize) assert.deepEqual([stream.width, stream.height], expectedSize, 'Export dimensions: ' + file);
  assert.ok(frames.length > 0 && frames.length <= 180, 'Use a short test shot of at most 180 frames');
  assert.ok(Math.abs(Number(stream.duration) - frames.length / fps) < 0.0001, 'Incorrect duration: ' + file);
  const timestamps = frames.map(f => Number(f.best_effort_timestamp_time));
  timestamps.forEach((t, i) => assert.ok(Math.abs(t - i / fps) < 0.00001, file + ' timestamp at frame ' + i));
  // Scale only the decoded comparison buffers. The project, exports and metadata stay at source resolution.
  const scale = stream.height === comparison.height ? [] : ['-vf', `scale=${comparison.width}:${comparison.height}:flags=area`];
  const raw = run('ffmpeg', ['-nostdin', '-i', file, '-map', '0:v:0', ...scale, '-fps_mode', 'passthrough', '-pix_fmt', 'rgb24', '-f', 'rawvideo', 'pipe:1']);
  const bytes = comparison.width * comparison.height * 3;
  assert.equal(raw.length, timestamps.length * bytes);
  return { metadata: { ...stream, timestamps }, frames: timestamps.map((_, i) => raw.subarray(i * bytes, (i + 1) * bytes)) };
}
function mae(a, b) {
  let total = 0;
  for (let i = 0; i < a.length; i++) total += Math.abs(a[i] - b[i]);
  return total / a.length;
}
const source = inspect(sourcePath);
const { width, height } = source.metadata;
const count = source.frames.length;
assert.ok(cut > 2 * trim && count - cut > 2 * trim, 'Each shot needs more than six frames for trimming');
const report = { input, sha256: hash(sourcePath), root, cut, trim, metadata: source.metadata, comparison, runs: [], passed: false };

// Reserve this project before Studio writes anything, and keep the recent list, cache and temp files private.
mkdirSync(join(root, '.openfilm'));
const work = mkdtempSync(join(root, '.openfilm', 'shot-check-'));
for (const key of ['HOME', 'SHARED_HOME', 'LIBRARY', 'SAVED', 'EXPORTS', 'TRASH_DIR', 'LIBRARY_CACHE', 'SKILLS', 'OFFICIAL_SKILLS']) {
  process.env['OPENFILM_' + key] = join(work, key.toLowerCase());
}
delete process.env.OPENFILM_APP_LOGS;
for (const key of ['TMP', 'TEMP', 'TMPDIR']) process.env[key] = join(work, 'tmp');
mkdirSync(process.env.TMP);
const { openProject } = await import('../../packages/openfilm/studio/server/projects.mjs');
const { bringIn } = await import('../../packages/openfilm/studio/server/files.mjs');
const { readProjectFilm, editProjectFilm } = await import('../../plugins/film/server/film.mjs');
const { createExports } = await import('../../plugins/film/server/exports.mjs');
const service = createExports({});
async function deliver(project, folder, ask) {
  const { id } = service.start(project, ask, { folder });
  for (const until = Date.now() + 180_000; Date.now() < until; await delay(100)) {
    const job = service.list(project.id).find(j => j.id === id);
    if (['done', 'failed', 'cancelled'].includes(job.status)) {
      assert.equal(job.status, 'done', job.error || 'Export failed');
      return job.out;
    }
  }
  throw new Error('Export timed out');
}

// Spans are [timeline in, timeline out, source in, source out], with exclusive out points.
async function verify(project, src, label, spans) {
  const reopened = await openProject(root, { create: false });
  assert.equal(reopened.id, project.id);
  const { value } = await readProjectFilm(root);
  assert.deepEqual(value.stage, { w: width, h: height });
  assert.equal(value.tracks.length, 1);
  const clips = value.tracks[0].clips.map(c => [c.id, c.src, ...[c.at ?? 0, ...c.time].map(s => Math.round(s * fps))]);
  assert.deepEqual(clips, spans.map(([at, , from, to]) => [from < cut ? 'camera-a' : 'camera-b', src, at, from, to]));
  const folder = join(root, 'exports', label);
  mkdirSync(folder, { recursive: true });
  const xml = await deliver(reopened, folder, { kind: 'nle', format: 'xml', fps, media: 'link', audio: 'clips', subtitles: false });
  const text = readFileSync(xml, 'utf8');
  assert.match(text, /<xmeml\b/);
  assert.match(text, /<timebase>24<\/timebase>\s*<ntsc>FALSE<\/ntsc>/);
  const sizes = [...text.matchAll(/<width>(\d+)<\/width>\s*<height>(\d+)<\/height>/g)];
  assert.deepEqual(sizes.map(([, w, h]) => [Number(w), Number(h)]), [[width, height], [width, height]],
    'Unexpected XML sequence or source dimensions');
  assert.equal(Number(text.match(/<duration>(\d+)<\/duration>/)?.[1]), spans[1][1]);
  const items = [...text.matchAll(/<clipitem\b[^>]*>([\s\S]*?)<\/clipitem>/g)];
  const links = items.map(([, item]) => ['start', 'end', 'in', 'out'].map(key => Number(new RegExp('<' + key + '>(\\d+)</' + key + '>').exec(item)?.[1])));
  assert.deepEqual(links, spans, 'Unexpected XML edit points');
  const fileId = items[0][1].match(/<file id="([^"]+)"/)?.[1];
  assert.ok(fileId && items[1][1].includes('<file id="' + fileId + '"'), 'Both XML clips should link the imported shot');
  const media = text.match(/<pathurl>([^<]+)<\/pathurl>/)?.[1];
  assert.ok(media, 'Missing XML media link');
  assert.equal(realpathSync.native(fileURLToPath(media.replaceAll('&amp;', '&'))), realpathSync.native(join(root, src)));

  const video = await deliver(reopened, folder, { kind: 'video', codec: 'h264', quality: 'high', shortEdge: height, fps, hardware: false, audio: false });
  const { frames, metadata } = inspect(video, [width, height]);
  const expected = spans.flatMap(([, , from, to]) => Array.from({ length: to - from }, (_, i) => from + i));
  assert.equal(frames.length, expected.length, label + ' frame count');
  const errors = frames.map((frame, i) => mae(frame, source.frames[expected[i]]));
  // Compare adjacent source frames too, including the frames just outside a trimmed range.
  const mismatches = [], ties = [];
  for (const [i, rgb] of frames.entries()) {
    const nearby = [-2, -1, 1, 2].map(d => source.frames[expected[i] + d]).filter(Boolean);
    const best = Math.min(...nearby.map(other => mae(rgb, other)));
    if (best < errors[i]) mismatches.push(i);
    if (best === errors[i]) ties.push(i);
  }
  const jumps = frames.map((rgb, i) => i ? mae(rgb, frames[i - 1]) : 0);
  const metrics = {
    count: frames.length, cut: spans[0][1], peak: jumps.indexOf(Math.max(...jumps)),
    aligned: frames.length - mismatches.length, mismatches, ties,
    worstMAE: Math.max(...errors), meanMAE: errors.reduce((a, b) => a + b, 0) / errors.length,
  };
  report.runs.push({ label, clips, xml, links, media, video, metadata, expected, errors, jumps, metrics });
  console.log(label, metrics);
  assert.ok(metrics.worstMAE < 10, 'Expected less than 10 levels of mean RGB error in each frame');
  assert.deepEqual(mismatches, [], 'An output frame matches a different input frame more closely');
  assert.ok(jumps[metrics.cut] > 2 * Math.max(errors[metrics.cut - 1], errors[metrics.cut]), 'Cut not distinguishable from compression noise');
}

try {
  const project = await openProject(root);
  // bringIn allocates a fresh name even if the caller staged the original directly inside assets.
  const [src] = await bringIn(root, 'assets', [sourcePath], 'copy');
  assert.equal(hash(join(root, src)), report.sha256);
  const edit = async ops => editProjectFilm(root, (await readProjectFilm(root)).rev, ops);
  await edit([{ op: 'stage', w: width, h: height }, { op: 'insert', clip: { id: 'camera-a', src, time: [0, count / fps] } }]);
  await edit([{ op: 'split', clip: 'camera-a', at: cut / fps, time: [0, cut / fps], restTime: [cut / fps, count / fps], restId: 'camera-b' }]);
  await verify(project, src, 'AB', [[0, cut, 0, cut], [cut, count, cut, count]]);
  const lengthB = count - cut - 2 * trim;
  await edit([
    { op: 'set', clip: 'camera-a', field: 'time', value: [trim / fps, (cut - trim) / fps] },
    { op: 'set', clip: 'camera-b', field: 'time', value: [(cut + trim) / fps, (count - trim) / fps] },
    { op: 'move', clip: 'camera-a', at: lengthB / fps },
    { op: 'move', clip: 'camera-b', at: 0 },
  ]);
  await verify(project, src, 'BA', [[0, lengthB, cut + trim, count - trim], [lengthB, count - 4 * trim, trim, cut - trim]]);
  assert.equal(hash(sourcePath), report.sha256);
  assert.equal(hash(join(root, src)), report.sha256);
  report.passed = true;
} catch (error) {
  report.error = error.message;
  throw error;
} finally {
  await service.stopAll();
  writeFileSync(join(root, 'report.json'), JSON.stringify(report, null, 2) + '\n', { flag: 'wx' });
}
