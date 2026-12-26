// @ts-check
/**
 * The stretches in which someone speaks, out of how much of a voice there is in each short frame of a recording
 * (0 … 1): where it is sure to begin, on through breaths and the gaps between words, until it has been away for a while.
 */
const SURE = 0.6;
const STILL = 0.35;
/** Away for this long (s), it has stopped. */
const PAUSE = 0.3;
/** Shorter than this (s) it is no speech: a knock, a note, a bit of noise. */
export const SPEECH_LEAST = 0.25;

/**
 * @param {readonly number[]} voice how much of a voice there is, frame by frame
 * @param {{ frame: number, from?: number, lead?: number }} how `frame`: seconds each is long; `from`: the second the
 *   first one told of is at, after `lead` seconds that are only listened to
 * @returns {[number, number][]}
 */
export function speechSpans(voice, { frame, from = 0, lead = 0 }) {
  /** @type {[number, number][]} */
  const spans = [];
  let start = -1, last = -1;
  const start0 = from - lead;
  const close = () => {
    const a = Math.max(from, start0 + start * frame), b = start0 + (last + 1) * frame;
    if (b > a) spans.push([Math.round(a * 1000) / 1000, Math.round(b * 1000) / 1000]);
    start = -1;
  };
  voice.forEach((v, i) => {
    if (v >= SURE || (start >= 0 && v >= STILL)) { if (start < 0) start = i; last = i; }
    else if (start >= 0 && (i - last) * frame > PAUSE) close();
  });
  if (start >= 0) close();
  return spans;
}

/** Stretches as one list in order, those that meet (a recording is gone through in parts) made one, and what is too short to be speech left out. @param {readonly (readonly [number, number])[]} spans @returns {[number, number][]} */
export function joinSpeech(spans) {
  /** @type {[number, number][]} */
  const out = [];
  for (const [a, b] of [...spans].sort((x, y) => x[0] - y[0])) {
    const prev = out.at(-1);
    if (prev && a - prev[1] <= PAUSE) prev[1] = Math.max(prev[1], b);
    else out.push([a, b]);
  }
  return out.filter(([a, b]) => b - a >= SPEECH_LEAST);
}
