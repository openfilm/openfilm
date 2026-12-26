import assert from 'node:assert/strict';
import { test } from 'node:test';
import { gains, sourceWindow, unpack, type Channel } from './repair.ts';

test('a bounded preview stays on the original clock across trims, speed, the end and reverse', () => {
  const clip = { id: 'a', src: 'a.mp4', kind: 'video' as const, stream: 1, startMs: 5000, endMs: 25000,
    inMs: 2600, title: 'A', role: 'footage' as const, volume: 1, speed: 2, muted: false, locked: false, reverse: false };
  assert.deepEqual(sourceWindow(clip, 0), { from: 2.6, to: 12.6 });
  assert.deepEqual(sourceWindow(clip, 8000), { from: 8.6, to: 18.6 });
  assert.deepEqual(sourceWindow(clip, 24000), { from: 32.6, to: 42.6 });
  assert.deepEqual(sourceWindow({ ...clip, reverse: true }, 17000), { from: 18.6, to: 28.6 });
  assert.deepEqual(sourceWindow({ ...clip, speed: .25 }, 15000), { from: 2.6, to: 7.6 });
});

test('what was removed plus the repaired output reconstructs the input at every strength', () => {
  const data = [0.65, 0.49, -0.28];
  const signal = (mode: Channel, strength: number) => gains(mode, strength).reduce((sum, g, i) => sum + g * data[i], 0);
  for (let i = 0; i <= 100; i++) {
    const original = signal('originalSound', i), after = signal('cleanedSound', i);
    assert.equal(original, data[0]);
    assert.ok(Math.abs(after + signal('residual', i) - original) < 1e-7);
    assert.ok(Math.abs(after - (data[1] + i / 100 * (data[2] - data[1]))) < 1e-7);
  }
});

test('a passage as it is sent is read as three recordings of one length', () => {
  const encode = (v: number) => Buffer.from(new Float32Array(960).fill(v).buffer).toString('base64');
  const sample = unpack({ raw: encode(.12), wet: encode(.04), revision: '1', duration: 1, channels: 2 });
  assert.equal(sample.base, sample.raw, 'cleaned by the network alone');
  assert.equal(sample.wet.length, sample.raw.length);
  assert.equal(sample.duration, 0.01);
  assert.notEqual(unpack({ raw: encode(.12), base: encode(.1), wet: encode(.04), revision: '1', duration: 1, channels: 2 }).base[0], sample.raw[0]);
});
