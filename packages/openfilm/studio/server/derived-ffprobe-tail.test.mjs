import { test } from 'node:test';
import assert from 'node:assert/strict';
import child, { execFileSync } from 'node:child_process';
import { syncBuiltinESMExports } from 'node:module';
import { existsSync, mkdirSync, mkdtempSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { probe, soundOf } from './derived.mjs';

const ANOMALY = '[0x7FFBEA50E6A4] ANOMALY: use of REX.w is meaningless (default operand size is 64)\n';
const hasFfmpeg = (() => { try { execFileSync('ffprobe', ['-version'], { stdio: 'ignore' }); return true; } catch { return false; } })();

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'of-derived-tail-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, 'assets'), { recursive: true });
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=c=red:s=160x90:r=24:d=1', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=1', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', join(root, 'assets/clip.mp4')]);
  return root;
}

function mockFfprobeStdout(t, map) {
  const orig = child.execFile;
  t.mock.method(child, 'execFile', (name, args, options, callback) => {
    let opts = options, cb = callback;
    if (typeof options === 'function') { cb = options; opts = {}; }
    if (name !== 'ffprobe') return orig(name, args, opts, cb);
    return orig(name, args, { ...opts, encoding: 'buffer' }, (error, stdout, stderr) => cb(error, error ? stdout : map(Buffer.from(stdout)), stderr));
  });
  syncBuiltinESMExports();
  t.after(() => { t.mock.restoreAll(); syncBuiltinESMExports(); });
}

test('probe() returns real media facts when ffprobe stdout ends with an ANOMALY line', { skip: !hasFfmpeg, timeout: 60_000 }, async (t) => {
  const root = fixture(t);
  mockFfprobeStdout(t, (out) => Buffer.concat([out, Buffer.from('\n' + ANOMALY)]));
  const facts = await probe(root, 'assets/clip.mp4');
  assert.equal(facts.audio, true);
  assert.deepEqual([facts.width, facts.height], [160, 90]);
  assert.ok(Math.abs((facts.duration ?? 0) - 1) < 0.1, 'duration: ' + facts.duration);
});

test('soundOf() stream-info ffprobe tolerates the ANOMALY tail line (audio preview path)', { skip: !hasFfmpeg, timeout: 60_000 }, async (t) => {
  const root = fixture(t);
  assert.equal((await probe(root, 'assets/clip.mp4')).audio, true); // cache a clean probe so soundOf's own stream ffprobe sees the tail
  mockFfprobeStdout(t, (out) => Buffer.concat([out, Buffer.from('\n' + ANOMALY)]));
  const out = await soundOf(root, 'assets/clip.mp4', 1, undefined, { copy: true });
  assert.ok(typeof out === 'string' && out.endsWith('.m4a') && existsSync(out) && statSync(out).size > 0, 'sound preview: ' + out);
});

test('probe() parse failure surfaces the extra stdout tail in its error message (for preview sound problems log)', { skip: !hasFfmpeg, timeout: 30_000 }, async (t) => {
  const root = fixture(t);
  mockFfprobeStdout(t, () => Buffer.from('{"streams": [\n  {"codec_type": "video",\n' + ANOMALY));
  await assert.rejects(probe(root, 'assets/clip.mp4'), (e) => {
    assert.match(String(e.message), /output tail/i);
    assert.ok(String(e.message).includes('ANOMALY') || String(e.message).includes('codec_type'), e.message);
    return true;
  });
});
