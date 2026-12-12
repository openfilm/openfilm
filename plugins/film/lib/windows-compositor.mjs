// A dedicated, script-free page receives only the AVC windows selected by the
// planner. A one-use loopback server streams binary frames with backpressure,
// keeping uncompressed pixels off Playwright's JSON channel and off disk.
import { createServer } from 'node:http';
import { open } from 'node:fs/promises';
import { sampleRevision } from './avc-samples.mjs';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { spawn } from 'node:child_process';
import { pipeline } from 'node:stream/promises';
import { FRAMES_709 } from 'openfilm/kernel/encoders';
import { kill } from './shared.mjs';
import { framesIn } from './direct.mjs';
import { deliveryOutputs } from './metal.mjs';
import { encoderWait } from './encoder-wait.mjs';
import { ffmpegRate } from './rate.mjs';
import { pictureInputs, drawPictures } from './windows-pictures.mjs';
import { COMPOSITE_WGSL, createCompositor } from './gpu-shader.mjs';

// Compile while Chromium resolves the edit and paints the static page. This
// tab has a new context and an unguessable origin path, separate from the film.
// There is no file endpoint until a checked plan is attached for one window.
export function prepareWindows(browser, width, height) {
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
    await page.evaluate(async ({ width, height, shader }) => {
      // Reserve a delivery-sized overlay texture. The PNGs arrive only after
      // the page and animation clocks have been checked.
      globalThis.ink = [null];
      globalThis.draw = await globalThis.compositor(width, height, globalThis.ink, shader);
    }, { width, height, shader: COMPOSITE_WGSL });
    return page;
  })();
  ready.catch(close);
  return { ready, attach(handler) { serve = handler; }, close };
}

export async function encodeWindows(plan, file, { browser, stage, rate, format, signal: external, onFrame, timeoutMs, rateFile }) {
  const { width, height } = plan;
  const stop = new AbortController();
  const signal = external ? AbortSignal.any([external, stop.signal]) : stop.signal;
  const session = stage ?? prepareWindows(browser, width, height);
  const alive = { at: Date.now() };
  let written = 0, child, exit, stopped = false;
  try {
    const [{ ranges, frames }, page] = await encoderWait(Promise.all([pictureInputs(plan, signal), session.ready]), { signal, timeoutMs: timeoutMs ?? 20000 });
    signal.throwIfAborted();
    const count = frames.length, bytes = width * height * 3 / 2;
    session.attach(async (request, response, path, origin) => {
      const match = /^source\/(\d+)$/.exec(path);
      if (request.method === 'GET' && match && request.headers['sec-fetch-site'] === 'same-origin') {
        const source = ranges[Number(match[1])];
        if (!source) throw new Error('missing packet range');
        const { file, offset, size, revision } = source;
        const fd = await open(file, 'r');
        try {
          if (sampleRevision(await fd.stat()) !== revision) throw new Error('AVC input changed');
          response.writeHead(200, { 'Content-Length': size, 'Content-Type': 'application/octet-stream' });
          await pipeline(fd.createReadStream({ start: offset, end: offset + size - 1, highWaterMark: 1024 * 1024 }), response, { signal });
        } finally { await fd.close(); }
        return;
      }
      if (request.method !== 'POST' || request.headers.origin !== origin || path !== 'frame/' + written ||
        written >= count || Number(request.headers['content-length']) !== bytes) {
        response.writeHead(400).end();
        return;
      }
      let length = 0;
      const buffers = [];
      for await (const buffer of request) {
        length += buffer.length;
        if (length > bytes) throw new Error('oversized frame');
        buffers.push(buffer);
      }
      if (length !== bytes || stopped) throw new Error('incomplete frame');
      if (!child.stdin.write(Buffer.concat(buffers, bytes))) await once(child.stdin, 'drain', { signal });
      if (stopped) return;
      written++;
      alive.at = Date.now();
      onFrame();
      response.writeHead(204).end();
    });
    const inputs = ranges.map(r => r.input);
    const overlays = plan.overlay ? [plan.overlay] : plan.overlays ?? [];
    const indices = plan.overlayIndices ?? Array(count).fill(plan.overlay ? 0 : -1);
    // The shader has already converted to limited-range BT.709. Retain the
    // user's encoder and both rate-control outputs, without a second conversion.
    const direct = { ...format, pix: 'setsar=1,' + FRAMES_709 };
    child = spawn('ffmpeg', ['-v', 'error', '-nostdin', '-y', '-xerror', '-f', 'rawvideo', '-pix_fmt', 'nv12',
      '-video_size', width + 'x' + height, '-framerate', ffmpegRate(rate), '-i', 'pipe:0',
      ...deliveryOutputs(direct, file, rateFile)], { windowsHide: true, stdio: ['pipe', 'ignore', 'pipe'] });
    let stderr = '';
    child.stderr.on('data', b => { stderr = (stderr + b).slice(-1024); });
    child.stdin.on('error', () => {});
    exit = new Promise((resolve, reject) => {
      child.on('error', reject);
      child.on('close', code => code === 0 ? resolve() : reject(new Error(stderr || 'encoder closed')));
    });
    const draw = page.evaluate(drawPictures, { inputs, frames, width, height, overlays, indices })
      .then(() => { child.stdin.end(); });
    await encoderWait(Promise.all([draw, exit]), { signal, timeoutMs: timeoutMs ?? 15000, alive });
    const counts = await encoderWait(Promise.all((rateFile ? [file, rateFile] : [file]).map(p => framesIn(p, signal))),
      { signal, timeoutMs });
    if (written !== count || counts.some(n => n !== count)) throw new Error('incomplete GPU output');
  } finally {
    stopped = true;
    stop.abort();
    if (child) kill(child);
    await Promise.allSettled([session.close(), exit]);
  }
}
