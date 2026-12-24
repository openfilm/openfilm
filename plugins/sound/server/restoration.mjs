// @ts-check
/**
 * Local dialogue repair at 48 kHz. One instance per recording. No latency or buffered output:
 * the caller can write the returned block immediately. Keep the samples floating point through
 * the mix, since recovering a clipped peak can restore a level above the original digital ceiling.
 */
const RATE = 48_000;
const amount = (/** @type {number} */ value) => Number.isFinite(value) ? Math.min(1, Math.max(0, value)) : 0;
const follow = (/** @type {number} */ seconds) => 1 - Math.exp(-1 / (RATE * seconds));
const knee = (/** @type {number} */ x) => x <= 0 ? 0 : x >= 1 ? 1 : x * x * (3 - 2 * x);

/**
 * Fill a flat peak from its two intact shoulders with a cubic Hermite interpolant. Require
 * matching samples and a rise/fall consistent with both sides of the cut. A square wave, a
 * sustained overload or a peak split across blocks is safer left alone than guessed at.
 * @param {Float32Array} x @param {number} wet
 */
function recoverPeaks(x, wet) {
  for (let i = 3; i + 3 < x.length; i++) {
    const level = Math.abs(x[i]);
    if (level < 0.12 || Math.abs(x[i] - x[i - 1]) <= 1e-6) continue;
    let end = i + 1;
    while (end < x.length && Math.abs(x[end] - x[i]) <= 1e-6) end++;
    if (end + 2 >= x.length) break;
    const count = end - i;
    const start = i;
    i = end - 1;
    // Below the digital rails, demand a longer flat top. This also finds takes turned down later.
    if (count < (level >= 0.9999 ? 2 : 3) || count > RATE * 0.005) continue;
    const sign = Math.sign(x[start]);
    const a = sign * x[start - 1], b = sign * x[end];
    if (a >= level || b >= level || a <= 0 || b <= 0) continue;
    // One-sided second-order derivatives at the last good samples, facing into the missing part.
    const up = 1.5 * a + sign * (0.5 * x[start - 3] - 2 * x[start - 2]);
    const down = 1.5 * b + sign * (0.5 * x[end + 2] - 2 * x[end + 1]);
    if (up <= 0 || down <= 0 || up > down * 8 || down > up * 8
      || level - a > up * 1.25 || level - b > down * 1.25) continue;
    const width = count + 1;
    // Scale the entire arc if extrapolating the measured slopes would add an implausible peak.
    const estimate = width * Math.max(up, down) / 4;
    const scale = wet * Math.min(1, Math.min(0.6 * level, 0.5) / estimate);
    for (let j = 1; j < width; j++) {
      const t = j / width, u = 1 - t;
      const curve = a + (b - a) * t * t * (3 - 2 * t) + width * t * u * (u * up + t * down);
      if (curve > level) x[start + j - 1] += sign * scale * (curve - level);
    }
  }
}

/** Second-order low-pass section, independent channel memory.
 * @param {number} hz @param {number} q
 */
function lowPass(hz, q) {
  const k = Math.tan(Math.PI * hz / RATE);
  const norm = 1 / (1 + k / q + k * k);
  const b0 = k * k * norm, b1 = 2 * b0;
  const a1 = 2 * (k * k - 1) * norm, a2 = (1 - k / q + k * k) * norm;
  let z1 = 0, z2 = 0;
  return (/** @type {number} */ x) => {
    const y = b0 * x + z1;
    z1 = b1 * x - a1 * y + z2;
    z2 = b0 * x - a2 * y;
    return y;
  };
}

/** State-variable high-pass with a moving cutoff. Keep the two integrators continuous as it
 * moves. Blending a fixed high-pass against dry sound instead would cancel the very low notes
 * at intermediate amounts (the filtered signal is nearly opposite in phase there). */
function highPass() {
  let s1 = 0, s2 = 0;
  return (/** @type {number} */ x, /** @type {number} */ g, /** @type {number} */ norm) => {
    const high = (x - (Math.SQRT2 + g) * s1 - s2) * norm;
    const band = g * high + s1;
    s1 += 2 * g * high;
    s2 += 2 * g * band;
    return high;
  };
}

/**
 * Detect rumble below the usual voice fundamentals with a fourth-order Butterworth filter.
 * Raise the high-pass cutoff only when that band accounts for a significant share of
 * the recording. Link decisions across the pair, including out-of-phase wind on two mics.
 * @param {number} wet
 */
function windFilter(wet) {
  const lowL = lowPass(65, 0.541196), lowR = lowPass(65, 0.541196);
  const subL = lowPass(65, 1.306563), subR = lowPass(65, 1.306563);
  const highL = highPass(), highR = highPass();
  const window = follow(0.025), attack = follow(0.018), release = follow(0.15);
  let low = 0, total = 0, mix = 0;
  return (/** @type {Float32Array} */ left, /** @type {Float32Array} */ right) => {
    for (let i = 0; i < left.length; i++) {
      const l = left[i], r = right[i];
      const x = subL(lowL(l)), y = subR(lowR(r));
      low += window * (x * x + y * y - low);
      total += window * (l * l + r * r - total);
      const target = wet * knee((low / (total + 1e-5) - 0.06) / 0.24);
      mix += (target - mix) * (target > mix ? attack : release);
      // Below 10 Hz keep the filter running but return to the original signal.
      const g = Math.PI * Math.max(10, 105 * mix) / RATE;
      const norm = 1 / (1 + Math.SQRT2 * g + g * g);
      const blend = knee(mix * 10.5);
      left[i] = l + blend * (highL(l, g, norm) - l);
      right[i] = r + blend * (highR(r, g, norm) - r);
    }
  };
}

/**
 * Reduce late reflections in five overlapping bands. In each, compare the current energy
 * with a slowly decaying memory of the direct sound. A new onset clears the old tail, so a
 * quieter word after a loud one comes through. The subtraction is bounded and stereo-linked.
 * @param {number} wet
 */
function roomFilter(wet) {
  const bands = [240, 650, 1750, 4800, Infinity].map((hz) => ({
    coefficient: 1 - Math.exp(-2 * Math.PI * hz / RATE),
    l: 0, r: 0, fast: 0, body: 0, memory: 0, cut: 0,
  }));
  const fast = follow(0.004), body = follow(0.022), decay = follow(0.15);
  const reduce = follow(0.014), recover = follow(0.001);
  return (/** @type {Float32Array} */ left, /** @type {Float32Array} */ right) => {
    for (let i = 0; i < left.length; i++) {
      const l = left[i], r = right[i];
      let loL = 0, loR = 0, outL = l, outR = r;
      // Differences of adjacent low-passes sum back to the input, including the top band.
      for (const band of bands) {
        band.l += band.coefficient * (l - band.l);
        band.r += band.coefficient * (r - band.r);
        const x = band.l - loL, y = band.r - loR;
        loL = band.l;
        loR = band.r;
        band.fast += fast * (x * x + y * y - band.fast);
        band.body += body * (band.fast - band.body);
        const onset = knee((band.fast - band.body * 1.75) / (band.body * 0.8 + 1e-9));
        band.memory = Math.max(band.body, band.memory * (1 - decay));
        band.memory += onset * recover * (band.body - band.memory);
        const tail = knee((0.48 * band.memory - band.fast) / (0.43 * band.memory + 1e-10));
        const target = 0.56 * wet * tail * (1 - onset);
        band.cut += (target - band.cut) * (target > band.cut ? reduce : recover);
        outL -= band.cut * x;
        outR -= band.cut * y;
      }
      left[i] = outL;
      right[i] = outR;
    }
  };
}

/** @param {{ wind?: number, declip?: number, room?: number }} [options] */
export function createRestorer({ wind = 0, declip = 0, room = 0 } = {}) {
  const repair = amount(declip);
  const rumble = amount(wind) ? windFilter(amount(wind)) : null;
  const reflections = amount(room) ? roomFilter(amount(room)) : null;
  return {
    /** @param {Float32Array} left @param {Float32Array} right */
    process(left, right) {
      if (left.length !== right.length) throw new RangeError('The audio channels must have the same number of samples.');
      if (repair) {
        recoverPeaks(left, repair);
        if (right !== left) recoverPeaks(right, repair);
      }
      rumble?.(left, right);
      reflections?.(left, right);
    },
  };
}
