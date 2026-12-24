import type { CutAudioClip } from 'openfilm/workbench/cut';

export const profiles = {
  natural: { denoise: 80, wind: 0, room: 0, declip: 50 },
  indoor: { denoise: 84, wind: 0, room: 60, declip: 50 },
  outdoor: { denoise: 90, wind: 78, room: 0, declip: 50 },
};
export type RepairSettings = typeof profiles.natural;
export type Channel = 'originalSound' | 'cleanedSound' | 'residual';
export const channels: Channel[] = ['originalSound', 'cleanedSound', 'residual'];
export type Preview = { raw: string; wet: string; base?: string; channels: number; revision: string; duration: number };
export const rate = 48000;
export const passage = 10;

export function sourceWindow(clip: CutAudioClip, timeMs: number) {
  const length = (clip.endMs - clip.startMs) * clip.speed / 1000;
  const start = clip.inMs / 1000, end = start + length;
  const offset = clip.startMs <= timeMs && timeMs < clip.endMs
    ? (clip.reverse ? clip.endMs - timeMs : timeMs - clip.startMs) * clip.speed / 1000 : 0;
  const from = Math.max(start, Math.min(start + offset, end - passage));
  return { from, to: Math.min(end, from + passage) };
}

export function gains(mode: Channel, denoise: number) {
  const wet = denoise / 100;
  if (mode === 'originalSound') return [1, 0, 0];
  if (mode === 'residual') return [1, wet - 1, -wet];
  return [0, 1 - wet, wet];
}

const pcm = (s: string) => {
  const data = atob(s);
  const out = new Uint8Array(data.length);
  for (let i = 0; i < data.length; i++) out[i] = data.charCodeAt(i);
  return new Float32Array(out.buffer);
};

/** Three phase-aligned recordings. Only the base recording and the neural output
 * participate in the strength control. The third monitor plays their difference from the input. */
export function unpack(p: Preview) {
  const raw = pcm(p.raw), base = p.base ? pcm(p.base) : raw, wet = pcm(p.wet);
  const bars = 140;
  const peaks = Array.from({ length: bars }, () => [0, 0, 0, 0, 0, 0]);
  // Per-bar energies and cross products make the RMS display accurate for every blend without
  // rescanning 480k samples every time a slider moves.
  for (let i = 0; i < raw.length; i++) {
    const row = peaks[Math.floor(i / raw.length * bars)];
    const a = raw[i], b = base[i], d = wet[i] - b;
    row[0] += a * a;
    row[1] += b * b;
    row[2] += d * d;
    row[3] += 2 * b * d;
    row[4] += (a - b) ** 2;
    row[5] += 2 * (b - a) * d;
  }
  return { raw, base, wet, peaks, channels: p.channels, duration: raw.length / rate / p.channels, revision: p.revision };
}
export type Sample = ReturnType<typeof unpack>;

export function levels(sample: Sample, denoise: number) {
  const w = denoise / 100;
  const height = (a: number) => Math.tanh(Math.pow(Math.max(0, a) * sample.peaks.length / sample.raw.length, .29) * 2.3);
  return sample.peaks.map(([a, b, d, bd, diff, cross]) =>
    [height(a), height(b + w * bd + w * w * d), height(diff + w * cross + w * w * d)]);
}
