import type { CutAudioClip } from 'openfilm/workbench/cut';

export const profiles = {
  natural: { denoise: 80, wind: 0, room: 0, declip: 50 },
  indoor: { denoise: 84, wind: 0, room: 60, declip: 50 },
  outdoor: { denoise: 90, wind: 78, room: 0, declip: 50 },
};
export type Scene = keyof typeof profiles;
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

/** Three phase-aligned recordings: as it was, cleaned by all but the network, and by it. How strong the network's is, is
 * mixed from the last two; what was taken out is their difference from the first. */
export function unpack(p: Preview) {
  const raw = pcm(p.raw), base = p.base ? pcm(p.base) : raw, wet = pcm(p.wet);
  return { raw, base, wet, channels: p.channels, duration: raw.length / rate / p.channels, revision: p.revision };
}
export type Sample = ReturnType<typeof unpack>;
