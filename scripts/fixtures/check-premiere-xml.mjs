// node scripts/fixtures/check-premiere-xml.mjs <Sync.mp4> <new project folder>
// Three moving 24-frame shots, with 200 ms test tones at 0.2, 1.2 and 2.2 s.
// Exercise the desktop MCP host and CLI, then rebuild the read-back XML in OpenFilm. No Adobe app runs.
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { existsSync, mkdtempSync, realpathSync, statSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { isDeepStrictEqual, promisify } from 'node:util';
import { createConnectors } from '../../apps/desktop/src/connectors.mjs';
import { hash, run, studio } from '../check-cut-bridge.mjs';
import { compare, mae, picture, sound } from './cut-media.mjs';

assert.ok(process.argv.length === 4 && process.argv[3], 'Usage: node scripts/fixtures/check-premiere-xml.mjs <Sync.mp4> <new folder>');
const source = realpathSync.native(process.argv[2]), root = resolve(process.argv[3]);
assert.ok(statSync(source).isFile() && /\.mp4$/i.test(source));
const repo = resolve(import.meta.dirname, '../..'), id = 'premiere-pro', fps = 24;
process.env.OPENFILM_PLUGINS = join(repo, 'plugins');
const report = { source, sha256: hash(source), root, approvals: [], passed: false };
const spans = [[0, 18, 51, 69], [18, 36, 3, 21], [36, 54, 27, 45]];

function inspect(file, order, length) {
  const { images, info } = picture(file);
  const video = info.streams.find(s => s.codec_type === 'video');
  assert.deepEqual([video.width, video.height, video.codec_name, info.fps, info.count, info.cuts],
    [1920, 1080, 'h264', fps, 3 * length, [length, 2 * length]]);
  const markers = [...order].map((shot, i) => ({
    id: shot, hz: { A: 440, B: 660, C: 880 }[shot], time: (i * length - (fps - length) / 2) / fps + 0.2,
  }));
  const audio = sound(file, markers, 10);
  assert.deepEqual([audio.stream.codec_name, audio.stream.channels, audio.stream.sample_rate], ['aac', 2, '48000']);
  assert.ok(Math.abs(Number(audio.stream.duration) - info.count / fps) <= 1024 / 48000);
  audio.maxErrorMs = Number(Math.max(...audio.channels.flatMap(c => c.pulses.map(p => p.errorMs))).toFixed(6));
  return { images, info: { ...info, audio } };
}

async function exchange(folder) {
  const home = mkdtempSync(join(root, '.openfilm', 'premiere-'));
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) =>
    /^(PATH|PATHEXT|SYSTEMROOT|COMSPEC|WINDIR|NUMBER_OF_PROCESSORS|OS|SYSTEMDRIVE)$/i.test(key)));
  Object.assign(env, { HOME: home, USERPROFILE: home, LOCALAPPDATA: home, OPENFILM_HOME: home, TMP: home, TEMP: home });
  const { listConnectors } = await import('../../packages/openfilm/src/connector-list.mjs');
  const def = listConnectors({ home, mine: home }).find(d => d.id === id);
  assert.equal(realpathSync(def.local.folder), realpathSync(join(repo, 'plugins', id)));
  let approval, session;
  const host = createConnectors({
    dataDir: home, defs: () => [def], env: () => env, idleMs: 1500,
    seal: s => Buffer.from(s), unseal: b => b.toString(), openExternal: () => assert.fail('Unexpected browser launch'),
    confirmLocal: async q => q.id === id && !q.setup && !q.installs,
    confirm: async q => {
      if (q.id !== id || q.tool !== 'export_timeline' || !approval || !isDeepStrictEqual(approval.input, q.input)) return 'no';
      const { answer } = approval;
      approval = null;
      report.approvals.push(answer);
      return answer;
    },
  });
  const exec = promisify(execFile), cli = join(repo, 'packages/openfilm/bin/openfilm.mjs');
  async function call(tool, input, expectedError, answer = 'once') {
    if (tool === 'export_timeline') approval = { input, answer };
    const result = await exec(process.execPath, [cli, id, tool, '--json', JSON.stringify(input)],
      { env: session, cwd: home, timeout: 30000, windowsHide: true }).catch(error => {
      if (!expectedError || error.code !== 1) throw error;
      assert.match(error.stdout + error.stderr, expectedError);
      return null;
    });
    assert.ok(!approval, 'Missing approval for ' + tool);
    assert.equal(result === null, !!expectedError, 'Unexpected outcome for ' + tool);
    if (result) return JSON.parse(result.stdout);
  }
  try {
    const connected = await host.connect(id);
    assert.ok(connected.ok, connected.error);
    const doors = await host.forSession([{ name: id, plugin: id, type: 'stdio' }]);
    assert.equal(doors.length, 1);
    session = { ...env, OPENFILM_CONNECTORS: JSON.stringify(doors) };
    const state = async () => (await host.states())[0];
    report.tools = (await state()).tools.map(({ name, readOnly }) => ({ name, readOnly }));
    assert.equal(report.tools.find(t => t.name === 'export_timeline')?.readOnly, false);
    // Installation detection is independent of XML interchange. Never count a
    // successful offline round trip as a native editor or licensing test.
    report.nativeRun = false;
    report.editor = await call('editor_status', {});
    assert.equal(report.editor.connector, id);
    assert.equal(report.editor.licenseChecked, false);
    if (report.editor.mode === 'untrusted_executable') {
      assert.equal(report.editor.trusted, false);
      assert.equal(report.editor.batch, null);
    }
    const before = join(folder, 'ABC.xml'), file = join(folder, '镜头 CAB & 24.xml');
    const clip = (start, end) => ({ source, in: start, out: end });
    const cut = { file, clips: spans.map(([, , start, end]) => clip(start, end)) };
    await call('export_timeline', cut, /did not allow/i, 'no');
    assert.ok(!existsSync(file));
    report.abc = await call('export_timeline', { file: before, clips: [clip(0, 24), clip(24, 48), clip(48, 72)] });
    await call('export_timeline', { file, clips: [clip(0, 73)] }, /exceeds/i);
    assert.ok(!existsSync(file));
    report.cab = await call('export_timeline', cut);
    const digest = hash(file);
    await call('export_timeline', { file, clips: [clip(0, 72)] }, /EEXIST|exists/i);
    assert.equal(hash(file), digest);
    report.snapshot = await call('inspect_project', { file });
    report.media = await call('check_media', { file });
    assert.equal(report.media.available, 1);
    report.comparison = await call('compare_edits', { before, after: file });
    const [change] = report.comparison.sequences;
    assert.deepEqual([change.beforeDuration, change.afterDuration], [72, 54]);
    assert.deepEqual(change.tracks.map(t => t.id), ['V1', 'A1', 'A2']);
    for (const track of change.tracks) assert.deepEqual([track.removed, track.added], [[24, 48, 72], [18, 36, 54]]);
    await delay(2300);
    assert.equal((await state()).running, false);
    assert.deepEqual(await call('inspect_project', { file }), report.snapshot);
    assert.equal(hash(file), digest);
    report.restarted = true;
  } finally {
    await host.close();
  }
}

const app = await studio(root);
try {
  const original = inspect(source, 'ABC', 24);
  report.input = original.info;
  await exchange(app.folder);
  const { media, sequences: [seq] } = report.snapshot;
  assert.deepEqual(media.map(m => m.path), [source]);
  const { streams } = JSON.parse(run('ffprobe', ['-show_entries', 'stream_tags=timecode', '-of', 'json', source]));
  const tc = streams.find(s => s.tags?.timecode)?.tags.timecode;
  if (tc) assert.equal(media[0].timecode.string, tc);
  assert.deepEqual([seq.width, seq.height, seq.rate.fps, seq.durationFrames], [1920, 1080, fps, 54]);
  assert.deepEqual(seq.tracks.map(t => t.id), ['V1', 'A1', 'A2']);
  for (const track of seq.tracks) {
    assert.ok(track.enabled && track.clips.every(c => c.enabled && c.fileId === media[0].id && c.sourceRate.fps === fps));
    assert.deepEqual(track.clips.map(c => [c.start, c.end, c.in, c.out]), spans);
  }
  // Rebuild from the MCP readback. The expected frame order below is independent of that readback.
  const [src] = await app.import([media[0].path]);
  await app.edit([{ op: 'stage', w: seq.width, h: seq.height }, ...seq.tracks[0].clips.map((c, i) => ({
    op: 'insert', ...(i > 0 && { track: 0 }), clip: { id: 'CAB'[i], src, at: c.start / fps, time: [c.in / fps, c.out / fps] },
  }))]);
  const film = await app.reopen();
  assert.equal(film.tracks.length, 1);
  assert.deepEqual(film.tracks[0].clips.map(c => [c.id, c.src, ...[c.at ?? 0, ...c.time].map(s => s * fps)]),
    spans.map(([at, , start, end], i) => ['CAB'[i], src, at, start, end]));
  const file = await app.deliver({ kind: 'video', codec: 'h264', quality: 'high', shortEdge: 1080, fps, hardware: false, audio: true });
  const output = inspect(file, 'CAB', 18);
  report.output = output.info;
  const expected = [51, 3, 27].flatMap(start => Array.from({ length: 18 }, (_, i) => start + i));
  report.video = compare(original.images, output.images, expected, 0);
  assert.deepEqual(report.video.mismatches, []);
  // Identical neighboring pictures could conceal a duplicate frame at a cut.
  for (const [i, frame] of output.images.entries()) for (const offset of [-2, -1, 1, 2]) {
    assert.ok(mae(frame, original.images[expected[i] + offset]) > report.video.errors[i], 'Ambiguous match at frame ' + i);
  }
  assert.equal(hash(source), report.sha256);
  assert.equal(hash(join(root, src)), report.sha256);
  report.passed = true;
  console.log('PASS: linked Premiere XML, 54/54 CAB frames and synchronized stereo audio.', file);
} catch (error) {
  report.error = error.message;
  throw error;
} finally {
  await app.close();
  writeFileSync(join(root, 'report.json'), JSON.stringify(report, null, 2) + '\n', { flag: 'wx' });
}
