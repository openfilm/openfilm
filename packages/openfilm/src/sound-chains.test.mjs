// A clip's sound through its chain in the film's mix (media-tools.mjs mix, sound-render.mjs): the engine's own samples, in
// their place, whatever part of the film is asked for and wherever the clip was cut.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { audioClips, checkSound, mix, soundSources } from './media-tools.mjs';
import { RATE, clipChain } from './sound-engine.mjs';

const skip = spawnSync('ffmpeg', ['-version']).status === 0 ? false : 'needs ffmpeg';
const at = (/** @type {number} */ s) => Math.round(s * RATE);

/** A WAV of 32-bit floats, two sides. */
function wave([l, r]) {
  const data = new Float32Array(l.length * 2);
  for (let i = 0; i < l.length; i++) { data[2 * i] = l[i]; data[2 * i + 1] = r[i]; }
  const h = Buffer.alloc(44);
  h.write('RIFF'); h.writeUInt32LE(36 + data.byteLength, 4); h.write('WAVEfmt ', 8); h.writeUInt32LE(16, 16);
  h.writeUInt16LE(3, 20); h.writeUInt16LE(2, 22); h.writeUInt32LE(RATE, 24); h.writeUInt32LE(RATE * 8, 28);
  h.writeUInt16LE(8, 32); h.writeUInt16LE(32, 34); h.write('data', 36); h.writeUInt32LE(data.byteLength, 40);
  return Buffer.concat([h, Buffer.from(data.buffer)]);
}
function sides(/** @type {string} */ file) {
  const b = readFileSync(file), from = b.indexOf('data') + 8, n = Math.floor((b.length - from) / 8);
  const l = new Float32Array(n), r = new Float32Array(n);
  for (let i = 0; i < n; i++) { l[i] = b.readFloatLE(from + 8 * i); r[i] = b.readFloatLE(from + 8 * i + 4); }
  return [l, r];
}

/** Ten seconds of something said, on a note that moves, over a little noise; its right side quieter. */
function said() {
  const n = 10 * RATE, l = new Float32Array(n), r = new Float32Array(n);
  let phase = 0, seed = 7, a = 0;
  for (let i = 0; i < n; i++) {
    const t = i / RATE, u = (t % 0.31) / 0.25, hz = 130 * 2 ** (0.15 * Math.sin(3 * t));
    phase += hz / RATE;
    seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff;
    a = 0.9 * a + 0.001 * (seed / 0x3fffffff - 1);
    let v = 0;
    if (u < 1 && t % 2.5 < 1.9) for (let h = 1; h <= 20; h++) v += Math.sin(2 * Math.PI * h * phase) / (h * (1 + ((h * hz - 600 - 300 * Math.sin(5 * t)) / 200) ** 2)) + 0.05 * Math.sin(2 * Math.PI * h * phase + h) / h;
    l[i] = 0.4 * v * Math.max(0, Math.sin(Math.PI * Math.min(1, u))) ** 0.6 + a;
    r[i] = 0.6 * l[i] + a;
  }
  return [l, r];
}

const CHAINS = {
  cleaned: [{ name: 'clean', noise: 0.5, echo: 0.3 }, { name: 'voice', amount: 0.5 }],
  changed: [{ name: 'channels', take: 'swap' }, { name: 'shift', pitch: 4, timbre: 2 }, { name: 'equalizer', low: 3, mid: 0, high: 2 }, { name: 'place', place: 'hall', amount: 0.5 }],
};
const sound = said();
let dir = '';
before(() => { dir = mkdtempSync(join(tmpdir(), 'openfilm-chains-')); writeFileSync(join(dir, 'said.wav'), wave(sound)); });
after(() => rmSync(dir, { recursive: true, force: true }));

test('voice cleanup keeps the inspector chain, role and source timing when a preview starts mid-clip', () => {
  const cleanup = { name: 'voice-clean', amount: 0.35 };
  const chain = [cleanup, { name: 'channels', take: 'swap' }];
  const clip = { src: 'said.wav', role: 'voice', chain, from: 1, to: 9, at: 1, speed: 2, preservesPitch: false, joined: [1, 0] };
  const [source] = soundSources(dir, 'index.html', [clip], 2);
  assert.deepEqual([source.role, source.chain, source.from, source.skip, source.preservesPitch, source.joined],
    ['voice', chain, 3, 1, false, [1, 0]]);
  for (const amount of [-1, 1.1, '0.4']) {
    assert.throws(() => checkSound({ ...clip, chain: [...CHAINS.cleaned, { ...cleanup, amount }] }), /invalid voice cleanup/);
  }
  assert.throws(() => checkSound({ ...clip, chain: [...chain, cleanup] }), /invalid voice cleanup/);
});

/** The film of these sounds from second `from` on, `seconds` long. */
async function film(sounds, seconds, from = 0) {
  const out = join(dir, 'out.wav');
  await mix(audioClips(dir, 'index.html', sounds.map((s) => ({ src: 'said.wav', volume: 1, ...s })), from), seconds, out, ['-c:a', 'pcm_f32le']);
  return sides(out);
}
/** The largest difference between two sounds over `n` frames, from `a0` in the one and `b0` in the other. */
function apart(a, a0, b, b0, n) {
  let worst = 0;
  for (const c of [0, 1]) for (let i = 0; i < n; i++) worst = Math.max(worst, Math.abs((a[c][a0 + i] ?? 0) - (b[c][b0 + i] ?? 0)));
  return worst;
}

test('a clip in the mix is its whole file through its chain, cut to the clip: every sample, in its place, then its volume and fades', { skip }, async () => {
  for (const [name, chain] of Object.entries(CHAINS)) {
    const from = 3.1, to = 7.4, place = 1.25;
    /* the file from its first sample on through the same processors; a room hears nothing of what was cut away */
    const straight = /** @type {import('./sound-engine.mjs').ClipChain} */ (clipChain(chain, RATE, 0, [at(from), at(to)]));
    const [l, r] = sound.map((c) => { const x = new Float32Array(c.length + straight.latency); x.set(c); return x; });
    for (let i = 0; i < l.length; i += 4096) { const a = l.subarray(i, i + 4096), b = r.subarray(i, i + 4096); straight.process(a, b, a, b); }
    const heard = await film([{ at: place, from, to, chain }], 7);
    assert.equal(heard[0].length, at(7));
    assert.ok(apart(heard, at(place), [l, r], at(from) + straight.latency, at(to - from)) < 1e-6, name);
    assert.ok(heard.every((c) => c.subarray(0, at(place)).every((v) => v === 0) && c.subarray(at(place + to - from)).every((v) => v === 0)), `${name}: nothing outside the clip`);
    const quieter = await film([{ at: place, from, to, chain, volume: 0.5, fade: [0.5, 1] }], 7);
    for (const s of [0, 0.25, 0.5, 2, 3.8, 4.2]) {
      const i = at(place + s) + 5, g = 0.5 * Math.min(1, (s + 5 / RATE) / 0.5, 4.3 - s - 5 / RATE);
      assert.ok(Math.abs(quieter[0][i] - heard[0][i] * g) < 1e-5, `${name}: ${s} s into it`);
    }
  }
});

test('any part of the film has the samples the whole has there: at every speed, backwards, its pitch gone with its speed', { skip, timeout: 300_000 }, async () => {
  for (const [name, clip] of Object.entries({
    'as it is': { from: 1, to: 9 }, slower: { from: 1, to: 7, speed: 0.8 }, faster: { from: 0.2, to: 9.8, speed: 1.5 }, 'as a tape': { from: 1, to: 9, speed: 1.25, preservesPitch: false },
    backwards: { from: 1, to: 9, reverse: true }, 'backwards and slower': { from: 1, to: 7, speed: 0.8, reverse: true },
  })) {
    const sounds = [{ at: 0.5, ...clip, chain: [...CHAINS.cleaned, ...CHAINS.changed] }], whole = await film(sounds, 8);
    assert.ok(whole[0].some((v) => Math.abs(v) > 0.05), name);
    for (const from of [2.5, 5.2]) assert.ok(apart(whole, at(from), await film(sounds, 2.5, from), 0, at(2.5)) < 1e-6, `${name}, from ${from} s`);
  }
});

test('a clip cut in two in the middle of a word and left where it is sounds as it did; alone, it does not hear what was cut away', { skip, timeout: 300_000 }, async () => {
  for (const [name, chain] of Object.entries(CHAINS)) {
    const one = { at: 0.5, from: 1, to: 9, chain }, cut = 3.137;
    const whole = await film([one], 9);
    const halves = await film([{ ...one, to: cut, joined: [0, 4] }, { ...one, at: 0.5 + cut - 1, from: cut, joined: [cut - 1, 0] }], 9);
    assert.ok(apart(whole, 0, halves, 0, at(9)) < 1e-6, `${name} cut in two`);
  }
  /* the second half by itself: its words the same from the first on, but for the room, which starts there */
  const second = { at: 0, from: 3.137, to: 9, chain: CHAINS.cleaned };
  assert.ok(apart(await film([second], 5), 0, await film([{ ...second, from: 1, to: 9 }], 8), at(2.137), at(5)) < 1e-6);
});
