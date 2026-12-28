import assert from 'node:assert/strict';
import childProcess, { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, unlinkSync, utimesSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { noteWrites } from './atomic.mjs';
import { frame, loudness, mixedWaveform, mixLoudness, poster, probe, waveform } from './derived.mjs';

const clip = 'assets/clip.mp4';
function fixture(t) {
  const folder = mkdtempSync(join(tmpdir(), 'studio-derived-'));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  function place(id, color, duration = 2) {
    const root = join(folder, id);
    mkdirSync(join(root, 'assets'), { recursive: true });
    const file = join(root, clip);
    execFileSync('ffmpeg', ['-v', 'error', '-nostdin', '-y', '-f', 'lavfi', '-i', `color=c=${color}:s=160x90:r=10:d=${duration}`,
      '-f', 'lavfi', '-i', `sine=frequency=220:duration=${duration}`, '-c:v', 'libx264', '-threads', '1', '-c:a', 'aac', file],
    { windowsHide: true });
    utimesSync(file, 1700000000, 1700000000);
    return root;
  }
  const original = childProcess.execFile;
  const calls = [];
  childProcess.execFile = (name, args, ...opts) => {
    if (name === 'ffmpeg' && args.includes('-i')) calls.push(args);
    return original(name, args, ...opts);
  };
  syncBuiltinESMExports();
  t.after(() => { childProcess.execFile = original; syncBuiltinESMExports(); });
  return { place, calls };
}

test('concurrent media requests share one writer per output and own independent results', async (t) => {
  const { place, calls } = fixture(t);
  const root = place('film', 'red');
  const other = place('elsewhere', 'blue');
  await Promise.all([probe(root, clip), probe(other, clip)]);
  const writes = [];
  t.after(noteWrites(file => writes.push(file)));
  const request = () => Promise.all([
    poster(root, clip), poster(other, clip),
    frame(root, clip, 800, 100), frame(root, clip, 800, 200),
    loudness(root, clip, 0, 1.5),
  ]);
  const [first, ...rest] = await Promise.all(Array.from({ length: 6 }, request));
  assert.equal(calls.length, 5);
  assert.equal(writes.length, 5);
  assert.equal(new Set(writes).size, 5);
  assert.notDeepEqual(first[0], first[1]);
  assert.notDeepEqual(first[2], first[3]);
  assert.ok(Number.isFinite(first[4].lufs));
  for (const results of rest) {
    assert.deepEqual(results, first);
    for (const [i, value] of results.entries()) assert.notEqual(value, first[i]);
  }
  first[0].fill(0);
  first[2].fill(0);
  first[4].lufs = 0;
  assert.deepEqual(await request(), rest[0]);
  assert.equal(calls.length, 5);
  unlinkSync(writes.find(file => file.includes('100.jpg')));
  assert.deepEqual(await frame(root, clip, 800, 100), rest[0][2]);
  assert.equal(calls.length, 6);
  utimesSync(join(root, clip), 1700000002, 1700000002);
  assert.deepEqual(await frame(root, clip, 800, 100), rest[0][2]);
  assert.equal(calls.length, 7);
});

test('original frames, proxies, sub-ms cuts and retrying a failed decode remain independent', async (t) => {
  const { place, calls } = fixture(t);
  const root = place('film', 'red');
  const proxy = join(place('proxy', 'blue', 0.4), clip);
  const [original, lighter] = await Promise.all([frame(root, clip, 100, 100), frame(root, clip, 100, 100, proxy)]);
  assert.notDeepEqual(original, lighter);
  assert.deepEqual(await frame(root, clip, 100, 100), original);
  assert.deepEqual(await frame(root, clip, 100, 100, proxy), lighter);
  assert.equal(calls.length, 2);
  const tail = await Promise.all([frame(root, clip, 900, 100, proxy), frame(root, clip, 900, 100, proxy)]);
  assert.equal(calls.length, 4);
  assert.ok(tail[0].length);
  assert.deepEqual(tail[0], tail[1]);
  assert.deepEqual(tail[0], await frame(root, clip, 900, 100));
  await Promise.all([
    frame(root, clip, 99.9, 160), frame(root, clip, 100.1, 160),
    loudness(root, clip, 0.0001, 1.5), loudness(root, clip, 0.0002, 1.5),
  ]);
  assert.equal(calls.length, 9);
  const real = childProcess.execFile;
  childProcess.execFile = (name, args, ...opts) => real(name, ['-v', 'error', '-i', join(root, 'missing.mp4')], ...opts);
  syncBuiltinESMExports();
  const retry = () => frame(root, clip, 1200, 160);
  try {
    const failed = await Promise.allSettled([retry(), retry(), retry()]);
    assert.ok(failed.every(v => v.status === 'rejected'));
    assert.equal(calls.length, 10);
  } finally {
    childProcess.execFile = real;
    syncBuiltinESMExports();
  }
  assert.ok((await retry()).length);
  assert.equal(calls.length, 11);
});

test('the overview and each zoomed waveform chunk share only their own in-flight file', async (t) => {
  const { place } = fixture(t);
  const root = place('film', 'blue', 16);
  const writes = [];
  t.after(noteWrites(file => { if (file.endsWith('.json') && file.includes('waves')) writes.push(file); }));
  const request = () => Promise.all([
    waveform(root, clip),
    waveform(root, clip, 1, { chunk: 0 }),
    waveform(root, clip, 1, { chunk: 1 }),
  ]);
  const [first, second] = await Promise.all([request(), request()]);
  assert.deepEqual(first, second);
  assert.equal(first[0].chunkSeconds, 15);
  assert.ok(first[1].peaks.length > 14000);
  assert.ok(first[2].peaks.length > 950 && first[2].peaks.length < 1100);
  assert.notEqual(first[1].peaks, second[1].peaks);
  assert.equal(writes.length, 3);
  assert.equal(new Set(writes).size, 3);
});

test('mix waveform and EBU measurement share work only within their own result kind', async (t) => {
  const { place } = fixture(t);
  const root = place('film', 'red');
  const sounds = [{ clip: 'a', src: clip, at: 0, from: 0, to: 1, volume: 1, speed: 1 }];
  const writes = [];
  t.after(noteWrites(file => { if (file.includes('mix-') && file.endsWith('.json')) writes.push(file); }));
  const request = () => Promise.all([mixedWaveform(root, sounds, 1), mixLoudness(root, sounds, 1)]);
  const [a, b] = await Promise.all([request(), request()]);
  assert.deepEqual(a, b);
  assert.ok(a[0].peaks.some(peak => peak > 0));
  assert.ok(Number.isFinite(a[1].lufs));
  a[0].peaks.fill(0);
  assert.deepEqual(await request(), b);
  assert.equal(writes.length, 2);
  assert.equal(new Set(writes).size, 2);
});

test('asked for what is made already (while the film plays), a poster or a frame is given as kept, and nothing is made', async (t) => {
  const { place, calls } = fixture(t);
  const root = place('film', 'red');
  await probe(root, clip);
  await assert.rejects(poster(root, clip, true), { status: 404 });
  await assert.rejects(frame(root, clip, 800, 100, null, true), { status: 404 });
  assert.equal(calls.length, 0);
  const made = [await poster(root, clip), await frame(root, clip, 800, 100)];
  assert.deepEqual([await poster(root, clip, true), await frame(root, clip, 800, 100, null, true)], made);
  assert.equal(calls.length, 2);
});
