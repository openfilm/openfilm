/** At close zoom each overview peak would span several pixels. Request only the visible source chunks. */
export function waveDetailRange(startMs: number, spanMs: number, pixels: number, durationMs: number, chunkMs: number) {
  const endMs = Math.min(startMs + spanMs, durationMs);
  if (!(chunkMs > 0 && spanMs > 0 && pixels * 1000 > spanMs * 80 && endMs > Math.max(0, startMs))) return null;
  const first = Math.max(0, Math.floor(startMs / chunkMs));
  const last = Math.ceil(endMs / chunkMs) - 1;
  return { first, last };
}

/** Keep each chunk on its own clock, even if a decoder ends early. */
export function joinWaveDetail(parts: readonly { peaks: number[]; durationMs: number; peakMs?: number }[], chunkMs: number) {
  const last = parts[parts.length - 1]!;
  if (parts.length === 1) return last;
  const peakMs = last.peakMs ?? 1;
  const stride = chunkMs / peakMs;
  const peaks = Array<number>((parts.length - 1) * stride + last.peaks.length).fill(0);
  parts.forEach((part, i) => {
    const count = Math.min(stride, part.peaks.length);
    for (let j = 0; j < count; j++) peaks[i * stride + j] = part.peaks[j]!;
  });
  return { peaks, peakMs, durationMs: (parts.length - 1) * chunkMs + last.durationMs };
}
