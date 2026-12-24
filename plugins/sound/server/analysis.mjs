// @ts-check
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { kill, soundIndex } from 'openfilm/kernel/media-tools';
import { RATE } from 'openfilm/kernel/sound-engine';

const BINS = 240;
/** Only single-file media demuxers. A renamed playlist must not open files or URLs of its own. */
export const FORMATS = 'mov,mp4,m4a,3gp,3g2,mj2,matroska,webm,avi,mp3,wav,aac,ogg,flac,aiff,caf,mpegts,mpeg,dv';

/** @typedef {{ rms: number[], peaks: number[], peak: number, step: number }} Levels */

/**
 * Decode the selected stream once. FFmpeg reports both measures for short blocks of the original
 * channels, so opposite-phase stereo doesn't cancel and a mono voice keeps its recorded level.
 * The host only sees the envelope, even on a long recording. Use smaller blocks for short clips.
 * @param {string} file @param {number} stream @param {number} from @param {number} to
 * @param {AbortSignal} signal @param {import('openfilm/plugin-server').PluginStudio['HttpError']} HttpError
 * @returns {Promise<Levels>}
 */
export async function measure(file, stream, from, to, signal, HttpError) {
  const samples = Math.max(1, Math.round((to - from) * RATE));
  const block = Math.max(1, Math.ceil(samples / 240_000), Math.min(Math.round(RATE * 0.025), Math.floor(samples / BINS)));
  const filter = [
    `aresample=${RATE}:async=1:first_pts=0`, 'aformat=sample_fmts=flt', `atrim=end_sample=${samples}`,
    `asetnsamples=n=${block}:p=0`, 'ametadata=mode=delete',
    'astats=metadata=1:reset=1:measure_overall=RMS_level+Peak_level:measure_perchannel=none',
    'ametadata=mode=print:file=-',
  ].join(',');
  const args = ['-hide_banner', '-nostdin', '-v', 'error', '-protocol_whitelist', 'file', '-format_whitelist', FORMATS,
    '-ss', from.toFixed(6), '-t', (samples / RATE).toFixed(6), '-i', file, '-map', `0:a:${soundIndex(stream)}`,
    '-af', filter, '-f', 'null', '-'];
  /** @type {Levels} */
  const levels = { rms: [], peaks: Array(BINS).fill(0), peak: -Infinity, step: block / RATE };
  const cancelled = () => new HttpError(499, 'Sound analysis cancelled.');
  if (signal.aborted) throw cancelled();
  const proc = spawn('ffmpeg', args, { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
  const stop = () => kill(proc);
  const timeout = AbortSignal.timeout(Math.min(300_000, 30_000 + Math.ceil((to - from) * 20)));
  signal.addEventListener('abort', stop, { once: true });
  timeout.addEventListener('abort', stop, { once: true });
  try {
    let error = '';
    proc.stderr.setEncoding('utf8').on('data', (chunk) => { if (error.length < 4096) error += chunk; });
    let i = 0;
    const lines = createInterface({ input: proc.stdout, crlfDelay: Infinity });
    lines.on('line', (line) => {
      const match = /^lavfi\.astats\.Overall\.(Peak|RMS)_level=(.*)$/.exec(line);
      if (!match) return;
      const db = Number.isFinite(Number(match[2])) ? Number(match[2]) : -Infinity;
      if (match[1] === 'RMS') { levels.rms.push(db); return; }
      levels.peak = Math.max(levels.peak, db);
      const bin = Math.floor(i++ * block * BINS / samples);
      const end = Math.min(BINS, Math.max(bin + 1, Math.floor(i * block * BINS / samples)));
      const peak = Math.min(1, 10 ** (db / 20));
      for (let b = bin; b < end; b++) levels.peaks[b] = Math.max(levels.peaks[b], peak);
    });
    const code = await new Promise((resolve, reject) => {
      proc.once('error', () => reject(new HttpError(503, 'FFmpeg could not start.')));
      proc.once('close', resolve);
    });
    if (signal.aborted) throw cancelled();
    if (timeout.aborted) throw new HttpError(504, 'Sound analysis timed out.');
    if (/matches no streams|does not contain any stream/i.test(error) || (code === 0 && !levels.rms.length)) {
      throw new HttpError(422, 'No audio in this stream or time range.', { code: 'no_audio' });
    }
    if (code !== 0 || !i) throw new HttpError(422, 'Cannot decode this audio stream.', { code: 'decode' });
    return levels;
  } finally {
    signal.removeEventListener('abort', stop);
    timeout.removeEventListener('abort', stop);
  }
}

/**
 * Times always refer to the source, never to the film or the beginning of the selection.
 * A recent transcript identifies speech. Without it the ranges describe audible activity only.
 * @param {Levels} levels @param {number} from @param {number} to
 * @param {{ start: number, end: number }[]} cues
 */
export function summarize({ rms, peaks, peak, step }, from, to, cues) {
  const speech = cues.filter((c) => c.end > from && c.start < to).sort((a, b) => a.start - b.start);
  const ordered = rms.slice().sort((a, b) => a - b);
  const floor = ordered[Math.floor(rms.length / 10)];
  // A loud sound outside the transcript (e.g. the show's theme) mustn't gate out the dialogue.
  let cursor = 0;
  const candidates = cues.length ? rms.filter((_, i) => {
    while (cursor < speech.length && speech[cursor].end <= from + i * step) cursor++;
    return cursor < speech.length && speech[cursor].start < from + (i + 1) * step;
  }).sort((a, b) => a - b) : ordered;
  // Estimate the upper level from the loudest sustained sound. A single click shouldn't set the gate.
  const rank = Math.min(Math.ceil(0.15 / step), Math.max(1, Math.ceil(candidates.length * 0.1)));
  const upper = candidates[candidates.length - rank] ?? -Infinity;
  const gate = Math.max(-65, upper - 20, Math.min(upper - 6, floor + 8));
  const noiseDb = Number.isFinite(floor) && floor < upper - 12 && rms.length * step >= 0.3 ? floor : null;
  /** @type {[number, number][]} */
  const ranges = [];
  let power = 0, duration = 0, cue = 0;
  let first = 0, last = -Infinity, energy = 0, heard = 0;
  // Discard isolated clicks from both the activity ranges and the gain measurement. A transcript
  // can identify very short words. Short gaps inside one phrase do not dilute its average level.
  const minimum = cues.length ? 0 : Math.min(0.08, (to - from) * 0.5);
  const finish = () => {
    if (heard > 0 && last - first >= minimum) {
      ranges.push([first, last]);
      power += energy;
      duration += heard;
    }
    energy = heard = 0;
  };
  for (let i = 0; i < rms.length; i++) {
    const start = from + i * step, end = Math.min(to, from + (i + 1) * step);
    if (start >= end || rms[i] < gate) continue;
    while (cue < speech.length && speech[cue].end <= start) cue++;
    const a = cues.length ? Math.max(start, speech[cue]?.start ?? Infinity) : start;
    const b = cues.length ? Math.min(end, speech[cue]?.end ?? -Infinity) : end;
    if (b <= a) continue;
    if (a - last > 0.12) { finish(); first = a; }
    energy += (b - a) * 10 ** (rms[i] / 10);
    heard += b - a;
    last = b;
  }
  finish();
  return {
    method: cues.length ? 'transcript' : 'energy',
    activeDb: duration > 0 ? 10 * Math.log10(power / duration) : null,
    peakDb: Number.isFinite(peak) ? peak : null,
    noiseDb, ranges,
    peaks: peaks.map((v) => Math.round(v * 100_000) / 100_000),
  };
}
