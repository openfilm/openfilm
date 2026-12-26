// @ts-check
/**
 * Where someone speaks in a recording, or in a video's sound: what music that gives way to speech goes by
 * (plugins/film/lib/ducking.mjs). Found on this computer, in threads of its own, half a minute at a time and only in the
 * parts that are asked about, so a long recording of which a film plays a little is soon done; kept in the project's
 * cache for as long as the file is the same.
 */
import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { availableParallelism } from 'node:os';
import { join } from 'node:path';
import { Worker } from 'node:worker_threads';
import { joinSpeech } from './speech-spans.mjs';

/** A recording is gone through in parts this long (s), each after so much of what is before it. */
const PART = 30;
const LEAD = 1;
/** Raised when the same recording would be told of differently. */
const VERSION = 1;
const THREADS = Math.max(1, Math.min(4, Math.floor(availableParallelism() / 2)));
/** A thread nobody asked anything for this long is let go (ms). */
const IDLE = 10_000;

/** @typedef {[number, number]} Span seconds of the file */
/** @typedef {{ file: string, stream: number, from: number, lead: number, seconds: number }} Ask */
/** @typedef {{ ask: Ask, done: (spans: Span[]) => void, fail: (error: Error) => void }} Job */
/** @typedef {{ worker: Worker, job: Job | null, idle: NodeJS.Timeout | null }} Thread */
/** @type {Job[]} */
const waiting = [];
/** @type {Set<Thread>} */
const threads = new Set();
let count = 0;

/** @param {Thread} thread */
function next(thread) {
  const job = waiting.shift();
  if (!job) {
    thread.idle = setTimeout(() => { threads.delete(thread); void thread.worker.terminate(); }, IDLE);
    thread.idle.unref();
    thread.worker.unref();
    return;
  }
  if (thread.idle) clearTimeout(thread.idle);
  thread.idle = null;
  thread.job = job;
  thread.worker.ref();
  thread.worker.postMessage({ id: ++count, ...job.ask });
}
function start() {
  const worker = new Worker(new URL('./speech-worker.mjs', import.meta.url));
  /** @type {Thread} */
  const thread = { worker, job: null, idle: null };
  threads.add(thread);
  const over = (/** @type {Error} */ error) => { threads.delete(thread); const { job } = thread; thread.job = null; job?.fail(error); if (waiting.length && threads.size < THREADS) start(); };
  worker.on('message', (/** @type {{ spans?: Span[], error?: string }} */ said) => {
    const { job } = thread;
    thread.job = null;
    if (said.spans) job?.done(said.spans); else job?.fail(new Error(said.error ?? 'no speech was read'));
    next(thread);
  });
  worker.on('error', over);
  worker.on('exit', () => over(new Error('the thread that finds speech ended')));
  next(thread);
}
/** @param {Ask} ask @returns {Promise<Span[]>} */
const listen = (ask) => new Promise((done, fail) => {
  waiting.push({ ask, done, fail });
  const free = [...threads].find((thread) => !thread.job);
  if (free) next(free);
  else if (threads.size < THREADS) start();
});

/** @typedef {{ parts: Map<number, Span[]>, reading: Map<number, Promise<void>>, at: string, saved: Promise<void> }} Known what is known of one sound of one file as it is now */
/** @type {Map<string, Promise<Known>>} */
const known = new Map();
const KNOWN_MOST = 200;

/** @param {string} root @param {string} file @param {number} stream @returns {Promise<Known>} */
async function knownOf(root, file, stream) {
  const info = await stat(file);
  const key = createHash('sha256').update([VERSION, PART, file, stream, info.size, info.mtimeMs].join('\0')).digest('hex').slice(0, 32);
  const at = join(root, '.openfilm', 'cache', 'speech', `${key}.json`);
  let found = known.get(at);
  if (!found) {
    found = readFile(at, 'utf8').then((text) => new Map(Object.entries(JSON.parse(text)).map(([part, spans]) => [Number(part), /** @type {Span[]} */ (spans)])))
      .catch(() => new Map()).then((parts) => ({ parts, reading: new Map(), at, saved: Promise.resolve() }));
    known.set(at, found);
    if (known.size > KNOWN_MOST) known.delete(/** @type {string} */ (known.keys().next().value));
  }
  return found;
}
/** What is known of a file, written beside the project's other copies; one that takes nothing is read again next time. @param {Known} one */
function save(one) {
  one.saved = one.saved.then(async () => {
    const tmp = `${one.at}.${randomUUID()}.tmp`;
    try {
      await mkdir(join(one.at, '..'), { recursive: true });
      await writeFile(tmp, JSON.stringify(Object.fromEntries(one.parts)));
      await rename(tmp, one.at);
    } catch { await rm(tmp, { force: true }).catch(() => {}); }
  });
}

/**
 * The stretches of a file in which someone speaks, `[from, to]` in its seconds, over the parts of it asked about (and a
 * little around them). A sound that cannot be read has none.
 * @param {string} root the project's folder @param {string} file its path on this computer
 * @param {{ stream?: number, ranges: readonly (readonly [number, number])[] }} what `stream`: which of its sounds, from 1
 * @returns {Promise<Span[]>}
 */
export async function speechIn(root, file, { stream = 1, ranges }) {
  const one = await knownOf(root, file, stream);
  /** @type {Set<number>} */
  const parts = new Set();
  for (const [from, to] of ranges) for (let part = Math.floor(Math.max(0, from) / PART); part * PART < to; part++) parts.add(part);
  let heard = false;
  await Promise.all([...parts].map((part) => {
    if (one.parts.has(part)) return null;
    let reading = one.reading.get(part);
    if (!reading) {
      const from = part * PART;
      reading = listen({ file, stream, from, lead: Math.min(LEAD, from), seconds: PART })
        .then((spans) => { one.parts.set(part, spans); heard = true; }, () => { one.parts.set(part, []); })
        .finally(() => { one.reading.delete(part); });
      one.reading.set(part, reading);
    }
    return reading;
  }));
  if (heard) save(one);
  return joinSpeech([...parts].flatMap((part) => one.parts.get(part) ?? []));
}
