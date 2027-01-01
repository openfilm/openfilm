// @ts-check
import { execFile } from 'node:child_process';
import { parseFfprobeJson } from 'openfilm/kernel/ffprobe-json';

// Keep both tools bounded. Their command lines and stderr can include a
// private output path, so only report the failed step to the fallback.
/** @param {string} tool @param {string[]} args @param {AbortSignal | undefined} signal
 * @param {Buffer[]} [pictures] @returns {Promise<string>} */
function run(tool, args, signal, pictures = []) {
  signal?.throwIfAborted();
  let closed = Promise.resolve();
  /** @type {Promise<string>} */
  const result = new Promise((resolve, reject) => {
    const child = execFile(tool, ['-v', 'error', ...args], {
      windowsHide: true, signal, killSignal: 'SIGKILL', timeout: 15_000,
      maxBuffer: tool === 'ffprobe' ? 8 * 1024 ** 2 : 128 * 1024, encoding: 'utf8',
    }, (error, out, err) => {
      if (signal?.aborted) reject(signal.reason);
      else if (error || err.trim()) reject(new Error('Surface verification failed in ' + tool));
      else resolve(out);
    });
    // execFile reports AbortError before a Windows child releases the file.
    if (signal && child.pid) closed = new Promise(done => child.once('close', () => done()));
    // An early tool exit also closes the input pipe.
    child.stdin?.on('error', () => {});
    for (const png of pictures) child.stdin?.write(png);
    child.stdin?.end();
  });
  return result.finally(() => closed);
}

/** @typedef {{size:{w:number,h:number}, rate:{num:number,den:number}, count:number, signal?:AbortSignal, hlg?:boolean}} Surface */

/** Revalidate a previously checked segment when resuming a render.
 * @param {string} file @param {Surface} options @returns {Promise<string>} */
export async function checkedSurfaceHash(file, options) {
  return checkPackets(file, options);
}

/** NVENC can emit three reordered B pictures. Check the whole presentation
 * permutation as well as decoding order before accepting its configuration.
 * @param {string} file @param {Surface} options */
export async function checkedCompositeHash(file, options) {
  return checkPackets(file, options, undefined, !options.hlg);
}

/** Check the MP4 sample table and soundtrack without scanning the packets again.
 * An HLG delivery must also retain the exact Main 10 sample entry and timing.
 * @param {string} file @param {Surface & {audio?:boolean}} options */
export async function checkMp4Delivery(file, {size:{w,h}, rate:{num,den}, count, signal, hlg, audio = false}) {
  const fields = 'stream=codec_type,codec_name,codec_tag_string,profile,pix_fmt,width,height,color_range,color_space,' +
    'color_primaries,color_transfer,nb_frames,time_base,duration_ts';
  const {streams = []} = parseFfprobeJson(await run('ffprobe',['-show_entries',fields,'-of','json','-i',file],signal));
  const video = streams.filter((/** @type {any} */ s) => s.codec_type === 'video');
  const sound = streams.filter((/** @type {any} */ s) => s.codec_type === 'audio');
  const s = video[0];
  if (video.length !== 1 || Number(s.nb_frames) !== count || sound.length !== Number(audio)) {
    throw new Error(hlg ? 'Invalid HEVC Main 10 HLG delivery' : 'Invalid MP4 picture count or soundtrack');
  }
  if (hlg && (s.codec_name !== 'hevc' || s.codec_tag_string !== 'hvc1' ||
      s.profile !== 'Main 10' || s.pix_fmt !== 'yuv420p10le' || s.width !== w || s.height !== h ||
      s.color_range !== 'tv' || s.color_space !== 'bt2020nc' || s.color_primaries !== 'bt2020' ||
      s.color_transfer !== 'arib-std-b67' ||
      s.time_base !== '1/' + (den === 1 ? num*1000 : num) ||
      s.duration_ts !== (den === 1 ? 1000 : den)*count)) throw new Error('Invalid HEVC Main 10 HLG delivery');
}

/** @param {string} file @param {Surface} options @param {Map<number,Buffer>} [reference]
 * @param {boolean} [reordered]
 * @returns {Promise<string>} */
async function checkPackets(file, { size: { w, h }, rate: { num, den }, count, signal, hlg = false }, reference, reordered = false) {
  signal?.throwIfAborted();
  const scale = den === 1 ? num * 1000 : num;
  const step = den === 1 ? 1000 : den;
  if (![w, h, num, den, count, scale, step * count].every(v => Number.isSafeInteger(v) && v > 0)) {
    throw new Error('Invalid surface timing');
  }
  const fields = 'stream=codec_name,profile,width,height,pix_fmt,has_b_frames,color_range,color_space,color_transfer,color_primaries,' +
    'time_base,nb_frames,duration_ts,extradata_hash:packet=pts,dts,duration,size,flags';
  const { streams, packets } = parseFfprobeJson(await run('ffprobe', ['-show_entries', fields,
    '-show_data_hash', 'sha256', '-of', 'json=compact=1', '-i', file], signal));
  const s = streams?.[0];
  if (streams?.length !== 1 || s.codec_name !== (hlg?'hevc':'h264') || s.profile !== (hlg?'Main 10':'High') || s.pix_fmt !== (hlg?'yuv420p10le':'yuv420p') ||
      s.width !== w || s.height !== h || s.has_b_frames !== (reordered ? 2 : 0) || s.color_range !== 'tv' ||
      s.color_space !== (hlg?'bt2020nc':'bt709') || s.color_transfer !== (hlg?'arib-std-b67':'bt709') || s.color_primaries !== (hlg?'bt2020':'bt709') ||
      s.time_base !== '1/' + scale || Number(s.nb_frames) !== count || s.duration_ts !== step * count ||
      !/^SHA256:[a-f0-9]{64}$/.test(s.extradata_hash) || packets?.length !== count) {
    throw new Error(hlg ? 'Unexpected Main 10 HLG stream' : 'Unexpected surface AVC stream');
  }
  const seen = new Uint8Array(count);
  const gop = Math.round(2*num/den);
  for (let i = 0; i < count; i++) {
    const p = packets[i];
    const frame = p.pts / step;
    const key = reordered || hlg ? i % gop === 0 : !i || reference?.has(i);
    if (!Number.isSafeInteger(p.pts) || !Number.isInteger(frame) || frame < 0 || frame >= count || seen[frame]
        || p.dts !== (i - (reordered ? 3 : 0))*step || Math.abs(frame-i) > (reordered ? 3 : 0)
        || p.duration !== step || !Number.isSafeInteger(Number(p.size)) || Number(p.size) <= 0 ||
        typeof p.flags !== 'string' || /[DC]/.test(p.flags) || (key && (frame !== i || !p.flags.includes('K')))) {
      throw new Error('Invalid surface packet at frame ' + i);
    }
    seen[frame] = 1;
  }
  signal?.throwIfAborted();
  return s.extradata_hash;
}

/**
 * Validate a remuxed WebCodecs segment before publishing or joining it.
 * References are lossless screenshots indexed on the local frame clock.
 * @param {string} file @param {Surface & {reference:Map<number,Buffer>, recapture?:(frame:number)=>Promise<Buffer>}} options
 * @returns {Promise<string>} AVC configuration hash to compare across segments.
 */
export async function checkSurface(file, options) {
  const { size: { w, h }, rate: { den }, count, reference, signal } = options;
  signal?.throwIfAborted();
  if (!reference?.size) throw new Error('Surface missing reference');
  const keys = [...reference.keys()].sort((a, b) => a - b);
  const pictures = keys.map(i => {
    const png = reference.get(i);
    if (!Number.isSafeInteger(i) || i < 0 || i >= count || !Buffer.isBuffer(png) || png.length < 24 ||
        png.readUInt32BE(0) !== 0x89504e47 || png.readUInt32BE(4) !== 0x0d0a1a0a ||
        png.readUInt32BE(16) !== w || png.readUInt32BE(20) !== h) throw new Error('Invalid surface PNG reference');
    return png;
  });
  const step = den === 1 ? 1000 : den;
  // Select on the original MP4 clock before giving both streams the same
  // consecutive PTS. Extra keyframes are fine, missing samples are not.
  const select = keys.map(i => 'eq(pts,' + (i * step) + ')').join('+');
  const graph = "[0:v]select='" + select + "',settb=1/1,setpts=N[encoded];" +
    '[1:v]scale=out_color_matrix=bt709:out_range=tv,format=yuv420p,settb=1/1,setpts=N[ref];' +
    '[encoded][ref]ssim=stats_file=-:shortest=1:repeatlast=0[out]';
  // Both checks read the same completed part independently. Even on a
  // failure, wait for both children to release the file before a retry.
  const [packets, comparison] = await Promise.allSettled([
    checkPackets(file, options, reference),
    run('ffmpeg', ['-nostdin', '-xerror', '-filter_complex_threads', '2',
      '-skip_frame', 'nokey', '-threads:v', '2', '-i', file, '-f', 'image2pipe', '-c:v', 'png', '-threads:v', '1',
      '-i', 'pipe:0', '-filter_complex', graph, '-map', '[out]', '-f', 'null', '-'], signal, pictures),
  ]);
  if (packets.status === 'rejected') throw packets.reason;
  if (comparison.status === 'rejected') throw comparison.reason;
  const lines = comparison.value.trim().split(/\r?\n/);
  if (lines.length !== keys.length) throw new Error('Incomplete surface comparison');
  for (const [i, line] of lines.entries()) {
    const m = /^n:(\d+) Y:(\S+) U:(\S+) V:(\S+) All:(\S+)/.exec(line);
    if (!m || Number(m[1]) !== i + 1) throw new Error('Invalid surface comparison');
    const scores = m.slice(2).map(Number);
    const [y, u, v, all] = scores;
    if (!scores.every(Number.isFinite) || y < .990 || u < .97 || v < .97 || all < .985) {
      // A shared compositor can still show the previous video at a cut.
      // Require two independently sought, byte-identical DOM pictures before
      // replacing a stale reference. Recheck every packet and picture once.
      if (options.recapture && scores.every(Number.isFinite)) {
        const frame = keys[i];
        const fresh = await options.recapture(frame);
        if (!fresh.equals(pictures[i]) && fresh.equals(await options.recapture(frame))) {
          return checkSurface(file, { ...options, reference: new Map(reference).set(frame, fresh), recapture: undefined });
        }
      }
      throw new Error('Surface image mismatch at frame ' + keys[i]);
    }
  }
  signal?.throwIfAborted();
  return packets.value;
}
