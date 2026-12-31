// @ts-check
/**
 * The graphics chip's encoders and decoders, for everything that writes video: Studio's exports, `openfilm film render`,
 * the fast-seeking copies a render makes (seekable.mjs) and the preview's proxies. Which ones this machine's ffmpeg
 * has, whether each works here (a moment of video goes through it first, once a launch), and the options each takes.
 * A caller uses the processor's own encoder when the chip has none, and when the chip's fails partway (`broken`).
 */
import { AsyncLocalStorage } from 'node:async_hooks';
import { execFile, spawn } from 'node:child_process';
import { parseFfprobeJson } from './ffprobe-json.mjs';
import { readdirSync } from 'node:fs';

// Keep export-only restrictions local to this async call graph. Editor
// compatibility jobs and explicit software exports can run independently.
/** @type {AsyncLocalStorage<{refused:boolean}>} */
export const appleCopyPolicy = new AsyncLocalStorage();

/** @typedef {'h264' | 'hevc' | 'av1' | 'prores'} ChipCodec */

/** @type {Promise<Set<string>> | null} */
let encoderList = null;
/**
 * The encoders this machine's ffmpeg has (none when there is no ffmpeg). No ffmpeg is asked about again next time:
 * the desktop app downloads it while Studio is already running.
 * @returns {Promise<Set<string>>}
 */
export function encoders() {
  encoderList ??= new Promise((done) => {
    const proc = execFile('ffmpeg', ['-hide_banner', '-encoders'], { maxBuffer: 8 << 20, windowsHide: true, timeout: 20_000, killSignal: 'SIGKILL' }, (error, stdout) => {
      if (error) encoderList = null;
      done(new Set(error ? [] : [...String(stdout).matchAll(/^ [VAS][.A-Z]{5} (\S+)/gm)].map((m) => m[1])));
    });
    watchProbe(proc);
  });
  return encoderList;
}

// A one-shot Windows renderer can exit during calibration or cancellation, before a
// speculative codec check is awaited. Its timers will no longer run. Use the child
// handle so only our own FFmpeg can be stopped, even if Windows recycles a PID.
/** @param {import('node:child_process').ChildProcess} proc */
function watchProbe(proc) {
  if (process.platform !== 'win32' || !proc?.pid) return;
  const stop = () => {
    if (proc.exitCode == null && proc.signalCode == null) {
      try { proc.kill('SIGKILL'); } catch { /* already gone */ }
    }
  };
  const finished = () => process.off('exit', stop);
  process.once('exit', stop);
  proc.once('exit', finished);
  proc.once('close', finished);
}

/** @type {Promise<Set<string>> | null} */
let accelList = null;
/** The hardware decoders this machine's ffmpeg has (`-hwaccels`), asked again while there is no ffmpeg. @returns {Promise<Set<string>>} */
function hwaccels() {
  accelList ??= new Promise((done) => {
    const proc = execFile('ffmpeg', ['-hide_banner', '-hwaccels'], { windowsHide: true, timeout: 20_000 }, (error, stdout) => {
      if (error) accelList = null;
      done(new Set(error ? [] : String(stdout).split('\n').slice(1).map((l) => l.trim()).filter(Boolean)));
    });
    watchProbe(proc);
  });
  return accelList;
}

/**
 * The graphics chip's encoders this platform's ffmpeg may have, in the order they are tried: the Mac's own (its media
 * engine, ProRes too); on Windows NVIDIA's, Intel's, AMD's, then Windows' own (Media Foundation, through whichever chip
 * there is); on Linux NVIDIA's, then Intel's (Quick Sync Video).
 */
const HARDWARE = /** @type {Record<string, Partial<Record<ChipCodec, string[]>>>} */ ({
  darwin: { h264: ['h264_videotoolbox'], hevc: ['hevc_videotoolbox'], prores: ['prores_videotoolbox'] },
  win32: { h264: ['h264_nvenc', 'h264_qsv', 'h264_amf', 'h264_mf'], hevc: ['hevc_nvenc', 'hevc_qsv', 'hevc_amf', 'hevc_mf'], av1: ['av1_nvenc', 'av1_qsv', 'av1_amf'] },
  linux: { h264: ['h264_nvenc', 'h264_qsv'], hevc: ['hevc_nvenc', 'hevc_qsv'], av1: ['av1_nvenc', 'av1_qsv'] },
});

/** @typedef {'standard' | 'high' | 'master'} ChipQuality */

/** Whose encoder one is, by its name's ending: `videotoolbox`, `nvenc`, `qsv`, `amf`, `mf`. @param {string} encoder */
const makerOf = (encoder) => encoder.slice(encoder.indexOf('_') + 1);

/**
 * The quality each maker's encoder is held to, on its own scale, for the picture x264 and x265 give at Studio's
 * standard and high (CRF 23 and 18, 28 and 23). The Mac's is a share of its best, measured on Apple silicon against
 * those by VMAF, on motion graphics, screen recordings and footage: within half a point of them. The others count as
 * x264 does, lower being better, and stand at x264's own numbers (HEVC three under x265's) until they are measured
 * on those chips. Windows' own encoder (Media Foundation) holds none.
 *
 * Master (x264 slow at CRF 14) only where it was measured, the Mac's: H.264 at 82 and HEVC in 10 bits (Main 10) at 72
 * come to x264's PSNR on 4K footage under titles (51.1 and 51.6 dB against 51.2; VMAF 100 against 99.99), in a file
 * 5% smaller and 12% larger, at five times its speed. The others keep x264 and x265 for master.
 */
const CHIP_QUALITY = /** @type {Record<string, Record<'h264' | 'hevc' | 'av1', Partial<Record<ChipQuality, number>>>>} */ ({
  videotoolbox: { h264: { standard: 64, high: 72, master: 82 }, hevc: { standard: 62, high: 70, master: 72 }, av1: {} },
  nvenc: { h264: { standard: 23, high: 18 }, hevc: { standard: 25, high: 20 }, av1: { standard: 28, high: 22 } },
  qsv: { h264: { standard: 23, high: 18 }, hevc: { standard: 25, high: 20 }, av1: { standard: 28, high: 22 } },
  amf: { h264: { standard: 23, high: 18 }, hevc: { standard: 25, high: 20 }, av1: { standard: 28, high: 22 } },
});

/**
 * A hardware H.264 or HEVC encoder's options. At a bitrate (`bits`), with peaks allowed at half again, for cuts and
 * screen text: every frame gets its share, however little is in it. Or held to a `quality` (when the maker's encoder
 * holds one, `holdsQuality`): each frame gets what its picture needs and no more, so a film of slides or screen
 * text comes to a fraction of the bitrate's file, and detailed footage is not starved; `bits` is then what NVIDIA's
 * and AMD's may not pass (the Mac's draws worse under a ceiling, and Intel's takes none). `gop`: frames from one key
 * frame to the next (left to itself, the Mac's puts one every 12 frames, and a bitrate spent on key frames is lost to
 * the picture).
 * @param {string} encoder @param {number} bits a second @param {{ gop?: number, quality?: ChipQuality, maxrate?: number }} [options]
 */
export function hardwareOptions(encoder, bits, { gop, quality, maxrate } = {}) {
  const k = (/** @type {number} */ n) => `${Math.round(n / 1000)}k`;
  const rate = ['-b:v', k(bits), '-maxrate', k(maxrate ?? bits * 1.5), '-bufsize', k(maxrate ? bits : bits * 2)];
  const hevc = encoder.startsWith('hevc_');
  const tag = [...(hevc ? ['-tag:v', 'hvc1'] : []), ...(gop ? ['-g', String(Math.max(1, Math.round(gop)))] : [])];
  const maker = makerOf(encoder);
  const level = quality ? CHIP_QUALITY[maker]?.[hevc ? 'hevc' : encoder.startsWith('av1_') ? 'av1' : 'h264'][quality] : undefined;
  if (level != null) {
    const q = String(level);
    switch (maker) {
      /* master's HEVC in 10 bits (its frames given as p010, chipMaster) */
      case 'videotoolbox': return ['-c:v', encoder, ...(hevc ? (quality === 'master' ? ['-profile:v', 'main10'] : []) : ['-profile:v', 'high']), '-q:v', q, ...tag];
      /* a quality with a ceiling: the average bitrate is not looked at */
      case 'nvenc': return ['-c:v', encoder, '-preset', 'p5', '-rc', 'vbr', '-cq', q, '-b:v', '0', '-maxrate', k(bits * 1.5), '-bufsize', k(bits * 2), ...tag];
      case 'qsv': return ['-c:v', encoder, '-preset', 'medium', '-global_quality', q, ...tag];
      /* the quality while the bitrate allows it, the bitrate when it does not */
      case 'amf': return ['-c:v', encoder, '-quality', 'quality', '-rc', 'qvbr', '-qvbr_quality_level', q, ...rate, ...tag];
    }
  }
  switch (maker) {
    case 'videotoolbox': return ['-c:v', encoder, ...(hevc ? [] : ['-profile:v', 'high']), '-b:v', k(bits), ...tag];
    case 'nvenc': return ['-c:v', encoder, '-preset', 'p5', '-rc', 'vbr', ...rate, ...tag];
    case 'qsv': return ['-c:v', encoder, '-preset', 'medium', ...rate, ...tag];
    case 'amf': return ['-c:v', encoder, '-quality', 'quality', '-rc', 'vbr_peak', ...rate, ...tag];
    /* the chip's own encoder, never Windows' software one (x264 is better at that) */
    case 'mf': return ['-c:v', encoder, '-hw_encoding', '1', '-rate_control', 'u_vbr', '-b:v', k(bits), ...tag];
    default: return ['-c:v', encoder, '-b:v', k(bits), ...tag];
  }
}

/**
 * A chip's H.264 or HEVC as render's format takes it (`more`: options after the encoder's own). Held to a `quality`,
 * it comes with what its file may not pass (`ceiling`): a film busy in every frame (grain, static, a field of
 * particles) would come to twenty times the file its bitrate makes, and not every maker's encoder takes a ceiling
 * with a quality. Detailed footage held to a quality comes to once and a half `bits`, so the ceiling is two and a
 * half times it; a picture past that render encodes once more, at a bitrate of once and a half (`ceiling.video`).
 * @param {string} encoder @param {number} bits a second @param {{ gop?: number, quality?: ChipQuality }} [options] @param {string[]} [more]
 * @returns {{ video: string[], ceiling?: { bits: number, video: string[] } }}
 */
export function chipDelivery(encoder, bits, { gop, quality } = {}, more = []) {
  /* master is held to its quality whatever the picture: never encoded again at a bitrate */
  if (!quality || quality === 'master') return { video: [...hardwareOptions(encoder, bits, { gop, quality }), ...more] };
  return { video: [...hardwareOptions(encoder, bits, { gop, quality }), ...more], ceiling: { bits: bits * 2.5, video: [...hardwareOptions(encoder, bits * 1.5, { gop }), ...more] } };
}

/**
 * ProRes 4444 with its alpha, or 422 HQ: through the Mac's ProRes engine (`prores_videotoolbox`, Apple's own
 * encoder), else ffmpeg's. `video`: the encoder's options; `pix`: the pixel format it takes, as a filter.
 * @param {string} encoder @param {boolean} alpha
 */
export function proresOptions(encoder, alpha) {
  if (encoder === 'prores_videotoolbox') return { video: ['-c:v', encoder, '-profile:v', alpha ? '4444' : 'hq'], pix: alpha ? 'format=bgra' : 'format=p210le' };
  return { video: ['-c:v', 'prores_ks', '-profile:v', alpha ? '4444' : '3', '-vendor', 'apl0'], pix: alpha ? 'format=yuva444p10le' : 'format=yuv422p10le' };
}

/* BT.709 said on the frames: an encoder that takes no notice of the color options (the Mac's VideoToolbox writes no
   primaries or transfer from them, and nothing at all for HEVC with alpha) takes it from the frames */
export const FRAMES_709 = 'setparams=colorspace=bt709:color_primaries=bt709:color_trc=bt709';
export const BT709 = ['-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', '-color_range', 'tv'];
// Metadata filters must match the encoded bitstream. Never apply to HEVC alpha.
const color709 = 'colour_primaries=1:transfer_characteristics=1:matrix_coefficients=1:video_full_range_flag=0';
export const H264_709 = ['-bsf:v', 'h264_metadata=' + color709];
export const HEVC_709 = ['-bsf:v', 'hevc_metadata=' + color709];

/** Opaque MP4 hardware output shared by Studio and film render.
 * @param {string} encoder @param {number} bits @param {{gop:number,quality?:ChipQuality}} options */
export function mp4ChipDelivery(encoder, bits, options) {
  const delivery = chipDelivery(encoder, bits, options, BT709);
  return encoder.startsWith('hevc_') ? { ...delivery, tag: ['-tag:v', 'hvc1', ...HEVC_709] } : delivery;
}

/**
 * Mix or resize transparent frames in associated color, then restore straight alpha for the encoder. Averaging RGB
 * independently lets a nearly transparent bright pixel tint an opaque neighbour and creates a luminous fringe.
 * Sixteen bits keep low-alpha edges from being rounded away during the association.
 * @param {string} filters
 */
export const alphaCompositeFilter = (filters) => `format=gbrap16le,premultiply=inplace=1,${filters},unpremultiply=inplace=1`;

/**
 * ProRes of the browser's frames, BT.709 throughout: converted to YUV with it (swscale's own default is BT.601; the
 * Mac's engine takes RGB and converts it itself), said on the frames and to the encoder. Footage converted for an
 * editor keeps its own colors and takes proresOptions as it is.
 * @param {string} encoder @param {boolean} alpha
 */
export function prores709(encoder, alpha) {
  const { video, pix } = proresOptions(encoder, alpha);
  return {
    video: [...video, '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', '-color_range', 'tv'],
    pix: pix === 'format=bgra' ? `${pix},${FRAMES_709}` : `scale=out_color_matrix=bt709:out_range=tv,${pix},${FRAMES_709}`,
  };
}

/** @typedef {'ok' | 'failed' | 'missing' | 'busy'} Trial */
/** @type {Map<string, Promise<Trial>>} */
const tried = new Map();
/** Missing driver or MFX implementation, before the encoder sees any rate-control options. */
const NO_DEVICE = /Cannot load (?:nvcuda|nvEncodeAPI(?:64)?)\.dll|Cannot load lib(?:cuda|nvidia-encode)\.so\b|No VA display found|Error creating a MFX session: -9\b/i;

/** A full NVENC session pool may open up again on the next job. Keep sharing the trial
 * while it runs, but never overwrite a newer broken() or unheld() verdict.
 * @param {Map<string, Promise<Trial>>} cache @param {string} key @param {Promise<Trial>} trial */
function rememberTrial(cache, key, trial) {
  const answer = trial.then(result => {
    if (result === 'busy' && cache.get(key) === answer) cache.delete(key);
    return result;
  });
  cache.set(key, answer);
}
/**
 * Whether a hardware encoder works on this machine: one built into ffmpeg may have no chip or driver behind it (a Mac
 * without a ProRes engine, a PC without that maker's chip), so a moment of video goes through it first (once a
 * launch; `broken` remembers one that failed after that).
 * @param {string} encoder @param {ReturnType<typeof trialSize>} trial
 */
function works(encoder, { key, dimensions }) {
  if (!tried.has(key)) {
    const prores = encoder.startsWith('prores_') ? proresOptions(encoder, true) : null;
    rememberTrial(tried, key, encoderTrial(prores ? ['-vf', prores.pix, ...prores.video] : ['-vf', 'format=yuv420p', ...hardwareOptions(encoder, 2e6)], dimensions));
  }
  return /** @type {Promise<Trial>} */ (tried.get(key));
}

/** Try a moment of video. A probe occupies a real session just like a render.
 * @param {string[]} options @param {string} [size] @param {string} [inputFormat] @param {number} [rate] @returns {Promise<Trial>} */
function encoderTrial(options, size = '640x360', inputFormat = '', rate = 30) {
  const encoder = options[options.indexOf('-c:v') + 1];
  return withNvencSlot(encoder, () => new Promise((done) => {
    // Use a single frame for large dimensions. A hung driver needs SIGKILL.
    const frames = size.split('x').some(n => Number(n) > 2160) ? '1' : '10';
    const source = `testsrc2=size=${size}:rate=${rate}` + (inputFormat ? `,format=${inputFormat}` : '');
    const proc = execFile('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', source, '-frames:v', frames,
      ...options, '-f', 'null', '-'], { timeout: 20_000, killSignal: 'SIGKILL', windowsHide: true }, (error, _stdout, stderr) => {
        if (!error) done('ok');
        else if (nvencBusy(encoder, stderr || error)) done('busy');
        else done(NO_DEVICE.test(stderr || error.message) ? 'missing' : 'failed');
      });
    watchProbe(proc);
  }));
}

/** Probe only the requested VideoToolbox session. Keep this independent of automatic
 * probes and their failure cache. A transient failure can recover on the next job.
 * A bitrate is an average target with no peak or file-size guarantee.
 * @param {'h264' | 'hevc'} codec @param {Set<string>} have
 * @param {{ w: number, h: number, fps?: number, quality?: ChipQuality, bitrate?: number }} options
 */
export async function appleHardwareDelivery(codec, have, { w, h, fps = 30, quality = 'high', bitrate }) {
  const encoder = codec + '_videotoolbox';
  if (process.platform !== 'darwin' || process.arch !== 'arm64' || !have.has(encoder)) return null;
  const ten = codec === 'hevc' && quality === 'master' && bitrate == null;
  const video = [...hardwareOptions(encoder, bitrate ?? 0, { gop: fps * 2, quality: bitrate == null ? quality : undefined }),
    '-allow_sw', '0', '-require_sw', '0', ...BT709];
  const trial = await encoderTrial(video, `${w}x${h}`, ten ? 'p010le' : 'yuv420p', fps);
  if (trial !== 'ok') return null;
  return { encoder, format: { video, ...(codec === 'hevc' ? { tag: ['-tag:v', 'hvc1', ...HEVC_709] } : {}) } };
}

// An eight-bit HEVC session does not establish Main 10 support. Feed the encoder
// ten-bit frames and forbid an implicit conversion back to eight bits.
export async function nvencMain10() {
  const key = 'hevc_nvenc:main10';
  if (!tried.has(key)) {
    rememberTrial(tried, key, encoderTrial([
      ...hardwareOptions('hevc_nvenc', 2e6), '-profile:v', 'main10', '-pix_fmt', '+p010le',
    ], undefined, 'p010le'));
  }
  return await tried.get(key) === 'ok';
}

/** Request a software-only Main 10 session with the VideoToolbox options tested on macOS. */
export const appleSoftwareHevc10 = ['-c:v', 'hevc_videotoolbox', '-allow_sw', '1', '-require_sw', '1', '-profile:v', 'main10', '-q:v', '100'];
/** @type {Promise<boolean> | undefined} */
let needsAppleSoftware10;

/** An eight-bit-only libx265 accepts ten-bit inputs by silently converting them. Prefer native-depth x265 when available.
 * @param {Set<string>} have
 */
export function usesAppleSoftwareHevc10(have) {
  if (process.platform !== 'darwin' || !have.has('hevc_videotoolbox')) return Promise.resolve(false);
  needsAppleSoftware10 ??= new Promise((resolve) => {
    execFile('ffmpeg', ['-hide_banner', '-h', 'encoder=libx265'], { timeout: 5000, windowsHide: true }, (error, stdout) => {
      if (error) { needsAppleSoftware10 = undefined; resolve(false); return; }
      const advertised = /^\s*Supported pixel formats:\s+(.+)$/m.exec(stdout)?.[1].trim().split(/\s+/);
      if (!advertised && have.has('libx265')) { needsAppleSoftware10 = undefined; resolve(false); return; }
      resolve(advertised?.includes('yuv420p10le') ? false : encoderTrial(['-vf', 'format=p010le', ...appleSoftwareHevc10]).then(result => result === 'ok'));
    });
  });
  return needsAppleSoftware10;
}

/** @type {Map<string, Promise<Trial>>} */
const holding = new Map();
/** A 640×360 success says little about a very narrow or unusually large
 * delivery. Probe both modes independently there, including when a prior
 * ordinary proxy has already proved bitrate mode. Limit speculative work
 * to even 4:2:0 sizes up to an 8K picture. Larger jobs keep normal retries.
 * @param {string} encoder @param {{ w: number, h: number }} [size] @param {string} [platform] @param {boolean} [quality] */
function trialSize(encoder, size, platform = process.platform, quality = false) {
  const usual = { key: encoder, dimensions: undefined };
  if (!size || !/^(?:h264|hevc|av1)_(?:nvenc|qsv|amf|mf)$/.test(encoder)) return usual;
  const { w, h } = size;
  if (![w, h].every(n => Number.isSafeInteger(n) && n > 0 && n <= 8192 && n % 2 === 0) || w * h > 8192 * 4320) return usual;
  // Small AMF pictures can take a bitrate but refuse QVBR. Keep that
  // verdict separate so one thumbnail cannot disable full-size quality.
  const smallAMF = quality && encoder.endsWith('_amf') && Math.min(w, h) < 360;
  const unusual = Math.min(w, h) < 160 || Math.max(w, h) > 4096 || w * h > 4096 * 2160;
  if (!smallAMF && !((platform === 'win32' || platform === 'linux') && unusual)) return usual;
  const dimensions = `${w}x${h}`;
  return { key: `${encoder}:${dimensions}`, dimensions };
}
/**
 * Whether a chip's H.264 or HEVC encoder can be held to a quality here (hardwareOptions' `quality`): its maker's
 * encoder has such a mode, and this chip and its driver take it (an Intel Mac's does not, nor an older graphics
 * driver), tried with a moment of video, once a launch. One that cannot is given a bitrate.
 * @param {string} encoder @param {{ w: number, h: number }} [size] @param {string} [platform]
 */
function qualityMode(encoder, size, platform = process.platform) {
  const { key, dimensions } = trialSize(encoder, size, platform, true);
  if (!holding.has(key)) {
    rememberTrial(holding, key, /^(h264|hevc|av1)_/.test(encoder) && CHIP_QUALITY[makerOf(encoder)]
      ? encoderTrial(['-vf', 'format=yuv420p', ...hardwareOptions(encoder, 2e6, { quality: 'high' })], dimensions) : Promise.resolve('failed'));
  }
  return /** @type {Promise<Trial>} */ (holding.get(key));
}

/** @param {string} encoder @param {{ w: number, h: number }} [size] */
export const holdsQuality = async (encoder, size) => await qualityMode(encoder, size) === 'ok';

/** NVENC may only be occupied for this job. Probe a different maker at the
 * requested size and quality. Media Foundation could select the busy device.
 * @param {'h264' | 'hevc'} codec @param {Set<string>} have @param {{ w: number, h: number }} size
 * @param {AbortSignal} [signal] */
export async function alternateWindowsEncoder(codec, have, size, signal) {
  for (const maker of ['qsv', 'amf']) {
    signal?.throwIfAborted();
    const name = `${codec}_${maker}`;
    if (!have.has(name)) continue;
    const found = await hardwareEncoder(codec, new Set([name]), 'win32', size);
    signal?.throwIfAborted();
    if (found && await holdsQuality(found, size)) {
      signal?.throwIfAborted();
      return found;
    }
  }
  return null;
}

/** Remember the failed quality trial for the rest of this launch. @param {string} encoder @param {{ w: number, h: number }} [size] */
export const unheld = (encoder, size) => { holding.set(trialSize(encoder, size, process.platform, true).key, Promise.resolve('failed')); };

/** Remember the failure in the same scope as its bitrate probe.
 * @param {string} encoder @param {{ w: number, h: number }} [size] */
export const broken = (encoder, size) => { tried.set(trialSize(encoder, size).key, Promise.resolve('failed')); };

/**
 * The first hardware encoder for H.264, HEVC, AV1 or ProRes that works here, or null.
 * @param {ChipCodec} codec @param {Set<string>} have @param {string} [platform]
 * @param {{ w: number, h: number }} [qualitySize] A delivery that will use quality mode when available. On Windows and
 * Linux, try that mode first and check unusual sizes separately from the standard trial.
 */
export async function hardwareEncoder(codec, have, platform = process.platform, qualitySize) {
  let busy = false;
  for (const encoder of HARDWARE[platform]?.[codec] ?? []) {
    // Media Foundation can pick the same NVIDIA adapter that just ran out of sessions.
    if (!have.has(encoder) || (busy && encoder.endsWith('_mf'))) continue;
    // Probe the requested mode first. Only an ambiguous or mode-specific failure needs a
    // second session. A separate bitrate request still has to prove its own settings.
    const trial = trialSize(encoder, qualitySize, platform);
    const { key } = trial;
    if (key !== encoder && tried.has(encoder)) {
      const standard = await tried.get(encoder);
      if (standard === 'busy') busy = true;
      if (standard !== 'ok') continue;
    }
    if ((platform === 'win32' || platform === 'linux') && qualitySize && CHIP_QUALITY[makerOf(encoder)] && !tried.has(key)) {
      const result = await qualityMode(encoder, qualitySize, platform);
      if (result === 'busy') { busy = true; continue; }
      if (!tried.has(key)) {
        if (result === 'ok') return encoder;
        if (result === 'missing') { broken(encoder); continue; }
      }
    }
    const result = await works(encoder, trial);
    if (result === 'ok') return encoder;
    if (result === 'busy') busy = true;
  }
  return null;
}

/** Linux's render nodes (`/dev/dri/renderD128`…), the way to a chip's VA-API without a display. */
function renderNodes() {
  try { return readdirSync('/dev/dri').filter((n) => /^renderD\d+$/.test(n)).sort().map((n) => `/dev/dri/${n}`); } catch { return []; }
}

/**
 * The graphics chip's decoders a platform's ffmpeg may have, in the order they are tried, as the input options that
 * turn each on: the Mac's media engine; on Windows NVIDIA's CUDA, then Direct3D 11's, which every maker's chip has; on
 * Linux VA-API's (Intel's and AMD's) through the first render node, then NVIDIA's. With no output format asked, each
 * hands its frames back to memory, where any filter and either kind of encoder takes them.
 * @param {string} [platform] @param {string[]} [nodes] Linux's render nodes
 * @returns {string[][]}
 */
export function decoderCandidates(platform = process.platform, nodes = platform === 'linux' ? renderNodes() : []) {
  if (platform === 'darwin') return [['-hwaccel', 'videotoolbox']];
  /* On Windows, try NVIDIA CUDA before Direct3D 11: on hybrid-GPU laptops d3d11va defaults to adapter 0 (the iGPU),
     and on any NVIDIA system CUDA enables zero-copy scale_cuda -> h264_nvenc transcoding. Machines without an NVIDIA
     GPU fail the one-time cuda probe immediately and fall through to d3d11va. */
  if (platform === 'win32') return [['-hwaccel', 'cuda'], ['-hwaccel', 'd3d11va']];
  if (platform === 'linux') return [...(nodes.length ? [['-hwaccel', 'vaapi', '-hwaccel_device', nodes[0]]] : []), ['-hwaccel', 'cuda']];
  return [];
}

/** A moment of H.264 (ten frames, raw), for trying decoders on; null when this ffmpeg can't make one. @returns {Promise<Buffer | null>} */
function sampleH264() {
  return new Promise((done) => {
    const proc = execFile('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=640x360:rate=30', '-frames:v', '10',
      '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-f', 'h264', 'pipe:1'], { encoding: 'buffer', maxBuffer: 16 << 20, timeout: 20_000, windowsHide: true },
    (error, stdout) => done(error || !stdout.length ? null : stdout));
    watchProbe(proc);
  });
}

/**
 * `sample` decoded with these input options, as the MD5 of its frames in 8-bit 4:2:0; null when it does not decode. A
 * decoder whose device does not open (no chip, no driver, a virtual machine) fails at once. H.264 decodes to the same
 * pixels on every correct decoder, so a chip whose frames differ from the processor's has a driver that is wrong.
 * @param {string[]} options @param {Buffer} sample @param {AbortSignal} [signal] @returns {Promise<string | null>}
 */
function decodedMd5(options, sample, signal) {
  return new Promise((done) => {
    const proc = spawn('ffmpeg', ['-hide_banner', '-loglevel', 'error', ...options, '-f', 'h264', '-i', 'pipe:0', '-pix_fmt', 'yuv420p', '-f', 'md5', '-'],
      { stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true });
    watchProbe(proc);
    let out = '';
    proc.stdout.on('data', (d) => { out += d; });
    /* a decoder that hangs is not one to wait for: its whole tree ended (an ffmpeg that is a shim runs the real one as
       its child, which would keep the pipe open), and no answer at once */
    const finish = (/** @type {string | null} */ hash) => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', stop);
      done(hash);
    };
    function stop() {
      if (process.platform === 'win32' && proc.pid) spawn('taskkill', ['/pid', String(proc.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true }).on('error', () => {});
      else proc.kill('SIGKILL');
      finish(null);
    }
    const timer = setTimeout(stop, 20_000);
    signal?.addEventListener('abort', stop, { once: true });
    proc.on('error', () => finish(null));
    proc.on('close', (code) => finish(code === 0 && /^MD5=\w+$/.test(out.trim()) ? out.trim() : null));
    proc.stdin.on('error', () => {});
    proc.stdin.end(sample);
  });
}

/** @type {Promise<string[]> | null} */
let decoding = null;
/** Keep the small reference clip only when a second, independent decoder might be available.
 * @type {{ sample: Buffer, expected: string } | undefined} */
let alternateReference;
/**
 * The input options that decode footage on the graphics chip here, or none: the first of decoderCandidates this
 * ffmpeg has that decodes a moment of H.264 to the processor's very pixels (once a launch). What the chip can't take (a
 * codec, a bit depth, a size) ffmpeg decodes on the processor by itself; a chip that fails partway is left out from
 * then on (`onTheChip`).
 * @returns {Promise<string[]>}
 */
export function hardwareDecoding() {
  decoding ??= (async () => {
    const built = await hwaccels();
    const candidates = decoderCandidates().filter((options) => built.has(options[1]));
    const sample = candidates.length ? await sampleH264() : null;
    if (!sample) return [];
    // On Windows, start the first device while the CPU reads the same sample. Never open
    // two devices at once, or wait for the driver if there is no reference to compare.
    const trial = process.platform === 'win32' ? new AbortController() : null;
    const [expected, first] = await Promise.all([
      decodedMd5([], sample).then(hash => { if (!hash) trial?.abort(); return hash; }),
      trial && decodedMd5(candidates[0], sample, trial.signal),
    ]);
    if (!expected) return [];
    if (first === expected) {
      if (trial && candidates[0][1] === 'cuda' && built.has('d3d11va')) alternateReference = { sample, expected };
      return candidates[0];
    }
    for (const options of trial ? candidates.slice(1) : candidates) if (await decodedMd5(options, sample) === expected) return options;
    return [];
  })();
  return decoding;
}

/** Require a real D3D11 surface, the selected adapter, and a matching picture.
 * A plain -hwaccel request can fall back to the processor without an error.
 * @param {string} index @param {{ sample: Buffer, expected: string }} reference @param {AbortSignal} signal
 * @returns {Promise<string[]>} */
function alternateTrial(index, { sample, expected }, signal) {
  const input = ['-hwaccel', 'd3d11va', '-hwaccel_device', index];
  return new Promise(resolve => {
    const proc = execFile('ffmpeg', ['-hide_banner', '-loglevel', 'verbose', '-xerror', ...input, '-hwaccel_output_format', 'd3d11',
      '-f', 'h264', '-i', 'pipe:0', '-vf', 'hwdownload,format=nv12', '-pix_fmt', 'yuv420p', '-f', 'md5', '-'],
    { timeout: 1200, killSignal: 'SIGKILL', windowsHide: true, maxBuffer: 128 * 1024, signal }, (error, stdout, stderr) => {
      if (error || signal.aborted || stdout.trim() !== expected) return resolve([]);
      const selected = [...stderr.matchAll(/Selecting d3d11va adapter (\d+)\b/gi)];
      const devices = [...stderr.matchAll(/Using device ([0-9a-f]{4}):[0-9a-f]{4}\b/gi)];
      // CUDA already owns NVIDIA. Do not count its D3D11 view, a software
      // adapter, or a driver that silently opened a different device.
      resolve(selected.length === 1 && selected[0][1] === index && devices.length === 1
        && ['1002', '8086'].includes(devices[0][1]) ? input : []);
    });
    watchProbe(proc);
    proc.stdin?.on('error', () => {}).end(sample);
  });
}

/** @type {{ result: Promise<string[]>, stop: AbortController, waiting: number } | undefined} */
let alternate;

/** A verified Intel/AMD D3D11 input alongside CUDA. Pay for the probe only
 * when a caller can use a second adapter. Share it across simultaneous jobs,
 * cancelling an unfinished probe when the last interested job goes away.
 * @param {AbortSignal} [signal] @returns {Promise<string[]>} */
export async function windowsAlternateDecoding(signal) {
  if (process.platform !== 'win32' || signal?.aborted) return [];
  if (!alternate) {
    const stop = new AbortController();
    const result = (async () => {
      if ((await hardwareDecoding())[1] !== 'cuda' || !alternateReference) return [];
      for (const index of ['0', '1', '2']) {
        if (stop.signal.aborted) break;
        const input = await alternateTrial(index, alternateReference, stop.signal);
        if (input.length) return input;
      }
      return [];
    })().catch(() => []);
    alternate = { result, stop, waiting: 0 };
  }
  const probe = alternate;
  probe.waiting++;
  return new Promise(resolve => {
    const abort = () => {
      if (!--probe.waiting) {
        alternate = undefined;
        probe.stop.abort();
      }
      resolve([]);
    };
    signal?.addEventListener('abort', abort, { once: true });
    probe.result.then(input => {
      signal?.removeEventListener('abort', abort);
      if (signal?.aborted) return;
      probe.waiting--;
      resolve(input.slice());
    });
  });
}

/** @type {Promise<boolean> | null} */
let cudaScaleOk = null;
/**
 * Whether this machine's ffmpeg + NVIDIA GPU support a zero-copy CUDA transcode pipeline
 * (`-hwaccel cuda -hwaccel_output_format cuda` -> `scale_cuda=...:format=nv12` -> `h264_nvenc`),
 * keeping decoded frames in VRAM without PCIe round-trips or CPU `swscale`. Probed once per launch.
 * @returns {Promise<boolean>}
 */
export function cudaScale() {
  cudaScaleOk ??= (async () => {
    const chip = await hardwareDecoding();
    if (chip[1] !== 'cuda') return false;
    const have = await encoders();
    if (!have.has('h264_nvenc')) return false;
    const result = await encoderTrial(['-vf', 'format=nv12,hwupload_cuda,scale_cuda=320:180:format=nv12', '-c:v', 'h264_nvenc']);
    if (result === 'busy') cudaScaleOk = null;
    return result === 'ok';
  })();
  return cudaScaleOk;
}

/**
 * Specific ffmpeg errors that indicate an individual source file's profile/chroma format or zero-copy filter graph
 * cannot run on the hardware decoder (e.g. 10-bit 4:2:2 H.264, software-decoded ProRes fed to `scale_cuda`, or a
 * rotated clip hitting a CPU transpose filter on CUDA frames), rather than a broken GPU driver.
 */
const FILE_UNSUPPORTED_DECODE = /No support for codec .+ profile|Chroma format .+ is not supported|Impossible to convert between the formats supported by the filter|transpose_cuda|display_rotation/i;
/**
 * Specific NVENC session-limit / transient VRAM allocation errors that should fall back for the current clip without
 * permanently disabling NVENC for the rest of this launch.
 */
const TRANSIENT_NVENC_ENCODE = /OpenEncodeSessionEx failed: incompatible client key|maximum number of concurrent sessions|out of memory \(10\)/i;

/** @param {string | null | undefined} encoder @param {unknown} error */
export const nvencBusy = (encoder, error) => !!encoder?.endsWith('_nvenc') &&
  TRANSIENT_NVENC_ENCODE.test(error instanceof Error ? error.message : String(error ?? ''));

/**
 * With only a D3D11 decoder device, FFmpeg can pass the integrated GPU to NVENC.
 * Open CUDA once per command so NVENC takes that device while D3D11 keeps decoding.
 * @param {string[]} args Input options, or a complete encoding graph when encoder is omitted.
 * @param {string | null} [encoder] @param {string} [platform]
 */
export function nvencDevice(args, encoder, platform = process.platform) {
  if (platform !== 'win32') return [];
  const decode = args.indexOf('-hwaccel');
  if (decode < 0 || args[decode + 1] !== 'd3d11va' || args.includes('cuda')) return [];
  if (encoder === undefined) {
    const codec = args.lastIndexOf('-c:v');
    encoder = codec < 0 ? null : args[codec + 1];
  }
  return encoder?.endsWith('_nvenc') ? ['-init_hw_device', 'cuda=dedicated'] : [];
}

/**
 * A conversion on the chip, and again without what failed: `make(encoder, decoding)` with the chip's decoding and
 * `encoder` (either may be none), then with the processor's decoding, then with the processor for both (`encoder`
 * null). What made the difference is left out for the rest of this launch: the chip's decoding when the same encoder
 * then worked, else the chip's encoder. Narrow file-specific format errors and transient NVENC session-limit errors
 * fall back for this clip without disabling the chip globally. A full Windows NVENC pool goes directly to a
 * tested Intel or AMD encoder, then the processor. Cancelled (`signal`), it is not tried again.
 * @template T
 * @param {string | null} encoder @param {(encoder: string | null, decoding: string[]) => Promise<T>} make
 * @param {AbortSignal} [signal] @returns {Promise<T>}
 */
export async function onTheChip(encoder, make, signal) {
  const chip = await hardwareDecoding();
  const tries = /** @type {[string | null, string[]][]} */ ([[encoder, chip], [encoder, []], [null, []]])
    .filter(([e, d], i, all) => all.findIndex(([e2, d2]) => e2 === e && d2.length === d.length) === i);
  /** @type {string | null | undefined} the encoder of the try that failed last */
  let failed;
  /** @type {unknown} */
  let lastError;
  for (const [i, [e, d]] of tries.entries()) {
    try {
      const device = nvencDevice(d, e);
      const made = await make(e, device.length ? [...d, ...device] : d);
      if (failed !== undefined) {
        const msg = lastError instanceof Error ? lastError.message : String(lastError ?? '');
        if (failed === e) {
          // A CUDA device setup failure says nothing about the D3D11 decoder.
          const deviceFailed = nvencDevice(chip, e).length && /init_hw_device|OpenEncodeSessionEx failed: no encode device/i.test(msg);
          if (!FILE_UNSUPPORTED_DECODE.test(msg) && !nvencBusy(failed, msg) && !deviceFailed) decoding = Promise.resolve([]);
        } else if (failed && !nvencBusy(failed, msg)) broken(failed);
      }
      return made;
    } catch (error) {
      if (signal?.aborted || i === tries.length - 1) throw error;
      if (process.platform === 'win32' && nvencBusy(e, error)) {
        const codec = e === 'hevc_nvenc' ? 'hevc' : e === 'h264_nvenc' ? 'h264' : null;
        if (!codec) return make(null, []);
        const have = await encoders();
        if (signal?.aborted) throw new Error('cancelled');
        // A spare may accept its small trial yet refuse this frame size.
        // Preserve decoding and try the next maker before the software copy.
        for (const name of [`${codec}_qsv`, `${codec}_amf`]) {
          if (!have.has(name)) continue;
          const other = await hardwareEncoder(codec, new Set([name]));
          if (signal?.aborted) throw new Error('cancelled');
          if (!other) continue;
          try { return await make(other, d); } catch (cause) { if (signal?.aborted) throw cause; }
        }
        return make(null, []);
      }
      failed = e;
      lastError = error;
    }
  }
  throw new Error('no conversion was tried');
}

/* the codes of H.273 (what an H.264 stream says), by the names ffprobe gives */
const PRIMARIES = /** @type {Record<string, number>} */ ({ bt709: 1, bt470m: 4, bt470bg: 5, smpte170m: 6, smpte240m: 7, film: 8, bt2020: 9, smpte428: 10, smpte431: 11, smpte432: 12, 'jedec-p22': 22 });
const TRANSFERS = /** @type {Record<string, number>} */ ({ bt709: 1, gamma22: 4, gamma28: 5, smpte170m: 6, smpte240m: 7, linear: 8, log100: 9, log316: 10, 'iec61966-2-4': 11, bt1361e: 12, 'iec61966-2-1': 13, 'bt2020-10': 14, 'bt2020-12': 15, smpte2084: 16, smpte428: 17, 'arib-std-b67': 18 });
const MATRICES = /** @type {Record<string, number>} */ ({ gbr: 0, bt709: 1, fcc: 4, bt470bg: 5, smpte170m: 6, smpte240m: 7, ycgco: 8, bt2020nc: 9, bt2020c: 10, smpte2085: 11, 'chroma-derived-nc': 12, 'chroma-derived-c': 13, ictcp: 14 });

/**
 * The H.273 codes of a video's color tags as ffprobe names them, each null when it says none (or one H.273 has not).
 * @param {{ color_primaries?: string, color_transfer?: string, color_space?: string }} tags
 */
export function colorCodes(tags) {
  const code = (/** @type {Record<string, number>} */ table, /** @type {string | undefined} */ name) => (name && Object.hasOwn(table, name) ? table[name] : null);
  return { primaries: code(PRIMARIES, tags.color_primaries), transfer: code(TRANSFERS, tags.color_transfer), matrix: code(MATRICES, tags.color_space) };
}

/**
 * A source's color tags written into the H.264 stream of its copy (`h264_metadata`): a chip's encoder drops the ones
 * it has no key for (the sRGB transfer screen recordings carry), and a copy must show as its source does. Empty when
 * the source says nothing.
 * @param {{ color_primaries?: string, color_transfer?: string, color_space?: string, color_range?: string }} tags
 */
export function h264ColorTags(tags) {
  const parts = [];
  const { primaries, transfer, matrix } = colorCodes(tags);
  if (primaries != null) parts.push(`colour_primaries=${primaries}`);
  if (transfer != null) parts.push(`transfer_characteristics=${transfer}`);
  if (matrix != null) parts.push(`matrix_coefficients=${matrix}`);
  if (tags.color_range === 'tv' || tags.color_range === 'pc') parts.push(`video_full_range_flag=${tags.color_range === 'pc' ? 1 : 0}`);
  return parts.length ? ['-bsf:v', `h264_metadata=${parts.join(':')}`] : [];
}

/** @param {string} file */
export const legacyMpegTarget = (file) => process.platform === 'darwin' && /\.(?:mpg|mpeg|m2t|mod)$/i.test(file);

/** On Mac the compatibility copy is presented through an sRGB-tagged playback surface. Convert the
 * source primaries while its declared transfer still applies. Partial and HDR signals retain their own path.
 * @param {string} file @param {Record<string, string>} tags */
export function legacyMpegColor(file, tags) {
  if (!legacyMpegTarget(file) || tags.codec_name !== 'mpeg2video' || tags.color_range !== 'tv' ||
      !['bt470bg', 'smpte170m'].includes(tags.color_space) || !['bt470bg', 'smpte170m'].includes(tags.color_primaries) ||
      !['bt709', 'smpte170m'].includes(tags.color_transfer)) return null;
  return {
    filter: 'colorspace=space=bt709:primaries=bt709:trc=bt709:range=tv:format=yuv420p',
    tags: { color_primaries: 'bt709', color_transfer: 'bt709', color_space: 'bt709', color_range: 'tv' },
  };
}

// The cache is addressed before probing. Keep unrelated files and existing
// Mac MPEG cache keys unchanged when the Windows AVI conversion changes.
/** @param {string} file */
const windowsAvi = file => process.platform === 'win32' && /\.avi$/i.test(file);
/** @param {string} file */
export const playbackColorTarget = file => legacyMpegTarget(file) || windowsAvi(file);
/** @param {string} file */
export const playbackColorKey = file => legacyMpegTarget(file) ? ' 601 gamut 1' : windowsAvi(file) ? ' mjpeg 601 full 1' : '';

/** @param {string} file @param {Record<string, string>} tags */
export function playbackColor(file, tags) {
  if (!windowsAvi(file)) return legacyMpegColor(file, tags);
  // Windows browser playback can interpret the full-range JPEG compatibility
  // copy as limited-range HD. Convert the samples and label the copy together.
  if (tags.codec_name !== 'mjpeg' || tags.color_range !== 'pc' || tags.color_space !== 'bt470bg' ||
      [tags.color_primaries, tags.color_transfer].some(v => v && !['unknown', 'bt709'].includes(v))) return null;
  return {
    filter: 'scale=iw:ih:flags=lanczos:in_color_matrix=bt601:out_color_matrix=bt709:in_range=pc:out_range=tv,' +
      'scale=iw:ih:flags=lanczos,format=yuv420p,setparams=colorspace=bt709:color_primaries=bt709:color_trc=bt709:range=tv',
    tags: { color_primaries: 'bt709', color_transfer: 'bt709', color_space: 'bt709', color_range: 'tv' },
  };
}

/** The color tags of a video's first picture stream (none when ffprobe can't say). @param {string} file @param {boolean} [includeCodec] */
export function colorTagsOf(file, includeCodec = false) {
  return new Promise((done) => {
    execFile('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', `stream=color_primaries,color_transfer,color_space,color_range${includeCodec ? ',codec_name' : ''}`, '-of', 'json', file],
      { windowsHide: true }, (error, stdout) => {
        try { done(error ? {} : parseFfprobeJson(String(stdout)).streams?.[0] ?? {}); } catch { done({}); }
      });
  });
}

/** Whether a chip's encoder has a master quality measured (CHIP_QUALITY): the Mac's H.264 and HEVC. @param {string} encoder */
export const chipMaster = (encoder) => CHIP_QUALITY[makerOf(encoder)]?.[encoder.startsWith('hevc_') ? 'hevc' : 'h264']?.master != null;

/**
 * Maximum concurrent NVENC ffmpeg encodes across this entire Node process. Consumer NVIDIA drivers cap concurrent
 * NVENC sessions (5 on older drivers, 8 on 551+); exceeding the cap fails an encode and causes `render.mjs` to mark
 * the NVENC encoder broken for the rest of the launch and fall back to CPU x264/x265.
 */
export const NVENC_LIMIT = 5;
let nvencActive = 0;
/** @type {{ sessions: number, limit: number, grant: () => void }[]} */
const nvencWaiters = [];

// Reserve all outputs before waking a writer. Acquiring one at a time could leave
// every worker holding its first session while waiting for its second.
function wakeNvencWaiters() {
  while (nvencWaiters.length) {
    const next = nvencWaiters[0];
    if (nvencActive + next.sessions > next.limit) return;
    nvencWaiters.shift();
    nvencActive += next.sessions;
    next.grant();
  }
}

/** Each NVENC output opens its own session, even within a single FFmpeg process.
 * @param {string | string[] | null | undefined} encoder */
const nvencSessions = (encoder) => {
  if (!Array.isArray(encoder)) return encoder?.endsWith('_nvenc') ? 1 : 0;
  return encoder.filter((name, i) => (i === 0 || encoder[i - 1] === '-c:v') && name.endsWith('_nvenc')).length;
};

/**
 * Acquire all sessions for an encoder name or FFmpeg output arguments in FIFO order. Returns a release callback.
 * Non-NVENC encoders return a no-op immediately. Rejects with `cancelled` if `signal` aborts while queued.
 * @param {string | string[] | null | undefined} encoder @param {AbortSignal} [signal] @param {number} [limit]
 * @returns {Promise<() => void>}
 */
export async function acquireNvencSlot(encoder, signal, limit = NVENC_LIMIT) {
  const sessions = nvencSessions(encoder);
  if (!sessions) return () => {};
  if (signal?.aborted) throw new Error('cancelled');
  if (sessions > limit) throw new Error('ffmpeg: too many NVENC outputs for the session limit');
  if (nvencWaiters.length || nvencActive + sessions > limit) {
    await new Promise((resolve, reject) => {
      const waiter = { sessions, limit, grant() { signal?.removeEventListener('abort', onAbort); resolve(undefined); } };
      const onAbort = () => {
        const i = nvencWaiters.indexOf(waiter);
        if (i >= 0) nvencWaiters.splice(i, 1);
        reject(new Error('cancelled'));
        wakeNvencWaiters();
      };
      signal?.addEventListener('abort', onAbort, { once: true });
      nvencWaiters.push(waiter);
    });
  } else nvencActive += sessions;
  let released = false;
  const release = () => {
    if (released) return;
    released = true;
    nvencActive -= sessions;
    wakeNvencWaiters();
  };
  if (signal?.aborted) { release(); throw new Error('cancelled'); }
  return release;
}

/**
 * Run `work` while holding the requested process-wide NVENC session slots.
 * @template T
 * @param {string | string[] | null | undefined} encoder @param {() => Promise<T>} work @param {AbortSignal} [signal] @param {number} [limit]
 * @returns {Promise<T>}
 */
export async function withNvencSlot(encoder, work, signal, limit = NVENC_LIMIT) {
  const release = await acquireNvencSlot(encoder, signal, limit);
  try {
    if (signal?.aborted && nvencSessions(encoder)) throw new Error('cancelled');
    return await work();
  } finally { release(); }
}
