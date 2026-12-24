import { readFile, writeFile, rm } from 'node:fs/promises';
import { exactRate, ffmpegRate } from '../lib/rate.mjs';

const SAMPLE_RATE = 48_000;

/**
 * Isolated clicks in silence have no sustained portion to stretch. Preserve the original multichannel
 * waveform, centering it on its retimed position. Any overlap, cropped transient, or sustained material
 * goes through the standard pitch-preserving tempo filter instead. The caller supplies at most two seconds.
 * @param {Buffer} pcm interleaved f32le @param {number} channels @param {number} speed @param {number} frames
 */
export function retimeIsolatedSounds(pcm, channels, speed, frames) {
  const stride = channels * 4;
  const count = pcm.length / stride;
  if (![1, 2].includes(channels) || !Number.isInteger(count) || count > 2 * SAMPLE_RATE + 1
    || !Number.isInteger(frames) || frames < 1 || frames > 4 * SAMPLE_RATE + SAMPLE_RATE / 12) return null;
  const out = Buffer.alloc(frames * stride);
  let start = -1, end = -1, written = 0;
  const place = () => {
    const length = end - start + 1;
    if (length > SAMPLE_RATE * 0.04) return false;
    const at = Math.round((start + length / 2) / speed - length / 2);
    if (at < written || at + length > frames) return false;
    pcm.copy(out, at * stride, start * stride, (end + 1) * stride);
    written = at + length;
    return true;
  };
  for (let i = 0; i < count; i++) {
    if (pcm.readFloatLE(i * stride) === 0 && (channels === 1 || pcm.readFloatLE(i * stride + 4) === 0)) continue;
    if (end >= 0 && i - end > SAMPLE_RATE * 0.02) {
      if (!place()) return null;
      start = -1;
    }
    if (start < 0) start = i;
    end = i;
  }
  return start < 0 || place() ? out : null;
}

/**
 * A forward clip ending at EOF, on a whole-frame timeline with NTSC source frames. The probes and image
 * geometry rule out conversions we do not reproduce. Unmarked/off-grid trims retain editor milliseconds.
 * @param {import('./nle.mjs').NlePicture} p @param {number} fps
 */
export function draftTimedRange(p, fps) {
  const facts = p.facts;
  if (p.writtenFrom === undefined || p.to === undefined || !facts?.timedSourceTicks || !facts.duration || !facts.fps
    || p.kind !== 'video' || p.reverse || p.curve || p.styled || p.faded || p.draftMotion
    || (p.draftLook && (p.draftLook.opacity !== 1 || p.draftLook.rotation !== 0 || p.draftLook.rectangle))
    || p.from <= 0 || p.to <= p.from || p.to - p.from > 2 || Math.abs(p.to - facts.duration) > 0.00051
    || ![0.5, 1, 2].includes(p.speed) || exactRate(facts.fps).den !== 1001 || !Number.isInteger(fps)) return null;
  // Represent source PTS, exact NTSC boundaries, the writer's microseconds, and half-speed target steps
  // in one integer timebase. If FFmpeg's rational denominator cannot represent it, retain the original clip.
  const lcm = (/** @type {number} */ a, /** @type {number} */ b) => {
    let x = a, y = b;
    while (y) [x, y] = [y, x % y];
    return a / x * b;
  };
  const native = exactRate(facts.fps);
  const ticks = [facts.timedSourceTicks, native.num, 2 * fps].reduce(lcm, 1_000_000);
  if (!Number.isSafeInteger(ticks) || ticks > 2_147_483_647) return null;
  const sourceBoundary = Math.round(p.writtenFrom * native.num / native.den) * native.den / native.num;
  const onFrame = Math.abs(p.writtenFrom - sourceBoundary) < 0.000000001;
  const at = Math.round(p.at * fps);
  const frames = Math.round(p.end * fps) - at;
  const start = (onFrame ? sourceBoundary : p.from) + Math.max(0, at / fps - p.at) * p.speed;
  const end = Math.min(p.to, facts.duration);
  return frames > 0 && start < end ? { start, end, frames, ticks, fps, speed: p.speed } : null;
}

/** @param {{ start: number, end: number, frames: number, fps: number, speed: number }} timing
 * @param {string} from @param {number} channels @param {string} target @param {AbortSignal} signal
 * @param {(args: string[], signal: AbortSignal) => Promise<unknown>} run */
export async function prepareDraftTimedSound(timing, from, channels, target, signal, run) {
  const path = target + '.input';
  try {
    await run(['-ss', String(timing.start), '-t', String(timing.end - timing.start), '-i', from, '-map', '0:a:0',
      '-ar', String(SAMPLE_RATE), '-f', 'f32le', path], signal);
    const pcm = await readFile(path);
    const samples = Math.round(timing.frames * SAMPLE_RATE / timing.fps);
    if (!pcm.length) return;
    const out = retimeIsolatedSounds(pcm, channels, timing.speed, samples);
    if (out) {
      await writeFile(target, out);
      return target;
    }
  } finally { await rm(path, { force: true }); }
}

/** @param {Extract<import('./nle.mjs').NleMediaJob, {kind: 'draft-timed-footage'}>} job @param {string} to
 * @param {AbortSignal} signal @param {(args: string[], signal: AbortSignal, input?: Buffer) => Promise<unknown>} run */
export async function writeDraftTimedFootage(job, to, signal, run) {
  const { start, end, speed, channels, frames } = job;
  const rate = ffmpegRate(exactRate(job.fps));
  const samples = Math.round(frames * SAMPLE_RATE / job.fps);
  const seek = Math.max(0, Math.floor(start) - 1);
  const offsetTicks = Math.round((start - seek) * job.ticks);
  // Include the preceding displayed frame. Round the next source PTS up to its first eligible output frame.
  const picture = [`settb=1/${job.ticks}`, `setpts=ceil((PTS-${offsetTicks})/${speed})`, `fps=fps=${rate}:start_time=0:round=up`,
    `tpad=stop_mode=clone:stop=${frames}`, `trim=end_frame=${frames}`].join(',');
  const inputs = ['-ss', String(seek), '-t', String(end - seek), '-i', job.from];
  const sound = [];
  if (channels) {
    if (job.audioPath) inputs.push('-f', 'f32le', '-ar', String(SAMPLE_RATE), '-ac', String(channels), '-i', job.audioPath);
    else inputs.push('-ss', String(start), '-t', String(end - start), '-i', job.from);
    sound.push('-map', '1:a:0', '-af', `aresample=48000,apad=whole_len=${samples},atrim=end_sample=${samples},asetpts=N/SR/TB`, '-c:a', 'pcm_s24le');
  }
  await run([...inputs, '-map', '0:v:0', '-vf', picture, '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '10',
    '-pix_fmt', 'yuv420p', ...sound, '-map_metadata', '-1', to], signal);
}
