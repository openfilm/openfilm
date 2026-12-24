// @ts-check
/**
 * What is done to a video clip's picture before it is graded, in the copy the preview and every export play
 * (seekable.mjs; the film's SPEC.md): steadied (`--of-stabilize`, stabilize.mjs), its noise taken out
 * (`--of-denoise`), a flicker of its light evened out (`--of-deflicker`), smeared by its motion as an open shutter
 * would (`--of-motion-blur`), and, slowed down, given the frames in between (`--of-slow-motion`).
 *
 * The noise and the camera's motion are ffmpeg's own filters. The rest is worked out here, frame by frame, on as many
 * of the machine's cores as are free (treat-worker.mjs, flow.mjs): ffmpeg reads the clip's frames, they are changed,
 * and ffmpeg writes them down again. No library of its own and no graphics card: every machine makes the same copy.
 */
import { spawn } from 'node:child_process';
import { availableParallelism } from 'node:os';
import { Worker } from 'node:worker_threads';
import { kill } from './media-tools.mjs';
import { curveSpeedAt } from './speed-curve.mjs';
import { steadyName } from './stabilize.mjs';

/** Changed when a copy treated the same way would come out otherwise: in the copy's key (seekable.mjs gradeKey). */
export const TREAT_VERSION = 1;

/**
 * `denoise` and `blur`: how strongly, 1–100; `slow`: the frames in between worked out by the picture's motion (`flow`)
 * or by fading one into the next (`blend`); how fast the clip plays, which says how far its shutter's time reaches and
 * where frames are wanted: `speed`, or, for one whose speed changes, `curve` (points: a second of the file, the speed
 * there).
 * @typedef {{ steady?: import('./stabilize.mjs').Steady | null, denoise?: number, deflicker?: boolean, blur?: number,
 *   slow?: 'flow' | 'blend' | null, speed?: number, curve?: readonly (readonly [number, number])[] | null }} Treat
 */

const amount = (/** @type {unknown} */ v) => { const n = Math.round(Number(v)); return n >= 1 ? Math.min(100, n) : 0; };
/** Whether it changes frames beyond what ffmpeg's filters do: read, changed here, written down again. @param {Treat | null | undefined} t */
export const framesTreated = (t) => Boolean(t && (t.deflicker || t.blur || t.slow));

/**
 * A treatment said in a copy's key, or '' for none: `50 uncropped` for a clip steadied alone (as ever),
 * else its parts: `steady 50; denoise 40; deflicker; blur 50; slow flow; speed 0.5; curve 0 1, 3 0.2`.
 * @param {Treat | null | undefined} t
 */
export function treatName(t) {
  if (!t) return '';
  const denoise = amount(t.denoise), blur = amount(t.blur);
  if (t.steady && !denoise && !framesTreated(t)) return steadyName(t.steady);
  return [
    ...(t.steady ? [`steady ${steadyName(t.steady)}`] : []), ...(denoise ? [`denoise ${denoise}`] : []), ...(t.deflicker ? ['deflicker'] : []),
    ...(blur ? [`blur ${blur}`] : []), ...(t.slow ? [`slow ${t.slow}`] : []),
    /* how fast it plays says nothing to a clip neither smeared nor given frames */
    ...(!blur && !t.slow ? [] : t.curve?.length ? [`curve ${t.curve.map(([s, v]) => `${s} ${v}`).join(', ')}`] : (t.speed ?? 1) !== 1 ? [`speed ${t.speed}`] : []),
  ].join('; ');
}

/**
 * ffmpeg's filters that take a picture's noise out, stronger from 1 to 100: what of each small patch's frequencies is
 * no more than noise is dropped, then what still flickers from frame to frame is settled by the frames beside it. At
 * the source's own depth (measured on natural footage with a camera's grain at 1080p: 6 dB nearer the clean picture,
 * better and twice as fast as comparing patches, which reads 8 bits alone).
 * @param {number} strength
 */
export function denoiseFilter(strength) {
  const k = Math.min(100, Math.max(1, strength)) / 100;
  const n = (/** @type {number} */ v) => v.toFixed(4);
  return `fftdnoiz=sigma=${n(28 * k)}:block=16:overlap=0.75:method=hard,`
    + `atadenoise=0a=${n(0.1 * k)}:0b=${n(0.2 * k)}:1a=${n(0.16 * k)}:1b=${n(0.32 * k)}:2a=${n(0.16 * k)}:2b=${n(0.32 * k)}:s=${k > 0.3 ? 7 : 5}`;
}

/* ── which frames ───────────────────────────────────────────────────────── */

/** A copy is given frames up to this many in place of one. */
const MOST_BETWEEN = 8;
/** A film's frame, for what a shutter's time is measured by (s), and the shortest one worth making a picture for. */
const FILM_FRAME = 1 / 30, SHORTEST = 1 / 60;

/**
 * The pictures a treated copy has from the file's frame `i` (on at `at`, until the next one at `next`; seconds from the
 * second `from` of the file) to the next: each the picture `f` of the way there, at `t`, smeared over `span` seconds of
 * the file. Slowed down (`slow`), the film is given as many frames a second as the file has (60 at most); smeared where
 * the clip runs fast, none that comes less than a film's shortest frame after the last one (`last`): no one sees it,
 * and its light is in the next one's smear.
 * @param {{ i: number, at: number, next: number | null, last: number, usual: number, from: number }} here
 *   `usual`: how long a frame of the file is on as a rule; `next` null: `i` is its last
 * @param {Treat} treat @returns {{ t: number, i: number, f: number, span: number }[]}
 */
export function picturesFrom({ i, at, next, last, usual, from }, treat) {
  const step = (next ?? at + usual) - at, blur = amount(treat.blur);
  const speed = treat.curve?.length ? curveSpeedAt(/** @type {[number, number][]} */ (treat.curve), from + at + step / 2) : treat.speed ?? 1;
  const n = treat.slow && next != null ? Math.min(MOST_BETWEEN, Math.max(1, Math.ceil(step / speed / Math.max(usual, SHORTEST) - 0.05))) : 1;
  if (n === 1 && blur && next != null && (at - last) / speed < SHORTEST * 0.95) return [];
  return Array.from({ length: n }, (_, k) => ({ t: at + (step * k) / n, i, f: k / n, span: blur ? (blur / 50) * FILM_FRAME * speed : 0 }));
}

/** The clock a treated copy's pictures are on by: so many ticks a second that each tick of its file's own (a part `den` of a second) is a whole number of them. @param {number} den */
export const ticksOf = (den) => (den > 0 && den <= 1e6 ? den * Math.ceil(90000 / den) : 90000);

/**
 * When each picture of a treated copy is on (`times`, seconds, on a clock of `ticks` a second), said as ffmpeg's
 * `setpts` by its number, in runs of the same step. @param {number[]} times @param {number} [ticks]
 */
export function timesFilter(times, ticks = 90000) {
  const on = (/** @type {number} */ i) => times[i] * ticks;
  /** @type {{ at: number, t: number, step: number }[]} */
  const runs = [];
  for (let i = 0; i < times.length; i++) {
    const run = runs.at(-1), next = i + 1 < times.length;
    const off = (/** @type {number} */ k) => !run || Math.abs(run.t + (k - run.at) * run.step - on(k)) > 0.3;
    if (off(i) || (next && off(i + 1))) runs.push({ at: i, t: on(i), step: next ? on(i + 1) - on(i) : 0 });
  }
  const n = (/** @type {number} */ v) => String(Number(v.toFixed(9)));
  /** Halved over and over, so no frame is asked more than a few questions. @type {(a: number, b: number) => string} */
  const said = (a, b) => (b - a === 1 ? `${n(runs[a].t)}+(N-${runs[a].at})*${n(runs[a].step)}` : `if(lt(N,${runs[(a + b) >> 1].at}),${said(a, (a + b) >> 1)},${said((a + b) >> 1, b)})`);
  return `settb=1/${ticks},setpts='round(${said(0, runs.length)})'`;
}

/* ── an even light ──────────────────────────────────────────────────────── */

/** A frame's light is measured in this many bands from its top to its foot: a lamp's flicker rolls down a picture. */
export const BANDS = 24;
/** So many frames before and after a frame say what its light should be. */
const EVEN_REACH = 7;
/** A picture whose light is another by this much from here on (a lamp turned on, a cut) is not a flicker. */
const LIGHT_CHANGES = 0.12;

/**
 * The frames round frame `i`, no more than `reach` before and after it, whose light is the same one but for its
 * flicker: they end where the light changes and stays changed. @param {Float32Array[]} bands @param {number} i @param {number} reach
 * @returns {[number, number]}
 */
function sameLight(bands, i, reach) {
  const from = Math.max(0, i - reach), to = Math.min(bands.length - 1, i + reach);
  let at = -1, most = LIGHT_CHANGES;
  for (let j = from + 3; j <= to - 2; j++) {
    let apart = 0, whole = 0;
    for (let b = 0; b < BANDS; b++) {
      let before = 0, after = 0;
      for (let k = from; k < j; k++) before += bands[k][b];
      for (let k = j; k <= to; k++) after += bands[k][b];
      before /= j - from; after /= to - j + 1;
      apart += Math.abs(after - before); whole += (after + before) / 2;
    }
    if (whole > 0 && apart / whole > most) { most = apart / whole; at = j; }
  }
  return at < 0 ? [from, to] : at <= i ? [at, to] : [from, at - 1];
}

/**
 * How much each band of frame `i` is brightened so its light is the usual one of the frames round it: a light that
 * comes and goes is evened, one that changes and stays is left. @param {Float32Array[]} bands each frame's (0–255)
 * @param {number} i @param {number} [reach]
 */
export function evenGains(bands, i, reach = EVEN_REACH) {
  const [from, to] = sameLight(bands, i, reach), gains = new Float32Array(BANDS);
  const mine = bands[i];
  for (let b = 0; b < BANDS; b++) {
    const seen = [];
    for (let j = from; j <= to; j++) seen.push(bands[j][b]);
    seen.sort((x, y) => x - y);
    /* the mean of the middle half: something passing by does not pull it */
    const a = seen.length >> 2, z = seen.length - a;
    let sum = 0;
    for (let k = a; k < z; k++) sum += seen[k];
    const g = (sum / (z - a) + 4) / (mine[b] + 4);
    gains[b] = g > 1.6 || g < 0.62 ? 1 : g;
  }
  /* a band beside one left alone is not pulled far from it: smooth from the top to the foot */
  const out = new Float32Array(BANDS);
  for (let b = 0; b < BANDS; b++) out[b] = (gains[Math.max(0, b - 1)] + 2 * gains[b] + gains[Math.min(BANDS - 1, b + 1)]) / 4;
  return out;
}

/* ── making it ──────────────────────────────────────────────────────────── */

/** Room for the frames held at once, in bytes. */
const HELD = 384 * 2 ** 20;

/**
 * The frames of a part of a video, treated (deflicker, blur, slow), written to `out` one after another: the source of the
 * copy that is then graded and encoded, and when each of them is on (`times`, seconds from the part's start, and `ticks`,
 * its clock's: timesFilter). `filters` (ffmpeg's: denoise, steady) come first; `colors`: the source's, by H.273's codes, said again
 * on what is written, as is the shape of its pixels (`rgb`: RGB is written by BT.709's matrix). Rejects with `cancelled` when it was stopped.
 * @param {string} file @param {string} out @param {Treat} treat
 * @param {{ input?: string[], from?: number, fps: number, filters?: string[], pix: 'yuv420p' | 'yuv420p10le' | 'yuva420p',
 *   colors?: { primaries?: number | null, transfer?: number | null, matrix?: number | null }, rgb?: boolean, cwd?: string,
 *   signal?: AbortSignal, onFrame?: (n: number) => void }} how
 *   `input`: the options before `-i` (a decoder; the part of the file, `-ss` and `-t`); `onFrame`: told how many of the file's frames are done with
 * @returns {Promise<{ times: number[], ticks: number }>}
 */
export async function treatFrames(file, out, treat, { input = [], from = 0, fps, filters = [], pix, colors = {}, rgb = false, cwd, signal, onFrame }) {
  if (signal?.aborted) throw new Error('cancelled');
  const deep = pix === 'yuv420p10le', planes = pix === 'yuva420p' ? 4 : 3, usual = 1 / fps;
  const blur = amount(treat.blur) > 0, flows = treat.slow === 'flow' || blur;
  /* read as video range, whatever the file's is: what is written says so */
  const reader = spawn('ffmpeg', ['-hide_banner', '-nostdin', '-loglevel', 'info', '-nostats', ...input, '-i', file, '-map', '0:v:0', '-an', '-sn', '-dn', '-fps_mode', 'passthrough',
    '-vf', [...filters, `scale=out_range=tv${rgb ? ':out_color_matrix=bt709' : ''}`, `format=${pix}`, 'showinfo=checksum=0'].join(','), '-f', 'rawvideo', 'pipe:1'], { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true, ...(cwd ? { cwd } : {}) });
  /** @type {import('node:child_process').ChildProcess[]} */
  const running = [reader];
  /** @type {Worker[]} */
  const workers = [];
  const stop = () => { for (const p of running) kill(p); for (const x of workers) void x.terminate(); };
  /** @type {(error: Error) => void} */
  let failNow = () => {};
  /** @type {Promise<never>} */
  const failed = new Promise((_, fail) => { failNow = fail; });
  failed.catch(() => {});
  const cancel = () => { stop(); failNow(new Error('cancelled')); };
  signal?.addEventListener('abort', cancel, { once: true });

  let said = '';
  const ended = (/** @type {import('node:child_process').ChildProcess} */ p) => {
    const done = new Promise((yes, no) => { p.on('error', no); p.on('close', (code) => (code === 0 ? yes(undefined) : no(new Error(said.trim().split('\n').pop() || 'ffmpeg ended before its time')))); });
    done.catch(failNow);
    return done;
  };
  /** @type {(() => void)[]} */
  let waiting = [];
  const changed = () => { const all = waiting; waiting = []; for (const f of all) f(); };
  const change = () => Promise.race([new Promise((done) => waiting.push(() => done(undefined))), failed]);

  /* when each frame is on, and their size, as the last filter tells them */
  /** @type {number[]} */
  const times = [];
  let w = 0, h = 0, shape = '', rest = '', num = 1, den = 90000;
  reader.stderr.on('data', (d) => {
    const lines = (rest + d).split('\n');
    rest = lines.pop() ?? '';
    for (const line of lines) {
      const clock = /Parsed_showinfo.*\bconfig in time_base:\s*(\d+)\/(\d+)/.exec(line);
      if (clock) { num = Number(clock[1]); den = Number(clock[2]); }
      const shown = /Parsed_showinfo.*\bpts:\s*(-?\d+)/.exec(line);
      if (shown) {
        const s = /\bs:(\d+)x(\d+)/.exec(line);
        if (s && !w) {
          w = Number(s[1]); h = Number(s[2]);
          const [, a, b] = /\bsar:(\d+)\/(\d+)/.exec(line) ?? [];
          if (Number(a) && Number(b) && a !== b) shape = `,setsar=${a}/${b}`;
        }
        times.push((Number(shown[1]) * num) / den);
      } else if (!/^\s*\[Parsed_|^\s*(Input|Output|Stream|Duration|Metadata|Press|frame=|\s)/.test(line) && said.length < 2000) said += `${line}\n`;
    }
    changed();
  });
  const read = ended(reader);

  try {
    while (!w) { await Promise.race([change(), read]); if (!w && reader.exitCode != null) throw new Error('no frames in the part'); }
    const cw = (w + 1) >> 1, ch = (h + 1) >> 1, size = (w * h * (planes === 4 ? 2 : 1) + 2 * cw * ch) * (deep ? 2 : 1);
    const room = Math.floor(HELD / size), crew = Math.max(1, Math.min(8, availableParallelism() - 2, room >> 1)), ahead = Math.max(EVEN_REACH + 5, Math.min(48, room));
    /* how many of the file's frames a smear takes in on each side of its own */
    const wide = blur ? Math.max(1, Math.min(12, (ahead - EVEN_REACH - 3) >> 1)) : 0;

    const lossless = pix === 'yuva420p' || w % 2 || h % 2;
    const codes = { color_primaries: colors.primaries, color_trc: colors.transfer, colorspace: rgb ? 1 : colors.matrix };
    const says = ['range=tv', ...Object.entries(codes).flatMap(([key, code]) => (code == null ? [] : [`${key}=${code}`]))].join(':');
    const writer = spawn('ffmpeg', ['-hide_banner', '-nostdin', '-loglevel', 'error', '-y', '-f', 'rawvideo', '-pix_fmt', pix, '-s', `${w}x${h}`, '-r', String(fps), '-i', 'pipe:0', '-vf', `setparams=${says}${shape}`,
      ...(lossless ? ['-c:v', 'ffv1', '-level', '3', '-g', '1', '-slices', '16'] : ['-c:v', 'libx264', '-preset', 'ultrafast', '-qp', '4', '-pix_fmt', pix]), '-f', 'matroska', out],
      { stdio: ['pipe', 'ignore', 'pipe'], windowsHide: true });
    running.push(writer);
    writer.stderr.on('data', (d) => { if (said.length < 2000) said += d; });
    writer.stdin.on('error', () => {});
    const written = ended(writer);

    /** @type {Worker[]} */
    const free = [];
    /** @type {{ job: object, done: (v: any) => void }[]} */
    const queue = [];
    /** @type {Map<Worker, (v: any) => void>} */
    const doing = new Map();
    const give = () => {
      while (free.length && queue.length) {
        const x = /** @type {Worker} */ (free.pop()), { job, done } = /** @type {(typeof queue)[number]} */ (queue.shift());
        doing.set(x, done);
        x.postMessage(job);
      }
    };
    for (let i = 0; i < crew; i++) {
      const x = new Worker(new URL('./treat-worker.mjs', import.meta.url), { workerData: { w, h, deep, planes } });
      x.on('message', (said) => { const done = doing.get(x); doing.delete(x); free.push(x); give(); done?.(said); });
      x.on('error', failNow);
      workers.push(x); free.push(x);
    }
    const ask = (/** @type {object} */ job) => Promise.race([new Promise((done) => { queue.push({ job, done }); give(); }), failed]);

    /** @type {Float32Array[]} */
    const bands = [];
    /** The file's frames held: each its bytes, when its light is even, and the motion from it to the next.
     * @type {Map<number, { data: SharedArrayBuffer, even: Promise<unknown>, flow?: Promise<any> }>} */
    const held = new Map();
    let got = 0, over = false;
    const arrived = async (/** @type {number} */ i) => { while ((got <= i || times.length <= i) && !(over && got <= i)) await change(); return i < got; };
    /* the frames as ffmpeg gives them, no further ahead than there is room for */
    const reading = (async () => {
      let data = new SharedArrayBuffer(size), into = Buffer.from(data), at = 0;
      for await (const chunk of reader.stdout) {
        for (let o = 0; o < chunk.length;) {
          const n = Math.min(size - at, chunk.length - o);
          chunk.copy(into, at, o, o + n); at += n; o += n;
          if (at < size) continue;
          const i = got++, whole = data;
          if (treat.deflicker) bands.push(bandsOf(whole, w, h, deep));
          const even = !treat.deflicker ? Promise.resolve() : (async () => { await arrived(i + EVEN_REACH); await ask({ do: 'even', data: whole, gains: evenGains(bands, i) }); })();
          even.catch(failNow);
          held.set(i, { data: whole, even });
          changed();
          data = new SharedArrayBuffer(size); into = Buffer.from(data); at = 0;
          while (held.size >= ahead) await change();
        }
      }
      await read;
      over = true;
      changed();
    })();
    reading.catch(failNow);

    /** The frames before what is being drawn, and as far before it as a smear reaches, are let go. */
    const letGo = () => { const before = (drawing[0]?.p.i ?? at) - wide - 1; for (const i of held.keys()) { if (i >= before) break; held.delete(i); } };
    const frame = (/** @type {number} */ i) => /** @type {NonNullable<ReturnType<typeof held.get>>} */ (held.get(i));
    /** The motion from frame `i` to the next and back; null at the end, and where the next is another picture. @param {number} i */
    const motion = async (i) => {
      if (i < 0 || !held.has(i) || !(await arrived(i + 1))) return null;
      const a = frame(i), b = frame(i + 1);
      a.flow ??= Promise.all([a.even, b.even]).then(() => ask({ do: 'flow', a: a.data, b: b.data }));
      return a.flow;
    };
    const stepOf = (/** @type {number} */ i) => (times[i + 1] ?? times[i] + usual) - times[i];

    /** One picture of the copy. @param {ReturnType<typeof picturesFrom>[number]} p */
    const draw = async (p) => {
      const here = frame(p.i);
      await here.even;
      if (!p.span) {
        if (!p.f) return here.data;
        const m = flows ? await motion(p.i) : null;
        /* another picture comes next: nothing is between them */
        if (flows && !m) return here.data;
        const next = frame(p.i + 1);
        await next.even;
        return ask({ do: 'tween', a: here.data, b: next.data, m, t: p.f });
      }
      /* smeared: along its own motion, and, where its shutter's time takes in more than its own frame, each of those along theirs */
      /** @type {{ a: SharedArrayBuffer, b: SharedArrayBuffer | null, t: number, next: any, before: any, reach: number }[]} */
      const parts = [];
      const part = async (/** @type {number} */ i, /** @type {number} */ f, /** @type {number} */ reach) => {
        await frame(i).even;
        const [next, before] = await Promise.all([motion(i), motion(i - 1)]);
        parts.push({ a: frame(i).data, b: f && next ? frame(i + 1).data : null, t: f, next, before, reach });
      };
      if (p.f || p.span <= stepOf(p.i)) await part(p.i, p.f, p.span / stepOf(p.i));
      else {
        await part(p.i, 0, 1);
        /* as far as the picture is the same one: past a cut there is another */
        for (let i = p.i - 1, n = 0; n < wide && held.has(i) && times[i] + stepOf(i) / 2 > p.t - p.span / 2 && await motion(i); i--, n++) await part(i, 0, 1);
        for (let i = p.i + 1, n = 0; n < wide && await arrived(i) && times[i] - stepOf(i - 1) / 2 < p.t + p.span / 2 && await motion(i - 1); i++, n++) await part(i, 0, 1);
      }
      return ask({ do: 'smear', parts });
    };

    /* several pictures drawn at once, written in order as they are ready */
    /** @type {number[]} */
    const when = [];
    /** @type {{ p: ReturnType<typeof picturesFrom>[number], data: Promise<any> }[]} */
    const drawing = [];
    let at = 0, planned = false;
    const writing = (async () => {
      while (!planned || drawing.length) {
        if (!drawing.length) { await change(); continue; }
        const picture = await Promise.race([drawing[0].data, failed]);
        if (!writer.stdin.write(Buffer.from(picture))) await Promise.race([new Promise((done) => writer.stdin.once('drain', done)), failed]);
        const { p } = /** @type {(typeof drawing)[number]} */ (drawing.shift());
        when.push(p.t);
        onFrame?.(p.i + 1);
        letGo();
        changed();
      }
    })();
    writing.catch(failNow);
    let last = -Infinity;
    for (; await arrived(at); at++) {
      const more = await arrived(at + 1);
      for (const p of picturesFrom({ i: at, at: times[at], next: more ? times[at + 1] : null, last, usual, from }, treat)) {
        last = p.t;
        const data = draw(p);
        data.catch(failNow);
        drawing.push({ p, data });
        changed();
        while (drawing.length > crew * 2) await change();
      }
      /* what nothing drawn from here on asks for is let go */
      letGo();
    }
    planned = true;
    changed();
    await Promise.race([writing, failed]);
    writer.stdin.end();
    await Promise.race([Promise.all([written, reading]), failed]);
    if (!when.length) throw new Error('no frames in the part');
    return { times: when, ticks: ticksOf(den) };
  } catch (error) {
    stop();
    throw signal?.aborted ? new Error('cancelled') : error;
  } finally {
    signal?.removeEventListener('abort', cancel);
    for (const x of workers) void x.terminate();
  }
}

/** The mean light of each band of a frame, 0–255, by every fourth pixel of every other row. @param {SharedArrayBuffer} data @param {number} w @param {number} h @param {boolean} deep */
function bandsOf(data, w, h, deep) {
  const y = deep ? new Uint16Array(data, 0, w * h) : new Uint8Array(data, 0, w * h), out = new Float32Array(BANDS), n = new Float32Array(BANDS);
  for (let r = 0; r < h; r += 2) {
    const b = Math.min(BANDS - 1, Math.floor((r * BANDS) / h));
    let sum = 0;
    for (let x = 0, at = r * w; x < w; x += 4) sum += y[at + x];
    out[b] += sum; n[b] += Math.ceil(w / 4);
  }
  for (let b = 0; b < BANDS; b++) out[b] = n[b] ? out[b] / n[b] / (deep ? 4 : 1) : out[Math.max(0, b - 1)];
  return out;
}
