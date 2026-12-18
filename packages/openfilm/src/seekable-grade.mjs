// A master grade keeps the software encoder and the original 16-bit RGB / LUT filters.
// Choose a hardware decoder only when this file arrives at those filters unchanged.
import { execFile } from 'node:child_process';

const FRAMES = 8;
/** @typedef {{ input: string[], download: string }} GradeDecoder */
/** @typedef {{ width: number, height: number, seconds: number, pixel: string, trial?: Promise<GradeDecoder | null> }} GradeSource */
/** @typedef {{ frames: string, elapsed: number, cpu: number }} Sample */

/** Restrict the trial to progressive 4:2:0. Keep display matrices, clean apertures, Dolby Vision
 * and layered inputs on the regular software path, where FFmpeg applies their geometry.
 * @param {{ width: number, height: number, codec_name: string, pix_fmt: string, field_order: string,
 *   duration?: string, side_data_list?: {side_data_type: string}[] }} stream
 * @returns {GradeSource | undefined} */
export function gradeSource(stream) {
  const { width, height, codec_name, pix_fmt } = stream;
  const seconds = Number(stream.duration);
  if (!(width * height >= 6_000_000 && width <= 4096 && height <= 4096 && !(width % 2 || height % 2))
      || !(seconds > 0 && Number.isFinite(seconds)) || stream.field_order !== 'progressive'
      || stream.side_data_list?.some(d => !['Mastering display metadata', 'Content light level metadata'].includes(d.side_data_type))
      || !['h264', 'hevc'].includes(codec_name)
      || !(pix_fmt === 'yuv420p' || (codec_name === 'hevc' && pix_fmt === 'yuv420p10le'))) return;
  return { width, height, seconds, pixel: pix_fmt === 'yuv420p10le' ? 'p010le' : 'nv12' };
}

/** The first eight RGB48 frames, their presentation clock and shape. Let FFmpeg hash them in
 * process, avoiding a second transfer of nearly 400 MB through a pipe for a UHD sample.
 * @param {string} file @param {GradeSource} source @param {number} from @param {string} rgb
 * @param {GradeDecoder | null} decoder @param {AbortSignal} [signal] @returns {Promise<Sample | null>} */
function sample(file, source, from, rgb, decoder, signal) {
  if (signal?.aborted) return Promise.resolve(null);
  const args = ['-hide_banner', '-nostdin', '-nostats', '-benchmark', '-xerror', ...(decoder?.input ?? []),
    ...(from ? ['-ss', String(from)] : []), '-i', file, '-map', '0:v:0', '-an', '-sn', '-dn',
    '-fps_mode', 'passthrough', '-enc_time_base', 'demux', '-vf', decoder ? decoder.download + ',' + rgb : rgb,
    '-frames:v', String(FRAMES), '-threads:v', '1', '-f', 'framehash', '-hash', 'murmur3', 'pipe:1'];
  return new Promise(resolve => {
    execFile('ffmpeg', args, { signal, timeout: 3500, killSignal: 'SIGKILL', windowsHide: true, maxBuffer: 256 * 1024 },
      (error, stdout, stderr) => {
        if (error || signal?.aborted) return resolve(null);
        const frames = stdout.trim();
        const rows = frames.split(/\r?\n/).filter(line => line.startsWith('0,'));
        const timing = /bench: utime=([\d.]+)s stime=([\d.]+)s rtime=([\d.]+)s/.exec(stderr);
        if (!timing || !frames.includes(`#dimensions 0: ${source.width}x${source.height}`) || !/^#tb 0: \d+\/\d+/m.test(frames)
            || rows.length !== FRAMES || !rows.every(row => Number(row.split(',')[4]) === source.width * source.height * 6 &&
              /,\s*[a-f0-9]{32}$/.test(row))) return resolve(null);
        // A frozen lead-in cannot prove that a decoder advances to the right picture.
        if (new Set(rows.map(row => row.slice(-32))).size < 2) return resolve(null);
        resolve({ frames, elapsed: Number(timing[3]), cpu: Number(timing[1]) + Number(timing[2]) });
      });
  });
}

/** Sequential trials avoid doubling the working set or timing one decoder against the other.
 * @param {string} file @param {GradeSource} source @param {number} from @param {string} rgb
 * @param {() => Promise<string[]>} device @param {AbortSignal} [signal] */
async function calibrate(file, source, from, rgb, device, signal) {
  const chip = await device();
  const surface = chip[1] === 'cuda' ? 'cuda' : chip[1] === 'd3d11va' ? 'd3d11' : chip[1] === 'videotoolbox' ? 'videotoolbox_vld' : null;
  if (!surface || signal?.aborted) return null;
  // Requiring a hardware surface prevents FFmpeg's silent software fallback from winning a trial.
  const decoder = { input: [...chip, '-hwaccel_output_format', surface], download: 'hwdownload,format=' + source.pixel };
  const cpu = await sample(file, source, from, rgb, null, signal);
  if (!cpu || !(cpu.elapsed > 0)) return null;
  const gpu = await sample(file, source, from, rgb, decoder, signal);
  if (!gpu || gpu.frames !== cpu.frames || !(gpu.elapsed > 0)) return null;
  // A tie can still free cores for the tetrahedral LUT and the master x264 encoder.
  return gpu.elapsed <= cpu.elapsed * 0.90 ||
    (gpu.elapsed <= cpu.elapsed * 1.05 && gpu.cpu > 0 && gpu.cpu <= cpu.cpu * 0.80) ? decoder : null;
}

/** Once per probed file revision within this batch. Short cuts don't pay for a trial.
 * @param {string} file @param {GradeSource} source @param {{from: number, to: number} | null} range
 * @param {number} fps @param {string} rgb @param {() => Promise<string[]>} device @param {AbortSignal} [signal] */
export function gradeDecoder(file, source, range, fps, rgb, device, signal) {
  const from = range?.from ?? 0;
  const seconds = Math.min(source.seconds, range?.to ?? Infinity) - from;
  if (signal?.aborted || from < 0 || !(seconds * fps >= 720)) return null;
  return source.trial ??= calibrate(file, source, from, rgb, device, signal).catch(() => null);
}
