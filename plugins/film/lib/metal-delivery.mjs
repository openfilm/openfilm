// @ts-check
// Calibrate both hardware encodes against the original SDR pipe. Multi-part
// jobs must also match the browser encoder's avcC and decode clock on every cut.
import { execFile, spawn } from 'node:child_process';
import { parseFfprobeJson } from 'openfilm/kernel/ffprobe-json';
import { mkdtemp, rename, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { FRAMES_709, mp4ChipDelivery } from 'openfilm/kernel/encoders';
import { kill } from './shared.mjs';
import { encoderWait } from './encoder-wait.mjs';
import { changeAlike, KEPT } from './keeps-change.mjs';

const pixels = 'scale=out_color_matrix=bt709:out_range=tv,format=yuv420p,' + FRAMES_709;
const same = (/** @type {string[]} */ a, /** @type {string[]} */ b) => a.length === b.length && a.every((v, i) => v === b[i]);

/** @typedef {Parameters<typeof import('./metal.mjs').encodeMetal>[0]} Plan
 * @typedef {Parameters<typeof import('./metal.mjs').encodeMetal>[2]} Options
 * @typedef {{num:number,den:number,gop:number,quality:number,bits:number}} Delivery */

/** Recognize only the exact preset pair. An extra filter, forced key frame,
 * software retry, custom rate control or new preset keeps the original pipe.
 * @param {Plan} plan @param {Options} options
 * @param {{platform:string,arch:string}} [machine]
 * @returns {Delivery|null} */
export function metalDeliverySettings(plan, { rate, format, rateFile, singlePart },
  { platform, arch } = process) {
  if (platform !== 'darwin' || arch !== 'arm64' || typeof singlePart !== 'boolean' || plan.draftLayer
      || !rateFile || !format.ceiling || plan.frames.length < 2 || plan.frames.length > 600) return null;
  const { width, height } = plan;
  const { num, den } = rate;
  if (![width, height].every(n => Number.isInteger(n) && n >= 64 && n <= 4096 && n % 2 === 0)
      || !Number.isInteger(num) || ![1, 1001].includes(den) || num < den || num > 120 * den
      || rate.fps !== num / den || (den === 1001 && num % 1000 !== 0)) return null;
  if (format.pix !== pixels && format.pix !== 'scale=' + width + ':' + height + ':flags=lanczos,setsar=1,' + pixels) return null;
  const gop = Math.round(2 * rate.fps);
  const baseBits = format.ceiling.bits / 2.5;
  if (!(baseBits >= 2e6 && baseBits <= 120e6)) return null;
  for (const quality of /** @type {const} */ (['standard', 'high'])) {
    const pair = mp4ChipDelivery('h264_videotoolbox', baseBits, { gop, quality });
    if (!pair.ceiling || !same(pair.video, format.video) || !same(pair.ceiling.video, format.ceiling.video)) continue;
    const q = Number(pair.video[pair.video.indexOf('-q:v') + 1]);
    const b = pair.ceiling.video[pair.ceiling.video.indexOf('-b:v') + 1];
    if (![64, 72].includes(q) || !/^\d+k$/.test(b)) return null;
    return { num, den, gop, quality: q, bits: Number(b.slice(0, -1)) * 1000 };
  }
  return null;
}

/** Check the MP4 itself, independently of the helper's frame acknowledgements.
 * H.264 can reorder presentation times, but its decode clock must still advance.
 * @param {{streams?:Record<string,any>[],packets?:Record<string,any>[]}} metadata
 * @param {Plan} plan @param {Delivery} settings */
export function validMetalMovie({ streams, packets }, { width, height, frames }, { num, den, gop }) {
  if (streams?.length !== 1 || packets?.length !== frames.length || !packets.length) return false;
  const [s] = streams;
  if (s.codec_name !== 'h264' || s.codec_tag_string !== 'avc1' || s.profile !== 'High' || s.pix_fmt !== 'yuv420p'
      || s.width !== width || s.height !== height || s.color_range !== 'tv'
      || [s.color_primaries, s.color_space, s.color_transfer].some(c => c !== 'bt709')
      || (s.sample_aspect_ratio != null && s.sample_aspect_ratio !== '1:1')
      || s.start_pts !== 0 || Number(s.nb_frames) !== frames.length || s.avg_frame_rate !== num + '/' + den
      || !/^1\/\d+$/.test(s.time_base)) return false;
  const ticks = den * Number(s.time_base.slice(2)) / num;
  if (!Number.isSafeInteger(ticks) || ticks <= 0 || s.duration_ts !== frames.length * ticks) return false;
  const ordered = [...packets].sort((a, b) => a.pts - b.pts);
  let key = -1;
  for (const [i, p] of packets.entries()) {
    if (!Number.isSafeInteger(p.dts) || p.dts > p.pts || (i && p.dts !== packets[i - 1].dts + ticks)
        || p.duration !== ticks || ordered[i].pts !== i * ticks || /[CD]/.test(p.flags)) return false;
    if (ordered[i].flags?.includes('K')) key = i;
    if (key < 0 || i - key >= gop) return false;
  }
  return packets[0].pts === 0;
}

/** @param {string} exe @param {string} cwd @param {Plan} plan @param {Delivery & {trackScale:number}} delivery
 * @param {Options} options */
async function writeMovies(exe, cwd, plan, delivery, { signal, timeoutMs, onFrame }) {
  const child = spawn(exe, ['--metal-vt-2'], { cwd, stdio: ['pipe', 'ignore', 'pipe'] });
  const alive = { at: Date.now() };
  let written = 0, complete = false, pending = '';
  const exit = new Promise((resolve, reject) => {
    child.once('error', reject);
    child.once('close', code => resolve(code));
  });
  child.stdin.on('error', () => {});
  child.stderr.setEncoding('utf8');
  child.stderr.on('data', data => {
    const lines = (pending + data).split('\n');
    pending = lines.pop() ?? '';
    for (const line of lines) {
      if (line === '.') { kill(child); return; } // an older helper emits raw frames
      if (line === 'vt-frame') {
        alive.at = Date.now();
        if (++written < plan.frames.length) onFrame();
      }
      if (line === 'vt-complete' && written === plan.frames.length) complete = true;
    }
  });
  try {
    child.stdin.end(JSON.stringify({ ...plan, delivery }));
    const code = await encoderWait(exit, { signal, timeoutMs, alive });
    return code === 0 && complete && written === plan.frames.length;
  } finally {
    kill(child);
    await exit.catch(() => {});
  }
}

/** @typedef {(plan:Plan, file:string, options:Options) => Promise<unknown>} Reference
 * @typedef {{trackScale:number,header:string|null}} Track */

/** @param {string} cmd @param {string[]} args @param {Options} options */
function readOutput(cmd, args, { signal, timeoutMs }) {
  signal?.throwIfAborted();
  return new Promise((resolve, reject) => execFile(cmd, args,
    { signal, timeout: timeoutMs ?? 20_000, maxBuffer: 2 ** 20, encoding: 'buffer' }, (error, stdout, stderr) => {
      if (error || stderr.toString().trim()) reject(error ?? new Error('invalid output'));
      else resolve(stdout);
    }));
}

/** @param {string} path @param {Plan} plan @param {Delivery} delivery @param {Options} options
 * @returns {Promise<Track>} */
async function probeTrack(path, plan, delivery, options) {
  const raw = await readOutput('ffprobe', ['-v', 'error', '-show_streams', '-show_packets', '-show_data_hash', 'sha256',
    '-show_entries', 'stream=codec_name,codec_tag_string,profile,pix_fmt,width,height,color_range,color_space,color_transfer,color_primaries,sample_aspect_ratio,start_pts,nb_frames,avg_frame_rate,time_base,duration_ts,extradata_hash,has_b_frames:packet=pts,dts,duration,flags',
    '-of', 'json', path], options);
  const metadata = parseFfprobeJson(raw.toString());
  if (!validMetalMovie(metadata, plan, delivery)) throw new Error('incompatible VideoToolbox track');
  const s = metadata.streams[0];
  const header = /^SHA256:[0-9a-f]{64}$/i.test(s.extradata_hash) && Number.isInteger(s.has_b_frames)
    ? JSON.stringify([s.time_base, metadata.packets[0].dts, s.has_b_frames, s.extradata_hash]) : null;
  return { trackScale: Number(s.time_base.slice(2)), header };
}

const chartWidth = 160, chartHeight = 90;
const sequence = [0, 0, -1, -1, 0, 0];

/** Reject empty, frozen, mistimed and shifted charts even if both encoders
 * advertise the expected metadata. Check U and V independently of brightness.
 * @param {Buffer} reference @param {Buffer} actual */
export function sameMetalChart(reference, actual) {
  const y = chartWidth * chartHeight, bytes = y * 1.5;
  if (reference.length !== sequence.length * bytes || actual.length !== reference.length) return false;
  const a = Buffer.alloc(y * sequence.length), b = Buffer.alloc(a.length);
  for (let frame = 0; frame < sequence.length; frame++) {
    const start = frame * bytes;
    reference.copy(a, frame * y, start, start + y);
    actual.copy(b, frame * y, start, start + y);
    for (const [offset, count] of [[0, y], [y, y / 4], [y * 1.25, y / 4]]) {
      let low = 255, high = 0, distance = 0, bias = 0;
      for (let i = start + offset; i < start + offset + count; i++) {
        const d = actual[i] - reference[i];
        if (Math.abs(d) > 32) return false;
        distance += Math.abs(d);
        bias += d;
        low = Math.min(low, reference[i]);
        high = Math.max(high, reference[i]);
      }
      if (distance > count * 1.5 || Math.abs(bias) > count) return false;
      if (sequence[frame] === 0 ? high - low < 100 : high - low > 16) return false;
    }
  }
  const match = changeAlike(a, b, chartWidth, chartHeight, sequence.length);
  return match !== null && match >= KEPT;
}

/** Use the exact output size and the actual pair of quality and rate controls.
 * The two jobs differ only after the compositor's BGRA pixels. They never
 * read a project file or contribute progress or checkpoints.
 * @param {string} exe @param {Plan} plan @param {Options} options @param {Delivery} delivery @param {Reference} reference */
async function calibrate(exe, { width, height }, options, delivery, reference) {
  const dir = await mkdtemp(join(tmpdir(), 'openfilm-vt-check-'));
  try {
    const chart = await readOutput('ffmpeg', ['-v', 'error', '-nostdin', '-f', 'lavfi', '-i', 'smptehdbars=size=320x180',
      '-vf', 'scale=' + width + ':' + height + ':flags=neighbor', '-frames:v', '1', '-pix_fmt', 'rgb24', '-c:v', 'png', '-f', 'image2pipe', '-'], options);
    const sample = { width, height, movies: [], frames: sequence.map(() => []), overlays: [chart.toString('base64')], overlayIndices: sequence };
    const original = [join(dir, 'raw.mp4'), join(dir, 'raw-rate.mp4')];
    const test = { ...options, rateFile: original[1], onFrame() {} };
    await reference(sample, original[0], test);
    const tracks = [];
    for (const path of original) tracks.push(await probeTrack(path, sample, delivery, options));
    const trackScale = tracks[0].trackScale;
    if (trackScale !== tracks[1].trackScale || trackScale > 2147483647) return null;
    if (!await writeMovies(exe, dir, sample, { ...delivery, trackScale }, test)) return null;
    const decode = (/** @type {string} */ path) => readOutput('ffmpeg', ['-v', 'error', '-nostdin', '-xerror', '-threads', '2',
      '-i', path, '-vf', 'scale=' + chartWidth + ':' + chartHeight + ':flags=area,format=yuv420p',
      '-fps_mode', 'passthrough', '-f', 'rawvideo', '-'], options);
    for (const [i, path] of [join(dir, 'quality.mp4'), join(dir, 'rate.mp4')].entries()) {
      const native = await probeTrack(path, sample, delivery, options);
      if (!sameMetalChart(await decode(original[i]), await decode(path))) return null;
      if (native.header !== tracks[i].header) tracks[i].header = null;
    }
    return tracks;
  } finally {
    await rm(dir, { recursive: true, force: true }).catch(() => {});
  }
}

// Workers sharing this process wait for the same short hardware test. Never
// persist a result across a new helper, driver, FFmpeg build or application run.
/** @type {Map<string, Promise<Track[]|null>>} */
const checks = new Map();

/** @param {string} exe @param {Plan} plan @param {Options} options @param {Delivery} delivery @param {Reference} reference */
async function checkedTracks(exe, plan, options, delivery, reference) {
  const key = JSON.stringify([exe, plan.width, plan.height, delivery, options.format.pix]);
  let job = checks.get(key);
  if (!job) {
    if (checks.size >= 8) checks.delete([...checks.keys()][0]);
    job = calibrate(exe, plan, options, delivery, reference).catch(() => {
      if (options.signal?.aborted && checks.get(key) === job) checks.delete(key);
      return null;
    });
    checks.set(key, job);
  }
  // The jobs themselves own their inactivity deadlines and cleanup. Wait for
  // cleanup on cancellation too, before the caller may reuse its workspace.
  const result = await job;
  options.signal?.throwIfAborted();
  return result;
}

/** Stage both files away from the checkpoint. Nothing is published before both
 * probes pass. The normal FFmpeg retry overwrites both drawing paths.
 * @param {string} exe @param {Plan} plan @param {string} file @param {Options} options
 * @param {Delivery} delivery @param {Reference} reference */
export async function tryMetalDelivery(exe, plan, file, options, delivery, reference) {
  const { signal, rateFile, onFrame, singlePart } = options;
  if (!rateFile || file === rateFile) return false;
  signal?.throwIfAborted();
  let dir;
  try {
    const tracks = await checkedTracks(exe, plan, options, delivery, reference);
    if (!tracks || (!singlePart && tracks.some(t => !t.header))) return false;
    dir = await mkdtemp(join(dirname(file), 'metal-vt-'));
    signal?.throwIfAborted();
    if (!await writeMovies(exe, dir, plan, { ...delivery, trackScale: tracks[0].trackScale }, options)) return false;
    const high = join(dir, 'quality.mp4'), rate = join(dir, 'rate.mp4');
    for (const [i, path] of [high, rate].entries()) {
      const track = await probeTrack(path, plan, delivery, options);
      if (!singlePart && track.header !== tracks[i].header) return false;
    }
    signal?.throwIfAborted();
    await rename(rate, rateFile);
    await rename(high, file);
    signal?.throwIfAborted();
    onFrame();
    return true;
  } catch {
    signal?.throwIfAborted();
    return false;
  } finally {
    if (dir) await rm(dir, { recursive: true, force: true }).catch(() => {});
  }
}
