import assert from 'node:assert/strict';
import { test } from 'node:test';
import childProcess, { execFileSync } from 'node:child_process';
import { syncBuiltinESMExports } from 'node:module';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { poster, probe } from './derived.mjs';

test('Mac camera posters share an in-flight decode, respect file replacement, and can retry', { skip: process.platform !== 'darwin' }, async (t) => {
  const folder = mkdtempSync(join(tmpdir(), 'studio-camera-poster-'));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  const rel = 'assets/song.mov';
  const colors = ['red', 'blue'].map((color) => {
    const out = join(folder, color + '.mov');
    execFileSync('ffmpeg', ['-nostdin', '-v', 'error', '-f', 'lavfi', '-i', 'color=c=' + color + ':s=320x180:d=2:r=2',
      '-c:v', 'libx265', '-x265-params', 'pools=1:log-level=error', '-tag:v', 'hvc1', out]);
    return readFileSync(out);
  });
  const size = Math.max(...colors.map((v) => v.length));
  function place(name, i) {
    const dir = join(folder, name);
    mkdirSync(join(dir, 'assets'), { recursive: true });
    const f = join(dir, rel);
    writeFileSync(f, Buffer.concat([colors[i], Buffer.alloc(size - colors[i].length)]));
    utimesSync(f, 1700000000, 1700000000);
    return dir;
  }
  const a = place('one', 0), b = place('two', 1), c = place('retry', 0);
  for (const dir of [a, b, c]) assert.equal((await probe(dir, rel)).codec, 'hevc');
  let count = 0, fail = false;
  const original = childProcess.execFile;
  t.after(() => { childProcess.execFile = original; syncBuiltinESMExports(); });
  childProcess.execFile = (tool, args, ...opts) => {
    if (tool === 'ffmpeg' && args.includes('scale=480:-2')) {
      count++;
      if (fail) return original(tool, ['-v', 'error', '-i', join(folder, 'missing.mov')], ...opts);
    }
    return original(tool, args, ...opts);
  };
  syncBuiltinESMExports();
  const [first, second, third, other] = await Promise.all([poster(a, rel), poster(a, rel), poster(a, rel), poster(b, rel)]);
  assert.equal(count, 2);
  assert.deepEqual(first, second);
  assert.deepEqual(second, third);
  assert.notEqual(first, second);
  assert.notDeepEqual(first, other);
  assert.deepEqual(await poster(a, rel), first);
  assert.equal(count, 2);
  place('one', 1);
  assert.deepEqual(await poster(a, rel), other);
  assert.equal(count, 3);
  fail = true;
  const errors = await Promise.allSettled([poster(c, rel), poster(c, rel)]);
  assert.ok(errors.every((v) => v.status === 'rejected'));
  assert.equal(count, 5);
  fail = false;
  assert.deepEqual(await poster(c, rel), first);
  assert.equal(count, 6);
});
