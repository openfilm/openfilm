// A grade is private until its compressed output, media clock and sampled
// pictures have passed the same reference transform as the software path.
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';
import { h264ColorTags, withNvencSlot } from './encoders.mjs';
import { kill } from './media-tools.mjs';
import { macExecutable } from './macos-helpers.mjs';
import { unpacked } from './node-program.mjs';

const windows = process.platform === 'win32' && process.arch === 'x64';
const apple = process.platform === 'darwin' && process.arch === 'arm64';
// Studio in the installed app runs from the app's archive, and no program can be started inside it.
const executable = unpacked(fileURLToPath(new URL('native-grade/openfilm-grade.exe', import.meta.url)));
const tags = { color_primaries: 'bt709', color_transfer: 'iec61966-2-1', color_space: 'bt709', color_range: 'tv' };

/** @typedef {import('./native-grade-check.mjs').Plan} Plan
 * @typedef {{device:'cuda'|'metal',bits:number,gop:number,quality?:number,signal?:AbortSignal,
 *   stallMs?:number,onFrames?:(n:number)=>void,plan?:Plan,overlay?:Buffer}} GradeOptions */

/** @param {string | null | undefined} encoder @returns {'cuda'|'metal'|null} */
export function gradeDevice(encoder) {
  // OPENFILM_CUDA_COMPOSITE=0 turns the program off, for a computer it goes wrong on.
  if (windows && encoder === 'h264_nvenc' && process.env.OPENFILM_CUDA_COMPOSITE !== '0' && existsSync(executable)) return 'cuda';
  if (apple && encoder === 'h264_videotoolbox') return 'metal';
  return null;
}

// Only compressed Annex B packets enter the Node streams. A blocked pipe
// must retire the entire group before FFmpeg can reuse the partial path.
/** @typedef {{files:string[], commands:Iterable<Buffer>|AsyncIterable<Buffer>, main10?:boolean, hlg?:boolean}} Composition
 * @typedef {Pick<Plan,'width'|'height'|'outWidth'|'outHeight'|'turn'|'matrix'|'fpsNum'|'fpsDen'|'firstFrame'|'count'|'codec'> &
 *   Partial<Pick<Plan,'decodeFromFrame'|'packetClock'|'sourceFrames'>>} StreamPlan */

/** @param {string} exe @param {string} file @param {string} output @param {string} table
 * @param {StreamPlan} plan @param {GradeOptions & { overlayPath?:string, composition?:Composition }} options */
export async function runGrade(exe, file, output, table, plan, { device, gop, bits, signal, onFrames, stallMs = 15000, quality = 0, overlayPath, composition }) {
  signal?.throwIfAborted();
  const { width, height, outWidth, outHeight, turn, matrix, fpsNum, fpsDen, firstFrame, count, codec } = plan;
  // Seek the demuxer only to a verified closed IDR. Retain the remaining
  // preroll in the decoder so presentation order still selects the cut.
  const anchor = plan.decodeFromFrame ?? 0;
  const skip = device === 'cuda' ? firstFrame - anchor : firstFrame;
  const options = [table, width, height, outWidth, outHeight, turn, matrix, fpsNum, fpsDen,
    skip, count, gop, Math.round(bits)].map(String);
  const layer = overlayPath ? [overlayPath] : [];
  /** @type {import('node:child_process').ChildProcessWithoutNullStreams[]} */
  const children = [];
  /** @type {Promise<void>[]} */
  const jobs = [];
  let progress = 0, last = performance.now();
  /** @type {unknown} */
  let error;
  /** @type {unknown} */
  let clockWriteError;
  const stop = (/** @type {unknown} */ reason) => {
    if (error) return;
    error = reason;
    for (const child of children) kill(child);
  };
  const abort = () => stop(signal?.reason ?? new Error('cancelled'));
  const timer = setInterval(() => {
    if (performance.now() - last > stallMs) stop(new Error('native grade stalled'));
  }, Math.min(stallMs, 500));
  timer.unref();
  signal?.addEventListener('abort', abort, { once: true });
  /** @param {string} command @param {string[]} args @param {string} stage */
  function start(command, args, stage) {
    const child = spawn(command, args, { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
    children.push(child);
    let diagnostic = '';
    child.stderr.on('data', data => { diagnostic = (diagnostic + data).slice(-2048); });
    const report = stage === 'grade' ? (device === 'cuda' ? child.stderr : child.stdout) : null;
    if (report) {
      let rest = '';
      report.on('data', data => {
        const lines = (rest + data).split(/\r?\n/);
        rest = (lines.pop() ?? '').slice(-32);
        for (const line of lines) {
          if (!/^\d+$/.test(line)) continue;
          const n = Number(line);
          if (!error && n > progress && n <= count) {
            last = performance.now();
            progress = n;
            try { onFrames?.(n); } catch (cause) { stop(cause); }
          }
        }
      });
    }
    jobs.push(/** @type {Promise<void>} */ (new Promise(resolve => {
      child.on('error', stop);
      child.once('close', code => {
        if (code !== 0) stop(new Error(stage + ' failed: ' + diagnostic.trim()));
        resolve();
      });
    })));
    return child;
  }
  try {
    if (device === 'cuda') {
      const type = codec === 'hevc10' ? 'hevc' : 'h264';
      const common = ['-hide_banner', '-v', 'error', '-nostdin', '-xerror'];
      const seek = anchor ? ['-ss', Math.floor(anchor * 1e6 * fpsDen / fpsNum) + 'us'] : [];
      const gpu = start(exe, ['-', '-', ...options, codec, String(quality), ...(composition?.files ?? layer)], 'grade');
      if (composition) {
        jobs.push(pipeline(composition.commands, gpu.stdin).catch(stop));
      } else {
        const demux = start('ffmpeg', [...common, ...seek, '-i', file, '-map', '0:v:0', '-c:v', 'copy',
          '-frames:v', String(skip + count + Math.ceil(2 * fpsNum / fpsDen)),
          '-bsf:v', type + '_mp4toannexb', '-f', type, 'pipe:1'], 'demux');
        demux.stdin.end();
        jobs.push(pipeline(demux.stdout, gpu.stdin).catch(stop));
      }
      // MP4 carries its parameter sets in avcC. In-band copies on every IDR
      // would force our strict sequential WebCodecs reader to abandon the clip.
      const color = quality ? { ...tags, color_transfer: 'bt709' } : tags;
      const hlg = composition?.hlg;
      const input = composition && !hlg ? ['-f', 'mpeg'] : ['-f', hlg ? 'hevc' : 'h264', '-r', fpsNum + '/' + fpsDen];
      const metadata = hlg ? ['-tag:v','hvc1','-bsf:v','filter_units=remove_types=32|33|34',
        '-color_primaries','bt2020','-color_trc','arib-std-b67','-colorspace','bt2020nc'] :
        ['-bsf:v', h264ColorTags(color)[1] + ',filter_units=remove_types=7|8', '-color_primaries', 'bt709',
        '-color_trc', color.color_transfer, '-colorspace', 'bt709'];
      const mux = start('ffmpeg', [...common, '-y', ...input, '-i', 'pipe:0',
        '-map', '0:v:0', '-c:v', 'copy', ...metadata, '-color_range', 'tv',
        '-video_track_timescale', String(fpsNum * (fpsDen === 1 ? 1000 : 1)), output], 'mux');
      mux.stdout.resume();
      jobs.push(pipeline(gpu.stdout, mux.stdin).catch(stop));
    } else {
      const clock = plan.packetClock;
      if (!clock || !plan.sourceFrames || clock.length !== (plan.sourceFrames - anchor) * 8 || clock.readUInt32LE(0) !== anchor) {
        throw new Error('missing native packet clock');
      }
      const gpu = start(exe, [file, output, ...options, String(quality), String(anchor), ...layer], 'grade');
      // A bad request can exit before consuming the whole clock.
      // Preserve its stderr and exit code if it closed stdin early. The
      // watchdog still bounds a stalled reader and abort still kills it.
      jobs.push(pipeline([clock], gpu.stdin).catch(cause => { clockWriteError = cause; }));
    }
    await Promise.all(jobs);
    if (error) throw error;
    if (clockWriteError) throw clockWriteError;
    if (progress !== count) throw new Error('native grade frame count mismatch');
  } catch (cause) {
    stop(cause);
    await Promise.allSettled(jobs);
    throw cause;
  } finally {
    clearInterval(timer);
    signal?.removeEventListener('abort', abort);
  }
}

/** @param {string} output @param {Composition} composition
 * @param {{width:number,height:number,num:number,den:number,count:number} & Omit<GradeOptions,'device'>} options */
export async function runNativeComposite(output, composition, options) {
  const { width, height, num, den, count, signal } = options;
  if (gradeDevice('h264_nvenc') !== 'cuda') throw new Error('CUDA helper unavailable');
  const plan = { width, height, outWidth: width, outHeight: height, turn: 0, matrix: 709,
    fpsNum: num, fpsDen: den, firstFrame: 0, count, codec: 'h264' };
  const mode = composition.hlg ? '--hlg-v2' : composition.main10 ? '--layers-v2' : '--composite-v1';
  return withNvencSlot(composition.hlg ? 'hevc_nvenc' : 'h264_nvenc', () => runGrade(executable, '', output, mode,
    plan, { ...options, device: 'cuda', composition }), signal);
}

/** @param {string} file @param {string} output @param {import('./native-grade-check.mjs').Need} need
 * @param {string} folder @param {string} referenceFilter @param {GradeOptions} options */
export async function nativeGrade(file, output, need, folder, referenceFilter, options) {
  const { device, signal } = options;
  signal?.throwIfAborted();
  const { nativeGradePlan, verifyNativeGrade } = await import('./native-grade-check.mjs');
  const plan = options.plan ?? await nativeGradePlan(file, need, folder, signal);
  if (!plan || plan.count < 24 || plan.firstFrame - (plan.decodeFromFrame ?? 0) > Math.max(plan.count, 300)) return false;
  const exe = device === 'cuda' ? executable : await macExecutable('openfilm-grade');
  const work = await mkdtemp(join(tmpdir(), 'openfilm-grade-'));
  try {
    const table = join(work, 'tables.bin');
    await writeFile(table, plan.tables, { signal });
    const overlayPath = options.overlay ? join(work, 'overlay.rgba') : undefined;
    if (overlayPath && options.overlay) await writeFile(overlayPath, options.overlay, { signal });
    const execute = () => runGrade(exe, file, output, table, plan, { ...options, overlayPath });
    if (device === 'cuda') await withNvencSlot('h264_nvenc', execute, signal);
    else await execute();
    signal?.throwIfAborted();
    return await verifyNativeGrade(output, file, plan, referenceFilter, folder, signal,
      options.quality ? { gop: options.gop, overlay: overlayPath } : undefined);
  } finally {
    await rm(work, { recursive: true, force: true }).catch(() => {});
  }
}
