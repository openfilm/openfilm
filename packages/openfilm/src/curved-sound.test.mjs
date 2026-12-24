import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { writeCurvedSound } from './curved-sound.mjs';
import { audioClips, mix } from './media-tools.mjs';
import { clockSource, clockSpeed, curveAverage, curveClock } from './speed-curve.mjs';

const RATE = 48000;
const CURVE = [[1, 1], [2, 4], [3, 0.5], [4, 0.5], [5, 2]];
const from = 0.5, to = 5.5, speed = curveAverage(CURVE, from, to), length = (to - from) / speed;
const clock = curveClock(CURVE, from, to, speed);
const dir = mkdtempSync(join(tmpdir(), 'openfilm-curved-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));

/** The left side of a float WAV: what is after its `data`. */
function wav(file) {
  const all = readFileSync(file), pcm = new Float32Array(new Uint8Array(all.subarray(all.indexOf('data', 12, 'latin1') + 8)).buffer);
  return Float32Array.from({ length: pcm.length / 2 }, (_, i) => pcm[2 * i]);
}
const args = (file, reverse) => ['-ss', String(from), '-t', String(to - from), '-i', file, '-af', reverse ? 'areverse' : 'anull'];

for (const reverse of [false, true]) {
  test(`the sound stays with its picture along the curve, at its own pitch and level${reverse ? ', played backwards' : ''}`, async () => {
    /* a tone that rises 100 Hz a second: its pitch says which second of the file is heard */
    const file = join(dir, 'rising.wav'), out = join(dir, `rising-${reverse}.wav`);
    execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', "aevalsrc='0.4*sin(2*PI*(300*t+50*t*t))|0.4*sin(2*PI*(300*t+50*t*t))':s=48000:d=6", file]);
    await writeCurvedSound({ args: args(file, reverse), from, to, clock, length, reverse, out });
    const x = wav(out), n = RATE / 20;
    assert.equal(x.length, Math.round(length * RATE));
    assert.equal(statSync(out).size, 44 + x.length * 8);
    for (let at = 0.05; at + 0.1 < length; at += 0.1) {
      const a = Math.round(at * RATE);
      /** @type {number[]} */
      const rises = [];
      let energy = 0;
      for (let i = a; i < a + n; i++) { if (x[i - 1] < 0 && x[i] >= 0) rises.push(i - x[i] / (x[i] - x[i - 1])); energy += x[i] ** 2; }
      const pitch = (rises.length - 1) * RATE / (rises[rises.length - 1] - rises[0]);
      const middle = at + 0.025, s = clockSource(clock, reverse ? length - middle : middle);
      assert.ok(Math.abs((pitch - 300) / 100 - s) < 0.05, `${middle.toFixed(2)} s: the sound of ${((pitch - 300) / 100).toFixed(3)} s, the picture of ${s.toFixed(3)} s`);
      const level = Math.sqrt(energy / n) / (0.4 / Math.SQRT2);
      assert.ok(level > 0.9 && level < 1.1, `${middle.toFixed(2)} s: level ${level}`);
    }
  });
}

/** How many times a second a tone goes round, over 50 ms from second `at`. */
function pitchAt(x, at, n = RATE / 20) {
  const a = Math.round(at * RATE), rises = [];
  for (let i = a; i < a + n; i++) if (x[i - 1] < 0 && x[i] >= 0) rises.push(i - x[i] / (x[i] - x[i - 1]));
  return ((rises.length - 1) * RATE) / (rises[rises.length - 1] - rises[0]);
}

for (const reverse of [false, true]) {
  test(`as a tape it is as high as it is fast${reverse ? ', played backwards' : ''}`, async () => {
    const file = join(dir, 'tone.wav'), out = join(dir, `tape-${reverse}.wav`);
    execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', "aevalsrc='0.4*sin(2*PI*440*t)|0.4*sin(2*PI*440*t)':s=48000:d=6", file]);
    await writeCurvedSound({ args: args(file, reverse), from, to, clock, length, reverse, tape: true, out });
    const x = wav(out);
    assert.equal(x.length, Math.round(length * RATE));
    for (let at = 0.05; at + 0.1 < length; at += 0.1) {
      const middle = at + 0.025, speed = clockSpeed(clock, reverse ? length - middle : middle);
      assert.ok(Math.abs(pitchAt(x, at) / 440 / speed - 1) < 0.02, `${middle.toFixed(2)} s: ${pitchAt(x, at).toFixed(1)} Hz at ${speed.toFixed(3)}×`);
    }
    const loud = Math.sqrt(x.subarray(4800, 48000).reduce((n, v) => n + v * v, 0) / 43200) / (0.4 / Math.SQRT2);
    assert.ok(loud > 0.97 && loud < 1.03, `as loud: ${loud}`);
  });
}

test('what a tape played fast makes too high to hear does not come back as another sound', async () => {
  const file = join(dir, 'high.wav'), out = join(dir, 'high-out.wav');
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', "aevalsrc='0.4*sin(2*PI*15000*t)|0.4*sin(2*PI*15000*t)':s=48000:d=4", file]);
  await writeCurvedSound({ args: ['-i', file], from: 0, to: 4, clock: curveClock([[0, 4], [4, 4]], 0, 4, 4), length: 1, tape: true, out });
  const x = wav(out);
  assert.ok(Math.max(...x.subarray(2400, 45600).map(Math.abs)) < 0.01, 'at 4 times the speed 15 kHz would be 60');
});

test('a sound whose speed changes goes through its clip\'s chain as it is heard, by itself', async () => {
  const out = join(dir, 'chained.wav');
  const chain = [{ name: 'channels', balance: -1 }];
  const clips = audioClips(dir, '', [{ src: 'tone.wav', at: 0, from, to, speed, curve: CURVE, volume: 1, preservesPitch: false, chain, joined: [1, 1] }], 0);
  assert.deepEqual([clips[0].bent.preservesPitch, clips[0].preservesPitch, clips[0].speed, clips[0].joined], [false, undefined, 1, undefined]);
  await mix(clips, length, out, ['-c:a', 'pcm_f32le']);
  const left = wav(out), all = readFileSync(out), pcm = new Float32Array(new Uint8Array(all.subarray(all.indexOf('data', 12, 'latin1') + 8)).buffer);
  let right = 0;
  for (let i = 0; i < left.length; i++) right = Math.max(right, Math.abs(pcm[2 * i + 1]));
  assert.ok(right < 1e-4, `the right side silent: ${right}`);
  for (const at of [0.2, 0.8, 1.5]) assert.ok(Math.abs(pitchAt(left, at) / 440 / clockSpeed(clock, at + 0.025) - 1) < 0.02, `${at} s: ${pitchAt(left, at)} Hz`);
});

test('at the speed it was shot, it is the file as it is', async () => {
  const file = join(dir, 'noise.wav'), out = join(dir, 'noise-out.wav');
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'anoisesrc=d=3:c=pink:r=48000:a=0.3:seed=3', '-af', 'pan=stereo|c0=c0|c1=c0', '-c:a', 'pcm_f32le', file]);
  const flat = curveClock([[0, 1], [3, 1]], 0, 3, 1);
  await writeCurvedSound({ args: ['-i', file], from: 0, to: 3, clock: flat, length: 3, out });
  const a = wav(file), b = wav(out);
  let off = 0;
  for (let i = 0; i < b.length; i++) off = Math.max(off, Math.abs(b[i] - a[a.length - b.length + i]));
  assert.ok(off < 1e-5, `off by ${off}`);
  await writeCurvedSound({ args: ['-i', file], from: 0, to: 3, clock: flat, length: 3, tape: true, out });
  const c = wav(out);
  off = 0;
  for (let i = 1000; i < c.length - 1000; i++) off = Math.max(off, Math.abs(c[i] - a[a.length - c.length + i]));
  assert.ok(off < 2e-3, `as a tape, off by ${off}`);
});

test('in a film’s mix it plays beside the others, from where the film starts, forward and backwards', async () => {
  const file = join(dir, 'rising.wav'), out = join(dir, 'mix.wav');
  for (const reverse of [false, true]) {
    /* the film's sound from 0.6 s on, of a clip that starts at 0.2 s: 0.4 s of it is before */
    const clips = audioClips(dir, '', [{ src: 'rising.wav', at: 0.2, from, to, speed, curve: CURVE, volume: 0.5, ...(reverse ? { reverse: true } : {}) },
      { src: 'rising.wav', at: length + 1, from: 1, to: 2, volume: 0.5 }], 0.6);
    assert.equal(clips.length, 2);
    await mix(clips, length + 1.4, out, ['-c:a', 'pcm_f32le']);
    const x = wav(out), n = RATE / 20;
    const heard = (at) => {
      const a = Math.round(at * RATE), rises = [];
      for (let i = a; i < a + n; i++) if (x[i - 1] < 0 && x[i] >= 0) rises.push(i - x[i] / (x[i] - x[i - 1]));
      return (((rises.length - 1) * RATE) / (rises[rises.length - 1] - rises[0]) - 300) / 100;
    };
    for (const at of [0.05, 0.5, 1, 1.8, 2.5]) {
      const local = at + 0.4 + 0.025, s = clockSource(clock, reverse ? length - local : local);
      assert.ok(Math.abs(heard(at) - s) < 0.05, `${reverse ? 'backwards, ' : ''}${at} s: the sound of ${heard(at)} s for ${s}`);
    }
    /* the clip after it is where it was, at the speed it was shot */
    assert.ok(Math.abs(heard(length + 1 - 0.6 + 0.3) - 1.325) < 0.02, `${heard(length + 1 - 0.6 + 0.3)}`);
  }
});

test('a stopped request stops', async () => {
  const controller = new AbortController();
  controller.abort();
  await assert.rejects(writeCurvedSound({ args: args(join(dir, 'rising.wav')), from, to, clock, length, out: join(dir, 'none.wav'), signal: controller.signal }));
});
