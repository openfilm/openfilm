import { test } from 'node:test';
import assert from 'node:assert/strict';
import child, { execFileSync } from 'node:child_process';
import { syncBuiltinESMExports } from 'node:module';
import { EventEmitter } from 'node:events';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PassThrough } from 'node:stream';
import { probeSource } from './nle.mjs';
import { createExports } from './exports.mjs';
import { filmHtml } from '../lib/film-doc.mjs';

const ANOMALY = '[0x7FFBEA50E6A4] ANOMALY: use of REX.w is meaningless (default operand size is 64)';
const hasFfmpeg = (() => { try { execFileSync('ffprobe', ['-version'], { stdio: 'ignore' }); return true; } catch { return false; } })();
const SIMPLE_JSON = JSON.stringify({
  format: { duration: '2.5', format_name: 'mov,mp4' },
  streams: [{ codec_type: 'video', codec_name: 'h264', width: 1920, height: 1080, avg_frame_rate: '30/1', pix_fmt: 'yuv420p' },
    { codec_type: 'audio', codec_name: 'aac', channels: 2, sample_rate: '48000' }],
}, null, 2) + '\n';

function mockFfprobeSpawn(t, handler) {
  const orig = child.spawn;
  t.mock.method(child, 'spawn', (cmd, args, options) => {
    if (cmd !== 'ffprobe') return orig(cmd, args, options);
    const plan = handler(cmd, args);
    if (!plan) return orig(cmd, args, options);
    const proc = Object.assign(new EventEmitter(), { stdout: new PassThrough(), stderr: new PassThrough(), kill: () => true });
    setImmediate(() => {
      if (plan.spawnError) {
        proc.emit('error', Object.assign(new Error(plan.spawnError.message), { code: plan.spawnError.code }));
        proc.emit('close', -2); // Node can emit close after error; first reason (spawn) must stick
        return;
      }
      if (plan.stdout) proc.stdout.write(plan.stdout);
      if (plan.stderr) proc.stderr.write(plan.stderr);
      proc.stdout.end(); proc.stderr.end();
      proc.emit('close', plan.code ?? 0);
    });
    return proc;
  });
  syncBuiltinESMExports();
  t.after(() => { t.mock.restoreAll(); syncBuiltinESMExports(); });
}

test('probeSource: standard JSON unchanged, ANOMALY tail gives the exact same SourceFacts', async (t) => {
  let noisy = false;
  mockFfprobeSpawn(t, () => ({ stdout: noisy ? SIMPLE_JSON + ANOMALY + '\n' : SIMPLE_JSON }));
  const clean = await probeSource('/virtual/clip.mp4');
  assert.deepEqual([clean.hasVideo, clean.hasAudio, clean.w, clean.h, clean.fps, clean.duration], [true, true, 1920, 1080, 30, 2.5]);
  assert.equal(clean.hasOwnProperty('probeError'), false);
  noisy = true;
  assert.deepEqual(await probeSource('/virtual/clip.mp4'), clean);
});

test('only ordinary VP9 can use an 8-bit draft copy, including when WebM alpha is a tag', async (t) => {
  const color = { color_range: 'tv', color_primaries: 'bt709', color_space: 'bt709', color_transfer: 'bt709' };
  const video = { codec_type: 'video', codec_name: 'vp9', width: 2560, height: 1440, pix_fmt: 'yuv420p', ...color };
  let change = {};
  mockFfprobeSpawn(t, () => ({ stdout: JSON.stringify({ streams: [{ ...video, ...change }] }) }));
  for (const display of [false, true]) {
    change = {};
    assert.deepEqual((await probeSource('/p/clip.webm', display)).draftH264, color);
    for (change of [{ tags: { ALPHA_MODE: '1' } }, { pix_fmt: 'yuva420p' }, { pix_fmt: 'yuv420p10le' },
      { color_transfer: 'smpte2084' }, { color_transfer: 'arib-std-b67' }, { width: 2559 }, { height: 1439 }, { codec_name: 'vp8' }]) {
      assert.equal((await probeSource('/p/clip.webm', display)).draftH264, undefined, JSON.stringify(change));
    }
  }
});

test('probeSource: parse, exit and spawn failures return distinguishable probeError kinds with bounded tails', async (t) => {
  let plan;
  mockFfprobeSpawn(t, () => plan);
  plan = { stdout: '{\n  "streams": [\n    {"codec_type": "vid', stderr: 'parse-stderr\n', code: 0 };
  const p = await probeSource('/v.mp4');
  assert.equal(p.hasAudio, undefined);
  assert.equal(p.probeError?.kind, 'parse');
  assert.ok(p.probeError.detail && p.probeError.detail.length <= 200 && p.probeError.stderr.includes('parse-stderr') && p.probeError.stdoutTail.includes('codec_type'));

  plan = { stdout: '{"streams":', stderr: 'DriveOffline-stderr', code: 1 };
  const e = await probeSource('/v.mp4');
  assert.equal(e.probeError?.kind, 'exit');
  assert.ok(e.probeError.stderr.includes('DriveOffline-stderr'));

  plan = { spawnError: { message: 'spawn ffprobe ENOENT', code: 'ENOENT' } };
  const s = await probeSource('/v.mp4');
  assert.equal(s.probeError?.kind, 'spawn');
  assert.ok(s.probeError.detail.includes('ENOENT'));

  assert.deepEqual(await probeSource('/v.mp4', false, AbortSignal.abort()), {});
});

test('probeSource: real ffprobe parses a real clip', { skip: !hasFfmpeg, timeout: 60_000 }, async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'of-probe-real-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const mp4 = join(dir, 'clip.mp4');
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=c=green:s=320x180:r=25:d=1', '-f', 'lavfi', '-i', 'sine=frequency=220:duration=1', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', mp4]);
  const found = await probeSource(mp4);
  assert.deepEqual([found.hasVideo, found.hasAudio, found.w, found.h], [true, true, 320, 180]);
});

async function waitEnded(queue, projectId, jobId) {
  for (let i = 0; i < 600; i++) {
    const found = queue.list(projectId).find((item) => item.id === jobId);
    if (found && ['done', 'failed', 'cancelled'].includes(found.status)) return found;
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error('export did not finish in time');
}

async function readLogsEventually(home, predicate) {
  const expFile = join(home, 'logs', 'exports.log'), probFile = join(home, 'logs', 'problems.jsonl');
  for (let i = 0; i < 60; i++) {
    if (existsSync(expFile) && existsSync(probFile)) {
      const exp = readFileSync(expFile, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l));
      const prob = readFileSync(probFile, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l));
      if (predicate(exp, prob)) return { exp, prob };
    }
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error('exports.log and problems.jsonl missing failure details');
}

function fixture(t) {
  const scratch = mkdtempSync(join(tmpdir(), 'of-nle-probe-e2e-'));
  const saved = new Map(['OPENFILM_HOME', 'OPENFILM_SHARED_HOME', 'OPENFILM_EXPORTS'].map((k) => [k, process.env[k]]));
  const home = join(scratch, 'home');
  process.env.OPENFILM_HOME = home;
  process.env.OPENFILM_SHARED_HOME = join(scratch, 'shared');
  process.env.OPENFILM_EXPORTS = join(scratch, 'exports');
  t.after(() => {
    for (const [k, v] of saved) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
    rmSync(scratch, { recursive: true, force: true });
  });
  const root = join(scratch, 'Project'), mp4 = join(root, 'assets/12月21日.mp4');
  mkdirSync(join(root, 'assets'), { recursive: true });
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=c=blue:s=160x90:r=24:d=1', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=1', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', mp4]);
  writeFileSync(join(root, 'film.html'), filmHtml({ stage: { w: 160, h: 90 }, tracks: [{ clips: [{ id: '12月21日', src: 'assets/12月21日.mp4', time: [0, 1] }] }] }));
  const queue = createExports({ drafts: () => null, captions: async () => ({ cues: [], style: null }) });
  t.after(() => queue.stopAll());
  const run = async () => {
    const project = { id: 'p-' + scratch.slice(-6), name: 'Draft test', path: root };
    const job = queue.start(project, { kind: 'nle', format: 'jianying', fps: 24, audio: 'clips', media: 'link' });
    return waitEnded(queue, project.id, job.id);
  };
  return { home, run };
}

test('NLE export precheck with real ffprobe + trailing ANOMALY line: export succeeds instead of unreadable', { skip: !hasFfmpeg, timeout: 120_000 }, async (t) => {
  const env = fixture(t);
  mockFfprobeSpawn(t, (cmd, args) => ({ stdout: execFileSync('ffprobe', args, { encoding: 'utf8' }) + ANOMALY + '\n', code: 0 }));
  const done = await env.run();
  assert.equal(done.status, 'done', done.error);
  assert.equal(done.unavailableMedia, undefined);
});

test('NLE export on truncated JSON: probeParse (not unreadable), bounded stderr/stdoutTail in exports.log and problems.jsonl', { skip: !hasFfmpeg, timeout: 60_000 }, async (t) => {
  const env = fixture(t);
  mockFfprobeSpawn(t, () => ({ stdout: '{\n  "streams": [\n    {"codec_type": "TRUNCATED_TAIL_MARKER contact@example.test', stderr: 'STDERR_PARSE_MARKER token=local-test-value\n', code: 0 }));
  const failed = await env.run();
  assert.equal(failed.status, 'failed');
  assert.equal(failed.unavailableMedia?.reason, 'probeParse');
  assert.match(failed.error, /parse/i);
  assert.ok(failed.error.includes('TRUNCATED_TAIL_MARKER'), failed.error);

  const { exp, prob } = await readLogsEventually(env.home, (e, p) => e.some((l) => l.probeFailure) && p.some((x) => x.area === 'export' && x.stdoutTail));
  const pe = exp.find((l) => l.probeFailure).probeFailure, pp = prob.find((x) => x.area === 'export' && x.stdoutTail);
  assert.equal(pe.kind, 'parse');
  assert.match(pe.stdoutTail, /\(email\)/);
  assert.match(pe.stderr, /token=\(hidden\)/);
  assert.doesNotMatch(JSON.stringify({ exp, prob }), /contact@example\.test|local-test-value/);
  assert.doesNotMatch(JSON.stringify(failed), /contact@example\.test|local-test-value/);
  assert.deepEqual(Object.keys(pe).sort(), ['kind', 'stderr', 'stdoutTail']);
  assert.ok(pe.stdoutTail.includes('TRUNCATED_TAIL_MARKER') && pe.stderr.includes('STDERR_PARSE_MARKER'), JSON.stringify(pe));
  assert.ok(pe.stderr.length <= 1000 && pe.stdoutTail.length <= 1000);
  assert.ok(pp.stderr.includes('STDERR_PARSE_MARKER') && pp.stdoutTail.includes('TRUNCATED_TAIL_MARKER'));
});

test('NLE export on non-zero exit: keeps unreadable reason/prompt and records stderr in logs', { skip: !hasFfmpeg, timeout: 60_000 }, async (t) => {
  const env = fixture(t);
  mockFfprobeSpawn(t, () => ({ stdout: '', stderr: 'EACCES_STDERR_MARKER: denied\n', code: 1 }));
  const failed = await env.run();
  assert.deepEqual(failed.unavailableMedia, { clip: '12月21日', source: 'assets/12月21日.mp4', reason: 'unreadable' });
  assert.equal(failed.error, 'Cannot export clip "12月21日" (assets/12月21日.mp4): the media could not be read. Check the file, its permissions and its format.');
  const { exp, prob } = await readLogsEventually(env.home, (e, p) => e.some((l) => l.probeFailure?.stderr) && p.some((x) => x.stderr));
  assert.ok(exp.find((l) => l.probeFailure?.stderr).probeFailure.stderr.includes('EACCES_STDERR_MARKER'));
  assert.ok(prob.find((x) => x.stderr).stderr.includes('EACCES_STDERR_MARKER'));
});

test('NLE export on spawn failure: probeStart, distinguishable from parse and unreadable', { skip: !hasFfmpeg, timeout: 60_000 }, async (t) => {
  const env = fixture(t);
  mockFfprobeSpawn(t, () => ({ spawnError: { message: 'spawn ffprobe ENOENT', code: 'ENOENT' } }));
  const failed = await env.run();
  assert.equal(failed.status, 'failed');
  assert.equal(failed.unavailableMedia?.reason, 'probeStart');
  assert.ok(failed.error.includes('ENOENT'));
  assert.deepEqual(Object.keys(failed.unavailableMedia).sort(), ['clip', 'probeDetail', 'reason', 'source']);
});
