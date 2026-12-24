import { execFile } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { RATE } from './sound-engine.mjs';

/** Find a sustained periodic tail inside one short cut. The time stretcher can use it for
 * analysis at EOF without reading the next sound in the recording. Return 0 for changing
 * sounds, trailing silence, or disagreement between channels. */
function tailPeriod(samples, channels, stride = channels, maxPeriod = 2400) {
  const frames = samples.length / stride;
  const window = Math.max(960, Math.floor(frames / 2));
  const last = frames - window;
  if (last < 1) return 0;
  const maxLag = Math.min(last, maxPeriod);
  const tolerance = Array(channels).fill(0);
  for (let c = 0; c < channels; c++) {
    let energy = 0;
    for (let i = last; i < frames; i++) energy += samples[i * stride + c] ** 2;
    if (!Number.isFinite(energy)) return 0;
    tolerance[c] = energy * 0.012 ** 2;
  }
  if (tolerance.every((v) => v < window * (0.00005 * 0.012) ** 2)) return 0;
  for (let lag = 1; lag <= maxLag; lag++) {
    let ok = true;
    for (let c = 0; c < channels && ok; c++) {
      const limit = Math.max(window * 1e-14, tolerance[c]);
      const far = Math.floor(last / lag) * lag;
      const maxSquare = limit / window * 9;
      let error = 0;
      // Most lags fail on their first few samples.
      for (let i = last; i < frames; i++) {
        const d = samples[i * stride + c] - samples[(i - lag) * stride + c];
        const distant = samples[i * stride + c] - samples[(i - far) * stride + c];
        if (d * d > maxSquare || distant * distant > maxSquare) { ok = false; break; }
        error += Math.max(d * d, distant * distant);
        if (error > limit) { ok = false; break; }
      }
    }
    if (ok) return lag;
  }
  return 0;
}

/** Check for a steady, unpitched bed before splicing any part of a short recording.
 * Reject silence, fades, tonal material, impulses, and peaks without overlap headroom.
 * The dry probe has two audio channels and a validity channel. */
function stationaryNoise(dry, length) {
  for (let ch = 0; ch < 2; ch++) {
    let energy = 0;
    for (let i = 0; i < length; i++) {
      const v = dry[i * 3 + ch];
      if (!Number.isFinite(v) || Math.abs(v) > 0.7) return false;
      energy += v * v;
    }
    if (energy < length * 1e-8) return false;
    for (let end = length; end > 0; end -= 240) {
      const start = Math.max(0, end - 240);
      let sum = 0;
      for (let i = start; i < end; i++) sum += dry[i * 3 + ch] ** 2;
      const ratio = sum * length / (energy * (end - start));
      if (ratio < 0.5 || ratio > 2) return false;
    }
    for (let lag = 1; lag <= 32; lag++) {
      let correlation = 0;
      for (let i = lag; i < length; i++) correlation += dry[i * 3 + ch] * dry[(i - lag) * 3 + ch];
      if (Math.abs(correlation) > 0.15 * energy) return false;
    }
  }
  return true;
}

/** atempo may move an isolated attack by an entire analysis window or stop before
 * the end of a noisy cut. Work only inside the selected, already oriented source.
 * Return a corrected frame count, or zero to keep the ordinary stretch. */
function alignHalfSpeed(dry, wet, length) {
  const stop = length * 2;
  const silent = (i) => dry[3 * i] === 0 && dry[3 * i + 1] === 0;
  let first = 0, last = length;
  while (first < length && silent(first)) first++;
  if (first === length) return 0;
  while (silent(last - 1)) last--;
  // One isolated transient of at most 3 ms. Stretch the surrounding digital
  // silence and keep the attack, its stereo phase and its pitch intact.
  if (last - first <= 144) {
    for (let i = first; i < last; i++) if (silent(i)) return 0;
    wet.fill(0);
    wet.set(dry.subarray(3 * first, 3 * last), 3 * first * 2);
    return stop;
  }

  let end = stop;
  while (end && wet[3 * (end - 1) + 2] === 0) end--;
  const overlap = 240; // 5 ms at the mix rate
  if (end >= stop || end - overlap < length || !stationaryNoise(dry, length)) return 0;
  // Keep the stretch up to the missing tail. Crossfade into the end of the
  // original cut at unity rate, never sampling across the edit.
  for (let i = end - overlap; i < stop; i++) {
    const angle = Math.min(1, (i - end + overlap + 1) / overlap) * Math.PI / 2;
    for (let ch = 0; ch < 2; ch++) {
      const j = 3 * i + ch;
      wet[j] = wet[j] * Math.cos(angle) + dry[j - 3 * length] * Math.sin(angle);
    }
  }
  return stop;
}

const runTool = promisify(execFile);
const tail = Symbol('verified tempo tail');

/** A short WAV for the FFmpeg mix. All clips in this batch share one read of this local file. */
function floatWave(data) {
  const h = Buffer.alloc(44);
  h.write('RIFF'); h.writeUInt32LE(36 + data.byteLength, 4); h.write('WAVEfmt ', 8); h.writeUInt32LE(16, 16);
  h.writeUInt16LE(3, 20); h.writeUInt16LE(2, 22); h.writeUInt32LE(RATE, 24); h.writeUInt32LE(RATE * 8, 28);
  h.writeUInt16LE(8, 32); h.writeUInt16LE(32, 34); h.write('data', 36); h.writeUInt32LE(data.byteLength, 40);
  return Buffer.concat([h, Buffer.from(data.buffer, data.byteOffset, data.byteLength)]);
}

/** Decode each short input once. Pack both its dry samples for endpoint analysis and its usual
 * atempo output, before volume, fades and the mix bus. A third channel marks real samples so EOF
 * or an inaccurate seek cannot pass as a complete source window. */
async function prepareTempoBatch(batch, file, { signal, audioDirection, soundIndex, audioInput }) {
  const inputs = [], filters = [], labels = [];
  let frames = 0;
  for (const [i, part] of batch.entries()) {
    const { clip, length } = part;
    const input = audioInput(clip);
    inputs.push(...input.seek, '-vn', '-threads', '1', '-i', clip.file);
    filters.push(`[${i}:a:${soundIndex(clip.stream)}]${input.trim}${audioDirection(clip)},asplit=2[d${i}][w${i}]`);
    const pack = `aeval=val(0)|val(${clip.channels - 1})|1:channel_layout=3.0,aformat=channel_layouts=3.0`;
    for (const [prefix, count, stretch] of [['d', length + 1, ''], ['w', part.target + 1, 'atempo=0.5,']]) {
      const label = `[p${prefix}${i}]`;
      filters.push(`[${prefix}${i}]${stretch}aresample=${RATE},${pack},atrim=end_sample=${count},apad=whole_len=${count},asetpts=N/SR/TB${label}`);
      labels.push(label); frames += count;
    }
  }
  filters.push(`${labels.join('')}concat=n=${labels.length}:v=0:a=1[out]`);
  const bytes = frames * 3 * 4;
  const { stdout } = await runTool('ffmpeg', ['-nostdin', '-v', 'error', ...inputs, '-filter_complex_threads', '1',
    '-filter_complex', filters.join(';'), '-map', '[out]', '-c:a', 'pcm_f32le', '-f', 'f32le', 'pipe:1'],
    { encoding: 'buffer', maxBuffer: bytes + 16, timeout: 15000, signal, windowsHide: true });
  if (stdout.byteLength !== bytes) return;
  const pcm = new Float32Array(stdout.buffer, stdout.byteOffset, bytes / 4);
  const packed = new Float32Array(frames * 2);
  const uses = [];
  let offset = 0, used = 0;
  for (const part of batch) {
    const { length, target } = part;
    const dry = pcm.subarray(offset, offset + (length + 1) * 3);
    offset += dry.length;
    const wet = pcm.subarray(offset, offset + (target + 1) * 3);
    offset += wet.length;
    if (dry[(length - 1) * 3 + 2] !== 1 || dry[length * 3 + 2] !== 0) continue;
    const period = tailPeriod(dry.subarray(0, length * 3), 2, 3);
    const aligned = process.platform === 'darwin' && !period && part.exact
      ? alignHalfSpeed(dry, wet, length) : 0;
    // The probe is already in playback order. Unmodified reversed sounds
    // must keep their original decoder and clock.
    if (part.clip.reverse && !aligned) continue;
    let count = aligned || (period ? length : target);
    while (count && !aligned && !period && wet[(count - 1) * 3 + 2] === 0) count--;
    if (!count) continue;
    const samples = period ? dry : wet;
    const start = used;
    for (let i = 0; i < count; i++) {
      packed[2 * used] = samples[3 * i];
      packed[2 * used + 1] = samples[3 * i + 1];
      used++;
    }
    uses.push({ clip: part.clip, period, start, length, count });
  }
  if (!used) return;
  writeFileSync(file, floatWave(packed.subarray(0, used * 2)));
  for (const { clip, period, start, length, count } of uses) {
    const at = Math.round(clip.at * RATE);
    const target = Math.round((clip.at + (clip.to - (clip.from ?? 0)) / clip.speed) * RATE) - at;
    if (clip.reverse) clip.reverse = false;
    clip.file = file; clip.stream = 1; clip.channels = 2;
    clip.from = start / RATE;
    clip.to = (start + (period ? count : Math.min(count, target))) / RATE;
    if (period) clip[tail] = { frames: length, period, target };
    else clip.speed = 1;
  }
}

// At extreme slowdown the last atempo window can extend beyond a finite cut. Only feed
// complete source cycles when the actual endpoint has a common period across its channels.
const sustainedEnd = Symbol('sustained end of slow cut');
async function slowPeriod(clip, { signal, audioInput, soundIndex, audioDirection }) {
  const from = clip.reverse ? clip.from ?? 0 : clip.to - 0.24;
  const cut = { ...clip, from, to: from + 0.24 };
  const input = audioInput(cut);
  const samples = 11520; // 240 ms at the mix rate, independent of the file's rate.
  try {
    const { stdout } = await runTool('ffmpeg', ['-nostdin', '-v', 'error', ...input.seek, '-vn', '-threads', '1', '-i', clip.file,
      '-map', `0:a:${soundIndex(clip.stream)}`, '-af', input.trim + audioDirection(cut) + ',aresample=48000',
      '-t', '0.24', '-ac', String(clip.channels), '-f', 'f32le', '-'],
    { signal, timeout: 5000, maxBuffer: samples * clip.channels * 4 + 16, encoding: 'buffer', windowsHide: true });
    if (stdout.byteLength !== samples * clip.channels * 4) return;
    const values = new Float32Array(stdout.buffer, stdout.byteOffset, samples * clip.channels);
    return tailPeriod(values, clip.channels, clip.channels, 4800);
  } catch { signal?.throwIfAborted(); }
}

/** Extend atempo's lookahead with complete, phase-continuous cycles from the selected cut.
 * Keep the main branch at its native sample rate. The finite, short tail bounds aloop's buffer. */
export function slowEndGuard(clip, index) {
  const period = clip[sustainedEnd];
  if (!period) return '';
  const span = Number((clip.to - (clip.from ?? 0)).toFixed(9));
  const block = Math.max(1, Math.round(1024 / period)) * period / RATE;
  const original = `slowOriginal${index}`, end = `slowEnd${index}`, guard = `slowGuard${index}`;
  return `,asplit=2[${original}][${end}];` +
    `[${end}]atrim=start=${Number((span - block).toFixed(9))}:end=${span},asetpts=N/SR/TB,` +
    `aloop=loop=${Math.ceil(0.12 / block) + 1}:size=65536,atrim=end=0.12[${guard}];` +
    `[${original}][${guard}]concat=n=2:v=0:a=1`;
}

/** Prepare isolated, precisely bounded half-speed cuts. Other uses of a stream must keep their
 * shared source clock; independently seeking an AAC cut can change its decoded leading samples. */
export async function prepareTempoTails(clips, options) {
  if (process.platform === 'darwin') {
    const ends = new Map();
    for (const clip of clips) {
      if (!(clip.speed > 0 && clip.speed < 0.5) || clip.preservesPitch === false || !(clip.to - (clip.from ?? 0) >= 0.24) || ![1, 2].includes(clip.channels)) continue;
      const time = clip.reverse ? clip.from ?? 0 : clip.to;
      const key = JSON.stringify([clip.file, options.soundIndex(clip.stream), clip.channels, Boolean(clip.reverse), time]);
      const group = ends.get(key);
      if (group) group.push(clip);
      else ends.set(key, [clip]);
    }
    const groups = [...ends.values()];
    for (let i = 0; i < groups.length; i += 4) {
      options.signal?.throwIfAborted();
      await Promise.all(groups.slice(i, i + 4).map(async (group) => {
        const period = await slowPeriod(group[0], options);
        if (period) {
          for (const clip of group) clip[sustainedEnd] = period;
        }
      }));
    }
  }
  const eligible = (c) => c.speed === 0.5 && c.preservesPitch !== false && (!c.reverse || process.platform === 'darwin');
  if (!clips.some(eligible)) return;
  const soundKey = (c) => JSON.stringify([c.file, options.soundIndex(c.stream)]);
  const counts = new Map();
  for (const clip of clips) {
    const key = soundKey(clip);
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  const parts = [];
  for (const clip of clips) {
    const span = clip.to - (clip.from ?? 0);
    const length = Math.round(span * RATE);
    if (counts.get(soundKey(clip)) !== 1 || !eligible(clip) || ![1, 2].includes(clip.channels) ||
        !(length >= 1920 && length <= 6144)) continue;
    const exact = Math.abs(span * RATE - length) < 1e-6;
    parts.push({ clip, length, exact, target: Math.ceil(span / clip.speed * RATE) + 1 });
  }
  if (!parts.length) return;
  let dir;
  try { dir = mkdtempSync(join(tmpdir(), 'openfilm-tempo-')); } catch { return; }
  try {
    for (let i = 0; i < parts.length; i += 16) {
      options.signal?.throwIfAborted();
      // This is an optional correction. If bounded decoding or staging fails, use the normal
      // media path, which reports input errors and supports the installed FFmpeg.
      try { await prepareTempoBatch(parts.slice(i, i + 16), join(dir, `part-${i}.wav`), options); }
      catch { options.signal?.throwIfAborted(); }
    }
    return dir;
  } catch (error) {
    rmSync(dir, { recursive: true, force: true });
    throw error;
  }
}

/** The guard feeds the time stretcher only. The caller trims its output to the authored sample grid. */
export function preparedTempo(clip, index) {
  if (!clip[tail]) return '';
  const { frames, period, target } = clip[tail];
  // Repeat whole cycles. Pack small cycles together so FFmpeg handles ordinary-sized audio frames.
  const block = Math.max(1, Math.min(Math.floor(frames / period), Math.round(1024 / period))) * period;
  const original = `tempoOriginal${index}`, last = `tempoLast${index}`, guard = `tempoGuard${index}`;
  return `,aresample=${RATE},asplit=2[${original}][${last}];` +
    `[${last}]atrim=start_sample=${frames - block},asetpts=N/SR/TB,aloop=loop=${Math.ceil(4096 / block)}:size=${block},atrim=end_sample=4096[${guard}];` +
    `[${original}][${guard}]concat=n=2:v=0:a=1,atempo=0.5,aresample=${RATE},atrim=end_sample=${target}`;
}
