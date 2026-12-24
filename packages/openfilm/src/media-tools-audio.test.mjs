import assert from 'node:assert/strict';
import childProcess, { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import fs from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';
import os, { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { mix, mixGraph } from './media-tools.mjs';

function graph(clips, seconds, platform = 'win32') {
  const saved = Object.getOwnPropertyDescriptor(process, 'platform');
  try {
    Object.defineProperty(process, 'platform', { value: platform });
    return mixGraph(clips, seconds);
  } finally { Object.defineProperty(process, 'platform', saved); }
}

const effects = file => Array.from({ length: 12 }, (_, i) => ({
  file, from: 0, to: 0.533, speed: 1.25, volume: 0.3, channels: 1, at: (i * 4000 + i % 2 * 0.49) / 48000,
}));

test('tempo near unity keeps the trim without an empty filter and invalid rates terminate', () => {
  const [clip] = effects('effect.mp3');
  const { filter } = graph([{ ...clip, speed: 1 + 1e-10 }], 1);
  assert.doesNotMatch(filter, /,,|atempo=/);
  assert.match(filter, /atrim=end_sample=25584,/);
  for (const speed of [0, -1, Infinity]) assert.throws(() => graph([{ ...clip, speed }], 1), /positive/);
});

test('Windows shares only identical tempo filters and keeps the rounded length, placement and mix order', () => {
  const clips = effects('effect.mp3');
  clips[2].volume = 0.6;
  clips[3].stream = 2;
  clips[4].reverse = true;
  clips[5].fade = { in: 0.1, out: 0.1, skip: 0, length: 0.4 };
  const { filter } = graph(clips, 2);
  assert.equal(filter.match(/atempo=1\.25/g).length, 6);
  assert.match(filter, /atrim=end_sample=20467,/);
  assert.match(filter, /atrim=end_sample=20468,/);
  assert.equal(filter.match(/adelay=/g).length, clips.length);
  assert.ok(filter.includes(clips.map((_, i) => `[a${i}]`).join('') + 'amix=inputs=12:'));
  for (const [i, c] of clips.entries()) assert.ok(filter.includes(`adelay=${Math.round(c.at * 48000)}S:all=1[a${i}]`));
  assert.equal(graph(clips, 2, 'linux').filter.match(/atempo=/g).length, 12);
});

const excerpts = file => Array.from({ length: 8 }, (_, i) => {
  const from = (i % 2 ? 120.7 : 0) + 0.0253 + i * 0.055;
  return { file, from, to: from + 0.15671, at: i * 0.2, volume: 0.8, speed: i % 2 ? 1.4 : 1, channels: 1 };
});

test('only bounded sparse Windows cuts drop unused packets, preserving continuous decoding', () => {
  const clips = excerpts('movie.mp4');
  const { inputs, filter } = graph(clips, 2);
  assert.deepEqual(inputs, ['-vn', '-i', 'movie.mp4']);
  assert.match(filter, /aselect=.*asplit=8/);
  for (const patch of [{ to: undefined }, { reverse: true }]) {
    assert.ok(!graph([{ ...clips[0], ...patch }, ...clips.slice(1)], 2).filter.includes('aselect'));
  }
  assert.ok(!graph(excerpts('transport.ts'), 2).filter.includes('aselect'));
  assert.ok(!graph(clips, 2, 'linux').filter.includes('aselect'));
});

test('Windows sparse AAC and repeated MP3 effects match every floating-point sample of the ordinary graph', {
  skip: !spawnSync('ffmpeg', ['-hide_banner', '-encoders'], { windowsHide: true, encoding: 'utf8' }).stdout?.includes('libmp3lame'),
}, () => {
  const dir = mkdtempSync(join(tmpdir(), 'of-sound-'));
  const run = args => execFileSync('ffmpeg', ['-v', 'error', '-nostdin', ...args], { windowsHide: true, maxBuffer: 4 << 20 });
  const mix = ({ inputs, filter }) => run([...inputs, '-filter_complex', filter, '-map', '[out]', '-f', 'f32le', '-']);
  try {
    const aac = join(dir, 'clock.m4a'), mp3 = join(dir, 'effect.mp3');
    const tone = ['-f', 'lavfi', '-i', 'sine=f=521:r=44100:d=1.4'];
    // Leave a two-minute gap in packet timestamps without rendering two minutes of samples.
    run([...tone, '-af', "asetpts='PTS+if(gte(T,0.65),120/TB,0)'", '-c:a', 'aac', aac]);
    run([...tone, '-c:a', 'libmp3lame', mp3]);
    const clips = [...effects(mp3), ...excerpts(aac)];
    const ordinary = mix(graph(clips, 2, 'linux'));
    assert.equal(ordinary.length, 2 * 48000 * 8);
    assert.ok(ordinary.subarray(1.45 * 48000 * 8).some(Boolean), 'the late cut is audible');
    assert.ok(mix(graph(clips, 2)).equals(ordinary));
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('a cancelled Windows audio stat can finish late without launching its probe', { timeout: 3000 }, async t => {
  const saved = Object.getOwnPropertyDescriptor(process, 'platform');
  const file = join(tmpdir(), 'test-slow-volume.mp4');
  const ctrl = new AbortController();
  let finish;
  const metadata = t.mock.method(fs, 'stat', () => new Promise(resolve => { finish = resolve; }));
  const exec = t.mock.method(childProcess, 'execFile', () => { throw new Error('unexpected probe'); });
  try {
    Object.defineProperty(process, 'platform', { value: 'win32' });
    syncBuiltinESMExports();
    const { knowAudioChannels } = await import('./media-tools.mjs?channel-abort');
    const pending = knowAudioChannels([file], ctrl.signal);
    assert.equal(metadata.mock.callCount(), 1);
    ctrl.abort(new Error('test cancelled'));
    await assert.rejects(pending, /test cancelled/);
    finish(null);
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(exec.mock.callCount(), 0);
  } finally {
    Object.defineProperty(process, 'platform', saved);
    metadata.mock.restore();
    exec.mock.restore();
    syncBuiltinESMExports();
  }
});

test('Windows channel probes refill free slots and surface a timeout before synchronous mixing', async t => {
  const saved = Object.getOwnPropertyDescriptor(process, 'platform');
  const cores = t.mock.method(os, 'availableParallelism', () => 16);
  const memory = t.mock.method(os, 'freemem', () => 8 * 2 ** 30);
  const calls = [];
  const exec = t.mock.method(childProcess, 'execFile', (_name, args, options, done) => {
    assert.ok(options.timeout > 0 && options.windowsHide);
    calls.push({ file: args.at(-1), done });
  });
  try {
    Object.defineProperty(process, 'platform', { value: 'win32' });
    syncBuiltinESMExports();
    const { knowAudioChannels } = await import('./media-tools.mjs?channel-slots');
    const pending = knowAudioChannels(['a', 'a', 'b', 'c', 'd', 'e', 'f']);
    assert.equal(calls.length, 4);
    calls[2].done(null, '2');
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(calls.map(c => c.file), ['a', 'b', 'c', 'd', 'e']);
    calls[4].done(Object.assign(new Error('timeout'), { killed: true }));
    await new Promise(resolve => setImmediate(resolve));
    for (const i of [0, 1, 3]) calls[i].done(null, '2');
    await assert.rejects(pending, /timed out/);
    assert.equal(calls.length, 5, 'no new probe after a timeout');
  } finally {
    Object.defineProperty(process, 'platform', saved);
    exec.mock.restore();
    cores.mock.restore();
    memory.mock.restore();
    syncBuiltinESMExports();
  }
});

test('AAC recorded on a 10 ms grid stays continuous inside cuts and keeps genuine breaks (#726, #727)', {
  skip: spawnSync('ffmpeg', ['-version'], { windowsHide: true }).status !== 0,
}, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'of-aac-clock-'));
  const run = args => execFileSync('ffmpeg', ['-v', 'error', '-nostdin', '-y', ...args], { windowsHide: true, maxBuffer: 4 << 20 });
  try {
    const source = join(dir, 'original.m4a');
    run(['-f', 'lavfi', '-i', 'sine=f=440:r=44100:d=6', '-c:a', 'aac', source]);
    const stamp = (name, gap) => {
      const file = join(dir, name + '.mp4');
      const time = x => `round(${x}*100/44100)*441` + (gap ? `+gte(${x}\\,132300)*4410` : '');
      run(['-i', source, '-c:a', 'copy', '-bsf:a', `setts=pts=${time('PTS')}:dts=${time('DTS')}`, file]);
      return file;
    };
    const coarse = stamp('coarse', false);
    const render = async (file, cuts) => {
      const out = join(dir, 'mix.wav');
      await mix(cuts.map(([from, to, at]) => ({ file, from, to, at, channels: 1, volume: 1 })), 6, out, ['-c:a', 'pcm_f32le'], { limit: true });
      const pcm = run(['-i', out, '-map', '0:a', '-ac', '1', '-f', 'f32le', '-']);
      return new Float32Array(pcm.buffer, pcm.byteOffset, pcm.length / 4);
    };
    const cuts = [[0.08, 1.885, 0], [2.105, 5.9, 2]];
    const expected = await render(source, cuts);
    const actual = await render(coarse, cuts);
    assert.equal(actual.length, 6 * 48000);
    let error = 0;
    for (let i = 0; i < actual.length; i++) error = Math.max(error, Math.abs(actual[i] - expected[i]));
    assert.ok(error < 0.0001, `two cuts agree with the original AAC samples, max error ${error}`);

    const single = await render(coarse, [[0.525, 5.5, 0]]);
    let jump = 0;
    for (let i = 4800; i < 4.8 * 48000; i++) jump = Math.max(jump, Math.abs(single[i] - single[i - 1]));
    assert.ok(jump > 0.002 && jump < 0.025, `the tone continues without clicks after a seek, peak step ${jump}`);
    const interrupted = await render(stamp('gap', true), cuts);
    const audible = sec => interrupted.subarray(sec * 48000, sec * 48000 + 960).some(x => Math.abs(x) > 0.02);
    assert.ok(audible(2.8) && !audible(2.94) && audible(3.1), 'a 100 ms recording break remains silent');

    // A single short discontinuity on an otherwise precise clock is not rounding.
    const precise = join(dir, 'precise.mp4');
    run(['-i', source, '-c:a', 'copy', '-bsf:a', 'setts=pts=PTS+gte(PTS\\,88200)*220:dts=DTS+gte(DTS\\,88200)*220', precise]);
    const shortGap = await render(precise, [[0, 4, 0]]);
    let quiet = 0, longest = 0;
    for (let i = 1.95 * 48000; i < 2.05 * 48000; i++) {
      quiet = Math.abs(shortGap[i]) < 0.003 ? quiet + 1 : 0;
      longest = Math.max(longest, quiet);
    }
    assert.ok(longest > 180 && longest < 300, `isolated 5 ms gap preserved, ${longest} quiet samples`);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
