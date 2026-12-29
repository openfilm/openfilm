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

/** A repeatable speech-like WAV with no recorded voice. Vary pitch and the first two vowel resonances
 * continuously so the repair tests can distinguish a delayed signal from an aligned one. */
export function dialogue(seconds) {
  let phase = 0, seed = 31;
  const tau = 2 * Math.PI;
  return mono(seconds, t => {
    seed = seed * 16807 % 2147483647;
    const noise = seed / 2147483647 - 0.5;
    const syllable = (4.3 * t + 0.09 * Math.sin(tau * 1.2 * t)) % 1;
    const envelope = Math.min(1, 15 * syllable, Math.max(0, 7 * (0.92 - syllable)));
    const pitch = 152 + 21 * Math.sin(5.2 * t) + 10 * Math.sin(21.1 * t);
    phase += tau * pitch / RATE;
    const first = 550 + 190 * Math.sin(13 * t);
    const second = 1510 + 460 * Math.sin(16 * t);
    let value = 0;
    for (let h = 1; h <= 22; h++) {
      const hz = h * pitch;
      const formants = Math.exp(-(((hz - first) / 150) ** 2)) + 0.48 * Math.exp(-(((hz - second) / 235) ** 2));
      value += (0.85 / h + formants) * Math.sin(phase * h);
    }
    return envelope * (0.145 * value + (syllable < 0.11 ? 0.08 : 0.012) * noise);
  });
}
