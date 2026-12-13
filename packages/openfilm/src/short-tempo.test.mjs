import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { mix, mixGraph } from './media-tools.mjs';

const rate = 48000;
const end = 8000;
const encode = ['-c:a', 'pcm_s16le'];
function source(dir, name, sample) {
  const data = Buffer.alloc(16000 * 4);
  for (let n = 0; n < 16000; n++) {
    for (let ch = 0; ch < 2; ch++) data.writeInt16LE(sample(n, ch), (2 * n + ch) * 2);
  }
  const file = join(dir, name);
  execFileSync('ffmpeg', ['-v', 'error', '-f', 's16le', '-ac', '2', '-ar', String(rate), '-i', 'pipe:0', file], { input: data });
  return file;
}
function samples(file) {
  const b = execFileSync('ffmpeg', ['-v', 'error', '-i', file, '-map', '0:a:0', '-f', 's16le', 'pipe:1']);
  return new Int16Array(b.buffer, b.byteOffset, b.length / 2);
}
function amplitude(pcm, channel, frequency) {
  let re = 0, im = 0;
  for (let i = 0; i < 1000; i++) {
    const s = pcm[2 * (end - 1000 + i) + channel] * (1 - Math.cos(2 * Math.PI * i / 999));
    re += s * Math.cos(2 * Math.PI * frequency * i / rate);
    im += s * Math.sin(2 * Math.PI * frequency * i / rate);
  }
  return Math.hypot(re, im) / 1000;
}
function cut(file) { return { file, from: 0.1, to: 0.1 + 1 / 12, at: 0, speed: 0.5, channels: 2, volume: 1 }; }

test('an isolated half-speed cut keeps both sustained pitches through its last sample and stops at the edit', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'openfilm-short-tone-'));
  try {
    const file = source(dir, 'two tones.wav', (n, ch) => {
      const hz = n >= 4800 && n < 8800 ? [660, 930][ch] : 4100;
      return Math.round(8000 * Math.cos(2 * Math.PI * hz * n / rate));
    });
    const out = join(dir, 'mix.wav');
    await mix([cut(file)], 0.3, out, encode);
    const pcm = samples(out);
    for (const [ch, hz] of [660, 930].entries()) {
      assert.ok(amplitude(pcm, ch, hz) > 3400);
      assert.ok(amplitude(pcm, ch, 4100) < 1);
      assert.ok(Math.abs(pcm[2 * (end - 1) + ch]) > 100);
    }
    assert.ok(pcm.subarray(2 * end).every((s) => s === 0));
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('short isolated clicks and a shared AAC file retain their original sound and source clock', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'openfilm-short-control-'));
  try {
    const click = source(dir, 'one click.wav', (n) => n >= 8400 && n < 8405 ? 9000 : 0);
    const aac = source(dir, 'shared.m4a', (n, ch) => Math.round(6000 * Math.sin(n * n / (315 + ch * 15))));
    const cases = [[cut(click)], [cut(aac), { ...cut(aac), from: 0.16, to: 0.24, at: 0.19, speed: 1 }]];
    for (const [i, clips] of cases.entries()) {
      const expected = join(dir, `reference-${i}.wav`), actual = join(dir, `actual-${i}.wav`);
      const { inputs, filter } = mixGraph(clips, 0.35);
      // Compare the same PCM16 conversion on Apple silicon. Direct float-to-s16
      // in FFmpeg truncates some samples, while the export rounds to nearest.
      const rounded = process.platform === 'darwin' && process.arch === 'arm64';
      const reference = rounded ? filter + ';[out]aformat=sample_fmts=dbl[reference]' : filter;
      execFileSync('ffmpeg', ['-v', 'error', ...inputs, '-filter_complex', reference, '-map', rounded ? '[reference]' : '[out]', ...encode, expected]);
      await mix(clips, 0.35, actual, encode);
      if (process.platform === 'darwin' && i === 0) {
        const pcm = samples(actual);
        const at = 2 * (8400 - 4800);
        assert.ok(pcm.every((v, n) => v === (n >= 2 * at && n < 2 * (at + 5) ? 9000 : 0)));
      } else {
        assert.deepEqual(samples(actual), samples(expected));
      }
    }
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('half-speed duration rounds on the output grid when source and placement fall between samples', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'openfilm-tempo-grid-'));
  try {
    const file = source(dir, 'steady.wav', () => 6000);
    for (const frames of [3999.6, 4000.4]) {
      const clip = { ...cut(file), at: 0.0000061, to: 0.1 + frames / rate };
      const finish = Math.round((clip.at + frames / rate / clip.speed) * rate);
      const out = join(dir, `${frames}.wav`);
      await mix([clip], 0.25, out, encode);
      const pcm = samples(out);
      assert.ok(pcm[2 * (finish - 1)] > 5900);
      assert.ok(pcm.subarray(2 * finish).every((v) => v === 0));
    }
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('a native raw DV cut uses the continuous PCM clock on tapes with varying sample counts per frame',
  { skip: process.platform !== 'darwin' }, async () => {
    const dir = mkdtempSync(join(tmpdir(), 'openfilm-dv-clock-'));
    try {
      const dv = join(dir, 'capture.dv');
      execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=size=720x480:rate=30000/1001:duration=1',
        '-f', 'lavfi', '-i', 'aevalsrc=0.12*sin(t*t*9800)|0.15*sin(t*t*11000):s=48000:d=1',
        '-threads', '1', '-c:v', 'dvvideo', '-pix_fmt', 'yuv411p', '-c:a', 'pcm_s16le', '-f', 'dv', dv]);
      // Repeat several valid short-sound DIF frames. The continuous clock then differs from frameNumber / fps.
      const data = readFileSync(dv), frameBytes = 120000;
      for (const frame of [1, 2, 4, 6]) data.copy(data, frame * frameBytes, 0, frameBytes);
      writeFileSync(dv, data);
      const source = samples(dv);
      const window = { file: dv, from: 0.42, to: 0.5, at: 0, speed: 1, channels: 2, volume: 1 };
      for (const clips of [[window], [window, { ...window, from: 0.7, to: 0.78, at: 0.08 }]]) {
        const out = join(dir, `cuts-${clips.length}.wav`);
        await mix(clips, clips.length * 0.08, out, encode);
        const pcm = samples(out);
        for (const cut of clips) {
          const start = Math.round(cut.at * rate) * 2, length = Math.round(0.08 * rate) * 2;
          const expected = Math.round(cut.from * rate) * 2;
          assert.ok(pcm.subarray(start, start + length).every((v, i) => v === source[expected + i]));
        }
      }
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });

test('Mac half-speed cuts position a single attack on the timeline without smearing its stereo image',
  { skip: process.platform !== 'darwin' }, async () => {
    const dir = mkdtempSync(join(tmpdir(), 'of-attack-'));
    try {
      const shape = [3200, 9000, 4800, 1700, -700];
      const file = source(dir, 'attack.wav', (n, ch) => {
        if (n < 4800 || n >= 8800) return 14600;
        return (shape[n - 8237] ?? 0) * (ch ? -1 : 1);
      });
      for (const reverse of [false, true]) {
        const out = join(dir, reverse ? 'reverse.wav' : 'forward.wav');
        await mix([{ ...cut(file), reverse, at: 0.025, volume: 0.5 }], 0.3, out, encode);
        const data = samples(out);
        const first = 1200 + 2 * (reverse ? 8800 - 8237 - shape.length : 8237 - 4800);
        const expected = new Int16Array(data.length);
        for (let i = 0; i < shape.length; i++) {
          const value = shape[reverse ? shape.length - i - 1 : i] / 2;
          expected[2 * (first + i)] = value;
          expected[2 * (first + i) + 1] = -value;
        }
        assert.equal(data.findIndex(Boolean), 2 * first);
        assert.deepEqual(data, expected);
      }
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });

test('Mac short half-speed ambience spans the cut in both directions and keeps the source endpoint',
  { skip: process.platform !== 'darwin' }, async () => {
    const dir = mkdtempSync(join(tmpdir(), 'of-bed-'));
    try {
      let seed = 33;
      const file = source(dir, 'bed.wav', (n) => {
        seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
        return n < 4800 || n >= 8800 ? 28000 : (seed >>> 19) - 4096;
      });
      const original = samples(file);
      for (const reverse of [true, false]) {
        const out = join(dir, reverse ? 'reverse.wav' : 'forward.wav');
        await mix([{ ...cut(file), reverse }], 0.25, out, encode);
        const data = samples(out);
        assert.ok(data.subarray(end * 2).every((v) => v === 0));
        assert.ok(data.every((v) => Math.abs(v) < 7000));
        for (let ch = 0; ch < 2; ch++) {
          for (let i = 0; i < 192; i++) {
            assert.equal(data[(end - i - 1) * 2 + ch], original[(reverse ? 4800 + i : 8799 - i) * 2 + ch]);
          }
        }
      }
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });
