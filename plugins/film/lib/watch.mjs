// openfilm film look --full: a rendered film watched frame by frame, for what a look at a dozen frames misses. White
// flashes, frames unlike those on both sides, stretches where the picture stands still, and near-black frames, each
// with its time. One decode by ffmpeg at the film's rate, the picture at two small sizes, gray, in one stream.
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';

/** The thresholds, in 8-bit luma (0–255): the mean over the picture, or the mean change of its pixels. */
export const WATCH = {
  /* 10 fps: brightness up by more than flashUp from one frame to the next, and down by more than flashBack within 0.4 s */
  flashUp: 18, flashBack: 12, flashWithin: 4,
  /* 10 fps: a frame that changed by more than jump from both its neighbours, which are closer to each other than
     jumpNeighbours (or than back × the jump: moving footage never agrees exactly) */
  jump: 14, jumpNeighbours: 5,
  /* the film's own rate: one or two frames that changed by more than flicker, after which the picture is back to
     within back × that change */
  flicker: 8, back: 0.35,
  /* 10 fps: a mean change below still from frame to frame, and below drift from the first frame of the stretch (a slow
     push-in changes little per frame), for stillFor seconds or more */
  still: 0.35, drift: 0.5, stillFor: 6,
  /* darkShare of the pixels below dark (a black card with white words is not black); a stretch shorter than fade at
     the start or the end is a fade */
  dark: 24, darkShare: 0.995, fade: 0.5,
};
const LOW = { w: 96, h: 54, fps: 10 };
const FULL = { w: 64, h: 36 };

/** @typedef {{ dir: string, frames: number[], thumbnail: string, wave?: string, meter?: (log: string) => void, onLevel?: (line: string) => void }} Preview */
/** @typedef {{ kind: 'flash' | 'jump' | 'still' | 'dark', from: number, to: number, detail: string }} Finding */

/**
 * What is wrong in a rendered film, by time: `file` from `from` for `length` seconds (all of it without), at its frame
 * rate `fps`. Findings are sorted by time, `from` and `to` in seconds of the file. `alpha`: a transparent film, read
 * with `decode` (look's libvpx), watched over gray and not judged for black.
 * `onFrames` counts the pictures checked and, separately, the frames decoded before fps conversion.
 * @param {string} file @param {{ fps: number, from?: number, length?: number, decode?: string[], alpha?: boolean, preview?: Preview, signal?: AbortSignal, onFrames?: (checked: number, decoded?: number) => void }} opts
 * @returns {Promise<Finding[]>}
 */
export async function watch(file, { fps, from = 0, length, decode = [], alpha = false, preview, signal, onFrames }) {
  const low = lowRate(alpha);
  const full = fullRate();
  const span = [...(from > 0 ? ['-ss', String(from)] : []), ...(length != null ? ['-t', String(length)] : [])];
  /* a transparent film is watched over gray, as it is drawn */
  const pic = alpha
    ? `color=c=0x808080:s=${LOW.w}x${LOW.h}:r=${fps}[bg];[src]fps=${fps},format=rgba,scale=${LOW.w}:${LOW.h}[fg];[bg][fg]overlay=shortest=1,split=2[a][b]`
    : `[src]fps=${fps},scale=${LOW.w * 2}:${LOW.h * 2},split=2[a][b]`;
  /* each frame: the 10 fps size on top, the full-rate size under it */
  const small = Buffer.alloc(FULL.w * FULL.h);
  let n = 0, k = 0;
  // -progress counts the first output. Split before fps, so dropped or duplicated samples never
  // change the decoded count. The null output shares the decoder and writes no bytes to stdout.
  const graph = [`[0:V:0]${preview ? 'split=3[raw][src][shots]' : 'split[raw][src]'}`, pic,
    `[a]scale=${LOW.w}:${LOW.h},format=gray[A];[b]scale=${FULL.w}:${FULL.h},format=gray,pad=${LOW.w}:${FULL.h}[B];[A][B]vstack[check]`];
  const outputs = ['-map', '[raw]', '-fps_mode', 'passthrough', '-f', 'null', '-', '-map', '[check]', '-f', 'rawvideo', 'pipe:1'];
  if (preview) {
    // Full-colour original pictures before the fps, gray and alpha-compositing filters.
    graph.push(`[shots]select='${preview.frames.map(n => `eq(n,${n})`).join('+')}',${preview.thumbnail}[thumbs]`);
    outputs.push('-map', '[thumbs]', '-fps_mode', 'passthrough', '-threads', '1', '-start_number', '0', '%d.png');
    if (preview.wave) {
      // Measure the delivered channels, before downmix and padding for the waveform.
      graph.push(`[0:a:0]asplit[w][m];[w]${preview.wave}[wave];[m]silencedetect=n=-50dB:d=2,ebur128=peak=true[meter]`);
      outputs.push('-map', '[meter]', '-f', 'null', '-', '-map', '[wave]', '-frames:v', '1', '-update', '1', 'wave.png');
    }
  }
  const { decoded, log } = await frames(['-hide_banner', '-v', preview?.wave ? 'info' : 'error', '-nostdin', '-nostats', '-progress', 'pipe:2',
    ...span, ...decode, '-i', file, '-filter_complex', graph.join(';'), ...outputs], LOW.w * (LOW.h + FULL.h), (f) => {
    /* 10 fps: the frame nearest each tenth of a second */
    for (; Math.round((k * fps) / LOW.fps) === n; k += 1) low.take(f.subarray(0, LOW.w * LOW.h));
    for (let y = 0; y < FULL.h; y += 1) f.copy(small, y * FULL.w, (LOW.h + y) * LOW.w, (LOW.h + y) * LOW.w + FULL.w);
    full.take(small);
    n += 1;
  }, preview?.dir, signal, preview?.onLevel);
  if (!n) throw new Error('No video frames could be checked in this interval.');
  onFrames?.(n, decoded);
  preview?.meter?.(log);
  const at = (/** @type {number} */ t) => Math.round((from + t) * 100) / 100;
  /* one fault seen at both rates (or in two runs that touch) is said once; a frame called a flash is not a jump too */
  const found = [...low.found(), ...full.found(fps)].sort((a, b) => a.from - b.from);
  const flashes = found.filter((f) => f.kind === 'flash');
  /** @type {Finding[]} */
  const out = [];
  for (const f of found) {
    if (f.kind === 'jump' && flashes.some((w) => f.from <= w.to + 0.1 && w.from <= f.to + 0.1)) continue;
    const same = out.findLast((o) => o.kind === f.kind);
    if (same && f.from <= same.to + 0.1) same.to = Math.max(same.to, f.to);
    else out.push({ ...f });
  }
  return out.map((f) => ({ ...f, from: at(f.from), to: at(f.to) }));
}

/** ffmpeg's stdout read in frames of `size`. @param {string[]} argv @param {number} size @param {(frame: Buffer) => void} take @param {string} [cwd] @param {AbortSignal} [signal] @param {(line: string) => void} [onLevel] */
function frames(argv, size, take, cwd, signal, onLevel) {
  return new Promise((done, fail) => {
    const p = spawn('ffmpeg', argv, { cwd, signal, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
    let err = '';
    // Standard error works on Windows too. Keep only the tail, including the last progress report.
    createInterface({ input: p.stderr, crlfDelay: Infinity }).on('line', line => {
      if (onLevel && (line.includes('FTPK:') || line.includes('silence_'))) onLevel(line);
      else err = (err + line + '\n').slice(-8192);
    });
    let rest = Buffer.alloc(0);
    p.stdout.on('data', (/** @type {Buffer} */ d) => {
      const buf = rest.length ? Buffer.concat([rest, d]) : d;
      let at = 0;
      for (; buf.length - at >= size; at += size) take(buf.subarray(at, at + size));
      rest = Buffer.from(buf.subarray(at));
    });
    p.on('error', fail);
    p.on('close', (code) => {
      const lines = err.trim().split(/\r?\n/);
      if (code !== 0) return fail(new Error(`ffmpeg could not read the film: ${lines.findLast((l) => l && !/^\w+=/.test(l)) ?? `exit ${code}`}`));
      const final = lines.slice(lines.lastIndexOf('progress=continue') + 1);
      const frame = final.find((l) => /^frame=\d+$/.test(l));
      done({ decoded: frame && final.includes('progress=end') ? Number(frame.slice(6)) : undefined, log: err });
    });
  });
}

/** Mean brightness of a frame. @param {Buffer} f */
function mean(f) {
  let sum = 0;
  for (let i = 0; i < f.length; i += 1) sum += f[i];
  return sum / f.length;
}

/** Mean of |a - b| over two frames. @param {Buffer} a @param {Buffer} b */
function change(a, b) {
  let d = 0;
  for (let i = 0; i < a.length; i += 1) d += Math.abs(a[i] - b[i]);
  return d / a.length;
}

/** Runs of frame numbers (one apart at most `join`) as [from, to) seconds at `rate`. @param {number[]} list @param {number} rate */
function stretches(list, rate, join = 1) {
  /** @type {[number, number][]} */
  const out = [];
  for (const i of list) {
    const last = out.at(-1);
    if (last && i - last[1] <= join) last[1] = i; else out.push([i, i]);
  }
  return out.map(([a, b]) => [a / rate, (b + 1) / rate]);
}

/** The 10 fps picture: flashes, jumps, stillness, darkness (not of a transparent film, meant to be over something). @param {boolean} alpha */
function lowRate(alpha) {
  /** @type {number[]} */ const lum = [];
  /** @type {number[]} */ const diff = [];
  /** @type {number[]} */ const jumps = [];
  /** @type {number[]} */ const whites = [];
  /** @type {number[]} */ const dark = [];
  /** @type {[number, number][]} */ const stills = [];
  /** @type {Buffer | null} */ let prev = null;
  /** @type {Buffer | null} */ let prev2 = null;
  /** @type {Buffer | null} */ let first = null;
  /** @type {number | null} */ let run = null;
  const end = (/** @type {number} */ i) => {
    if (run != null && (i - run) / LOW.fps >= WATCH.stillFor) stills.push([run, i]);
    run = null; first = null;
  };
  return {
    take(/** @type {Buffer} */ f) {
      const n = lum.length;
      lum.push(mean(f));
      diff.push(prev ? change(f, prev) : 0);
      let black = 0;
      for (let i = 0; i < f.length; i += 1) if (f[i] < WATCH.dark) black += 1;
      if (!alpha && black >= WATCH.darkShare * f.length) dark.push(n);
      /* frame n-1 is unlike both its neighbours, which agree with each other: brighter than both, a white flash */
      if (prev2 && diff[n - 1] > WATCH.jump && diff[n] > WATCH.jump
        && change(f, prev2) < Math.max(WATCH.jumpNeighbours, WATCH.back * Math.min(diff[n - 1], diff[n]))) {
        (lum[n - 1] - Math.max(lum[n - 2], lum[n]) > WATCH.flashUp ? whites : jumps).push(n - 1);
      }
      if (prev && diff[n] < WATCH.still && change(f, first ?? prev) < WATCH.drift) {
        if (run == null) { run = n - 1; first = prev; }
      } else end(n);
      prev2 = prev;
      prev = Buffer.from(f);
    },
    /** @returns {Finding[]} */
    found() {
      end(lum.length);
      /** @type {Finding[]} */
      const out = [];
      const flashes = [];
      /* up from the frame before (the first frame: well above what follows), and back down within flashWithin */
      for (let i = 0; i + 1 < lum.length; i += 1) {
        const back = lum[i] - lum[Math.min(i + WATCH.flashWithin, lum.length - 1)];
        if (i === 0 ? back > WATCH.flashUp : lum[i] - lum[i - 1] > WATCH.flashUp && back > WATCH.flashBack) flashes.push(i);
      }
      for (const [from, to] of stretches(flashes, LOW.fps, 2)) out.push({ kind: 'flash', from, to, detail: `the picture turns bright and back within ${WATCH.flashWithin / LOW.fps}s` });
      for (const [from, to] of stretches(whites, LOW.fps)) out.push({ kind: 'flash', from, to, detail: 'a frame much brighter than the frames on both sides of it' });
      for (const [from, to] of stretches(jumps, LOW.fps)) out.push({ kind: 'jump', from, to, detail: 'a frame unlike the frames on both sides of it' });
      for (const [a, b] of stills) out.push({ kind: 'still', from: a / LOW.fps, to: b / LOW.fps, detail: `the picture hardly changes for ${((b - a) / LOW.fps).toFixed(1)}s` });
      const last = lum.length / LOW.fps;
      for (const [from, to] of stretches(dark, LOW.fps)) {
        if (to - from < WATCH.fade && (from === 0 || to >= last)) continue;
        out.push({ kind: 'dark', from, to, detail: 'near black' });
      }
      return out;
    },
  };
}

/** The picture at the film's own rate: one or two frames that come and go, which 10 fps can step over. */
function fullRate() {
  /** @type {Buffer[]} */ const recent = [];
  /** @type {Set<number>} */ const flicks = new Set();
  /** @type {Set<number>} */ const whites = new Set();
  let n = 0;
  return {
    take(/** @type {Buffer} */ f) {
      recent.push(Buffer.from(f));
      if (recent.length > 4) recent.shift();
      const j = n++;
      for (const gap of [1, 2]) {
        if (j - gap < 1) continue;
        const before = recent[recent.length - 2 - gap], inside = recent[recent.length - 1 - gap], after = recent[recent.length - 1];
        const away = change(inside, before);
        if (!(away > WATCH.flicker && change(after, before) < WATCH.back * away)) continue;
        /* brighter than the frames on both sides: a white flash */
        const lit = recent.slice(recent.length - 1 - gap, recent.length - 1).map(mean);
        (Math.min(...lit) - Math.max(mean(before), mean(after)) > WATCH.flashUp ? whites : flicks).add(j - gap);
      }
    },
    /** @param {number} fps @returns {Finding[]} */
    found(fps) {
      const runs = (/** @type {Set<number>} */ set) => stretches([...set].sort((a, b) => a - b), fps, 2);
      return [
        ...runs(whites).map(([from, to]) => ({ kind: /** @type {const} */ ('flash'), from, to, detail: 'one or two white frames that come and go' })),
        ...runs(flicks).map(([from, to]) => ({ kind: /** @type {const} */ ('jump'), from, to, detail: 'one or two frames that come and go' })),
      ];
    },
  };
}
