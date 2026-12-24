// @ts-check
/**
 * The thread that follows something in a video (studio/server/follow.mjs starts it): reads the video's pictures small
 * and gray with ffmpeg, from the moment the thing was shown on, forwards to one end and then backwards to the other
 * (a video is read forwards only: a stretch at a time, each held and gone through from its end), and says where it is
 * in each (follow.mjs).
 *
 * In: `{ file, at, from, to, w, h, step, region }` as its data; out, `{ places }` as they are found, then `{ end }`.
 */
import { spawn } from 'node:child_process';
import { parentPort, workerData } from 'node:worker_threads';
import { follow } from './follow.mjs';

/** @typedef {{ t: number, x: number, y: number, size: number, turn: number, sure: number }} Found one picture's: its second of the file, the middle in % of the picture, its size and turn against the first one's */
/** `step`: seconds from one picture to the next that is looked at (the video's own, or two of its when it has very many).
 * @type {{ file: string, at: number, from: number, to: number, w: number, h: number, step: number,
 *   region: { x: number, y: number, hw: number, hh: number, turn?: number, round?: boolean } }} */
const { file, at, from, to, w, h, step, region } = workerData;
const port = /** @type {import('node:worker_threads').MessagePort} */ (parentPort);
const SIZE = w * h;
/** Going backwards, so many pictures are held at once. */
const HELD = Math.max(16, Math.min(150, Math.floor(48e6 / SIZE)));

/** @type {import('node:child_process').ChildProcess | null} */
let reading = null;
process.once('exit', () => { reading?.kill('SIGKILL'); });

/**
 * The pictures of the file from `start` s for `long` s, one after another, each with its second of the file.
 * @param {number} start @param {number} long @returns {AsyncGenerator<{ t: number, gray: import('./follow.mjs').Gray }>}
 */
async function* pictures(start, long) {
  const child = spawn('ffmpeg', ['-hide_banner', '-nostdin', '-loglevel', 'info', '-nostats', '-threads', '4', '-ss', String(start), '-t', String(long), '-i', file, '-map', '0:v:0', '-an', '-sn', '-dn',
    '-fps_mode', 'passthrough', '-vf', `scale=${w}:${h}:flags=area,format=gray,showinfo=checksum=0`, '-f', 'rawvideo', 'pipe:1'], { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
  reading = child;
  /** @type {number[]} */
  const times = [];
  let rest = '', said = '', num = 1, den = 90000, tell = () => {};
  child.stderr.on('data', (d) => {
    const lines = (rest + d).split('\n');
    rest = lines.pop() ?? '';
    for (const line of lines) {
      const clock = /Parsed_showinfo.*\bconfig in time_base:\s*(\d+)\/(\d+)/.exec(line);
      if (clock) { num = Number(clock[1]); den = Number(clock[2]); }
      const shown = /Parsed_showinfo.*\bpts:\s*(-?\d+)/.exec(line);
      if (shown) times.push(start + (Number(shown[1]) * num) / den);
      else if (/error|invalid|no such/i.test(line)) said = line.trim();
    }
    tell();
  });
  const closed = new Promise((done, fail) => { child.on('error', fail); child.on('close', (code) => { tell(); code === 0 || child.killed ? done(undefined) : fail(new Error(said || 'the video could not be read')); }); });
  closed.catch(() => {});
  let one = new Uint8Array(SIZE), full = 0, n = 0;
  try {
    for await (const chunk of child.stdout) {
      for (let o = 0; o < chunk.length;) {
        const some = Math.min(SIZE - full, chunk.length - o);
        one.set(chunk.subarray(o, o + some), full);
        full += some; o += some;
        if (full < SIZE) continue;
        /* its time comes by another pipe: the picture may be here first */
        while (times.length <= n && child.exitCode == null) await new Promise((done) => { tell = () => done(undefined); });
        const t = times[n] ?? start + n * step;
        n += 1; full = 0;
        yield { t, gray: { w, h, v: Float32Array.from(one) } };
      }
    }
    await closed;
  } finally { child.kill('SIGKILL'); reading = null; }
}

/** Only one of each step's pictures is looked at. @param {AsyncIterable<{ t: number, gray: import('./follow.mjs').Gray }>} all */
async function* stepped(all) {
  let last = -Infinity;
  for await (const p of all) { if (p.t - last < step * 0.75) continue; last = p.t; yield p; }
}

/** @type {Found[]} */
let ready = [];
/** Pictures passed over, where it was only taken to go on as it did: told once it is found again after them. @type {Found[]} */
let passed = [];
let told = Date.now();
const tell = () => { if (ready.length) port.postMessage({ places: ready }); ready = []; told = Date.now(); };
const r = (/** @type {number} */ n) => Math.round(n * 1e4) / 1e4;
const say = (/** @type {number} */ t, /** @type {import('./follow.mjs').Place} */ p) => {
  const found = { t: Math.round(t * 1e6) / 1e6, x: r((p.x / w) * 100), y: r((p.y / h) * 100), size: r(p.size), turn: r(p.turn), sure: r(p.sure) };
  if (!p.sure) { passed.push(found); return; }
  ready.push(...passed, found);
  passed = [];
  if (Date.now() - told > 120) tell();
};
const START = { x: region.x, y: region.y, size: 1, turn: 0, sure: 1 };

async function run() {
  /* the picture shown at that moment is the last one that began by then */
  const lead = Math.max(0, at - 2.5 * step);
  /** @type {{ t: number, gray: import('./follow.mjs').Gray } | null} */
  let first = null;
  /** @type {ReturnType<typeof follow> | null} */
  let way = null;
  let end = 'over', back = 'over';
  for await (const p of stepped(pictures(lead, Math.max(4 * step, to - lead + step / 2)))) {
    if (!way && (p.t <= at + step * 0.1 || !first)) { first = p; continue; }
    if (!way && first) {
      way = follow(first.gray, region);
      if (!way.points) { port.postMessage({ end: 'plain' }); return; }
      say(first.t, START);
    }
    if (p.t > to + step * 0.1) break;
    const place = way?.next(p.gray) ?? null;
    if (!place) { end = 'lost'; break; }
    say(p.t, place);
  }
  if (!first) { port.postMessage({ end: 'none' }); return; }
  if (!way) {
    /* the last picture there is: nothing after it */
    way = follow(first.gray, region);
    if (!way.points) { port.postMessage({ end: 'plain' }); return; }
    say(first.t, START);
  }
  passed = [];
  tell();
  /* backwards, from that same picture */
  const since = first.t;
  if (since - from > step * 0.6) {
    const before = follow(first.gray, region), stretch = HELD * step;
    let last = since;
    go: for (let b = since; b > from + step * 0.1; b -= stretch) {
      const a = Math.max(0, b - stretch), start = Math.max(0, a - step / 4);
      const held = [];
      for await (const p of stepped(pictures(start, b - start))) held.push(p);
      for (const p of held.reverse()) {
        if (p.t > last - step * 0.5) continue;
        if (p.t < from - step * 0.9) break go;
        last = p.t;
        const place = before.next(p.gray);
        if (!place) { back = 'lost'; break go; }
        say(p.t, place);
      }
      if (a <= 0) break;
    }
  }
  tell();
  port.postMessage({ end, back });
}

run().catch((error) => { port.postMessage({ error: String(error?.message ?? error) }); });
