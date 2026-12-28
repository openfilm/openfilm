// node scripts/fixtures/check-resolve-edit.mjs <input.mp4> <newFolder>
// Three different one-second shots at 24 fps. Requires ffmpeg and ffprobe on PATH.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import sax from '../../packages/openfilm/src/project-xml.mjs';

assert.ok(process.argv.length === 4 && /\.mp4$/i.test(process.argv[2]) && process.argv[3],
  'Usage: node scripts/fixtures/check-resolve-edit.mjs <input.mp4> <newFolder>');
const input = realpathSync.native(process.argv[2]), root = resolve(process.argv[3]);
assert.ok(statSync(input).isFile(), 'Expected a local MP4 file');
const fps = 24, width = 1920, height = 1080;
const comparison = { width: 640, height: 360 };
const hash = file => createHash('sha256').update(readFileSync(file)).digest('hex');
const run = (bin, args) => execFileSync(bin, ['-v', 'error', ...args], { windowsHide: true, timeout: 60_000, maxBuffer: 64 << 20 });

function inspect(file, expectedCount) {
  const fields = 'stream=codec_type,codec_name,width,height,avg_frame_rate,duration,color_range,color_space,color_transfer,color_primaries:frame=media_type,best_effort_timestamp_time';
  const { streams, frames } = JSON.parse(run('ffprobe', ['-show_entries', fields, '-of', 'json', file]));
  // Resolve may add a timecode data track to a silent video.
  const media = streams.filter(s => s.codec_type !== 'data');
  assert.deepEqual(media.map(s => s.codec_type), ['video'], 'Expected a single silent video stream');
  const [stream] = media;
  assert.deepEqual([stream.width, stream.height, stream.avg_frame_rate], [width, height, '24/1'], file);
  assert.ok(Math.abs(Number(stream.duration) - expectedCount / fps) < 0.0001, file + ' duration');
  const timestamps = frames.filter(f => f.media_type === 'video').map(f => Number(f.best_effort_timestamp_time));
  assert.equal(timestamps.length, expectedCount, file + ' frame count');
  timestamps.forEach((t, i) => assert.ok(Math.abs(t - i / fps) < 0.00001, file + ' timestamp at frame ' + i));
  const scale = `scale=${comparison.width}:${comparison.height}:flags=area`;
  const raw = run('ffmpeg', ['-nostdin', '-i', file, '-map', '0:v:0', '-vf', scale, '-fps_mode', 'passthrough', '-pix_fmt', 'rgb24', '-f', 'rawvideo', 'pipe:1']);
  const bytes = comparison.width * comparison.height * 3;
  assert.equal(raw.length, timestamps.length * bytes);
  return { metadata: { ...stream, timestamps }, frames: timestamps.map((_, i) => raw.subarray(i * bytes, (i + 1) * bytes)) };
}

function mae(a, b) {
  let total = 0;
  for (let i = 0; i < a.length; i++) total += Math.abs(a[i] - b[i]);
  return total / a.length;
}

// Verify the actual exported sequence, clip intervals and media, including repeated file references.
function checkXml(xml, spans, asset) {
  const parser = sax.parser(true, { strictEntities: true });
  const stack = [], clips = [], ids = [], sizes = [];
  let text = '', duration, timebase, media;
  parser.onopentag = ({ name, attributes }) => {
    if (!stack.length) assert.equal(name, 'xmeml');
    stack.push(name);
    if (name === 'clipitem') clips.push({});
    if (name === 'file') ids.push(attributes.id);
    if (name === 'samplecharacteristics' && stack.includes('video')) sizes.push({});
    text = '';
  };
  parser.ontext = value => { text += value; };
  parser.onclosetag = name => {
    stack.pop();
    const parent = stack.at(-1);
    if (parent === 'sequence' && name === 'duration') duration = Number(text);
    if (parent === 'rate' && name === 'timebase') {
      if (stack.at(-2) === 'sequence') timebase = Number(text);
      assert.equal(Number(text), fps);
    }
    if (parent === 'rate' && name === 'ntsc') assert.equal(text.trim(), 'FALSE');
    if (parent === 'clipitem' && ['start', 'end', 'in', 'out'].includes(name)) clips.at(-1)[name] = Number(text);
    if (parent === 'samplecharacteristics' && ['width', 'height'].includes(name)) sizes.at(-1)[name] = Number(text);
    if (name === 'pathurl') {
      media = text.trim();
      assert.equal(realpathSync.native(fileURLToPath(media)), realpathSync.native(asset));
    }
  };
  parser.write(readFileSync(xml, 'utf8')).close();
  assert.equal(timebase, fps);
  assert.equal(duration, spans.at(-1)[1]);
  assert.deepEqual(sizes, [{ width, height }, { width, height }]);
  assert.ok(media && ids[0], 'Missing source link');
  assert.deepEqual(ids, Array(3).fill(ids[0]));
  const links = clips.map(c => [c.start, c.end, c.in, c.out]);
  assert.deepEqual(links, spans, 'Unexpected XML source or timeline intervals');
  return { links, media };
}

const report = { input, sha256: hash(input), root, comparison, trim: 3, runs: [], passed: false };
const source = inspect(input, 72);
report.metadata = source.metadata;
// Reserve a brand-new directory exclusively before Studio can write any project data.
mkdirSync(dirname(root), { recursive: true });
mkdirSync(root);
mkdirSync(join(root, '.openfilm'));
const work = mkdtempSync(join(root, '.openfilm', 'resolve-check-'));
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

// Each row is [timeline in, timeline out, source in, source out]. Ends are exclusive.
const abc = [[0, 24, 0, 24], [24, 48, 24, 48], [48, 72, 48, 72]];
const cab = [[0, 18, 51, 69], [18, 36, 3, 21], [36, 54, 27, 45]];
async function verify(project, src, label, spans) {
  const reopened = await openProject(root, { create: false });
  assert.equal(reopened.id, project.id);
  const { value } = await readProjectFilm(root);
  assert.deepEqual(value.stage, { w: width, h: height });
  assert.equal(value.tracks.length, 1);
  const clips = value.tracks[0].clips.map(c => [c.id, c.src, ...[c.at ?? 0, ...c.time].map(s => s * fps)]);
  assert.deepEqual(clips, spans.map(([at, , from, to], i) => [label[i], src, at, from, to]));
  const folder = join(root, 'exports', label);
  mkdirSync(folder, { recursive: true });
  const xml = await deliver(reopened, folder, { kind: 'nle', format: 'xml', fps, media: 'link', audio: 'clips', subtitles: false });
  const { links, media } = checkXml(xml, spans, join(root, src));
  const video = await deliver(reopened, folder, { kind: 'video', codec: 'h264', quality: 'high', shortEdge: height, fps, hardware: false, audio: false });
  const { frames, metadata } = inspect(video, spans.at(-1)[1]);
  assert.equal(metadata.codec_name, 'h264');
  const expected = spans.flatMap(([, , from, to]) => Array.from({ length: to - from }, (_, i) => from + i));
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
  const cuts = spans.slice(1).map(s => s[0]);
  const metrics = {
    count: frames.length, cuts, aligned: frames.length - mismatches.length - ties.length, mismatches, ties,
    worstMAE: Math.max(...errors), meanMAE: errors.reduce((a, b) => a + b, 0) / errors.length,
  };
  report.runs.push({ label, clips, xml, links, media, video, metadata, expected, errors, jumps, metrics });
  console.log(label, metrics);
  assert.ok(metrics.worstMAE < 10, 'Average RGB error must be below 10 levels in each frame');
  assert.deepEqual(mismatches, [], 'Another source frame matches the output more closely');
  assert.deepEqual(ties, [], 'Adjacent frames are indistinguishable. Use moving shots for this check.');
  for (const cut of cuts) assert.ok(jumps[cut] > 2 * Math.max(errors[cut - 1], errors[cut]), 'Indistinct cut at ' + cut);
}

try {
  const project = await openProject(root);
  const [src] = await bringIn(root, 'assets', [input], 'copy');
  assert.equal(hash(join(root, src)), report.sha256);
  const edit = async ops => editProjectFilm(root, (await readProjectFilm(root)).rev, ops);
  await edit([{ op: 'stage', w: width, h: height }, { op: 'insert', clip: { id: 'A', src, time: [0, 3] } }]);
  await edit([
    { op: 'split', clip: 'A', at: 1, time: [0, 1], restTime: [1, 3], restId: 'B' },
    { op: 'split', clip: 'B', at: 2, time: [1, 2], restTime: [2, 3], restId: 'C' },
  ]);
  await verify(project, src, 'ABC', abc);
  await edit([
    ...['A', 'B', 'C'].map((clip, i) => ({ op: 'set', clip, field: 'time', value: [i + 3 / fps, i + 1 - 3 / fps] })),
    ...['C', 'A', 'B'].map((clip, i) => ({ op: 'move', clip, at: i * 18 / fps })),
  ]);
  await verify(project, src, 'CAB', cab);
  assert.equal(hash(input), report.sha256);
  assert.equal(hash(join(root, src)), report.sha256);
  report.passed = true;
} catch (error) {
  report.error = error.message;
  throw error;
} finally {
  await service.stopAll();
  writeFileSync(join(root, 'report.json'), JSON.stringify(report, null, 2) + '\n', { flag: 'wx' });
}
