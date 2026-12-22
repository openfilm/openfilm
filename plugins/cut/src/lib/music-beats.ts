import { MARKERS_MAX, type Marker } from './markers.ts';

/** Find repeated attacks in the cached waveform. Work in source time so trims, speed and reverse use
 * the same coordinates as other clip markers. No extra decoding or remote service is needed. */
export function musicBeats(peaks: readonly number[], peakMs: number, fromMs: number, toMs: number): number[] {
  if (!(peakMs > 0 && peakMs <= 50) || !(toMs > fromMs)) return [];
  const first = Math.max(0, Math.ceil(fromMs / peakMs));
  const end = Math.min(peaks.length, Math.ceil(toMs / peakMs));
  // Reduce fine envelopes to ~25 ms. Measure rises relative to the recent floor and local level.
  const step = Math.max(1, Math.round(25 / peakMs));
  const hits: { ms: number; strength: number }[] = [];
  let floor = peaks[first - 1] ?? 0;
  let level = floor;
  for (let i = first; i < end; i += step) {
    let value = 0;
    for (let j = i; j < Math.min(end, i + step); j++) value = Math.max(value, peaks[j]!);
    level = Math.max(value, level * 0.975);
    const strength = (value - floor) / Math.max(level, 0.01);
    floor += (value - floor) * (value > floor ? 0.65 : 0.35);
    if (strength < 0.12) continue;
    const ms = Math.round(i * peakMs);
    const last = hits.at(-1);
    if (last && ms - last.ms < 155) {
      if (strength > last.strength) hits[hits.length - 1] = { ms, strength };
    } else hits.push({ ms, strength });
  }

  // A pulse needs at least three evenly spaced attacks. Local intervals allow tempo changes. Only
  // mark real attacks, never extrapolate a grid across silence or a rest.
  const support = new Float32Array(hits.length);
  for (let i = 0; i < hits.length; i++) {
    const center = hits[i]!;
    for (let j = i - 1; j >= 0; j--) {
      const period = center.ms - hits[j]!.ms;
      if (period > 1000) break;
      if (period < 300) continue;
      const tolerance = Math.max(38, period * 0.08);
      for (let k = i + 1; k < hits.length; k++) {
        const drift = hits[k]!.ms - center.ms - period;
        if (drift > tolerance) break;
        if (drift < -tolerance) continue;
        const score = (hits[j]!.strength + center.strength + hits[k]!.strength) * (1 - Math.abs(drift) / (2 * tolerance));
        for (const n of [j, i, k]) support[n] = Math.max(support[n]!, score * hits[n]!.strength);
      }
    }
  }
  const chosen: number[] = [];
  for (let i = 0; i < hits.length; i++) {
    if (!support[i]) continue;
    const prev = chosen.at(-1);
    if (prev != null && hits[i]!.ms - hits[prev]!.ms < 290) {
      if (support[i]! > support[prev]!) chosen[chosen.length - 1] = i;
    } else chosen.push(i);
  }
  return chosen.map(i => hits[i]!.ms);
}

export function isBeat(m: Marker, clip: string): boolean {
  return m.clip === clip && m.id.startsWith('auto-beat-');
}

/** Do not overwrite a hand-placed marker or evict any marker when the project is full. */
export function withBeats(list: Marker[], clip: string, times: readonly number[]): Marker[] | null {
  const occupied = new Set(list.filter(m => m.clip === clip).map(m => Math.round(m.t * 1000)));
  const ids = new Set(list.map(m => m.id));
  const out = [...list];
  let serial = 0;
  for (const ms of times) {
    if (occupied.has(ms)) continue;
    if (out.length >= MARKERS_MAX) return null;
    let id;
    do { id = 'auto-beat-' + ++serial; } while (ids.has(id));
    ids.add(id);
    occupied.add(ms);
    out.push({ id, clip, t: ms / 1000, color: 'yellow' });
  }
  return out;
}
