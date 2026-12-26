// @ts-check
/**
 * The thread that finds where someone speaks in a stretch of a recording (speech.mjs starts it): ffmpeg gives it the
 * sound, and the small network that takes noise off a voice says of every 10 ms how much of a voice there is in it.
 *
 * In: `{ id, file, stream, from, lead, seconds }` (`lead`: seconds before `from` it listens to first, not told of);
 * out: `{ id, spans }`, `[from, to]` in the file's seconds, or `{ id, error }`.
 */
import { spawn } from 'node:child_process';
import { parentPort } from 'node:worker_threads';
import { speechSpans } from './speech-spans.mjs';

const RATE = 48_000;
const port = /** @type {import('node:worker_threads').MessagePort} */ (parentPort);

/** The network, once: its build looks for a browser's worker, so it is told it is in one while it loads. */
const model = (async () => {
  const { Rnnoise } = await import('@shiguredo/rnnoise-wasm');
  Object.defineProperty(globalThis, 'WorkerGlobalScope', { value: globalThis, configurable: true });
  try { return await Rnnoise.load(); } finally { Reflect.deleteProperty(globalThis, 'WorkerGlobalScope'); }
})();

/** @type {import('node:child_process').ChildProcess | null} */
let reading = null;
process.once('exit', () => { reading?.kill('SIGKILL'); });

/** @param {{ file: string, stream: number, from: number, lead: number, seconds: number }} ask */
async function spoken({ file, stream, from, lead, seconds }) {
  const { frameSize, createDenoiseState } = await model.then((m) => ({ frameSize: m.frameSize, createDenoiseState: () => m.createDenoiseState() }));
  const start = from - lead;
  const child = spawn('ffmpeg', ['-hide_banner', '-nostdin', '-loglevel', 'error', ...(start > 0 ? ['-ss', String(start)] : []), '-t', String(lead + seconds), '-i', file,
    '-map', `0:a:${stream - 1}`, '-vn', '-sn', '-dn', '-ac', '1', '-ar', String(RATE), '-f', 'f32le', 'pipe:1'], { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
  reading = child;
  let said = '';
  child.stderr.on('data', (/** @type {Buffer} */ d) => { said = (said + d).slice(-2000); });
  const ended = new Promise((/** @type {(code: number | null) => void} */ done, fail) => { child.once('close', done); child.once('error', fail); });
  ended.catch(() => {});
  const state = createDenoiseState();
  const frame = new Float32Array(frameSize);
  const bytes = frameSize * 4;
  /** @type {number[]} */
  const voice = [];
  try {
    let rest = Buffer.alloc(0);
    for await (const piece of child.stdout) {
      const all = rest.length ? Buffer.concat([rest, piece]) : piece;
      let at = 0;
      for (; at + bytes <= all.length; at += bytes) {
        for (let i = 0; i < frameSize; i++) frame[i] = all.readFloatLE(at + i * 4) * 32768;
        voice.push(state.processFrame(frame));
      }
      rest = all.subarray(at);
    }
    const code = await ended;
    if (code !== 0 && !voice.length) throw new Error(said.trim() || `ffmpeg ended with ${code}`);
  } finally {
    state.destroy();
    reading = null;
    if (child.exitCode == null) child.kill('SIGKILL');
  }
  return speechSpans(voice, { frame: frameSize / RATE, from, lead });
}

port.on('message', (/** @type {{ id: number, file: string, stream: number, from: number, lead: number, seconds: number }} */ ask) => {
  spoken(ask).then((spans) => port.postMessage({ id: ask.id, spans }), (error) => port.postMessage({ id: ask.id, error: String(error?.message ?? error) }));
});
