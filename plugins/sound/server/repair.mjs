// @ts-check
import { execFile, spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { mkdir, open, stat, unlink } from 'node:fs/promises';
import { dirname } from 'node:path';
import { promisify } from 'node:util';
import { Worker } from 'node:worker_threads';
import { clipKind } from 'openfilm/kernel/media-kind';
import { kill, soundIndex } from 'openfilm/kernel/media-tools';
import { RATE } from 'openfilm/kernel/sound-engine';
import { replaceFile } from 'openfilm/kernel/server/atomic';
import { FORMATS } from './analysis.mjs';

/** @typedef {import('openfilm/plugin-server').PluginStudio} Studio */
/** @typedef {{ wind:number, declip:number, room:number, denoise:number }} Settings */
/** @typedef {{raw?:Float32Array, base?:Float32Array, wet:Float32Array}} Block */
/** @typedef {{ file:string, stream:number, channels:number, from:number, to?:number, settings:Settings, signal:AbortSignal }} Job */
const inputFlags = ['-v', 'error', '-protocol_whitelist', 'file', '-format_whitelist', FORMATS];
const MAX_DATA = 0xffffffff - 36;
const run = promisify(execFile);

/** @param {string} file */
async function revisionOf(file) {
  const s = await stat(file).catch(() => null);
  return s?.isFile() ? [s.ino, s.size, s.mtimeMs, s.ctimeMs].join('-') : null;
}

/** @param {string} file @param {number} stream @param {AbortSignal} signal */
export async function audioFacts(file, stream, signal) {
  const { stdout } = await run('ffprobe', [...inputFlags, '-select_streams', 'a:' + soundIndex(stream),
    '-show_entries', 'stream=channels,duration:format=duration', '-of', 'json', file],
  { windowsHide: true, timeout: 25_000, signal, maxBuffer: 65536 });
  const { streams, format } = JSON.parse(stdout);
  const first = streams?.[0];
  return { channels: Number(first?.channels), duration: Number(first?.duration) || Number(format?.duration) || 0 };
}

/** @param {number} channels @param {number} size */
function wav(channels, size) {
  // IEEE float preserves peaks reconstructed above the original clipping threshold.
  const h = Buffer.alloc(44);
  h.write('RIFF'); h.writeUInt32LE(size + 36, 4); h.write('WAVEfmt ', 8);
  h.writeUInt32LE(16, 16); h.writeUInt16LE(3, 20); h.writeUInt16LE(channels, 22);
  h.writeUInt32LE(RATE, 24); h.writeUInt32LE(RATE * channels * 4, 28);
  h.writeUInt16LE(channels * 4, 32); h.writeUInt16LE(32, 34);
  h.write('data', 36); h.writeUInt32LE(size, 40);
  return h;
}

/** One second per turn. Waiting for the worker and disk before reading the next block
 * bounds memory even on a long recording. The short audition has a little pre-roll.
 * @param {Job} job @param {(block:Block) => Promise<void>} consume */
async function processAudio({ file, stream, channels, from, to, settings, signal }, consume) {
  const preview = to != null;
  const start = Math.round(from * RATE);
  const seek = Math.max(0, Math.floor(from) - 1);
  let skip = (start - seek * RATE) * channels;
  let remaining = to == null ? Infinity : (Math.round(to * RATE) - start) * channels;
  const worker = new Worker(new URL('./repair-worker.mjs', import.meta.url), {
    workerData: { channels, settings, preview }, execArgv: [],
  });
  try {
    await once(worker, 'message', { signal });
    const args = ['-nostdin', ...inputFlags, ...(seek ? ['-ss', String(seek)] : []), '-i', file,
      '-map', '0:a:' + soundIndex(stream), '-af', 'aresample=' + RATE + ':async=1:first_pts=0',
      ...(to == null ? [] : ['-t', (to - seek + .04).toFixed(6)]), '-ac', String(channels), '-f', 'f32le', '-'];
    const proc = spawn('ffmpeg', args, { stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true });
    const ended = once(proc, 'close').then(([code]) => code, () => -1);
    const stop = () => kill(proc);
    signal.addEventListener('abort', stop, { once: true });
    /** @param {Buffer} bytes @param {boolean} last */
    const send = async (bytes, last) => {
      signal.throwIfAborted();
      const input = new Float32Array(bytes.length / 4);
      new Uint8Array(input.buffer).set(bytes);
      const result = once(worker, 'message', { signal });
      worker.postMessage({ input, last }, [input.buffer]);
      const [block] = await result;
      const cut = Math.min(skip, block.wet.length);
      skip -= cut;
      const end = Math.min(block.wet.length, cut + remaining);
      if (end <= cut) return;
      remaining -= end - cut;
      await consume({ wet: block.wet.subarray(cut, end), raw: block.raw?.subarray(cut, end), base: block.base?.subarray(cut, end) });
    };
    try {
      const block = Buffer.allocUnsafe(RATE * channels * 4);
      let filled = 0;
      for await (const chunk of proc.stdout) {
        signal.throwIfAborted();
        let pos = 0;
        while (pos < chunk.length) {
          const size = chunk.copy(block, filled, pos);
          filled += size;
          pos += size;
          if (filled === block.length) { await send(block, false); filled = 0; }
        }
      }
      signal.throwIfAborted();
      if (await ended !== 0 || filled % (channels * 4)) throw new Error('decode');
      await send(block.subarray(0, filled), true);
    } finally {
      signal.removeEventListener('abort', stop);
      if (proc.exitCode == null && proc.signalCode == null) stop();
      await ended;
    }
  } finally { await worker.terminate(); }
}

/** @param {Float32Array} a */
const bytes = (a) => Buffer.from(a.buffer, a.byteOffset, a.byteLength);

/** @param {Job} job */
async function audition(job) {
  /** @type {Buffer[]} */
  const raw = [];
  /** @type {Buffer[]} */
  const base = [];
  /** @type {Buffer[]} */
  const wet = [];
  await processAudio(job, async block => {
    if (block.raw && block.base) { raw.push(bytes(block.raw)); base.push(bytes(block.base)); }
    wet.push(bytes(block.wet));
  });
  if (!wet.length) throw new Error('decode');
  return { raw: Buffer.concat(raw).toString('base64'), wet: Buffer.concat(wet).toString('base64'),
    base: job.settings.wind || job.settings.room || job.settings.declip ? Buffer.concat(base).toString('base64') : undefined };
}

/** @typedef {Pick<Studio,'inside'|'readable'|'HttpError'> & Partial<Pick<Studio,'emit'>>} Files */
/** @param {Files} studio @param {string} root @param {Job} job @param {string} revision
 * @param {number} duration @param {string} ticket */
async function render(studio, root, job, revision, duration, ticket) {
  const stem = 'assets/repairs/' + randomUUID();
  const src = stem + '.wav', temp = stem + '.part';
  const dir = dirname(studio.inside(root, src));
  await mkdir(dir, { recursive: true });
  const path = studio.inside(root, temp);
  const out = await open(path, 'wx');
  let size = 0, progress = 0;
  try {
    try {
      await out.writeFile(wav(job.channels, 0));
      await processAudio(job, async ({ wet }) => {
        size += wet.byteLength;
        if (size > MAX_DATA) throw new studio.HttpError(413, 'The repaired WAV would exceed 4 GB.');
        await out.writeFile(bytes(wet));
        const seconds = size / (job.channels * 4 * RATE);
        if (ticket && Date.now() - progress > 220) {
          progress = Date.now();
          studio.emit?.(root, { ticket, seconds, duration });
        }
      });
      if (!size) throw new Error('decode');
      await out.write(wav(job.channels, size), 0, 44, 0);
    } finally { await out.close(); }
    if (revision !== await revisionOf(job.file)) throw new studio.HttpError(409, 'The source changed during repair.');
    job.signal.throwIfAborted();
    await replaceFile(path, studio.inside(root, src), { metadataOnly: true });
    return { src, seconds: size / (job.channels * 4 * RATE) };
  } catch (error) {
    await unlink(path).catch(() => {});
    throw error;
  }
}

/** Both the inspector and the agent process the original take, including its selected stream.
 * @param {Files} studio @param {string} root
 * @param {{src:string, stream:number, settings:Settings, signal:AbortSignal, revision?:string}} input */
export async function recording(studio, root, { src, stream, settings, signal, revision: expected }) {
  if (typeof src !== 'string' || !['sound', 'video'].includes(clipKind(src) ?? '') || /^[a-z][a-z0-9+.-]*:/i.test(src)
    || !Number.isInteger(stream) || stream < 1 || stream > 64
    || ![settings?.denoise, settings?.wind, settings?.room, settings?.declip].every(v => Number.isInteger(v) && v >= 0 && v <= 100))
    throw new studio.HttpError(400, 'Invalid sound repair request.');
  const file = studio.readable(root, src);
  const revision = await revisionOf(file);
  if (!revision) throw new studio.HttpError(404, 'The recording is unavailable.');
  if (expected !== undefined && expected !== revision) throw new studio.HttpError(409, 'Preview the current recording first.');
  const { channels, duration } = await audioFacts(file, stream, signal);
  if (!channels) throw new studio.HttpError(422, 'No audio stream.');
  if (channels > 2) throw new studio.HttpError(415, 'Repair requires mono or stereo audio.');
  const job = { file, stream, channels, settings, from: 0, signal };
  return {
    revision, channels, duration,
    preview: (/** @type {number} */ from, /** @type {number} */ to) => audition({ ...job, from, to }),
    render: (ticket = '') => render(studio, root, job, revision, duration, ticket),
  };
}

/** @param {Studio} studio @param {Set<AbortController>} pending @param {boolean} preview
 * @returns {import('openfilm/plugin-server').PluginHandler} */
export function repairRoute(studio, pending, preview) {
  return async ({ req, res, params }) => {
    const body = (await studio.readJson(req, 16 << 10)) ?? {};
    const { src, stream = 1, settings, from, to } = body;
    if (preview ? !Number.isFinite(from) || !Number.isFinite(to) || from < 0 || to <= from || to > 1e9 || to - from > 12.001
      : body.revision !== undefined && typeof body.revision !== 'string') throw new studio.HttpError(400, 'Invalid sound repair request.');
    const { path: root } = await studio.project(params.project);
    const controller = new AbortController();
    const stop = () => controller.abort();
    pending.add(controller);
    res.once('close', stop);
    if (res.destroyed) stop();
    try {
      const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(preview ? 90_000 : 29 * 60_000)]);
      await studio.waitForFfmpeg?.(signal);
      const take = await recording(studio, root, { src, stream, settings, signal, revision: preview ? undefined : body.revision });
      if (preview) return { ...await take.preview(from, to), revision: take.revision, channels: take.channels, duration: take.duration };
      const ticket = typeof body.ticket === 'string' ? body.ticket.slice(0, 80) : '';
      return await take.render(ticket);
    } catch (error) {
      if (error instanceof studio.HttpError || (error instanceof Error && 'status' in error)) throw error;
      if (controller.signal.aborted) throw new studio.HttpError(499, 'Repair cancelled.');
      if (error instanceof Error && 'code' in error && error.code === 'ENOSPC') throw new studio.HttpError(507, 'Not enough free space.');
      studio.log.warn('Audio repair failed', String(error));
      throw new studio.HttpError(422, 'Could not process this recording.');
    } finally {
      pending.delete(controller);
      res.off('close', stop);
    }
  };
}
