// node scripts/fixtures/check-blender-edit.mjs <project>/assets/shot.mp4 [<project>/assets/title.webm]
// The two-camera render from blender-shot.py, with ffmpeg and ffprobe on PATH.
// Each run keeps the two editable projects, XMLs, movies and report in its own directory.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

assert.ok([3, 4].includes(process.argv.length), 'Usage: node scripts/fixtures/check-blender-edit.mjs <shot.mp4> [title.webm]');
const input = resolve(process.argv[2]);
assert.ok(statSync(input).isFile(), 'Expected a rendered movie');
const parent = dirname(input);
const work = mkdtempSync(join(basename(parent) === 'assets' ? dirname(parent) : parent, '.blender-edit-'));
console.log('Blender edit check', work);
// Set these before importing Studio. Its recent projects, preferences, caches and exports stay here.
for (const key of ['HOME', 'SHARED_HOME', 'LIBRARY', 'SAVED', 'EXPORTS', 'TRASH_DIR', 'LIBRARY_CACHE', 'SKILLS', 'OFFICIAL_SKILLS']) {
  process.env['OPENFILM_' + key] = join(work, key.toLowerCase());
}
delete process.env.OPENFILM_APP_LOGS;
for (const key of ['TMP', 'TEMP', 'TMPDIR']) process.env[key] = join(work, 'tmp');
mkdirSync(process.env.TMP);
const { createProject, openProject } = await import('../../packages/openfilm/studio/server/projects.mjs');
const { bringIn } = await import('../../packages/openfilm/studio/server/files.mjs');
const { editProjectFilm, readProjectFilm } = await import('../../plugins/film/server/film.mjs');
const { createExports } = await import('../../plugins/film/server/exports.mjs');

const fps = 30;
const bytes = 640 * 360 * 3;
const hash = (file) => createHash('sha256').update(readFileSync(file)).digest('hex');
const run = (cmd, args) => execFileSync(cmd, ['-v', 'error', ...args], { windowsHide: true, timeout: 60_000, maxBuffer: 64 * 1024 * 1024 });
function inspect(file, count) {
  const entries = 'stream=codec_name,width,height,avg_frame_rate,duration,color_range,color_space,color_transfer,color_primaries:frame=best_effort_timestamp_time';
  const { streams: [stream], frames } = JSON.parse(run('ffprobe', ['-select_streams', 'v:0', '-show_entries', entries, '-of', 'json', file]));
  assert.deepEqual([stream.width, stream.height, stream.avg_frame_rate, frames.length], [640, 360, '30/1', count], file);
  assert.ok(Math.abs(Number(stream.duration) - count / fps) < 0.001, file + ' duration');
  frames.forEach((frame, i) => assert.ok(Math.abs(Number(frame.best_effort_timestamp_time) - i / fps) < 0.0001, 'Unexpected timestamp at frame ' + i));
  const raw = run('ffmpeg', ['-nostdin', '-i', file, '-map', '0:v:0', '-fps_mode', 'passthrough', '-pix_fmt', 'rgb24', '-f', 'rawvideo', 'pipe:1']);
  assert.equal(raw.length, bytes * count);
  return { metadata: { ...stream, frames: count }, frames: frames.map((_, i) => raw.subarray(i * bytes, (i + 1) * bytes)) };
}

// Mean absolute error across all RGB samples of one frame, in 8-bit levels.
function mae(a, b) {
  let sum = 0;
  for (let i = 0; i < bytes; i++) sum += Math.abs(a[i] - b[i]);
  return sum / bytes;
}

const source = inspect(input, 60);
const report = { input, sha256: hash(input), metadata: source.metadata, runs: [], passed: false };
const service = createExports({});
async function deliver(project, ask) {
  const { id } = service.start(project, ask);
  for (const end = Date.now() + 180_000; Date.now() < end; await delay(100)) {
    const job = service.list(project.id).find((j) => j.id === id);
    if (['done', 'failed', 'cancelled'].includes(job.status)) {
      assert.equal(job.status, 'done', job.error || 'Export failed');
      return job.out;
    }
  }
  throw new Error('Export timed out');
}

async function verify(label, reorder) {
  const project = await createProject(label);
  const root = project.path;
  const [src] = await bringIn(root, 'assets', [input], 'copy');
  assert.equal(hash(join(root, src)), report.sha256);
  const edit = async (ops) => editProjectFilm(root, (await readProjectFilm(root)).rev, ops);
  await edit([{ op: 'stage', w: 640, h: 360 }, { op: 'insert', clip: { id: 'camera-a', src, time: [0, 2] } }]);
  await edit([{ op: 'split', clip: 'camera-a', at: 1, time: [0, 1], restTime: [1, 2], restId: 'camera-b' }]);
  if (reorder) await edit([
    { op: 'set', clip: 'camera-a', field: 'time', value: [0.1, 0.9] },
    { op: 'set', clip: 'camera-b', field: 'time', value: [1.1, 1.9] },
    { op: 'move', clip: 'camera-a', at: 0.8 },
    { op: 'move', clip: 'camera-b', at: 0 },
  ]);
  const reopened = await openProject(root, { create: false });
  assert.equal(reopened.id, project.id);
  const { value } = await readProjectFilm(root);
  assert.deepEqual(value.stage, { w: 640, h: 360 });
  assert.equal(value.tracks.length, 1);
  const clips = value.tracks[0].clips.map((c) => [c.id, c.src, c.at ?? 0, ...c.time]);
  assert.deepEqual(clips, reorder ? [['camera-b', src, 0, 1.1, 1.9], ['camera-a', src, 0.8, 0.1, 0.9]] : [['camera-a', src, 0, 0, 1], ['camera-b', src, 1, 1, 2]]);

  // Zero-based exclusive ends. Check both timeline and source ranges in the actual exported XML.
  const spans = reorder ? [[0, 24, 33, 57], [24, 48, 3, 27]] : [[0, 30, 0, 30], [30, 60, 30, 60]];
  const [cut, count] = spans.map((span) => span[1]);
  const xml = await deliver(reopened, { kind: 'nle', format: 'xml', fps, media: 'link', audio: 'clips', subtitles: false });
  const items = [...readFileSync(xml, 'utf8').matchAll(/<clipitem\b[^>]*>([\s\S]*?)<\/clipitem>/g)];
  const links = items.map(([, item]) => ['start', 'end', 'in', 'out'].map((key) => Number(new RegExp('<' + key + '>(\\d+)</' + key + '>').exec(item)?.[1])));
  assert.deepEqual(links, spans);
  const video = await deliver(reopened, { kind: 'video', codec: 'h264', quality: 'high', shortEdge: 360, fps, hardware: false, audio: false });
  const output = inspect(video, count);
  assert.equal(output.metadata.codec_name, 'h264');
  const expected = spans.flatMap(([, , from, to]) => source.frames.slice(from, to));
  const errors = output.frames.map((frame, i) => mae(frame, expected[i]));
  const jumps = output.frames.map((frame, i) => i ? mae(frame, output.frames[i - 1]) : 0);
  const peak = jumps.indexOf(Math.max(...jumps));
  const aligned = errors.filter((error, i) => [-2, -1, 1, 2].every((k) => !expected[i + k] || error <= mae(output.frames[i], expected[i + k]))).length;
  const metrics = { count, cut, peak, aligned, worstMAE: Math.max(...errors), meanMAE: errors.reduce((a, b) => a + b, 0) / count };
  report.runs.push({ label, root, clips, xml, links, video, metadata: output.metadata, metrics, errors, jumps });
  console.log(label, metrics);
  assert.ok(metrics.worstMAE < 10, 'Each frame should match the intended source within 10 RGB levels on average');
  assert.equal(peak, cut, 'The largest visible change should be at the camera cut');
  assert.ok(jumps[cut] > 2 * Math.max(errors[cut - 1], errors[cut]), 'The cut should exceed compression noise');
  assert.equal(aligned, count, 'A frame matched a neighboring source frame better than its intended one');
}

async function verifyTitle(title) {
  const { path: root } = await createProject('Transparent title');
  const [shot, text] = await bringIn(root, 'assets', [input, title], 'copy');
  assert.equal(hash(join(root, text)), hash(title));
  await editProjectFilm(root, (await readProjectFilm(root)).rev, [
    { op: 'stage', w: 640, h: 360 },
    { op: 'insert', clip: { id: 'product', src: shot, time: [0, 1] } },
    { op: 'insert', track: { insert: 0 }, clip: { id: 'title', src: text } },
  ]);
  const reopened = await openProject(root, { create: false });
  const video = await deliver(reopened, { kind: 'video', codec: 'h264', quality: 'high', shortEdge: 360, fps, hardware: false, audio: false });
  const { frames } = inspect(video, fps);
  // Decode VP9 with libvpx. The default decoder can silently drop the alpha plane.
  const rgba = run('ffmpeg', ['-nostdin', '-c:v', 'libvpx-vp9', '-i', title, '-fps_mode', 'passthrough', '-pix_fmt', 'rgba', '-f', 'rawvideo', 'pipe:1']);
  const pixels = 640 * 360;
  assert.equal(rgba.length, 8 * pixels * 4);
  const errors = frames.map((frame, i) => {
    const base = source.frames[i];
    if (i >= 8) return { background: mae(frame, base) };
    let background = 0, ink = 0, visible = 0, clear = 0;
    for (let p = 0; p < pixels; p++) {
      const pos = (i * pixels + p) * 4, a = rgba[pos + 3];
      for (let k = 0; k < 3; k++) {
        const at = p * 3 + k;
        if (a > 247) { ink += Math.abs(frame[at] - rgba[pos + k]); visible++; }
        if (a < 8) { background += Math.abs(frame[at] - base[at]); clear++; }
      }
    }
    assert.ok(visible > 3000 && clear > pixels);
    return { background: background / clear, ink: ink / visible };
  });
  report.title = { root, video, errors };
  assert.ok(errors.every((e) => e.background < 10 && (e.ink ?? 0) < 20), 'Title or background lost during compositing');
  console.log('PASS: 8 frames with the transparent title and 22 with the background alone');
}

try {
  await verify('AB', false);
  await verify('BA trimmed', true);
  if (process.argv[3]) await verifyTitle(resolve(process.argv[3]));
  assert.equal(hash(input), report.sha256);
  report.passed = true;
} catch (error) {
  report.error = error.message;
  throw error;
} finally {
  await service.stopAll();
  writeFileSync(join(work, 'report.json'), JSON.stringify(report, null, 2) + '\n');
}
