import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pcmWindow } from './pcm-window.mjs';
import { tempoSound } from './derived.mjs';

test('a long PCM bed reads on the sample grid without a transcode, including stereo 24-bit and odd mono tails', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'openfilm-bed-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  for (const [bits, channels] of [[16, 1], [24, 1], [24, 2], [32, 2]]) {
    const stride = bits / 8 * channels, frames = 48000 * 13 + 5;
    const data = Buffer.alloc(frames * stride);
    for (let i = 0; i < data.length; i++) data[i] = i % 251;
    const h = Buffer.alloc(44);
    h.write('RIFF'); h.writeUInt32LE(data.length + 36, 4); h.write('WAVEfmt ', 8);
    h.writeUInt32LE(16, 16); h.writeUInt16LE(1, 20); h.writeUInt16LE(channels, 22);
    h.writeUInt32LE(48000, 24); h.writeUInt32LE(stride * 48000, 28);
    h.writeUInt16LE(stride, 32); h.writeUInt16LE(bits, 34); h.write('data', 36);
    h.writeUInt32LE(data.length, 40);
    const file = join(root, 'city.wav');
    writeFileSync(file, Buffer.concat([h, data]));
    const a = await tempoSound(root, 'city.wav', 1, 1, 13, 1);
    const b = await tempoSound(root, 'city.wav', 1, 13, frames / 48000, 1);
    assert.ok(a && b);
    assert.equal(b.readUInt32LE(4), b.length - 8);
    assert.equal(b.readUInt32LE(40), stride * 5);
    assert.equal(b.length % 2, 0);
    assert.deepEqual(Buffer.concat([a.subarray(44), b.subarray(44, 44 + stride * 5)]), data.subarray(48000 * stride));
    assert.equal(await pcmWindow(file, 13, 6), null, 'no read past the declared samples');
    h.writeUInt32LE(44100, 24);
    writeFileSync(file, Buffer.concat([h, data]));
    assert.equal(await pcmWindow(file, 0, 100), null, 'a different sample clock needs the resampler');
  }
});
