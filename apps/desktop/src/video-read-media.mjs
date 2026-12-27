/**
 * Client-side video_read for one approved, local selection. The model sees a zero-based timeline and
 * can only pick intervals on it. Paths, decoder output and unselected audio tracks stay on this side.
 */
import { execFile } from 'node:child_process';
import { lstat } from 'node:fs/promises';
import { isAbsolute } from 'node:path';
import { promisify } from 'node:util';
import { parseFfprobeJson } from 'openfilm/kernel/ffprobe-json';

const run = promisify(execFile);
const MAX_BYTES = 8 << 20;
const MAX_FRAMES = 48;
const TOO_LARGE = 'Request a shorter interval, fewer frames or a smaller frame size.';
const UNAVAILABLE = 'Could not decode this interval. Try a different interval or a shorter read.';
const positive = n => Number.isFinite(n) && n > 0;
const dimension = n => Number.isSafeInteger(n) && n > 0 && n <= 16384;

// Only self-contained containers. A playlist renamed to a movie must never open its references.
const input = ['-protocol_whitelist', 'file', '-format_whitelist', 'mov,mp4,m4a,3gp,3g2,mj2,matroska,webm,avi,mpeg,mpegts,ogg'];
async function revision(file) {
  const s = await lstat(file, { bigint: true });
  if (!s.isFile() || !s.size) throw new Error();
  return [s.dev, s.ino, s.size, s.mtimeNs, s.ctimeNs].join('/');
}

function ratio(value) {
  const [a, b] = String(value).split(/[/:]/).map(Number);
  return positive(a) && positive(b) ? a / b : 0;
}

function describe({ streams, format }, from, to) {
  const video = streams?.find(s => s.codec_type === 'video' && !s.disposition?.attached_pic);
  const audio = streams?.find(s => s.codec_type === 'audio');
  const length = Number(format?.duration) || Number(video?.duration);
  const end = Math.min(to ?? length, length);
  const fps = ratio(video?.avg_frame_rate) || ratio(video?.r_frame_rate);
  if (!video || !positive(fps) || !positive(length) || !Number.isFinite(from) || from < 0 ||
    (to != null && !positive(to)) || !(end > from)) throw new Error();

  // FFmpeg autorotates before filtering. Use square display pixels for the model's crop coordinates.
  const rotation = video.side_data_list?.find(s => Number.isFinite(s.rotation))?.rotation ?? Number(video.tags?.rotate ?? 0);
  const w = Math.round(video.width * (ratio(video.sample_aspect_ratio) || 1));
  const h = video.height;
  const [width, height] = Math.abs(rotation % 180) === 90 ? [h, w] : [w, h];
  if (![video.width, width, height].every(dimension) || Math.max(video.width, w) * h > 70_000_000) throw new Error();
  const metadata = { duration_seconds: end - from, width, height, source_fps: fps, has_audio: !!audio };
  return { video, audio, metadata, anamorphic: w !== video.width };
}

function framePlan(options, { width, height }, start, end) {
  const { fps, crop, size } = options ?? {};
  if (!positive(fps)) return 'Specify a positive sampling rate in frames.fps.';
  if (crop != null && (!Number.isSafeInteger(crop.x) || !Number.isSafeInteger(crop.y) || crop.x < 0 || crop.y < 0 ||
    !dimension(crop.width) || !dimension(crop.height) || crop.x + crop.width > width || crop.y + crop.height > height)) {
    return 'The crop must be inside the source frame.';
  }
  const out = size ?? crop ?? { width, height };
  if (!dimension(out.width) || !dimension(out.height)) return 'Specify positive integer frame dimensions.';
  const times = [];
  for (let i = 0; i <= MAX_FRAMES; i++) {
    const t = start + i / fps;
    if (t >= end) break;
    times.push(t);
  }
  if (fps > 120 || times.length > MAX_FRAMES || out.width * out.height * times.length > 32_000_000) return TOO_LARGE;
  return { times, fps, crop, out };
}

// Use the muxer's lengths, not a search for JPEG marker bytes inside a compressed image.
function pictures(data, times) {
  let at = 0;
  return times.map(timestamp_seconds => {
    const end = data.indexOf('\r\n\r\n', at);
    if (end < 0 || end - at > 512) throw new Error();
    const size = Number(/Content-length:\s*(\d+)/i.exec(data.toString('ascii', at, end))?.[1]);
    at = end + 4;
    if (!positive(size) || at + size > data.length) throw new Error();
    const image_url = 'data:image/jpeg;base64,' + data.toString('base64', at, at + size);
    at += size;
    return { timestamp_seconds, image_url };
  });
}

// A non-seekable WAV pipe has placeholder lengths. Give the API a complete mono PCM WAV.
function soundtrack(bytes, seconds, start_seconds) {
  if (bytes.toString('ascii', 36, 40) !== 'data') throw new Error();
  const wav = bytes.subarray(0, 44 + 2 * Math.round(seconds * 16000));
  if (wav.length < 44 + 2 * 200) throw new Error(); // API minimum, 12.5 ms
  wav.writeUInt32LE(wav.length - 8, 4);
  wav.writeUInt32LE(wav.length - 44, 40);
  return { start_seconds, audio_url: 'data:audio/wav;base64,' + wav.toString('base64') };
}

export async function openVideo(file, { signal, from = 0, to } = {}) {
  signal?.throwIfAborted();
  let stamp, source;
  try {
    if (!isAbsolute(file) || /^[\\/]{2}/.test(file) || file.split(/[\\/]/).includes('..')) throw new Error();
    stamp = await revision(file);
    const { stdout } = await run('ffprobe', ['-v', 'error', ...input, '-show_entries',
      'format=duration:stream=index,codec_type,width,height,avg_frame_rate,r_frame_rate,duration,sample_aspect_ratio:stream_disposition=attached_pic:stream_tags=rotate:stream_side_data=rotation',
      '-of', 'json', '-i', file], { signal, timeout: 15_000, maxBuffer: 1 << 20, windowsHide: true });
    if (stamp !== await revision(file)) throw new Error();
    source = describe(parseFfprobeJson(stdout), from, to);
  } catch {
    signal?.throwIfAborted();
    throw new Error('Could not open the selected video or time range.');
  }
  const { video, audio, metadata, anamorphic } = source;

  async function read(call) {
    signal?.throwIfAborted();
    const { start_seconds: start, end_seconds: stop, modalities } = call ?? {};
    if (!Number.isFinite(start) || !Number.isFinite(stop) || start < 0 || start >= metadata.duration_seconds || stop <= start) {
      return 'Use a time range within the selected video.';
    }
    const end = Math.min(stop, metadata.duration_seconds);
    if (!Array.isArray(modalities) || !modalities.length || modalities.some(m => m !== 'frames' && m !== 'audio')) {
      return 'Request frames, audio or both.';
    }
    const plan = modalities.includes('frames') && framePlan(call.frames, metadata, start, end);
    if (typeof plan === 'string') return plan;
    const sound = audio && modalities.includes('audio');
    if (!plan && !sound) return 'This video has no audio track.';
    if (sound && end - start > 120) return TOO_LARGE;
    if (sound && end - start < 0.0125) return 'Request at least 12.5 milliseconds of audio.';

    try {
      const limit = AbortSignal.timeout(45_000);
      const abort = signal ? AbortSignal.any([signal, limit]) : limit;
      let remaining = MAX_BYTES;
      // Input seeking alone can round up to the first frame *after* the approved interval. Preserve
      // presentation times and trim to the original endpoints before resampling either stream.
      const micros = time => Math.round((from + time) * 1e6);
      const decode = async (time, args) => {
        if (stamp !== await revision(file)) throw new Error();
        const { stdout } = await run('ffmpeg', ['-nostdin', '-v', 'error', '-threads', '2', '-filter_threads', '1',
          '-copyts', '-start_at_zero', '-ss', micros(time) + 'us', '-t', (micros(end) - micros(time)) + 'us', ...input, '-i', file,
          '-map_metadata', '-1', '-sn', '-dn', ...args, 'pipe:1'],
        { signal: abort, killSignal: 'SIGKILL', maxBuffer: remaining, encoding: 'buffer', windowsHide: true });
        remaining -= stdout.length;
        return stdout;
      };
      const output = {};
      if (plan) {
        const { times, fps, crop, out } = plan;
        // Seek directly for sparse overviews of long footage. For a dense run, decode it just once.
        const batches = fps < 0.5 ? times.map(t => [t]) : [times];
        output.frames = [];
        for (const batch of batches) {
          const filters = [
            `settb=AVTB,trim=start_pts=${micros(batch[0])}:end_pts=${micros(end)},setpts=PTS-${micros(batch[0])}`,
            batch.length > 1 && `fps=${fps}:start_time=0:round=up:eof_action=pass`,
            anamorphic && `scale=${metadata.width}:${metadata.height}`,
            crop && `crop=${crop.width}:${crop.height}:${crop.x}:${crop.y}:exact=1`,
            `scale=${out.width}:${out.height}`, 'setsar=1',
          ].filter(Boolean).join(',');
          const data = await decode(batch[0], ['-map', '0:' + video.index, '-an', '-vf', filters,
            '-frames:v', String(batch.length), '-threads', '1', '-c:v', 'mjpeg', '-q:v', '4', '-f', 'mpjpeg']);
          output.frames.push(...pictures(data, batch));
        }
      }
      if (sound) {
        const filter = `atrim=start=${micros(start)}us:end=${micros(end)}us,asetpts=PTS-${micros(start)}/1000000/TB,aresample=16000:first_pts=0`;
        const data = await decode(start, ['-map', '0:' + audio.index, '-vn', '-af', filter,
          '-ac', '1', '-c:a', 'pcm_s16le', '-bitexact', '-f', 'wav']);
        output.audio = soundtrack(data, end - start, start);
      }
      if (stamp !== await revision(file)) throw new Error();
      signal?.throwIfAborted();
      return output;
    } catch (error) {
      signal?.throwIfAborted();
      return error.code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER' ? TOO_LARGE : UNAVAILABLE;
    }
  }

  return { metadata, read };
}
