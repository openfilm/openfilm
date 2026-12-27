import { spawn } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { mkdir, open, lstat, stat, rename, rm } from 'node:fs/promises';
import { fileOf, readableFile } from 'openfilm/kernel/media-links';
import { visionModel, visionModelStatus } from 'openfilm/kernel/vision-assets';
import { launch, serve } from './host.mjs';
import { trackSpec, trackIndex, totalFrames, validTrack } from './vision-track.mjs';
import { VISION_MODELS } from './vision-models.mjs';

const weights = Object.keys(VISION_MODELS).filter(name => name.startsWith('sam2-'));
const revision = weights.map(name => VISION_MODELS[name].sha256).join('');
const frameSize = 512 * 512 * 3;
const asset = (root, id) => join(root, 'cutouts', id + '.ofmask');

// Version the sampling algorithm independently of the OFM1 file format. Existing
// projects can still read their masks, but a new track must use the new clock.
export function trackIdFor(spec, info) {
  return 't' + createHash('sha256').update('OFM1:sample-2:' + revision).update(JSON.stringify(spec))
    .update([info.size, info.mtimeNs, info.ctimeNs, info.ino].join('/')).digest('hex');
}

export async function readCutout(root, id, frame) {
  return withCutout(root, id, async track => {
    const png = frame == null ? undefined : 'data:image/png;base64,' + Buffer.from(await track.png(frame)).toString('base64');
    return { spec: track.spec, png };
  });
}

export async function withCutout(root, id, use) {
  if (!validTrack(id) || !readableFile(root, asset(root, id))) throw new Error('Cutout file unavailable.');
  const handle = await open(asset(root, id), 'r');
  try {
    const track = await trackIndex(async (start, length) => {
      const buffer = new Uint8Array(length);
      if ((await handle.read(buffer, 0, length, start)).bytesRead !== length) throw new Error('Incomplete cutout file.');
      return buffer.buffer;
    });
    return await use(track);
  } finally { await handle.close(); }
}

// Each correction anchors its own interval. For an initial click in the middle,
// also track backwards in small chunks so FFmpeg never buffers a whole movie.
export function* intervals(spec) {
  const first = spec.keys[0];
  for (let end = first.frame + 1; first.frame > 0 && end > 0;) {
    const start = Math.max(0, end - 32);
    yield { start, end, backwards: true, prompt: end === first.frame + 1 ? first : null };
    end = start;
  }
  for (let i = 0; i < spec.keys.length; i++) {
    const prompt = spec.keys[i];
    yield { start: prompt.frame, end: spec.keys[i + 1]?.frame ?? totalFrames(spec), backwards: false, prompt };
  }
}

export function trackFrames(spec, { start = 0, end = totalFrames(spec), backwards = false } = {}) {
  // Seek early enough to keep the picture already on screen at a fractional cut.
  // Whole seconds keep the source's millisecond grid intact across reverse chunks.
  const want = spec.from + start / spec.fps;
  const seek = Math.max(0, Math.floor(want - 0.5));
  const offset = Math.round((want - seek) * 1e6) + 1;
  let pts = 'PTS';
  if (/\.(mkv|webm)$/i.test(spec.src)) {
    // A nominal 12 fps boundary at 166.667 ms is stored as 167 ms. Correct
    // only packets matching a rounded source boundary. Rounding every packet
    // to the nearest output frame would show future pictures at other rates.
    const nominal = `(round((T+${seek})*FRAME_RATE)/FRAME_RATE-${seek})`;
    // Matroska rounds half ticks up (e.g. NTSC frame 12 at 500.5 ms).
    const tick = `floor(${nominal}*1000+0.500001)*1000`;
    pts = `if(eq(PTS,${tick}),min(PTS,round(${nominal}*1000000)),PTS)`;
  }
  const filter = ['settb=AVTB', `setpts='${pts}-${offset}'`, 'fps=' + spec.fps + ':start_time=0:round=up',
    'tpad=stop_mode=clone:stop=1', 'trim=end_frame=' + (end - start)];
  if (backwards) filter.push('reverse');
  return { seek: String(seek), filter: filter.join(',') };
}

export const localVideoInput = file => ['-protocol_whitelist', 'file', '-format_whitelist',
  'mov,mp4,m4a,3gp,3g2,mj2,matroska,webm,avi,mpeg,mpegts,mxf,ogg', '-i', file];

async function* decode(file, spec, { start, end, backwards }, signal) {
  const length = end - start;
  const { seek, filter } = trackFrames(spec, { start, end, backwards });
  const decoder = spawn('ffmpeg', ['-v', 'error', '-nostdin', '-ss', seek,
    ...localVideoInput(file), '-map', '0:v:0', '-an', '-sn', '-vf', 'scale=512:512,' + filter,
    '-frames:v', String(length), '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'], { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
  let reason = '';
  decoder.stderr.on('data', data => { reason = (reason + data).slice(-500); });
  const finished = new Promise(resolve => {
    decoder.once('error', e => { reason = e.message; resolve(-1); });
    decoder.once('close', resolve);
  });
  const stop = () => decoder.kill('SIGKILL');
  signal.addEventListener('abort', stop, { once: true });
  try {
    signal.throwIfAborted();
    let bytes = Buffer.allocUnsafe(frameSize), used = 0, count = 0;
    for await (const chunk of decoder.stdout) {
      for (let p = 0; p < chunk.length;) {
        const n = chunk.copy(bytes, used, p, p + frameSize - used);
        p += n;
        used += n;
        if (used === frameSize) {
          signal.throwIfAborted();
          yield { index: backwards ? end - count - 1 : start + count, bytes };
          count++;
          used = 0;
          bytes = Buffer.allocUnsafe(frameSize);
        }
      }
    }
    signal.throwIfAborted();
    if (await finished !== 0 || count !== length) throw new Error(reason || 'The tracking range exceeds the decoded video.');
  } finally { signal.removeEventListener('abort', stop); stop(); }
}

async function tracker(root, signal, progress, single) {
  const names = single ? ['sam2-constants.json', 'sam2-vision-encoder.onnx', 'sam2-mask-decoder.onnx'] : weights;
  const report = () => {
    const status = visionModelStatus();
    let received = 0, bytes = 0;
    for (const name of names) {
      const item = status[name];
      bytes += item.bytes;
      received += item.ready ? item.bytes : item.received ?? 0;
    }
    progress({ received, bytes });
  };
  const timer = setInterval(report, 400);
  try {
    report();
    await Promise.all(names.map(visionModel));
  } finally { clearInterval(timer); }
  signal.throwIfAborted();
  progress({ received: 0, bytes: 0 });
  const site = await serve(root);
  let browser, rgb;
  const close = async () => { await browser?.close().catch(() => {}); await site.close(); };
  const stop = () => { void browser?.close().catch(() => {}); };
  try {
    browser = await launch();
    signal.addEventListener('abort', stop, { once: true });
    signal.throwIfAborted();
    const page = await browser.newPage();
    // No project HTML is loaded or executed. This private page sees just one
    // decoded frame at a time, the packaged inference engine and local weights.
    await page.route(site.url + '/track', route => route.fulfill({ contentType: 'text/html', body: '<!doctype html>' }));
    await page.route(site.url + '/frame.rgb', route => route.fulfill({ body: rgb, contentType: 'application/octet-stream' }));
    await page.goto(site.url + '/track');
    await page.evaluate(async cpu => {
      const { createTracker } = await import('/__film/vision-sam.mjs');
      window.track = await createTracker(cpu);
    }, process.env.OPENFILM_VISION_TEST_CPU === '1');
    return {
      async frame(bytes, prompt, remember) {
        rgb = bytes;
        return page.evaluate(([key, keep]) => window.track(key, keep), [prompt, remember]);
      },
      async close() { signal.removeEventListener('abort', stop); await close(); },
    };
  } catch (error) { signal.removeEventListener('abort', stop); await close(); throw error; }
}

export async function trackCutout(root, input, { signal = new AbortController().signal, progress = (_state) => {}, single = false } = {}) {
  const spec = trackSpec(input);
  const file = fileOf(root, 'film.html', spec.src.split('/').map(encodeURIComponent).join('/'));
  const info = await stat(file, { bigint: true });
  if (!info.isFile()) throw new Error('Select a local video file.');
  const json = Buffer.from(JSON.stringify(spec));
  if (json.length > 2 ** 21) throw new Error('Too many tracking prompts.');
  const id = trackIdFor(spec, info);
  const count = totalFrames(spec);
  progress({ total: single ? 1 : count, done: 0 });
  if (!single) {
    const folder = join(root, 'cutouts');
    await mkdir(folder, { recursive: true });
    if (!(await lstat(folder)).isDirectory()) throw new Error('Invalid cutouts folder.');
    try {
      const existing = await readCutout(root, id, count - 1);
      if (JSON.stringify(existing.spec) === json.toString()) return { id, cached: true };
    } catch { /* Missing or incomplete asset. Replace only after the new one is complete. */ }
  }
  const engine = await tracker(root, signal, progress, single);
  const temp = asset(root, randomUUID()) + '.tmp';
  let output;
  try {
    if (single) {
      const key = spec.keys[0];
      const span = { start: key.frame, end: key.frame + 1, backwards: false };
      for await (const { bytes } of decode(file, spec, span, signal)) return await engine.frame(bytes, key, false);
      throw new Error('No frame found.');
    }
    const head = Buffer.alloc(12 + json.length + count * 8);
    head.write('OFM1');
    head.writeUInt32LE(json.length, 4);
    head.writeUInt32LE(count, 8);
    json.copy(head, 12);
    output = await open(temp, 'wx');
    await output.writeFile(head);
    let offset = head.length, done = 0, backend;
    for (const span of intervals(spec)) {
      let prompt = span.prompt;
      for await (const { index, bytes } of decode(file, spec, span, signal)) {
        const result = await engine.frame(bytes, prompt, span.backwards ? index > 0 : index + 1 < span.end);
        const repeated = span.backwards && prompt;
        prompt = null;
        if (repeated) continue; // The anchor is also the first frame of the forward pass.
        signal.throwIfAborted();
        const png = Buffer.from(result.png.split(',')[1], 'base64');
        if (offset + png.length > 0xffffffff) throw new Error('Cutout exceeds 4 GB. Split this clip before tracking.');
        const row = 12 + json.length + index * 8;
        head.writeUInt32LE(offset, row);
        head.writeUInt32LE(png.length, row + 4);
        await output.writeFile(png);
        offset += png.length;
        backend = result.backend;
        progress({ done: ++done, backend });
      }
    }
    if (done !== count) throw new Error('Incomplete tracking pass.');
    if ((await stat(file, { bigint: true })).mtimeNs !== info.mtimeNs) throw new Error('The video changed during tracking.');
    if ((await output.write(head, 0, head.length, 0)).bytesWritten !== head.length) throw new Error('Incomplete mask index.');
    await output.close();
    output = null;
    signal.throwIfAborted();
    await rename(temp, asset(root, id));
    return { id, backend };
  } finally {
    await output?.close();
    if (!single) await rm(temp, { force: true });
    await engine.close();
  }
}
