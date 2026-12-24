/**
 * The Fourier transform the sound engine's processors work with (sound-effects.mjs): complex, in place, of a power of
 * two. Pure JavaScript, as the engine is: the same numbers in a worklet, in Node and in tests.
 *
 * A stereo sound goes through one transform: the left as the real part, the right as the imaginary one. A gain that is
 * the same at a frequency and at its mirror (`k` and `size - k`) then turns both sides alike, and the inverse gives the
 * left back in the real part and the right in the imaginary one.
 */

export class Fourier {
  /** @param {number} size a power of two, 4 or more */
  constructor(size) {
    this.size = size;
    const half = size >> 1;
    this.cos = new Float64Array(half);
    this.sin = new Float64Array(half);
    for (let i = 0; i < half; i++) {
      this.cos[i] = Math.cos((2 * Math.PI * i) / size);
      this.sin[i] = Math.sin((2 * Math.PI * i) / size);
    }
    let bits = 0;
    while (1 << bits < size) bits++;
    this.turned = new Uint32Array(size);
    for (let i = 0; i < size; i++) {
      let r = 0;
      for (let b = 0; b < bits; b++) if (i & (1 << b)) r |= 1 << (bits - 1 - b);
      this.turned[i] = r;
    }
  }

  /** `re`, `im` transformed where they are. @param {Float64Array} re @param {Float64Array} im */
  forward(re, im) {
    const { size, cos, sin, turned } = this;
    for (let i = 0; i < size; i++) {
      const j = turned[i];
      if (j > i) {
        const a = re[i], b = im[i];
        re[i] = re[j]; im[i] = im[j];
        re[j] = a; im[j] = b;
      }
    }
    /* the first two steps together: their factors are 1 and -i */
    for (let i = 0; i < size; i += 4) {
      const ar = re[i] + re[i + 1], ai = im[i] + im[i + 1], br = re[i] - re[i + 1], bi = im[i] - im[i + 1];
      const cr = re[i + 2] + re[i + 3], ci = im[i + 2] + im[i + 3], dr = re[i + 2] - re[i + 3], di = im[i + 2] - im[i + 3];
      re[i] = ar + cr; im[i] = ai + ci;
      re[i + 1] = br + di; im[i + 1] = bi - dr;
      re[i + 2] = ar - cr; im[i + 2] = ai - ci;
      re[i + 3] = br - di; im[i + 3] = bi + dr;
    }
    for (let half = 4; half < size; half <<= 1) {
      const step = size / (half << 1);
      for (let k = 0, at = 0; k < half; k++, at += step) {
        const c = cos[at], s = sin[at];
        for (let i = k; i < size; i += half << 1) {
          const j = i + half;
          const xr = re[j] * c + im[j] * s, xi = im[j] * c - re[j] * s;
          re[j] = re[i] - xr; im[j] = im[i] - xi;
          re[i] += xr; im[i] += xi;
        }
      }
    }
  }

  /** The inverse, divided by the size: forward, then this, gives the numbers back. @param {Float64Array} re @param {Float64Array} im */
  inverse(re, im) {
    /* a transform with its two parts swapped is the inverse's, swapped */
    this.forward(im, re);
    const k = 1 / this.size;
    for (let i = 0; i < this.size; i++) { re[i] *= k; im[i] *= k; }
  }
}

/** @type {Map<number, Fourier>} */
const made = new Map();
/** The transform of `size`, made once. @param {number} size */
export function fourier(size) {
  let f = made.get(size);
  if (!f) made.set(size, f = new Fourier(size));
  return f;
}
