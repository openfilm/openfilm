// @ts-check
/**
 * Voice input by a model on this computer (Settings → Services → Voice input): one of Local services' that hear speech,
 * in a process of its own that keeps it loaded (src/local-run.mjs `listen`). It is begun as the microphone is pressed,
 * so it loads while one speaks, and let go once nothing was said for a while: it takes a gigabyte or two. What is said
 * goes to that process and nowhere else, not even to a file.
 */
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { nodeProgram } from '../../src/node-program.mjs';
import { voiceModels } from './providers/local.mjs';

const RUN = fileURLToPath(new URL('../../src/local-run.mjs', import.meta.url));
const IDLE_MS = 2 * 60_000;

/** Whether the model `id` is one that hears, installed and on. */
export const hearsHere = (/** @type {string} */ id, /** @type {{ off?: string[] }} */ settings) => voiceModels(settings).some((m) => m.id === id);

function listen(/** @type {string} */ model) {
  const node = nodeProgram();
  return spawn(node.command, [node.file(RUN), 'listen', model], { stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true, env: node.env });
}

/** The samples of a recording as the page writes one for a model here: 16 kHz, mono, 16 bits; null for any other. */
export function samplesOf(/** @type {Buffer} */ wav) {
  const is = wav.length >= 44 && wav.toString('latin1', 0, 4) === 'RIFF' && wav.toString('latin1', 36, 40) === 'data'
    && wav.readUInt16LE(20) === 1 && wav.readUInt16LE(22) === 1 && wav.readUInt32LE(24) === 16_000 && wav.readUInt16LE(34) === 16;
  return is ? wav.subarray(44, wav.length - (wav.length % 2)) : null;
}

/** Whether anything is to be heard in it. A model given a silent room makes words up. */
export function anySound(/** @type {Buffer} */ samples) {
  const TENTH = 1600 * 2;
  for (let at = 0; at < samples.length; at += TENTH) {
    const end = Math.min(samples.length, at + TENTH);
    let sum = 0;
    for (let i = at; i < end; i += 2) sum += (samples.readInt16LE(i) / 0x8000) ** 2;
    if (Math.sqrt(sum / ((end - at) / 2)) > 0.002) return true;
  }
  return false;
}

/** @param {{ start?: (model: string) => import('node:child_process').ChildProcess, idleMs?: number }} [options] */
export function localVoice({ start = listen, idleMs = IDLE_MS } = {}) {
  /** @typedef {{ done: (text: string) => void, fail: (e: Error) => void }} Wait */
  /** @type {{ model: string, child: import('node:child_process').ChildProcess, waits: Wait[], idle?: NodeJS.Timeout } | null} */
  let now = null;
  const close = () => { const last = now; now = null; clearTimeout(last?.idle); last?.child.kill(); };

  /** The model loading, or loaded: another chosen since takes its place. */
  function warm(/** @type {string} */ model) {
    if (now?.model !== model) {
      close();
      const child = start(model);
      const mine = now = /** @type {NonNullable<typeof now>} */ ({ model, child, waits: [] });
      const over = () => {
        if (now === mine) { now = null; clearTimeout(mine.idle); }
        for (const wait of mine.waits.splice(0)) wait.fail(new Error('the model stopped'));
      };
      child.once('error', over);
      child.once('exit', over);
      child.stdin?.on('error', () => { /* it is gone: `exit` says so */ });
      /* it answers in the order it was asked; a line of any other kind is a library's own */
      createInterface({ input: /** @type {import('node:stream').Readable} */ (child.stdout) }).on('line', (line) => {
        let said;
        try { said = JSON.parse(line); } catch { return; }
        if (typeof said?.text !== 'string' && !said?.error) return;
        const wait = mine.waits.shift();
        if (typeof said.text === 'string') wait?.done(said.text); else wait?.fail(new Error(String(said.error)));
        rest();
      });
      /* it goes with Studio, and does not keep it */
      child.unref();
      for (const pipe of [child.stdin, child.stdout]) /** @type {import('node:net').Socket | null} */ (pipe)?.unref?.();
    }
    rest();
  }
  function rest() {
    if (!now) return;
    clearTimeout(now.idle);
    now.idle = setTimeout(() => { if (now?.waits.length) rest(); else close(); }, idleMs);
    now.idle.unref();
  }

  return {
    warm,
    close,
    /** What is said in `samples` (16 kHz mono, 16 bits), by the model. @param {string} model @param {Buffer} samples @returns {Promise<string>} */
    hear(model, samples) {
      warm(model);
      return new Promise((done, fail) => {
        const { child, waits } = /** @type {NonNullable<typeof now>} */ (now);
        waits.push({ done, fail });
        child.stdin?.write(`${samples.toString('base64')}\n`);
      });
    },
  };
}
