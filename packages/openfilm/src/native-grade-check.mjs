// @ts-check
// Only a verified constant frame grid can be sent through an elementary
// stream. The original timestamps are no longer available to that decoder.
import { execFile } from 'node:child_process';
import { parseFfprobeJson } from './ffprobe-json.mjs';
import { createHash } from 'node:crypto';
import { open, stat } from 'node:fs/promises';
import { availableParallelism, freemem } from 'node:os';
import { isAbsolute, join, resolve } from 'node:path';

const MAX_FRAMES = 120_000;
const MAX_CUBE = 24 * 1024 ** 2;
const MAX_KEYS = 4096;

/** @typedef {{ w:number, h:number, fps:number, alpha:boolean, scaled?:boolean, previewRatio?:number, treated?:string,
 * aperture?:boolean, parts?:[number,number][], cameraOrigin?:number, before?:number, matrix?:string,
 * hdr?:'hlg'|'pq'|null, range?:{from:number,to:number}, luts?:{name:string,oneD:boolean}[] }} Need
 * @typedef {NonNullable<Awaited<ReturnType<typeof nativeGradePlan>>>} Plan */

/** @param {unknown} condition @param {string} why @returns {asserts condition} */
function check(condition, why) {
  if (!condition) throw new Error('Native grade: ' + why);
}

// Reuse only checked metadata and table bytes, never media packets. Some
// filesystems coalesce close writes. Include bounded content samples as
// well as the identity and change times, without re-reading a whole movie.
/** @param {string} path */
async function revision(path) {
  const handle = await open(path, 'r');
  try {
    const info = await handle.stat({bigint:true});
    const size = Number(info.size);
    check(info.isFile() && Number.isSafeInteger(size) && size > 0, 'expected regular file');
    const hash = createHash('sha256').update([resolve(path), info.dev, info.ino, info.size,
      info.ctimeNs, info.mtimeNs].join('\0'));
    const length = size <= 12288 ? size : 4096;
    const sample = Buffer.allocUnsafe(length);
    for (const pos of size === length ? [0] : [0, Math.floor((size - length) / 2), size - length]) {
      check((await handle.read(sample, 0, length, pos)).bytesRead === length, 'short media read');
      hash.update(sample);
    }
    return hash.digest('hex');
  } finally { await handle.close(); }
}

/** @type {Map<string,Awaited<ReturnType<typeof probe>>>} */
const videos = new Map();
/** @type {Map<string,Buffer>} */
const tables = new Map();

/** @template T @param {Map<string,T>} cache @param {string} key @param {T} value @param {number} limit */
function remember(cache, key, value, limit) {
  cache.delete(key);
  cache.set(key, value);
  if (cache.size > limit) cache.delete([...cache.keys()][0]);
}

/** @param {'ffprobe'|'ffmpeg'} tool @param {string[]} args @param {AbortSignal} [signal]
 * @param {string} [cwd] @returns {Promise<string>} */
function run(tool, args, signal, cwd) {
  signal?.throwIfAborted();
  return new Promise((accept, reject) => {
    execFile(tool, ['-v', 'error', ...args], {
      cwd, windowsHide: true, encoding: 'utf8', signal, killSignal: 'SIGKILL', timeout: 12_000,
      maxBuffer: tool === 'ffprobe' ? 16 * 1024 ** 2 : 32 * 1024,
    }, (error, stdout, stderr) => {
      if (signal?.aborted) reject(signal.reason);
      else if (error || stderr.trim()) reject(new Error('Native grade: ' + tool + ' verification failed'));
      else accept(stdout);
    });
  });
}

// Unlike the general color parser, do not reorder to blue-fastest triples
// then back. Fill the GPU buffer directly, using unaligned LE scalar writes.
// A DOMAIN or shaper that changes coordinates must keep FFmpeg's evaluator.
/** @param {string} text @returns {Buffer} */
export function table(text) {
  let at = 0, position = 4;
  /** @type {Buffer | undefined} */
  let data;
  const number = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i;
  while (at < text.length) {
    let end = text.indexOf('\n', at);
    if (end < 0) end = text.length;
    check(end - at <= 2048, 'invalid LUT line');
    const line = text.slice(at, end).trim();
    at = end + 1;
    if (!line || line[0] === '#') continue;
    if (position === 4) {
      if (/^TITLE\s+"[^"]*"$/.test(line)) continue;
      if (/^LUT_3D_SIZE\s+\d+$/.test(line)) {
        const edge = Number(line.slice(11));
        check(!data && edge >= 2 && edge <= 65, 'unsupported LUT size');
        data = Buffer.alloc(4 + 16 * edge ** 3);
        data.writeUInt32LE(edge);
        continue;
      }
      if (/^DOMAIN_(MIN|MAX)\s/.test(line)) {
        const [key, ...values] = line.split(/\s+/);
        check(values.length === 3 && values.every(v => number.test(v) && Number(v) === (key === 'DOMAIN_MIN' ? 0 : 1)), 'LUT domain');
        continue;
      }
    }
    const rgb = line.split(/\s+/);
    check(data && position < data.length && rgb.length === 3, 'invalid LUT shape');
    for (const token of rgb) {
      const value = Number(token);
      check(number.test(token) && Math.abs(value) <= 65504, 'invalid LUT value');
      data.writeFloatLE(value, position);
      position += 4;
    }
    position += 4; // float4 padding
  }
  check(data && data.length === position, 'incomplete LUT');
  return data;
}

/** @param {string} file @param {AbortSignal} [signal] */
async function tableInput(file, signal) {
  signal?.throwIfAborted();
  const handle = await open(file, 'r');
  try {
    const info = await handle.stat();
    check(info.isFile() && info.size > 0 && info.size <= MAX_CUBE, 'LUT file size');
    const bytes = Buffer.allocUnsafe(info.size);
    const { bytesRead } = await handle.read(bytes, 0, bytes.length, 0);
    signal?.throwIfAborted();
    check(bytesRead === bytes.length, 'short LUT read');
    return { body: bytes, version: createHash('sha256').update(bytes).digest('hex') };
  } finally { await handle.close(); }
}

/** Accept only unmirrored, axis-aligned quarter turns, with either an
 * origin at zero or the usual translation to positive display coordinates.
 * @param {Record<string,any>} s @returns {0|90|180|270} */
export function orientation(s) {
  const side = /** @type {Record<string,any>[]} */ (s.side_data_list ?? []);
  check(side.every(d => ['Display Matrix', 'Mastering display metadata', 'Content light level metadata']
    .includes(d.side_data_type)), 'unexpected auxiliary video data');
  const matrices = side.filter(d => d.side_data_type === 'Display Matrix');
  if (!matrices.length) return 0;
  const { rotation, displaymatrix } = matrices[0];
  const m = String(displaymatrix).trim().split(/\r?\n/).flatMap(row => row.split(':')[1]?.trim().split(/\s+/).map(Number) ?? []);
  const [a,b,c,d,e,f,x,y,w] = m;
  check(matrices.length === 1 && m.length === 9 && m.every(Number.isSafeInteger) && !c && !f
    && w === 1073741824 && a === e && b === -d, 'unsupported display matrix');
  const zero = !x && !y;
  if (rotation === -90 && !a && b === 65536 && (zero || (x === s.height * 65536 && !y))) return 90;
  if (rotation === 90 && !a && b === -65536 && (zero || (!x && y === s.width * 65536))) return 270;
  if (Math.abs(rotation) === 180 && a === -65536 && !b && (zero || (x === s.width * 65536 && y === s.height * 65536))) return 180;
  check(!rotation && a === 65536 && !b && zero, 'unsupported display transform');
  return 0;
}

/** @typedef {{frame:number, size:number, pos:number}} Key */

// The MP4 sync flag can also mean recovery at an open GOP. Only discard
// the prefix at a closed IDR. Unknown packet layouts start at the beginning.
/** @param {string} file @param {Key | undefined} key @param {boolean} hevc @param {AbortSignal} [signal] */
async function decodeStart(file, key, hevc, signal) {
  if (!key || !Number.isSafeInteger(key.pos) || key.pos < 0 || !Number.isSafeInteger(key.size)
    || key.size < 6 || key.size > 8 * 1024 ** 2) return 0;
  signal?.throwIfAborted();
  const handle = await open(file, 'r');
  try {
    const bytes = Buffer.allocUnsafe(key.size);
    if ((await handle.read(bytes, 0, bytes.length, key.pos)).bytesRead !== key.size) return 0;
    let idr = false;
    for (let at = 0, units = 0; at < bytes.length; units++) {
      if (at + 6 > bytes.length || units >= 4096) return 0;
      const n = bytes.readUInt32BE(at);
      const b = bytes[at + 4];
      if (n < (hevc ? 3 : 2) || at + 4 + n > bytes.length || b & 128) return 0;
      if (hevc) {
        const type = b >> 1;
        if ((b & 1) || (bytes[at + 5] >> 3) || !(bytes[at + 5] & 7)) return 0;
        if (type === 19 || type === 20) idr = true;
        else if (type < 32 || type > 40) return 0;
      } else {
        const type = b & 31;
        if (type === 5 && b & 96) idr = true;
        else if (type < 6 || type > 12) return 0;
      }
      at += 4 + n;
    }
    return idr ? key.frame : 0;
  } finally { await handle.close(); }
}

/** @param {string} file @param {boolean} output @param {AbortSignal} [signal] @param {number} [deliveryGop] */
async function probe(file, output, signal, deliveryGop) {
  const fields = 'stream=codec_name,codec_tag_string,profile,width,height,pix_fmt,sample_aspect_ratio,color_range,color_space,' +
    'color_transfer,color_primaries,field_order,avg_frame_rate,r_frame_rate,time_base,duration_ts,nb_frames,start_pts,' +
    'view_ids_available,view_pos_available:stream_tags=rotate,alpha_mode:stream_side_data=side_data_type,displaymatrix,rotation:' +
    'format=format_name,start_time:packet=pts,dts,duration,size,pos,flags';
  const { format, streams, packets } = parseFfprobeJson(await run('ffprobe', ['-select_streams', 'v',
    '-read_intervals', '%+#' + (MAX_FRAMES + 1), '-show_entries', fields, '-of', 'json=compact=1', '-i', resolve(file)], signal));
  const s = streams?.[0];
  check(format?.format_name?.split(',').includes('mov') && Number(format.start_time) === 0 && streams?.length === 1
    && s.start_pts === 0 && s.field_order === 'progressive' && s.color_range === 'tv' && s.sample_aspect_ratio === '1:1'
    && !s.view_ids_available && !s.view_pos_available && !Object.keys(s.tags ?? {}).length, 'video layout');
  const [fpsNum, fpsDen] = String(s.avg_frame_rate).split('/').map(Number);
  const [n,d] = String(s.time_base).split('/').map(Number);
  const frames = Number(s.nb_frames), step = d * fpsDen / (n * fpsNum);
  check([n,d,fpsNum,fpsDen,frames,step].every(k => Number.isSafeInteger(k) && k > 0)
    && [1,1001].includes(fpsDen) && fpsNum / fpsDen >= 1 && fpsNum / fpsDen <= 60
    && s.avg_frame_rate === s.r_frame_rate && frames <= MAX_FRAMES && packets?.length === frames
    && Number.isSafeInteger(s.duration_ts) && s.duration_ts === frames * step, 'unsupported frame clock');
  // PTS are a permutation of the exact display grid, DTS strictly follows
  // the decode grid. Negative initial DTS is normal for B-frames.
  const seen = new Uint8Array(frames);
  // Preserve the verified decode-order to display-order mapping for
  // compressed AVAssetReader samples. Each row is two little-endian u32s.
  const clock = Buffer.alloc(output ? 0 : frames * 8);
  const first = packets[0].dts, gop = deliveryGop ?? Math.max(1, Math.round(fpsNum / fpsDen * .25));
  check(first <= 0 && first >= -16 * step && first % step === 0 && packets[0].pts === 0, 'initial timestamp');
  let key = 0, latest = -1;
  /** @type {Key[]} */
  const keys = [];
  for (const [i, packet] of packets.entries()) {
    const frame = packet.pts / step;
    check(packet.dts === first + i * step && packet.duration === step && Number.isSafeInteger(packet.pts)
      && Number.isInteger(frame) && frame >= 0 && frame < frames && !seen[frame] && Number(packet.size) > 0
      && typeof packet.flags === 'string' && !/[CD]/.test(packet.flags), 'invalid packet ' + i);
    seen[frame] = 1;
    if (!output) {
      const bytes = Number(packet.size);
      check(Number.isSafeInteger(bytes) && bytes <= 0xffffffff, 'invalid packet size');
      clock.writeUInt32LE(frame, i * 8);
      clock.writeUInt32LE(bytes, i * 8 + 4);
    }
    if (packet.flags.includes('K')) {
      key = i;
      if (!output && i && frame === i && latest === i - 1 && keys.length < MAX_KEYS) {
        keys.push({ frame, size: Number(packet.size), pos: Number(packet.pos) });
      }
    } else check(i > 0 && (!output || i - key < gop), 'missing keyframe at ' + i);
    latest = Math.max(latest, frame);
  }
  return { s, fpsNum, fpsDen, frames, turn: orientation(s), keys, clock };
}

// A direct delivery passes exact frame indices divided by fps. For
// instance 7 / 25 * 25 lands just above 7. Snap only arithmetic roundoff,
// never a real sub-frame trim that requires a shifted presentation clock.
/** @param {number} value */
function frameBoundary(value) {
  const whole = Math.round(value);
  return Math.abs(whole - value) <= Number.EPSILON * Math.max(1, whole) * 2 ? whole : value;
}

/** Only change a graded copy's origin when a verified CFR source can land
 * on the same exact frame grid. Fractional rates can keep the old origin
 * and still skip an unused tail. Do not guess a VFR or edited clock.
 * @param {string} file @param {{from:number,to:number}|null} original
 * @param {{from:number,to:number}} wanted @param {AbortSignal} [signal] */
export async function gradeWindow(file, original, wanted, signal) {
  const start = original?.from ?? 0;
  if (![start, wanted.from, wanted.to].every(Number.isSafeInteger) || start < 0 ||
      wanted.from < start || wanted.to <= wanted.from || (original &&
        (wanted.to > original.to || original.to - start - (wanted.to - wanted.from) < 2))) return null;
  try {
    signal?.throwIfAborted();
    const id = await revision(file);
    const data = videos.get(id) ?? await probe(file, false, signal);
    if (await revision(file) !== id) return null;
    remember(videos, id, data, 8);
    const { fpsNum, fpsDen, frames } = data;
    const from = ((wanted.from - start) * fpsNum) % fpsDen ? start : wanted.from;
    const end = Math.min(original?.to ?? Infinity, frames * fpsDen / fpsNum);
    const to = Math.min(end, wanted.to);
    if (wanted.from >= end || end - start - (to - from) < 2) return null;
    return { from, to: Math.ceil(to) };
  } catch { signal?.throwIfAborted(); return null; }
}

/** @param {string} file @param {Need} need @param {string} folder @param {AbortSignal} [signal] */
export async function nativeGradePlan(file, need, folder, signal) {
  signal?.throwIfAborted();
  if (need.alpha || need.aperture || need.treated || need.parts || need.cameraOrigin != null || need.before != null
    || !need.luts?.length || need.luts.length > 4 || need.luts.some(l => l.oneD || !/^[a-zA-Z0-9_-]+\.cube$/.test(l.name))) return null;
  try {
    const firstFrame = frameBoundary((need.range?.from ?? 0) * need.fps);
    if (!Number.isSafeInteger(firstFrame) || firstFrame < 0) return null;
    const sourceRevision = await revision(file);
    const metadata = videos.get(sourceRevision) ?? await probe(file, false, signal);
    const { s, fpsNum, fpsDen, frames, turn, keys } = metadata;
    const { width, height } = /** @type {{width:number,height:number}} */ (s);
    const quarter = turn === 90 || turn === 270;
    const ratio = need.previewRatio ?? 1;
    if (![1, 1.5, 2, 3, 4].includes(ratio) || (ratio !== 1 && need.scaled)) return null;
    const outWidth = (quarter ? need.h : need.w) / ratio, outHeight = (quarter ? need.w : need.h) / ratio;
    if (![width, height, outWidth, outHeight].every(k => Number.isInteger(k) && k >= 64 && k % 2 === 0)
      || Math.max(width,height) > 8192 || Math.max(outWidth,outHeight) > 4096
      || width * height > 8192 * 4320 || outWidth * outHeight > 4096 * 2304
      || (need.scaled ? quarter || need.w > width || need.h > height : need.w !== width || need.h !== height)) return null;
    const avc = s.codec_name === 'h264' && s.codec_tag_string === 'avc1' && s.pix_fmt === 'yuv420p'
      && ['High', 'Main', 'Constrained Baseline', 'Baseline'].includes(s.profile);
    const main10 = s.codec_name === 'hevc' && ['hev1','hvc1'].includes(s.codec_tag_string)
      && s.profile === 'Main 10' && s.pix_fmt === 'yuv420p10le';
    if (!avc && !main10) return null;
    const sdr = s.color_space === 'bt709' && s.color_primaries === 'bt709' && ['bt709','iec61966-2-1'].includes(s.color_transfer);
    const hdr = s.color_space === 'bt2020nc' && s.color_primaries === 'bt2020'
      && ((need.hdr === 'hlg' && s.color_transfer === 'arib-std-b67') || (need.hdr === 'pq' && s.color_transfer === 'smpte2084'));
    if (!(hdr || sdr && !need.hdr) || need.matrix && need.matrix !== 'auto' && !(sdr && need.matrix === 'bt709')) return null;
    const fps = fpsNum / fpsDen;
    const end = Math.min(frames, need.range ? frameBoundary(need.range.to * fps) : frames);
    if (need.fps !== fps || !(end > firstFrame)) return null;
    const decodeFromFrame = await decodeStart(file, keys.findLast(k => k.frame <= firstFrame), main10, signal);
    const header = Buffer.alloc(4);
    header.writeUInt32LE(need.luts.length);
    /** @type {Buffer[]} */
    const parts = [header];
    const luts = [];
    for (const { name } of need.luts) {
      const { body, version } = await tableInput(join(folder, name), signal);
      const bytes = tables.get(version) ?? table(body.toString('utf8'));
      remember(tables, version, bytes, 4); // Four 65³ float4 arrays occupy less than 17 MiB.
      parts.push(bytes);
      luts.push({name, version});
    }
    check(await revision(file) === sourceRevision, 'video changed during preparation');
    signal?.throwIfAborted();
    remember(videos, sourceRevision, metadata, 8);
    return { width, height, outWidth, outHeight, turn, matrix: hdr ? 2020 : 709, fpsNum, fpsDen,
      firstFrame, decodeFromFrame, sourceFrames: frames, packetClock: metadata.clock.subarray(decodeFromFrame * 8), count: Math.ceil(end) - firstFrame,
      codec: main10 ? 'hevc10' : 'h264', tables: Buffer.concat(parts), sourceRevision, luts };
  } catch { signal?.throwIfAborted(); return null; }
}

// Luma windows one pixel in from each edge. The output's is always at (1, 1);
// the reference's moves it one pixel right, left, down and up in turn.
const SHIFTS = [[1, 1], [0, 1], [2, 1], [1, 0], [1, 2]];
// M(s) is the mean squared luma error, in 8-bit steps, against the reference
// moved s pixels. Where M(1) + M(-1) - 2 M(0) is under ALIGN_CURVE, a picture
// is too flat along that axis to place: real footage measures 7 or more,
// the dithered gradients in the tests 3 or less. M(0) may exceed a moved
// error by ALIGN_SLACK, and the parabola's minimum may lie ALIGN_SHIFT
// pixels off. Right grades of real footage lie within 0.04, half a pixel
// off at 0.5.
const ALIGN_CURVE = 4, ALIGN_SLACK = 0.5, ALIGN_SHIFT = 0.25;

// Select one exact frame from each file. FFmpeg seeks to the preceding
// random-access point and discards the preroll. Never transfer UHD frames
// through Node. In one pass over each sampled picture, compute SSIM on both
// pictures shrunk to a quarter by area averaging, 8x8 absolute differences
// at full resolution, and the luma error against the reference in place and
// moved one pixel each way. At a delivery bitrate the encoder's loss of fine
// detail fails full-resolution SSIM even when every picture is right.
// Shrinking averages that loss away, and with it a shift of a pixel or less.
// The encoder does not move the picture, so at any bitrate the error is
// least in place, and a parabola through the three errors on each axis
// finds a shift to a fraction of a pixel. A flat picture has no curve to
// measure and passes.
/** @param {string} output @param {string} file @param {Plan} plan @param {string} reference
 * @param {string} folder @param {number} i @param {AbortSignal} [signal] @param {string} [overlay] */
async function compare(output, file, plan, reference, folder, i, signal, overlay) {
  const { outWidth, outHeight, fpsNum, fpsDen, firstFrame } = plan;
  const at = (/** @type {number} */ frame) => String(Math.floor(frame * fpsDen * 1e6 / fpsNum)) + 'us';
  // Even sizes keep both 4:2:0 chroma planes whole.
  const w = Math.ceil(outWidth / 16) * 2, h = Math.ceil(outHeight / 16) * 2;
  const shrink = 'scale=' + Math.ceil(outWidth / 8) * 2 + ':' + Math.ceil(outHeight / 8) * 2 + ':flags=area';
  // Blend the same full-frame, straight-alpha RGBA card in display RGB
  // after grading and resizing the background. Its name is only ever a
  // literal input argument. No project path is parsed as a filter option.
  const card = overlay ? ['-f', 'rawvideo', '-pixel_format', 'rgba', '-video_size', outWidth + 'x' + outHeight,
    '-framerate', fpsNum + '/' + fpsDen, '-i', overlay] : [];
  const blend = overlay ? ',scale=in_color_matrix=bt709:in_range=tv:out_range=pc,format=rgb24[bg];' +
    '[2:v]trim=end_frame=1,setpts=0[card];[bg][card]overlay=format=rgb:alpha=straight:shortest=1:repeatlast=0,' +
    'scale=out_color_matrix=bt709:in_range=pc:out_range=tv,format=yuv420p' : '';
  // The five pairs pass one PSNR filter as frames one second apart.
  const inner = 'crop=' + (outWidth - 2) + ':' + (outHeight - 2) + ':';
  const labels = (/** @type {string} */ name) => SHIFTS.map((_, n) => '[' + name + n + ']').join('');
  const graph = '[0:v]trim=end_frame=1,setpts=0,' + reference + blend + ',split=3[a][b][g];' +
    '[1:v]trim=end_frame=1,setpts=0,split=3[c][d][h];' +
    '[a]' + shrink + '[e];[c]' + shrink + '[f];[e][f]ssim=stats_file=-:shortest=1:repeatlast=0[score];' +
    '[b][d]blend=all_mode=difference:shortest=1:repeatlast=0,scale=' + w + ':' + h +
    ':flags=area,signalstats,metadata=mode=print:file=-[blocks];' +
    '[g]extractplanes=y,settb=1,split=5' + labels('g') + ';' +
    '[h]extractplanes=y,' + inner + '1:1,settb=1,split=5' + labels('h') + ';' +
    SHIFTS.map(([x, y], n) => '[g' + n + ']' + inner + x + ':' + y + ',setpts=' + n + '[r' + n + '];' +
      '[h' + n + ']setpts=' + n + '[o' + n + '];').join('') +
    labels('o') + 'interleave=nb_inputs=5[fixed];' + labels('r') + 'interleave=nb_inputs=5[moved];' +
    '[fixed][moved]psnr=stats_file=-:shortest=1:repeatlast=0[shift]';
  const stats = await run('ffmpeg', ['-nostdin', '-xerror', '-filter_complex_threads', '4',
    '-ss', at(firstFrame + i), '-threads:v', '3', '-i', resolve(file),
    '-ss', at(i), '-threads:v', '1', '-i', resolve(output), ...card, '-filter_complex', graph,
    '-map', '[score]', '-map', '[blocks]', '-map', '[shift]', '-fps_mode', 'passthrough', '-f', 'null', '-'], signal, folder);
  const score = /^n:1 Y:(\S+) U:(\S+) V:(\S+) All:(\S+)/m.exec(stats);
  check(score, 'no decoded comparison at frame ' + i);
  const [y,u,v,all] = score.slice(1).map(Number);
  const delta = Object.fromEntries([...stats.matchAll(/^lavfi\.signalstats\.(YMAX|[YUV]AVG)=(\S+)/gm)].map(m => [m[1], Number(m[2])]));
  const { YMAX, YAVG, UAVG, VAVG } = delta;
  check([y,u,v,all,YMAX,YAVG,UAVG,VAVG].every(Number.isFinite) &&
    y >= .990 && u >= .970 && v >= .970 && all >= .985 &&
    YMAX < 24 && YAVG < 1.8 && UAVG < 1.8 && VAVG < 1.8,
    'frame ' + i + ' SSIM ' + [y,u,v,all].join('/') + ', mean YUV ' + [YAVG,UAVG,VAVG].join('/') + ', peak block ' + YMAX);
  const error = [...stats.matchAll(/^n:([1-5]) mse_avg:(\S+)/gm)]
    .sort((p, q) => Number(p[1]) - Number(q[1])).map(m => Number(m[2]));
  check(error.length === 5 && error.every(Number.isFinite), 'no alignment measure at frame ' + i);
  const [still, right, left, down, up] = error;
  for (const [axis, plus, minus] of /** @type {[string, number, number][]} */ ([['x', right, left], ['y', down, up]])) {
    // M(s) = a + c (s - shift)^2 through s = -1, 0, 1.
    const curve = plus + minus - 2 * still;
    const shift = curve >= ALIGN_CURVE ? (minus - plus) / (2 * curve) : 0;
    check(still - Math.min(plus, minus) <= ALIGN_SLACK && Math.abs(shift) <= ALIGN_SHIFT,
      'frame ' + i + ' is out of place along ' + axis + ': luma error ' + [still, plus, minus].join('/') +
      ' in place/moved +1/-1, ' + shift.toFixed(2) + ' px');
  }
}

// Reserve parallel samples across simultaneous grades, not per movie. A
// high-resolution reference and two decoder reorder queues can take a GiB.
let extraReaders = 0;

/** @param {string} output @param {string} file @param {Plan} plan @param {string} referenceFilter
 * @param {string} folder @param {AbortSignal} [signal] @param {{gop:number,overlay?:string}} [delivery] */
export async function verifyNativeGrade(output, file, plan, referenceFilter, folder, signal, delivery) {
  signal?.throwIfAborted();
  if (delivery) check(Number.isSafeInteger(delivery.gop) && delivery.gop >= 1, 'invalid output GOP');
  const overlay = delivery?.overlay;
  let overlayRevision;
  if (overlay !== undefined) {
    check(isAbsolute(overlay), 'expected an absolute overlay filename');
    overlayRevision = await revision(overlay);
    check((await stat(overlay)).size === plan.outWidth * plan.outHeight * 4, 'invalid RGBA overlay size');
  }
  const { s, fpsNum, fpsDen, frames, turn } = await probe(output, true, signal, delivery?.gop);
  check(s.codec_name === 'h264' && s.codec_tag_string === 'avc1' && s.profile === 'High'
    && s.pix_fmt === 'yuv420p' && s.color_space === 'bt709' && s.color_primaries === 'bt709'
    && s.color_transfer === (delivery ? 'bt709' : 'iec61966-2-1'), 'output format or color tags');
  check(!turn && s.width === plan.outWidth && s.height === plan.outHeight, 'output geometry');
  check(fpsNum === plan.fpsNum && fpsDen === plan.fpsDen && frames === plan.count, 'output frame timing');
  const checks = new Set([0, Math.floor(frames / 2), frames - 1]);
  const slots = Math.min(2, Math.floor(availableParallelism() / 6) - 1, Math.floor(freemem() / 2 ** 30) - 6);
  const extra = plan.width * plan.height > 4096 * 2304 ? 0 : Math.max(0, Math.min(slots - extraReaders, checks.size - 1));
  extraReaders += extra;
  const next = checks.values();
  const worker = async () => {
    for (const i of next) await compare(output, file, plan, referenceFilter, folder, i, signal, overlay);
  };
  try {
    const results = await Promise.allSettled(Array.from({length: 1 + extra}, worker));
    signal?.throwIfAborted();
    for (const result of results) if (result.status === 'rejected') throw result.reason;
    if (overlay) check(await revision(overlay) === overlayRevision, 'overlay changed during verification');
    check(await revision(file) === plan.sourceRevision, 'video changed during encoding');
    for (const { name, version } of plan.luts) {
      check((await tableInput(join(folder, name), signal)).version === version, 'LUT changed during encoding');
    }
    signal?.throwIfAborted();
    return true;
  } finally { extraReaders -= extra; }
}
