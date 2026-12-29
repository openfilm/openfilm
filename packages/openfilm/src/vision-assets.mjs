/** Model weights are fetched on first use, verified and cached outside the application. */
import { createReadStream, readFileSync, rmSync, statSync } from 'node:fs';
import { mkdir, rename, rm, open, stat } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join, sep } from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { studioHomeDir } from './locations.mjs';
import { VISION_MODELS } from './vision-models.mjs';
const require = createRequire(import.meta.url);
const runtime = dirname(require.resolve('@mediapipe/tasks-vision'));
const ort = dirname(require.resolve('onnxruntime-web'));
export const visionCacheDir = (home = studioHomeDir()) => join(home, 'cache', 'vision', '1');
const cacheFile = (name) => join(visionCacheDir(), name);
const loading = new Map(),
  verified = new Map();
const downloads = new Map();
const controllers = new Map();
/** Stop this home's optional model transfers when Studio closes; verified model files are kept. */
export function stopVisionDownloads(home = studioHomeDir()) {
  const prefix = visionCacheDir(home) + sep;
  for (const [file,controller] of controllers) if (file.startsWith(prefix)) controller.abort();
}
// Recheck replaced or modified files, including models copied in for offline use.
async function stamp(file) {
  const info = await stat(file, { bigint: true });
  return `${info.ino}:${info.size}:${info.ctimeNs}:${info.mtimeNs}`;
}
async function valid(file, expected) {
  try {
    const current = await stamp(file);
    if (verified.get(file) === current) return true;
    const hash = createHash('sha256');
    for await (const chunk of createReadStream(file)) hash.update(chunk);
    if (hash.digest('hex') !== expected) return false;
    verified.set(file, current);
    return true;
  } catch (error) {
    if (error.code === 'ENOENT') return false;
    throw error;
  }
}
export function visionModelStatus() {
  return Object.fromEntries(
    Object.entries(VISION_MODELS).map(([name, model]) => {
      const file = cacheFile(name);
      const state = downloads.get(file);
      // Listing checks file size only. Opening the model still verifies its checksum.
      let ready = false;
      try { ready = !state && statSync(file, { throwIfNoEntry: false })?.size === model.bytes; } catch { /* unavailable */ }
      return [name, {
        bytes: model.bytes,
        bundled: model.bundled,
        license: model.license,
        ready,
        // Keep removal disabled until the worker releases the file, including its final cleanup after rename.
        ...(loading.has(file) && !state?.downloading ? { downloading: true, received: ready ? model.bytes : 0 } : state),
      }];
    }),
  );
}
/** Check the whole group first. The editor and store share transfers, so neither may interrupt the other. */
export function removeVisionFiles(names) {
  if (names.some(name => !Object.hasOwn(VISION_MODELS, name))) throw new Error('Unknown vision model');
  const files = names.map(cacheFile);
  if (files.some(file => loading.has(file))) return false;
  for (const file of files) {
    rmSync(file, { force: true });
    downloads.delete(file);
    verified.delete(file);
  }
  return true;
}
export async function visionModel(name) {
  const model = Object.hasOwn(VISION_MODELS, name) ? VISION_MODELS[name] : null;
  if (!model) throw new Error('Unknown vision model');
  const file = cacheFile(name);
  // Parallel render workers share both the initial integrity check and any download.
  if (!loading.has(file))
    loading.set(
      file,
      (async () => {
        const controller = new AbortController();
        controllers.set(file, controller);
        try {
          if (await valid(file, model.sha256)) {
            downloads.delete(file);
            return file;
          }
          controller.signal.throwIfAborted();
          // A deployment may mirror the exact pinned bytes in R2. A missing, stale or
          // unreachable mirror must not break the original publisher's download.
          const base = process.env.OPENFILM_VISION_MODEL_BASE_URL;
          if (base?.startsWith('https://')) {
            const url = base.replace(/\/+$/, '') + '/' + model.sha256 + '/' + name;
            try { return await download(file, model, url, controller.signal, true); }
            catch { controller.signal.throwIfAborted(); }
          }
          return await download(file, model, model.url, controller.signal);
        } catch (error) {
          downloads.set(file, { error: error.message });
          throw error;
        } finally {
          controllers.delete(file);
        }
      })().finally(() => loading.delete(file)),
    );
  return loading.get(file);
}
async function download(file, model, url, signal, mirror = false) {
  downloads.set(file, { downloading: true, received: 0 });
  const temporary = `${file}.${randomUUID()}.tmp`;
  let handle;
  try {
    await mkdir(dirname(file), { recursive: true });
    const res = await fetch(url, { signal: AbortSignal.any([signal, AbortSignal.timeout(mirror ? 45000 : 600000)]) });
    if (!res.ok) {
      await res.body?.cancel();
      throw new Error(`Could not download the vision model (${res.status})`);
    }
    handle = await open(temporary, 'wx');
    const hash = createHash('sha256');
    let size = 0;
    for await (const chunk of res.body) {
      size += chunk.length;
      if (size > model.bytes) throw new Error('Vision model exceeds its download limit');
      hash.update(chunk);
      await handle.writeFile(chunk);
      downloads.set(file, { downloading: true, received: size });
    }
    if (size !== model.bytes || hash.digest('hex') !== model.sha256) throw new Error('The vision model download is invalid');
    await handle.close();
    handle = null;
    await rename(temporary, file);
    verified.set(file, await stamp(file));
    downloads.delete(file);
    return file;
  } finally {
    await handle?.close();
    await rm(temporary, { force: true });
  }
}
/* the kernel's modules a page loads (a film's video effects and live grading, which their host serves beside them,
   import them from beside themselves): what the vision models are, and the color transform evaluator a grade is baked
   with */
const scripts = new Set([
  'vision-config.mjs',
  'vision-models.mjs',
  'color/live-worker.mjs',
  'color/ctf.mjs',
  'color/ops.mjs',
  'color/grading.mjs',
  'color/bspline.mjs',
  'color/fixed-function.mjs',
  'color/aces2.mjs',
  /* a page's or a still's grade, drawn as an SVG filter (timeline.mjs), and the parts of a grade's files by their names */
  'color/page-grade.mjs',
  'color/chain.mjs',
  /* a grade whose numbers move (the film's color-motion.mjs), and how each number is said in a grade's files */
  'color/moving.mjs',
  /* one some layers of which work in a part of the picture, or on some colors, alone */
  'color/placed.mjs',
  'color/key.mjs',
  'color/adjust.mjs',
  'color/edit.mjs',
  /* a style attribute's declarations, which a grade's chain reads */
  'css-declarations.mjs',
]);
/* ordinary video into a grade's working space, and out of it to the screen: what a grade that moves goes through where
   the project has no file of its own for it */
const transforms = new Set(['color/transforms/in-rec709.ctf', 'color/transforms/out-rec709.ctf']);
/* read as this starts, one set with the film's own modules (the film plugin's host.mjs), which ask them for names: never
   some from before an update and some from after it */
const texts = new Map([...scripts, ...transforms].map((name) => [name, readFileSync(new URL(name, import.meta.url))]));
const files = new Set([
  'vision_bundle.mjs',
  'wasm/vision_wasm_module_internal.js',
  'wasm/vision_wasm_module_internal.wasm',
]);
const ortFiles = new Set([
  'ort.webgpu.bundle.min.mjs',
  'ort-wasm-simd-threaded.jsep.mjs',
  'ort-wasm-simd-threaded.jsep.wasm',
  'ort-wasm-simd-threaded.asyncify.mjs',
  'ort-wasm-simd-threaded.asyncify.wasm',
  'ort-wasm-simd-threaded.jspi.mjs',
  'ort-wasm-simd-threaded.jspi.wasm',
]);
export function serveVision(req, res, path, headers = {}) {
  const index = path.lastIndexOf('/__film/');
  if (index < 0) return false;
  const name = path.slice(index + 8);
  const text = texts.get(name);
  if (!text && !name.startsWith('vision/')) return false;
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.writeHead(405, { allow: 'GET, HEAD' });
    res.end();
    return true;
  }
  const send = (file, type) => {
    if (res.destroyed) return;
    res.writeHead(200, { ...headers, 'content-type': type, 'cache-control': file.endsWith('.mjs') && !file.includes('node_modules') ? 'no-cache' : 'public, max-age=31536000, immutable' });
    const stream = createReadStream(file);
    res.on('close', () => stream.destroy());
    stream.on('error', () => res.destroy());
    if (req.method === 'HEAD') {
      stream.destroy();
      res.end();
    } else stream.pipe(res);
  };
  if (text) {
    res.writeHead(200, { ...headers, 'content-type': scripts.has(name) ? 'text/javascript; charset=utf-8' : 'text/plain; charset=utf-8', 'cache-control': 'no-store' });
    res.end(req.method === 'HEAD' ? undefined : text);
    return true;
  }
  const asset = name.slice(7);
  if (asset === 'models.json') {
    res.writeHead(200, { ...headers, 'content-type': 'application/json', 'cache-control': 'no-store' });
    res.end(req.method === 'HEAD' ? undefined : JSON.stringify(visionModelStatus()));
    return true;
  }
  const mp = asset.startsWith('1.2.2/') ? asset.slice(6) : null;
  const onnx = asset.startsWith('ort-1.31.1/') ? asset.slice(11) : null;
  if (mp && files.has(mp))
    send(join(runtime, mp), mp.endsWith('.wasm') ? 'application/wasm' : 'text/javascript; charset=utf-8');
  else if (onnx && ortFiles.has(onnx))
    send(join(ort, onnx), onnx.endsWith('.wasm') ? 'application/wasm' : 'text/javascript; charset=utf-8');
  else if (Object.hasOwn(VISION_MODELS, asset)) {
    // Probing a declared asset must never trigger a download.
    if (req.method === 'HEAD') {
      res.writeHead(200, { ...headers, 'content-type': 'application/octet-stream', 'content-length': VISION_MODELS[asset].bytes, 'cache-control': 'no-store' });
      res.end();
      return true;
    }
    void visionModel(asset)
      .then((file) => send(file, 'application/octet-stream'))
      .catch((error) => {
        if (!res.destroyed) {
          res.writeHead(503, { ...headers, 'content-type': 'text/plain' });
          res.end(error.message);
        }
      });
  } else {
    res.writeHead(404);
    res.end();
  }
  return true;
}
