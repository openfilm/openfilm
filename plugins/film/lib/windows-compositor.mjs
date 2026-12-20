// A dedicated, script-free page receives only the AVC windows selected by the
// planner. A worker-local loopback server streams binary frames with backpressure,
// keeping uncompressed pixels off Playwright's JSON channel and off disk.
import { createServer } from 'node:http';
import { open } from 'node:fs/promises';
import { sampleRevision } from './avc-samples.mjs';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { spawn } from 'node:child_process';
import { pipeline } from 'node:stream/promises';
import { acquireNvencSlot, FRAMES_709 } from 'openfilm/kernel/encoders';
import { kill } from './shared.mjs';
import { framesIn } from './direct.mjs';
import { deliveryOutputs } from './metal.mjs';
import { encoderWait } from './encoder-wait.mjs';
import { ffmpegRate } from './rate.mjs';
import { pictureInputs, drawPictures, createPacketReader } from './windows-pictures.mjs';
import { COMPOSITE_WGSL, SCALE_WGSL, createCompositor } from './gpu-shader.mjs';

// The staging ring and each HTTP body use the same bound. Four HD pictures
// fit in 12 MiB. A larger delivery needs only one frame per readback.
export function readbackFrames(width, height) {
  return Math.max(1, Math.min(4, Math.floor(12 * 1024 ** 2 / (width * height * 3 / 2))));
}

// Compile while Chromium resolves the edit and paints the static page. This
// tab has a new context and an unguessable origin path, separate from the film.
// There is no file endpoint until a checked plan is attached for one window.
export function prepareWindows(browser, width, height, expectMasks = false) {
  const token = '/' + randomUUID() + '/';
  let origin, page, stopped = false;
  let serve;
  const server = createServer((request, response) => {
    response.setHeader('Cache-Control', 'no-store');
    if (!request.url?.startsWith(token) || stopped || 'http://' + request.headers.host !== origin) {
      response.writeHead(404).end();
      return;
    }
    const path = request.url.slice(token.length);
    if (request.method === 'GET' && path === '') {
      response.writeHead(200, { 'Content-Type': 'text/html', 'Referrer-Policy': 'no-referrer' }).end('<!doctype html>');
    } else if (!serve) response.writeHead(404).end();
    else serve(request, response, path, origin).catch(() => response.destroy());
  });
  const close = async () => {
    if (stopped) return;
    stopped = true;
    browser.off('disconnected', close);
    server.close();
    server.closeAllConnections();
    await page?.close().catch(() => {});
  };
  browser.once('disconnected', close);
  const ready = (async () => {
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    if (stopped) throw new Error('closed compositor');
    origin = 'http://127.0.0.1:' + server.address().port;
    page = await browser.newPage({ serviceWorkers: 'block' });
    if (stopped) { await page.close(); throw new Error('closed compositor'); }
    await page.goto(origin + token);
    await page.evaluate('globalThis.compositor = (' + createCompositor.toString() + ');void 0');
    await page.evaluate(async ({ width, height, shader, scaleShader, expectMasks, batchSize }) => {
      // Reserve a delivery-sized overlay texture. The PNGs arrive only after
      // the page and animation clocks have been checked.
      globalThis.ink = [null];
      globalThis.draw = await globalThis.compositor(width, height, globalThis.ink, shader, scaleShader, expectMasks, batchSize);
    }, { width, height, shader: COMPOSITE_WGSL, scaleShader: SCALE_WGSL, expectMasks, batchSize: readbackFrames(width, height) });
    return page;
  })();
  ready.catch(close);
  return { ready, attach(handler) { serve = handler; }, close };
}

export async function encodeWindows(plan, file, { browser, stage, reuse = false, windowsIndex, rate, format, signal: external, onFrame, timeoutMs, rateFile }) {
  const { width, height } = plan;
  const stop = new AbortController();
  const signal = external ? AbortSignal.any([external, stop.signal]) : stop.signal;
  const session = stage ?? prepareWindows(browser, width, height);
  const alive = { at: Date.now() };
  let written = 0, child, exit, release, stopped = false, complete = false;
  try {
    const [{ ranges, frames }, page] = await encoderWait(Promise.all([pictureInputs(plan, signal, windowsIndex), session.ready]), { signal, timeoutMs: timeoutMs ?? 20000 });
    signal.throwIfAborted();
    const count = frames.length, bytes = width * height * 3 / 2;
    const batchSize = readbackFrames(width, height);
    let receiving = false, drain;
    // Alternate two frame buffers. The write callback releases the previous
    // buffer even when the pipe accepted a small frame without backpressure.
    const buffers = [];
    const identity = randomUUID();
    session.attach(async (request, response, path, origin) => {
      const match = /^source\/(\d+)$/.exec(path);
      if (request.method === 'GET' && match && request.headers['sec-fetch-site'] === 'same-origin') {
        const source = ranges[Number(match[1])];
        if (!source) throw new Error('missing packet range');
        const { file, offset, size, revision } = source;
        const span = /^bytes=(\d+)-(\d+)$/.exec(request.headers.range ?? '');
        const start = Number(span?.[1]), end = Number(span?.[2]);
        if (!span || !Number.isSafeInteger(start) || !Number.isSafeInteger(end) ||
          end < start || end >= size || end - start >= 12 * 1024 ** 2) {
          response.writeHead(416).end();
          return;
        }
        const fd = await open(file, 'r');
        try {
          if (sampleRevision(await fd.stat()) !== revision) throw new Error('AVC input changed');
          response.writeHead(206, { 'Content-Length': end - start + 1, 'Content-Type': 'application/octet-stream',
            'Content-Range': `bytes ${start}-${end}/${size}`, 'x-openfilm-media-id': identity });
          await pipeline(fd.createReadStream({ start: offset + start, end: offset + end, highWaterMark: 1024 * 1024 }), response, { signal });
        } finally { await fd.close(); }
        return;
      }
      const expected = Math.min(count - written, batchSize) * bytes;
      if (request.method !== 'POST' || request.headers.origin !== origin || path !== 'frame/' + written ||
        receiving || written >= count || Number(request.headers['content-length']) !== expected) {
        response.writeHead(400).end();
        return;
      }
      receiving = true;
      let length = 0, frame;
      for await (const buffer of request) {
        if (length + buffer.length > expected || stopped) throw new Error('unexpected GPU data');
        for (let i = 0; i < buffer.length;) {
          const offset = length % bytes;
          if (!offset) frame = buffers[written % 2] ??= Buffer.allocUnsafe(bytes);
          const n = buffer.copy(frame, offset, i, i + bytes - offset);
          i += n;
          length += n;
          if (offset + n !== bytes) continue;
          // Assemble the next frame while FFmpeg consumes this one. Never
          // queue a second write behind a full pipe, even across POSTs.
          if (drain) await drain;
          if (stopped) return;
          signal.throwIfAborted();
          drain = new Promise((resolve, reject) => child.stdin.write(frame, error => error ? reject(error) : resolve()));
          drain.catch(() => {});
          written++;
          alive.at = Date.now();
          onFrame();
        }
      }
      if (length !== expected || stopped) throw new Error('incomplete GPU batch');
      if (written === count && drain) await drain;
      receiving = false;
      response.writeHead(204).end();
    });
    const inputs = ranges.map((r, i) => ({ ...r.input, source: { src: 'source/' + i, offset: 0, size: r.size, identity } }));
    const overlays = plan.overlay ? [plan.overlay] : plan.overlays ?? [];
    const indices = plan.overlayIndices ?? Array(count).fill(plan.overlay ? 0 : -1);
    // The shader has already converted to limited-range BT.709. Retain the
    // user's encoder and both rate-control outputs, without a second conversion.
    const direct = { ...format, pix: 'setsar=1,' + FRAMES_709 };
    // Obtain the callable before spawn. A fast FFmpeg failure must already
    // have a waiting rejection handler while any browser operation is pending.
    const reader = inputs.length ? await encoderWait(page.evaluateHandle(createPacketReader),
      { signal, timeoutMs: timeoutMs ?? 15000 }) : undefined;
    const outputs = deliveryOutputs(direct, file, rateFile);
    release = await acquireNvencSlot(outputs, signal);
    signal.throwIfAborted();
    child = spawn('ffmpeg', ['-v', 'error', '-nostdin', '-y', '-xerror', '-f', 'rawvideo', '-pix_fmt', 'nv12',
      '-video_size', width + 'x' + height, '-framerate', ffmpegRate(rate), '-i', 'pipe:0',
      ...outputs], { windowsHide: true, stdio: ['pipe', 'ignore', 'pipe'] });
    // A dual-output failure can print several KiB of shutdown errors after the
    // original session failure. Keep that first diagnostic for the queue.
    let first = '', last = '';
    child.stderr.on('data', b => {
      const text = first + b;
      first = text.slice(0, 2048);
      last = (last + text.slice(2048)).slice(-2048);
    });
    child.stdin.on('error', () => {});
    exit = new Promise((resolve, reject) => {
      child.on('error', reject);
      child.on('close', code => code === 0 ? resolve() : reject(new Error(first + last || 'encoder closed')));
    }).finally(release);
    const draw = page.evaluate(drawPictures, { inputs, frames, overlays, indices, reader })
      .finally(() => reader?.dispose().catch(() => {}))
      .then(scaled => { child.stdin.end(); return scaled; });
    const [scaled] = await encoderWait(Promise.all([draw, exit]), { signal, timeoutMs: timeoutMs ?? 15000, alive });
    const counts = await encoderWait(Promise.all((rateFile ? [file, rateFile] : [file]).map(p => framesIn(p, signal))),
      { signal, timeoutMs });
    if (written !== count || counts.some(n => n !== count)) throw new Error('incomplete GPU output');
    complete = true;
    return scaled;
  } finally {
    stopped = true;
    stop.abort();
    if (!exit) release?.();
    if (child) kill(child);
    // Only a fully drained and verified job may lend its device to the next
    // window. Unhook the old file ranges and frame buffers between jobs.
    session.attach(undefined);
    await Promise.allSettled([stage && reuse && complete ? undefined : session.close(), exit]);
  }
}
