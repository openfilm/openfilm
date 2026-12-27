/** How loud a sound is along its length, read once from its file: drawn under a voice while it is listened to. */
export const BARS = 56;
export interface Wave { bars: readonly number[]; seconds: number }
const read = new Map<string, Promise<Wave | null>>();

/** The loudest of each of `count` equal parts, against the loudest of all, from 0 to 1. */
export function barsOf(samples: Float32Array, count: number): number[] {
  const each = samples.length / count, tops = Array.from({ length: count }, (_, at) => {
    let top = 0;
    for (let i = Math.floor(at * each); i < Math.floor((at + 1) * each); i += 4) top = Math.max(top, Math.abs(samples[i]!));
    return top;
  });
  const most = Math.max(...tops, 1e-6);
  return tops.map((top) => top / most);
}

export function waveOf(src: string): Promise<Wave | null> {
  const known = read.get(src);
  if (known) return known;
  const going = fetch(src).then(async (response) => {
    if (!response.ok) return null;
    const sound = await new OfflineAudioContext(1, 1, 22050).decodeAudioData(await response.arrayBuffer());
    return { bars: barsOf(sound.getChannelData(0), BARS), seconds: sound.duration };
  }).catch(() => null);
  read.set(src, going);
  /* not there yet: asked again the next time */
  void going.then((wave) => { if (!wave) read.delete(src); });
  return going;
}
