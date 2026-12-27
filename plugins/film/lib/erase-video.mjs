import { execFile, spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { lstat, mkdir, rename, rm, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { promisify } from 'node:util';
import { parseFfprobeJson } from 'openfilm/kernel/ffprobe-json';
import { fileOf } from 'openfilm/kernel/media-links';
import { inpaintBackground } from './erase-inpaint.mjs';
import { collectPlate } from './erase-plate.mjs';
import { localVideoInput, trackFrames, trackIdFor, withCutout } from './track-cutout.mjs';
import { totalFrames, trackSpec } from './vision-track.mjs';

async function probe(file, signal) {
  const { stdout } = await promisify(execFile)('ffprobe', ['-v', 'error', '-select_streams', 'v:0',
    '-show_entries', 'stream=width,height,nb_frames:stream_side_data=rotation', '-of', 'json', ...localVideoInput(file)],
  { signal, timeout: 30000, windowsHide: true });
  const stream = parseFfprobeJson(stdout).streams?.[0];
  let { width, height } = stream ?? {};
  if (![width, height].every(n => Number.isInteger(n) && n > 0 && n <= 8192) || width * height > 33554432)
    throw new Error('Unsupported video dimensions.');
  if (stream.side_data_list?.some(item => Math.abs(item.rotation) % 180 === 90)) [width, height] = [height, width];
  return { width, height, frames: Number(stream.nb_frames) };
}

// Feed one mask per picture with backpressure. Drain stdout concurrently so neither
// pipe can block the other. Do not release a work file until the child has exited.
async function transcode(args, input, signal, read) {
  signal.throwIfAborted();
  const child = spawn('ffmpeg', ['-v', 'error', '-nostdin', '-filter_complex_threads', '1', ...args],
    { windowsHide: true, stdio: ['pipe', read ? 'pipe' : 'ignore', 'pipe'] });
  let reason = '';
  child.stderr.on('data', chunk => { reason = (reason + chunk).slice(-1000); });
  const closed = new Promise(resolve => {
    child.once('error', error => { reason = error.message; });
    child.once('close', resolve);
  });
  const stop = () => child.kill('SIGKILL');
  signal.addEventListener('abort', stop, { once: true });
  try {
    const [code] = await Promise.all([closed, pipeline(input, child.stdin), read?.(child.stdout)]);
    signal.throwIfAborted();
    if (code !== 0) throw new Error(reason || 'Video processing failed.');
  } catch (error) {
    stop();
    await closed;
    signal.throwIfAborted();
    if (error.code === 'EPIPE' && reason) throw new Error(reason);
    throw error;
  } finally { signal.removeEventListener('abort', stop); }
}

async function* mattes(track, count, signal) {
  for (let i = 0; i < count; i++) {
    signal.throwIfAborted();
    const png = Buffer.from(await track.png(i));
    if (png.length < 33 || png.readUInt32BE(0) !== 0x89504e47 || png.readUInt32BE(16) !== 512 || png.readUInt32BE(20) !== 512)
      throw new Error('Invalid cutout mask.');
    yield png;
  }
}

export async function eraseVideo(root, id, input, {
  signal = new AbortController().signal, progress = () => {}, reference, strokes,
} = {}) {
  signal.throwIfAborted();
  const spec = trackSpec(input), count = totalFrames(spec);
  const duration = spec.to - spec.from;
  if (duration > 15 + 1e-7 || count > 450) throw new Error('Split the video into at most 15 seconds and 450 frames.');
  const file = fileOf(root, 'film.html', spec.src.split('/').map(encodeURIComponent).join('/'));
  const checkSource = async () => {
    const info = await stat(file, { bigint: true });
    if (!info.isFile() || trackIdFor(spec, info) !== id) throw new Error('eraseChanged');
  };
  await checkSource();
  const { width, height } = await probe(file, signal);
  const scale = Math.min(1, 768 / Math.max(width, height));
  const w = Math.max(1, Math.round(width * scale)), h = Math.max(1, Math.round(height * scale));
  const { seek, filter } = trackFrames(spec);
  const source = ['-ss', seek, ...localVideoInput(file)];
  const pipe = ['-framerate', String(spec.fps), '-i', 'pipe:0'];
  const plate = collectPlate(w, h, count, { reference, strokes });
  progress({ phase: 'analyze', done: 0, total: count });
  await withCutout(root, id, async track => {
    if (JSON.stringify(track.spec) !== JSON.stringify(spec)) throw new Error('eraseChanged');
    const graph = '[0:v:0]' + filter + ',scale=' + w + ':' + h + ',format=rgb24[c];' +
      '[1:v:0]format=rgba,alphaextract,scale=' + w + ':' + h + ':flags=neighbor,dilation,dilation,gblur=sigma=1[a];' +
      '[c][a]alphamerge=shortest=1,format=rgba[v]';
    await transcode([...source, '-f', 'image2pipe', '-c:v', 'png', ...pipe, '-filter_complex', graph,
      '-map', '[v]', '-an', '-sn', '-f', 'rawvideo', '-pix_fmt', 'rgba', 'pipe:1'], mattes(track, count, signal), signal, async stdout => {
      let frame = Buffer.allocUnsafe(w * h * 4), used = 0, done = 0;
      for await (const chunk of stdout) {
        for (let i = 0; i < chunk.length;) {
          const n = chunk.copy(frame, used, i, i + frame.length - used);
          i += n;
          used += n;
          if (used === frame.length) {
            signal.throwIfAborted();
            plate.add(frame);
            progress({ done: ++done });
            frame = Buffer.allocUnsafe(w * h * 4);
            used = 0;
          }
        }
      }
    });
  });
  const overlay = await plate.finish(signal, (rgb, mask) => {
    progress({ phase: 'inpaint', done: 0, total: 0 });
    return inpaintBackground(rgb, mask, { signal, progress });
  });
  progress({ phase: 'render', total: count, done: 0 });
  async function* patches() {
    for (let i = 0; i < count; i++) {
      signal.throwIfAborted();
      yield overlay(i);
      progress({ done: i + 1 });
    }
  }
  const dir = join(root, 'assets');
  await mkdir(dir, { recursive: true });
  if (!(await lstat(dir)).isDirectory()) throw new Error('Invalid assets folder.');
  const name = 'erase-' + randomUUID() + '.mp4';
  const temp = join(dir, '.' + name + '.tmp');
  try {
    // Composite only the patch over the original resolution. The source is sought
    // before the cut for frame accuracy, so trim the audio on the same clock.
    const cut = spec.from - Number(seek);
    const format = (width % 2 || height % 2) ? 'yuv444p' : 'yuv420p';
    const graph = '[0:v:0]' + filter + '[base];[1:v:0]scale=' + width + ':' + height +
      ':flags=bicubic,format=rgba[patch];[base][patch]overlay=shortest=1:format=auto,format=' + format + '[v]';
    await transcode([...source, '-f', 'rawvideo', '-pix_fmt', 'rgba', '-s', w + 'x' + h, ...pipe,
      '-filter_complex', graph, '-map', '[v]', '-map', '0:a?', '-af', 'atrim=start=' + cut + ':duration=' + duration + ',asetpts=PTS-' + cut + '/TB',
      '-c:a', 'aac', '-b:a', '192k', '-c:v', 'libx264', '-crf', '16', '-preset', 'veryfast', '-movflags', '+faststart',
      '-map_metadata', '-1', '-map_chapters', '-1', '-sn', '-dn', '-f', 'mp4', '-n', temp], patches(), signal);
    const result = await probe(temp, signal);
    if (result.frames !== count || result.width !== width || result.height !== height) throw new Error('Incomplete video output.');
    await checkSource();
    signal.throwIfAborted();
    await rename(temp, join(dir, name));
    return { path: 'assets/' + name };
  } finally { await rm(temp, { force: true }); }
}
