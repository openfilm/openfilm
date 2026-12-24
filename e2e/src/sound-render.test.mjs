import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { mix } from '../../plugins/film/lib/shared.mjs';
import { CEILING_DB, RATE, dbGain, defineProcessor, limiterHistory, limiterLatency } from '../../packages/openfilm/src/sound-engine.mjs';

const hasFfmpeg = (() => { try { execFileSync('ffmpeg', ['-version'], { stdio: 'ignore' }); return true; } catch { return false; } })();
const skip = { skip: !hasFfmpeg && 'no ffmpeg', timeout: 120_000 };
const F32 = ['-c:a', 'pcm_f32le'];

/** A WAV from an aevalsrc expression (one per channel, `|` between). @param {string} file @param {string} expr @param {number} seconds */
const wav = (file, expr, seconds, channels = 'stereo') => {
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', `aevalsrc=exprs='${expr}':s=48000:d=${seconds}:c=${channels}`, '-c:a', 'pcm_f32le', file]);
  return file;
};

/** A file's sound as it is stored: left and right, 32-bit float. @param {string} file */
function samples(file) {
  const raw = execFileSync('ffmpeg', ['-v', 'error', '-i', file, '-f', 'f32le', '-ac', '2', '-'], { maxBuffer: 1 << 28 });
  const f = new Float32Array(new Uint8Array(raw).buffer);
  const l = new Float32Array(f.length / 2), r = new Float32Array(f.length / 2);
  for (let i = 0; i < l.length; i++) { l[i] = f[2 * i]; r[i] = f[2 * i + 1]; }
  return [l, r];
}

const same = (/** @type {Float32Array} */ a, /** @type {Float32Array} */ b) => a.length === b.length && Buffer.compare(Buffer.from(a.buffer, a.byteOffset, a.byteLength), Buffer.from(b.buffer, b.byteOffset, b.byteLength)) === 0;
const peak = (/** @type {Float32Array[]} */ chs) => chs.reduce((m, c) => c.reduce((a, v) => Math.max(a, Math.abs(v)), m), 0);

/**
 * The preview's worklet module (plugins/film/src/player/sound-worklet.ts) loaded in Node, as the audio thread loads it:
 * its processors by name, `sampleRate` and `currentFrame` given as that scope gives them.
 * @returns {Promise<Map<string, new (options: object) => { port: { onmessage: ((e: { data: unknown }) => void) | null }, process(inputs: Float32Array[][], outputs: Float32Array[][]): boolean }>>}
 */
async function worklet() {
  const processors = new Map();
  const scope = /** @type {Record<string, unknown>} */ (globalThis);
  scope.AudioWorkletProcessor ??= class { port = { onmessage: null, postMessage() {} }; };
  scope.registerProcessor = (/** @type {string} */ name, /** @type {unknown} */ processor) => processors.set(name, processor);
  scope.sampleRate = RATE;
  scope.currentFrame = 0;
  await import(`../../plugins/film/src/player/sound-worklet.ts?${Math.random()}`);
  return processors;
}

/**
 * What the preview's bus hears of `mix` ([left, right]): the processor run block after block, 128 frames each, as the
 * audio thread runs it, `currentFrame` moving on; `before` is called with the processor first. The frames it gave,
 * from its start (the bus's latency later than the sound).
 * @param {[Float32Array, Float32Array]} mix @param {number} frames
 * @param {(p: { port: { onmessage: ((e: { data: unknown }) => void) | null } }) => void} [before]
 */
async function heard(mix, frames, before) {
  const Bus = (await worklet()).get('openfilm-bus');
  assert.ok(Bus, 'the module registers the bus');
  const p = new Bus({ processorOptions: { gainDb: 0 } });
  before?.(p);
  const outL = new Float32Array(frames), outR = new Float32Array(frames);
  const scope = /** @type {Record<string, unknown>} */ (globalThis);
  for (let at = 0; at < frames; at += 128) {
    scope.currentFrame = at;
    const block = (/** @type {Float32Array} */ c) => { const b = new Float32Array(128); b.set(c.subarray(at, at + 128)); return b; };
    const out = [new Float32Array(128), new Float32Array(128)];
    /* past the mix's end nothing plays into it: no channels, as a browser gives it */
    p.process([at < mix[0].length ? [block(mix[0]), block(mix[1])] : []], [out]);
    outL.set(out[0].subarray(0, Math.min(128, frames - at)), at);
    outR.set(out[1].subarray(0, Math.min(128, frames - at)), at);
  }
  return [outL, outR];
}

test('a film\'s sound exported is what the preview\'s worklet makes of the same mix, sample for sample, from the start or from the middle', skip, async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'of-sound-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  /* a voice-like mono tone, a stereo chord a little later, and a bang near full scale over both at 1.5 s */
  const clips = [
    { file: wav(join(dir, 'voice.wav'), '0.45*sin(2*PI*180*t)*(0.6+0.4*sin(2*PI*3*t))', 3, 'mono'), at: 0, from: 0, volume: 1 },
    { file: wav(join(dir, 'chord.wav'), '0.3*(sin(2*PI*220*t)+sin(2*PI*330*t))|0.3*(sin(2*PI*277*t)+sin(2*PI*330*t))', 3), at: 0.5, from: 0, volume: 0.9 },
    { file: wav(join(dir, 'bang.wav'), '0.95*exp(-t*30)*sin(2*PI*90*t)', 0.3), at: 1.5, from: 0, volume: 1 },
  ];
  const seconds = 3.2;
  await mix(clips, seconds, join(dir, 'raw.wav'), F32);
  await mix(clips, seconds, join(dir, 'out.wav'), F32, { limit: true });
  const raw = samples(join(dir, 'raw.wav')), out = samples(join(dir, 'out.wav'));
  const n = Math.round(seconds * RATE);
  assert.equal(out[0].length, n, 'as long as the film');
  assert.ok(peak(raw) > 1, `the mix passes full scale: ${peak(raw)}`);
  assert.ok(peak(out) <= dbGain(CEILING_DB), `the export is under the ceiling: ${peak(out)}`);
  const lag = limiterLatency();
  const preview = await heard(/** @type {[Float32Array, Float32Array]} */ (raw), n + lag);
  assert.ok(same(preview[0].subarray(lag), out[0]) && same(preview[1].subarray(lag), out[1]), 'heard from the start: the same samples');
  /* played from 1.52 s (the bang just caught): the bus told to start anew there, fed the second before first */
  const at = Math.round(1.52 * RATE), start = 4800;
  const live = /** @type {[Float32Array, Float32Array]} */ (raw.map((c) => { const b = new Float32Array(start + n - at); b.set(c.subarray(at), start); return b; }));
  const warm = raw.map((c) => c.slice(at - RATE, at));
  const history = limiterHistory(warm[0], warm[1], 0, RATE);
  const message = structuredClone({ start, history }, { transfer: [history.l.buffer, history.r.buffer, history.peak.buffer, history.need.buffer] });
  const middle = await heard(live, start + n - at + lag, (p) => p.port.onmessage?.({ data: message }));
  assert.ok(same(middle[0].subarray(start + lag), out[0].subarray(at)) && same(middle[1].subarray(start + lag), out[1].subarray(at)), 'heard from the middle: the same samples');
});

test('a film that never reaches the ceiling exports its mix as it is, sample for sample', skip, async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'of-sound-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const clips = [
    { file: wav(join(dir, 'a.wav'), '0.3*sin(2*PI*220*t)', 2, 'mono'), at: 0.25, from: 0.1, to: 1.6, volume: 0.8, fade: { in: 0.2, out: 0.3, length: 1.5, skip: 0 } },
    { file: wav(join(dir, 'b.wav'), '0.2*sin(2*PI*330*t)|0.25*sin(2*PI*440*t)', 2), at: 0, from: 0, volume: 1, speed: 1.5 },
  ];
  await mix(clips, 2, join(dir, 'raw.wav'), F32);
  await mix(clips, 2, join(dir, 'out.wav'), F32, { limit: true });
  const raw = samples(join(dir, 'raw.wav')), out = samples(join(dir, 'out.wav'));
  assert.ok(same(out[0], raw[0]) && same(out[1], raw[1]));
});

test('a clip\'s chain runs on its sound before its volume and fades, in the export\'s mix', skip, async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'of-sound-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  defineProcessor('test-half', () => ({
    process(inL, inR, outL, outR) { for (let i = 0; i < inL.length; i++) { outL[i] = inL[i] * 0.5; outR[i] = inR[i] * 0.5; } },
  }));
  const tone = wav(join(dir, 'tone.wav'), '0.4*sin(2*PI*220*t)', 3, 'mono');
  const other = { file: wav(join(dir, 'other.wav'), '0.2*sin(2*PI*330*t)|0.1*sin(2*PI*330*t)', 3), at: 0, from: 0, volume: 1 };
  const clip = { file: tone, at: 0.5, from: 0.5, to: 2.5, volume: 0.8, fade: { in: 0.3, out: 0.5, length: 2, skip: 0 } };
  await mix([other, { ...clip, chain: [{ name: 'test-half' }] }], 3, join(dir, 'chained.wav'), F32);
  await mix([other, { ...clip, volume: 0.4 }], 3, join(dir, 'halved.wav'), F32);
  const a = samples(join(dir, 'chained.wav')), b = samples(join(dir, 'halved.wav'));
  assert.equal(a[0].length, b[0].length);
  let most = 0;
  for (const c of [0, 1]) for (let i = 0; i < a[c].length; i++) most = Math.max(most, Math.abs(a[c][i] - b[c][i]));
  /* the same sound but for rounding: the chain halves it, as half the volume does */
  assert.ok(most < 1e-6, `differs by ${most}`);
  assert.ok(peak([a[0].subarray(RATE, 2 * RATE)]) > 0.3, 'it is there');
  /* through the bus too, the clip going on past the film's end */
  await mix([other, { ...clip, at: 2, chain: [{ name: 'test-half' }] }], 3, join(dir, 'late.wav'), F32, { limit: true });
  await mix([other, { ...clip, at: 2, volume: 0.4 }], 3, join(dir, 'late-halved.wav'), F32, { limit: true });
  const c = samples(join(dir, 'late.wav')), d = samples(join(dir, 'late-halved.wav'));
  assert.equal(c[0].length, 3 * RATE);
  assert.ok(c[0].every((v, i) => Math.abs(v - d[0][i]) < 1e-6), 'the same but for rounding');
  await assert.rejects(mix([{ ...clip, chain: [{ name: 'test-none' }] }], 3, join(dir, 'none.wav'), F32), /no sound processor named "test-none"/);
});

test('a Mac AAC cut starts where the preview starts after a decoder-discarded priming packet', { ...skip, skip: process.platform !== 'darwin' || !hasFfmpeg }, async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'of-aac-clock-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  // One silent 32 kHz mono AAC-LC block with a FAAC fill element. Its container starts at zero,
  // but the decoder discards it. The following signal is generated locally and has no edit list.
  const primer = Buffer.from('fff1544003bffcde0400006c69626661616320312e323800000230400e', 'hex');
  const tone = execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'aevalsrc=0.3*sin(2*PI*(200*t+80*t*t)):s=32000:d=3',
    '-ac', '1', '-flags:a', '+bitexact', '-c:a', 'aac', '-f', 'adts', '-']);
  const raw = join(dir, 'speech.aac'), source = join(dir, 'speech.m4a');
  writeFileSync(raw, Buffer.concat([primer, tone]));
  execFileSync('ffmpeg', ['-v', 'error', '-i', raw, '-c:a', 'copy', '-use_editlist', '0', source]);
  // Read PCM consecutively and index it from the first sample the decoder actually produces.
  const expected = execFileSync('ffmpeg', ['-v', 'error', '-i', source, '-af', 'aresample=48000', '-ac', '1', '-f', 'f32le', '-']);
  const reference = new Float32Array(Uint8Array.from(expected).buffer);
  for (const from of [0, 1]) {
    const file = join(dir, 'cut-' + from + '.wav');
    await mix([{ file: source, from, to: from + 1, at: 0, volume: 1 }], 1, file, F32);
    const [left, right] = samples(file);
    assert.equal(left.length, RATE);
    assert.ok(same(left, right));
    let error = 0;
    for (let i = RATE / 8; i < RATE * 7 / 8; i++) error += (left[i] - reference[from * RATE + i]) ** 2;
    assert.ok(Math.sqrt(error / (RATE * 3 / 4)) < 0.001, 'the cut matches the source PCM at its original playhead');
  }
});

test('a sustained tenfold slowdown keeps its audible end while a deliberate quiet end stays quiet on Mac', { ...skip, skip: process.platform !== 'darwin' || !hasFfmpeg }, async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'of-slow-end-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  for (const quiet of [false, true]) {
    const carrier = '0.22*sin(2*PI*500*t)';
    const source = wav(join(dir, quiet ? 'quiet.wav' : 'note.wav'), quiet ? `if(lt(t,1.18),${carrier},0)` : carrier, 1.5, 'mono');
    const out = join(dir, quiet ? 'quiet-mix.wav' : 'note-mix.wav');
    await mix([{ file: source, at: 0, from: 0.2, to: 1.2, speed: 0.1, volume: 1 }], 10.2, out, F32);
    const [left, right] = samples(out);
    assert.ok(same(left, right));
    assert.equal(left.length, Math.round(10.2 * RATE));
    const tail = peak([left.subarray(10 * RATE - 480, 10 * RATE)]);
    if (quiet) assert.equal(tail, 0);
    else {
      assert.ok(tail > 0.1, 'the note is audible up to its authored cut');
      const window = left.subarray(10 * RATE - 4800, 10 * RATE);
      // At 500 Hz the last 100 ms contain 50 positive-going cycles.
      let crossings = 0;
      for (let i = 1; i < window.length; i++) if (window[i - 1] <= 0 && window[i] > 0) crossings++;
      assert.ok(Math.abs(crossings - 50) <= 1, 'the final sound keeps its pitch');
    }
    assert.equal(peak([left.subarray(10 * RATE)]), 0);
  }
});

test('a Mac cut preserves sub-millisecond gaps and overlaps in a sample-clock AAC track', { ...skip, skip: process.platform !== 'darwin' || !hasFfmpeg }, async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'of-short-aac-gaps-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const clean = join(dir, 'original.m4a');
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i',
    'aevalsrc=0.2*sin(2*PI*(300*t+60*t*t))|0.3*sin(2*PI*(1400*t+210*t*t)):s=48000:d=4',
    '-c:a', 'aac', '-b:a', '192k', clean]);
  const reference = samples(clean);
  // Change packet timestamps only. Compare each channel to the continuous decode,
  // offset by the exact accumulated duration at three independent interior points.
  for (const sign of ['+', '-']) {
    const src = join(dir, 'clock' + sign + '.m4a');
    const delta = (key) => sign + '14*gte(' + key + '\\,67584)' + sign + '5*gte(' + key + '\\,110592)';
    execFileSync('ffmpeg', ['-v', 'error', '-i', clean, '-c:a', 'copy', '-bsf:a',
      'setts=pts=PTS' + delta('PTS') + ':dts=DTS' + delta('DTS'), src]);
    const cut = join(dir, 'cut' + sign + '.wav');
    await mix([{ file: src, from: 1, to: 3, at: 0, volume: 1 }], 2, cut, F32);
    const audio = samples(cut);
    for (const [channel, track] of audio.entries()) {
      assert.equal(track.length, 2 * RATE);
      for (const [start, gap] of [[4096, 0], [32000, 14], [74000, 19]]) {
        const shift = sign === '+' ? gap : -gap;
        let error = 0;
        for (let i = start; i < start + 8192; i++) error += (track[i] - reference[channel][RATE + i - shift]) ** 2;
        assert.ok(Math.sqrt(error / 8192) < 0.001, 'channel ' + channel + ' after ' + shift + ' samples of discontinuity');
      }
    }
  }
});

test('adjacent WAV edits preserve exact samples, discarded source gaps, mono gain and a second input', skip, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'pcm-edits-'));
  try {
    const clips = [];
    const left = new Float32Array(RATE), right = new Float32Array(RATE);
    for (const channels of [1, 2]) {
      const file = join(dir, `recording-${channels}.wav`);
      const raw = Buffer.alloc(2 * channels * RATE * 3);
      for (let i = 0; i < raw.length / 2; i++) raw.writeInt16LE((i * 29) % 16001 - 8000, 2 * i);
      const header = Buffer.from('524946460000000057415645666d7420100000000100000080bb000000000000000010006461746100000000', 'hex');
      header.writeUInt32LE(raw.length + 36, 4);
      header.writeUInt16LE(channels, 22);
      header.writeUInt32LE(2 * channels * RATE, 28);
      header.writeUInt16LE(2 * channels, 32);
      header.writeUInt32LE(raw.length, 40);
      writeFileSync(file, Buffer.concat([header, raw]));
      let from = RATE + (channels === 1 ? 37 : 0), at = 31 * channels;
      for (let i = 0; i < 16; i++) {
        const frames = 2017 + i;
        clips.push({ file, channels, volume: 0.5, at: at / RATE, from: from / RATE, to: (from + frames) / RATE });
        for (let k = 0; k < frames; k++) {
          const j = 2 * (from + k) * channels;
          left[at + k] += raw.readInt16LE(j) / 65536;
          right[at + k] += raw.readInt16LE(j + 2 * (channels - 1)) / 65536;
        }
        from += frames + (i % 2 ? 277 : 0);
        at += frames;
      }
    }
    const out = join(dir, 'edits.wav');
    await mix(clips, 1, out, F32);
    const [l, r] = samples(out);
    assert.ok(same(l, left) && same(r, right));
    // An unwritable temporary directory must not break the original mixer.
    if (process.platform === 'darwin') {
      const previous = process.env.TMPDIR;
      try {
        process.env.TMPDIR = clips[0].file; // a regular file, even for a privileged user
        await mix(clips, 1, out, F32);
        const [a, b] = samples(out);
        assert.ok(same(a, left) && same(b, right));
      } finally {
        if (previous === undefined) delete process.env.TMPDIR;
        else process.env.TMPDIR = previous;
      }
    }
    // A loop and a timeline gap cannot be collapsed. Compare against the general path.
    const loop = clips.slice(0, 16).map((_, i) => ({ ...clips[i % 8], at: clips[i % 8].at + (i < 8 ? 0 : (8 * 2017 + 28) / RATE + 0.125) }));
    await mix(loop, 1, out, F32);
    const [a, b] = samples(out);
    const off = 31 + 8 * 2017 + 28 + RATE / 8;
    assert.ok(same(a, b) && same(a.subarray(31, 31 + 16000), a.subarray(off, off + 16000)));
    assert.ok(a.subarray(off - 5500, off).every(v => v === 0));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('WAV cut optimization preserves interleaved summation and final 16-bit rounding', skip, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'pcm-rounding-'));
  const previous = process.env.TMPDIR;
  try {
    const files = [0, 1, 2].map(k => {
      const file = join(dir, `track-${k}.wav`);
      const data = Buffer.alloc(44 + 4 * 16000);
      Buffer.from('524946460000000057415645666d7420100000000100020080bb000000ee0200040010006461746100000000', 'hex').copy(data);
      data.writeUInt32LE(data.length - 8, 4);
      data.writeUInt32LE(data.length - 44, 40);
      for (let j = 0; j < 32000; j++) data.writeInt16LE((j * (197 + 2 * k) + 3001 * k) % 14147 - 7073, 44 + 2 * j);
      writeFileSync(file, data);
      return file;
    });
    const edits = Array.from({ length: 8 }, (_, i) => ({
      file: files[0], channels: 2, from: (320 + 1261 * i) / RATE, to: (1520 + 1261 * i) / RATE, at: 1200 * i / RATE, volume: 0.73,
    }));
    const bed = { file: files[1], channels: 2, from: 0, to: 0.2, at: 0, volume: 0.49 };
    const unit = edits.map(c => ({ ...c, volume: 1 }));
    const out = join(dir, 'render.wav');
    for (const { limit, clips, name } of [
      { limit: true, clips: [edits[0], bed, { ...bed, file: files[2], volume: 0.91 }, ...edits.slice(1)], name: 'interleaved' },
      { limit: false, clips: [...unit, bed], name: 'other input with gain' },
      { limit: false, clips: edits.map(c => ({ ...c, volume: 0.5 })), name: 'gain at half steps' },
      { limit: false, clips: unit, name: 'unit gain' },
    ]) {
      const renders = [];
      const floats = [];
      // On arm64, FFmpeg 9.1 can quantize the very same mix differently at
      // packet boundaries with a second, fractional-gain input. Compare its
      // native float mix too, and use one scalar conversion for the s16 check.
      const compareGain = name === 'other input with gain' && process.platform === 'darwin' && process.arch === 'arm64';
      const pcmCodec = compareGain ? ['-cpuflags', '0', '-c:a', 'pcm_s16le'] : ['-c:a', 'pcm_s16le'];
      // A regular file as the temporary directory forces the general decoder.
      for (const tmp of [files[0], dir]) {
        process.env.TMPDIR = tmp;
        if (compareGain) {
          await mix(clips, 0.2, out, F32, { limit });
          floats.push(execFileSync('ffmpeg', ['-v', 'error', '-i', out, '-f', 'f32le', '-']));
        }
        await mix(clips, 0.2, out, pcmCodec, { limit });
        renders.push(execFileSync('ffmpeg', ['-v', 'error', '-i', out, '-f', 's16le', '-']));
      }
      if (compareGain) {
        assert.equal(floats[0].length, 9600 * 8);
        assert.ok(floats[0].equals(floats[1]), 'other input with gain before quantization');
      }
      assert.equal(renders[0].length, 9600 * 4);
      if (name === 'gain at half steps') {
        // Each half-integer has two nearest s16 values. Scalar and vector conversions can break
        // ties differently. Check every channel against its source, including exact pre-quantization gain.
        const source = readFileSync(files[0]);
        for (const tmp of [files[0], dir]) {
          process.env.TMPDIR = tmp;
          await mix(clips, 0.2, out, F32, { limit });
          const raw = execFileSync('ffmpeg', ['-v', 'error', '-i', out, '-f', 'f32le', '-']);
          assert.equal(raw.length, 9600 * 8);
          const pcm = renders[tmp === dir ? 1 : 0];
          assert.equal(pcm.length, 9600 * 4);
          for (const c of clips) {
            const start = Math.round(c.at * RATE) * 2, from = Math.round(c.from * RATE) * 2;
            for (let i = 0; i < 1200 * 2; i++) {
              const exact = source.readInt16LE(44 + (from + i) * 2) / 2;
              assert.equal(raw.readFloatLE((start + i) * 4), exact / 32768);
              const sample = pcm.readInt16LE((start + i) * 2);
              assert.ok(Math.abs(sample - exact) <= 0.5, 'nearest s16 at sample ' + (start + i));
            }
          }
        }
      } else {
        assert.ok(renders[0].equals(renders[1]), name);
      }
    }
  } finally {
    if (previous === undefined) delete process.env.TMPDIR;
    else process.env.TMPDIR = previous;
    rmSync(dir, { recursive: true, force: true });
  }
});

test('Mac repeated AAC keeps the exact decoded samples across loop boundaries and a one-sample gap', {
  ...skip, skip: process.platform !== 'darwin' || !hasFfmpeg,
}, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'openfilm-loop-'));
  try {
    for (const channels of [1, 2]) {
      const file = join(dir, `sound-${channels}.m4a`);
      execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i',
        'aevalsrc=0.3*sin(2*PI*379*t)|0.7*sin(2*PI*457*t):s=48000:d=0.6', '-ac', String(channels), '-c:a', 'aac', file]);
      const step = 0.375;
      const clips = Array.from({ length: 12 }, (_, i) => ({ file, channels, volume: 0.8, at: step * i, from: 0, to: step }));
      const render = async (rows, name) => {
        const path = join(dir, name + '.wav');
        await mix(rows, step * clips.length, path, F32, { limit: true });
        return samples(path);
      };
      // Reordering disjoint inputs rules out the repetition optimization without changing the timeline.
      const expected = await render([...clips].reverse(), 'reference');
      const actual = await render(clips, 'repeated');
      assert.equal(actual[0].length, 12 * step * RATE);
      assert.deepEqual(actual, expected);
      for (const change of [{ at: step * 3 + 1 / RATE }, { volume: 0.2 }, { to: step - 1 / RATE }]) {
        const edited = clips.map((c, i) => i === 3 ? { ...c, ...change } : c);
        const alternate = await render(edited, 'edit');
        assert.deepEqual(alternate, await render([...edited].reverse(), 'control'));
        assert.ok(alternate[0].some((value, i) => value !== expected[0][i]));
      }
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('Mac WAV edits skip padded metadata without moving a cut or copying tags into the mix', {
  ...skip, skip: process.platform !== 'darwin' || !hasFfmpeg,
}, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'wave-headers-'));
  try {
    const chunk = (name, data) => {
      const head = Buffer.alloc(8);
      head.write(name);
      head.writeUInt32LE(data.length, 4);
      return Buffer.concat([head, data, Buffer.alloc(data.length & 1)]);
    };
    const fmt = chunk('fmt ', Buffer.from('0100020080bb000000ee020004001000', 'hex'));
    const info = chunk('LIST', Buffer.concat([Buffer.from('INFO'), chunk('INAM', Buffer.from('location\0'))]));
    const input = Buffer.alloc(4 * RATE);
    for (let i = 0; i < RATE * 2; i++) input.writeInt16LE((i * 117) % 30001 - 15000, i * 2);
    const reference = [new Float32Array(RATE / 2), new Float32Array(RATE / 2)];
    for (let j = 0; j < 8; j++) {
      for (let k = 0; k < 3000; k++) for (const ch of [0, 1]) {
        reference[ch][j * 3000 + k] = input.readInt16LE((371 + j * 5011 + k) * 4 + 2 * ch) / 32768;
      }
    }
    for (const [index, chunks] of [[], [info], [chunk('JUNK', Buffer.alloc(7)), info], [chunk('JUNK', Buffer.alloc(65537))]].entries()) {
      const file = join(dir, index + '.wav');
      writeFileSync(file, chunk('RIFF', Buffer.concat([Buffer.from('WAVE'), fmt, ...chunks, chunk('data', input)])));
      const clips = Array.from({ length: 8 }, (_, i) => ({
        file, at: i / 16, from: (371 + i * 5011) / RATE, to: (3371 + i * 5011) / RATE, channels: 2, volume: 1,
      }));
      const out = join(dir, 'mix-' + index + '.wav');
      await mix(clips, 0.5, out, F32);
      assert.deepEqual(samples(out), reference);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('Mac PCM16 stems and the bus round fractional samples identically at both polarities', {
  ...skip, skip: process.platform !== 'darwin' || process.arch !== 'arm64' || !hasFfmpeg,
}, async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'pcm16-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = wav(join(dir, 'ties.wav'), '(mod(n,16)-8+0.5)/32768|(mod(n,16)-8+0.75)/32768', 0.25);
  const out = join(dir, 'delivery.wav');
  for (const limit of [true, false]) {
    await mix([{ file, channels: 2, from: 0, to: 0.25, at: 0, volume: 1 }], 0.25, out, ['-c:a', 'pcm_s16le'], { limit });
    const pcm = execFileSync('ffmpeg', ['-v', 'error', '-i', out, '-f', 's16le', '-']);
    assert.equal(pcm.length, 12000 * 4);
    for (let n = 0; n < 12000; n++) {
      const x = n % 16 - 8;
      assert.equal(pcm.readInt16LE(n * 4), x + (n & 1));
      assert.equal(pcm.readInt16LE(n * 4 + 2), x + 1);
    }
  }
});
