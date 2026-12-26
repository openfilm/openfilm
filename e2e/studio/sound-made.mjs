/** Sounds made for tests: a WAV of any wave, and one that a finder of speech takes for speech. */
const RATE = 48_000;

/** A mono 16-bit WAV of `at(second)`, −1 to 1. @param {number} seconds @param {(t: number) => number} at */
export function mono(seconds, at) {
  const n = Math.round(seconds * RATE), data = Buffer.alloc(44 + n * 2);
  data.write('RIFF', 0); data.writeUInt32LE(36 + n * 2, 4); data.write('WAVEfmt ', 8); data.writeUInt32LE(16, 16);
  data.writeUInt16LE(1, 20); data.writeUInt16LE(1, 22); data.writeUInt32LE(RATE, 24); data.writeUInt32LE(RATE * 2, 28);
  data.writeUInt16LE(2, 32); data.writeUInt16LE(16, 34); data.write('data', 36); data.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i++) data.writeInt16LE(Math.round(Math.max(-1, Math.min(1, at(i / RATE))) * 32767), 44 + i * 2);
  return data;
}

const HARMONICS = [[140, 1], [280, 0.7], [420, 0.6], [560, 0.8], [700, 0.7], [980, 0.4], [1120, 0.3], [2240, 0.2]];
/** A low note with a vowel's harmonics at the pace of syllables, from 1 to 3 s and from 5 to 7. @param {number} t */
export const says = (t) => ((t > 1 && t < 3) || (t > 5 && t < 7)
  ? 0.175 * (0.55 + 0.45 * Math.sin(2 * Math.PI * 4 * t)) * HARMONICS.reduce((sum, [hz, a]) => sum + a * Math.sin(2 * Math.PI * hz * t), 0) : 0);
