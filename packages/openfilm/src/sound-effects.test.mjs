// What a clip's sound can go through (sound-effects.mjs), each processor measured on sounds made here: a voice of
// harmonics through moving resonances, noise, a room.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PLACE_NAMES, RATE, chainReach, clipChain, packChain, unpackChain } from './sound-engine.mjs';
import { Fourier } from './sound-fourier.mjs';

/* ── sounds ──────────────────────────────────────────────────────────────── */

/** Numbers of 0 to 1 that are the same every time. */
function chance(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32;
  };
}

/** Noise whose loudness is `level` (root mean square): even over the frequencies, or lower at the top as a room's is. */
function noise(seconds, level, seed = 3, soft = false) {
  const next = chance(seed), x = new Float32Array(Math.round(seconds * RATE));
  let a = 0, b = 0, c = 0;
  for (let i = 0; i < x.length; i++) {
    const w = Math.sqrt(-2 * Math.log(1 - next())) * Math.cos(2 * Math.PI * next());
    a = 0.99765 * a + w * 0.099046; b = 0.963 * b + w * 0.2965164; c = 0.57 * c + w * 1.0526913;
    x[i] = soft ? a + b + c + w * 0.1848 : w;
  }
  const k = level / Math.sqrt(power(x));
  return x.map((v) => v * k);
}

const VOWELS = [[700, 1200, 2600], [400, 2000, 2700], [350, 800, 2400], [500, 1700, 2500]];
/** Something like a voice around `hz`: six syllables, some louder, then a pause of 0.56 s, over and over, in a very quiet room. */
function voice(seconds, hz = 120) {
  const x = noise(seconds, 0.0002, 17, true);
  let phase = 0;
  for (let i = 0; i < x.length; i++) {
    const t = i / RATE, f = hz * 2 ** (0.12 * Math.sin(2 * Math.PI * 0.6 * t)), word = t % 2, syllable = Math.floor(word / 0.24), u = (word % 0.24) / 0.2;
    phase += f / RATE;
    if (syllable > 5 || u >= 1) continue;
    const vowel = VOWELS[(syllable + Math.floor(t / 2)) % 4], loud = [1, 0.45, 0.7, 0.35, 0.9, 0.5][syllable];
    let v = 0;
    for (let h = 1; h * f < 5000; h++) {
      let g = 0;
      for (let k = 0; k < 3; k++) g += [1, 0.5, 0.25][k] / (1 + ((h * f - vowel[k]) / 90) ** 2);
      v += ((g + 0.01) / h ** 0.8) * Math.sin(2 * Math.PI * h * phase);
    }
    x[i] += 0.5 * loud * Math.sin(Math.PI * u) ** 0.7 * v;
  }
  return x;
}

/** `x` in a room that rings `ring` seconds, its answer `level` as loud as the sound itself; and the sound with only the first 50 ms of it. */
function inRoom(x, ring, level) {
  const size = 2 ** Math.ceil(Math.log2(x.length + ring * RATE)), f = new Fourier(size);
  const tail = noise(ring, 1, 9).map((v, i) => (i < 200 ? 0 : v * 10 ** ((-3 * i) / RATE / ring)));
  const k = level / Math.sqrt(tail.reduce((s, v) => s + v * v, 0));
  const answer = (/** @type {number} */ until) => {
    const re = new Float64Array(size), im = new Float64Array(size), hr = new Float64Array(size), hi = new Float64Array(size);
    re.set(x);
    hr.set(tail.subarray(0, until).map((v) => v * k));
    hr[0] = 1;
    f.forward(re, im);
    f.forward(hr, hi);
    for (let i = 0; i < size; i++) { const a = re[i]; re[i] = a * hr[i] - im[i] * hi[i]; im[i] = a * hi[i] + im[i] * hr[i]; }
    f.inverse(re, im);
    return Float32Array.from(re.subarray(0, x.length));
  };
  return { room: answer(tail.length), dry: answer(0.05 * RATE) };
}

/* ── running and measuring ───────────────────────────────────────────────── */

/** What `[l, r]` is after `steps`, in blocks of `sizes` in turn, each frame where it was. */
function through(steps, [l, r], sizes = [4096]) {
  const chain = clipChain(steps);
  const n = l.length + chain.latency, L = new Float32Array(n), R = new Float32Array(n);
  L.set(l);
  R.set(r);
  feed(chain, [L, R], sizes);
  return [L.subarray(chain.latency), R.subarray(chain.latency)];
}
/** `[L, R]` through a chain, where they are. */
function feed(chain, [L, R], sizes) {
  for (let i = 0, k = 0; i < L.length; k++) {
    const e = Math.min(L.length, i + sizes[k % sizes.length]), a = L.subarray(i, e), b = R.subarray(i, e);
    chain.process(a, b, a, b);
    i = e;
  }
  return [L, R];
}
const both = (/** @type {Float32Array} */ x) => /** @type {[Float32Array, Float32Array]} */ ([x, x]);
function power(x, from = 0, to = x.length) {
  let s = 0;
  for (let i = from; i < to; i++) s += x[i] * x[i];
  return s / Math.max(1, to - from);
}
const dB = (/** @type {number} */ p) => 10 * Math.log10(p + 1e-30);
/** How much of `x` there is at `hz` (dB), from its half second on. */
function at(x, hz) {
  const from = RATE / 2, n = x.length - from;
  let re = 0, im = 0;
  for (let i = 0; i < n; i++) {
    const w = (1 - Math.cos((2 * Math.PI * i) / n)) * x[from + i];
    re += w * Math.cos((2 * Math.PI * hz * i) / RATE);
    im += w * Math.sin((2 * Math.PI * hz * i) / RATE);
  }
  return dB((re * re + im * im) / (n * n));
}

/** Loudness as a film's is told (ITU-R BS.1770): K-weighted, quiet stretches left out. */
function loudness([l, r]) {
  const weigh = (x) => {
    let y = x;
    for (const [b0, b1, b2, a1, a2] of [[1.53512485958697, -2.69169618940638, 1.19839281085285, -1.69065929318241, 0.73248077421585], [1, -2, 1, -1.99004745483398, 0.99007225036621]]) {
      const out = new Float64Array(y.length);
      for (let i = 0; i < y.length; i++) out[i] = b0 * y[i] + b1 * (y[i - 1] ?? 0) + b2 * (y[i - 2] ?? 0) - a1 * (out[i - 1] ?? 0) - a2 * (out[i - 2] ?? 0);
      y = out;
    }
    return y;
  };
  const a = weigh(l), b = l === r ? a : weigh(r), blocks = [];
  for (let i = 0; i + 0.4 * RATE <= a.length; i += 0.1 * RATE) blocks.push(power(a, i, i + 0.4 * RATE) + power(b, i, i + 0.4 * RATE));
  const mean = (list) => list.reduce((s, v) => s + v, 0) / list.length, over = blocks.filter((p) => dB(p) - 0.691 > -70);
  return dB(mean(over.filter((p) => dB(p) > dB(mean(over)) - 10))) - 0.691;
}

/** The pitch of a sound where it has one, window after window (Hz; 0 where it has none). */
function pitches(x) {
  const out = [], half = 1200;
  for (let t = 4800; t + 4800 < x.length; t += 2400) {
    const likes = [];
    let best = 0, found = 0;
    if (power(x, t - half, t + half) > 1e-5) {
      for (let lag = 60; lag <= 1000; lag += 2) {
        let ab = 0, aa = 1e-9, bb = 1e-9;
        for (let i = -half; i < half; i += 3) { const a = x[t + i - (lag >> 1)], b = x[t + i - (lag >> 1) + lag]; ab += a * b; aa += a * a; bb += b * b; }
        likes.push(ab / Math.sqrt(aa * bb));
        best = Math.max(best, likes[likes.length - 1]);
      }
      for (let i = 1; i + 1 < likes.length && !found; i++) if (likes[i] > best * 0.93 && likes[i] >= likes[i - 1] && likes[i] >= likes[i + 1]) found = 60 + i * 2;
    }
    out.push(best > 0.75 && found ? RATE / found : 0);
  }
  return out;
}
const median = (/** @type {number[]} */ list) => [...list].sort((a, b) => a - b)[list.length >> 1];
/** How many semitones `after` is over `before`, in the middle of their windows. */
function moved(before, after) {
  const a = pitches(before), b = pitches(after), steps = a.flatMap((p, i) => (p && b[i] ? [12 * Math.log2(b[i] / p)] : []));
  assert.ok(steps.length > a.filter(Boolean).length * 0.7, `a pitch in ${steps.length} of ${a.filter(Boolean).length} windows`);
  return median(steps);
}
const near = (/** @type {number} */ is, /** @type {number} */ wanted, /** @type {number} */ by, what = '') => assert.ok(Math.abs(is - wanted) <= by, `${what}: ${is.toFixed(2)}, wanted ${wanted} ± ${by}`);

/* ── the tests ───────────────────────────────────────────────────────────── */

test('its sides: one of them on both, both together, one for the other; a lean turns only the far side down', () => {
  const l = Float32Array.from([1, 0.5, -0.25, 0]), r = Float32Array.from([0, 0.25, 0.75, -1]);
  const of = (step) => through([{ name: 'channels', ...step }], [l, r]).map((c) => [...c]);
  assert.deepEqual(of({ take: 'left' }), [[...l], [...l]]);
  assert.deepEqual(of({ take: 'right' }), [[...r], [...r]]);
  assert.deepEqual(of({ take: 'swap' }), [[...r], [...l]]);
  assert.deepEqual(of({ take: 'both' }), Array(2).fill([0.5, 0.375, 0.25, -0.5]));
  assert.deepEqual(of({ balance: 1 }), [[0, 0, -0, 0], [...r]]);
  assert.deepEqual(of({ balance: -0.5 }), [[...l], [0, 0.125, 0.375, -0.5]]);
});

test('lows, middle and highs go up and down by what is asked, each leaving the others where they are', () => {
  const tones = [50, 1100, 12000], x = new Float32Array(2 * RATE);
  for (let i = 0; i < x.length; i++) for (const hz of tones) x[i] += 0.1 * Math.sin((2 * Math.PI * hz * i) / RATE);
  const is = (step) => { const [o] = through([{ name: 'equalizer', ...step }], both(x)); return tones.map((hz) => at(o, hz) - at(x, hz)); };
  for (const [step, wanted] of [[{ low: 6 }, [6, 0, 0]], [{ mid: -8 }, [0, -8, 0]], [{ high: 12 }, [0, 0, 12]], [{ low: -12, high: 5 }, [-12, 0, 5]]]) {
    is(step).forEach((got, i) => near(got, wanted[i], 0.6, `${JSON.stringify(step)} at ${tones[i]} Hz`));
  }
  assert.deepEqual([...through([{ name: 'equalizer' }], both(x))[0]], [...x], 'none of them moved: the sound itself');
});

test('steady noise is taken down by the strength asked, the voice in it left as it is', () => {
  const alone = [noise(4, 0.01, 3), noise(4, 0.01, 4)];
  for (const [amount, wanted] of [[0.25, -7.5], [0.5, -15], [1, -30]]) {
    const [l] = through([{ name: 'clean', noise: amount }], alone);
    near(dB(power(l, RATE)) - dB(1e-4), wanted, 1.5, `noise alone at ${amount}`);
    /* from its first frame on, with no swell at either end */
    near(dB(power(l, 0, RATE / 4)) - dB(1e-4), wanted, 2.5, `its first quarter of a second at ${amount}`);
    near(dB(power(l, l.length - RATE / 4)) - dB(1e-4), wanted, 2.5, `its last at ${amount}`);
  }
  const clean = voice(8), hum = noise(8, 1, 5, true), k = Math.sqrt(power(clean) / 10);
  const dirty = clean.map((v, i) => v + k * hum[i]);
  const [out] = through([{ name: 'clean', noise: 0.5 }], both(dirty));
  const rest = (x) => { let s = 0; for (let i = 0; i < x.length; i++) s += (x[i] - clean[i]) ** 2; return dB(s / x.length); };
  assert.ok(rest(dirty) - rest(out) > 5, `what is not the voice is ${(rest(dirty) - rest(out)).toFixed(1)} dB less`);
  const pause = (x) => dB(power(x, 3.6 * RATE, 3.95 * RATE));
  assert.ok(pause(dirty) - pause(out) > 10, `${(pause(dirty) - pause(out)).toFixed(1)} dB less where nobody speaks`);
  const [same] = through([{ name: 'clean', noise: 0.5 }], both(clean));
  assert.ok(dB(power(clean)) - rest(same) > 25, `a clean voice is left as it was: ${(dB(power(clean)) - rest(same)).toFixed(1)} dB`);
});

test('a room\'s echo is taken down, a voice without one is left', () => {
  const x = voice(8, 150), { room, dry } = inRoom(x, 0.8, 0.8);
  const [out] = through([{ name: 'clean', echo: 1 }], both(room));
  /* after the last syllable of each two seconds nothing but the room is heard */
  const tail = (y) => dB([1.62, 3.62, 5.62].reduce((s, t) => s + power(y, Math.round(t * RATE), Math.round((t + 0.2) * RATE)), 0)) - dB(power(y));
  assert.ok(tail(room) - tail(out) > 6, `the room after a word is ${(tail(room) - tail(out)).toFixed(1)} dB lower`);
  /* how far what is heard, as loud as that, is from the voice with only its first reflections, over each 30 ms there is a voice in */
  const like = (heard) => {
    const n = 1440, loud = power(dry) * 0.04;
    let sum = 0, count = 0, xy = 0;
    for (let i = 0; i < dry.length; i++) xy += heard[i] * dry[i];
    const k = xy / (power(heard) * dry.length), y = heard.map((v) => v * k);
    for (let i = 0; i + n < y.length; i += n) {
      const p = power(dry, i, i + n);
      if (p < loud) continue;
      let e = 0;
      for (let j = i; j < i + n; j++) e += (y[j] - dry[j]) ** 2;
      sum += Math.max(-10, Math.min(35, dB(p / (e / n))));
      count += 1;
    }
    return sum / count;
  };
  assert.ok(like(out) > like(room) + 1, `nearer to the voice itself: ${like(room).toFixed(1)} to ${like(out).toFixed(1)} dB`);
  near(loudness(both(out)), loudness(both(room)), 1.5, 'as loud as it was');
  const [kept] = through([{ name: 'clean', echo: 0.5 }], both(x));
  near(loudness(both(kept)), loudness(both(x)), 1, 'a voice in no room');
});

test('speech made clear is as loud as it was, its quiet words nearer to its loud ones, its words clearer than its boom', () => {
  for (const level of [1, 0.05]) {
    const x = voice(8, 130).map((v) => v * level), [out] = through([{ name: 'voice', amount: 1 }], both(x));
    near(loudness(both(out)), loudness(both(x)), 1.2, `a voice ${level} as loud`);
    /* the loudest syllable and the quietest, over the words there are */
    const spread = (y) => { const of = [0, 1, 2, 3, 4, 5].map((s) => dB([1, 2, 3].reduce((p, w) => p + power(y, Math.round((2 * w + 0.24 * s + 0.02) * RATE), Math.round((2 * w + 0.24 * s + 0.18) * RATE)), 0))); return Math.max(...of) - Math.min(...of); };
    assert.ok(spread(x) - spread(out) > 1.5, `from ${spread(x).toFixed(1)} dB between them to ${spread(out).toFixed(1)}`);
  }
  const tones = Float32Array.from({ length: 2 * RATE }, (_, i) => 0.1 * (Math.sin((2 * Math.PI * 270 * i) / RATE) + Math.sin((2 * Math.PI * 3000 * i) / RATE)));
  const [o] = through([{ name: 'voice', amount: 1 }], both(tones));
  assert.ok(at(o, 3000) - at(o, 270) > 5, 'what makes words clear over what makes them dull');
});

test('a voice is higher or lower by the semitones asked, and as long; its timbre moves by itself', () => {
  for (const hz of [110, 210]) {
    const x = voice(4, hz);
    for (const [pitch, timbre] of [[12, 8], [5, 0], [-5, -3], [0, 5]]) {
      const [out] = through([{ name: 'shift', pitch, timbre }], both(x));
      near(moved(x, out), pitch, 0.25, `${hz} Hz, ${pitch} semitones, timbre ${timbre}`);
      near(loudness(both(out)), loudness(both(x)), 1.5, `${hz} Hz, ${pitch} semitones, as loud`);
      assert.ok(dB(power(out, 3.6 * RATE, 3.9 * RATE)) < -60, 'silent where it was');
    }
  }
  /* a mouth that rings at 1 kHz rings six semitones higher, the voice's own notes where they were */
  const hz = 100, mouth = Float32Array.from({ length: 2 * RATE }, (_, i) => { let v = 0; for (let h = 1; h <= 40; h++) v += Math.sin((2 * Math.PI * hz * h * i) / RATE + h * h) / (1 + ((h * hz - 1000) / 150) ** 2); return 0.1 * v; });
  const [out] = through([{ name: 'shift', timbre: 6 }], both(mouth));
  const rings = (y) => Array.from({ length: 30 }, (_, h) => at(y, hz * (h + 1))).reduce((best, v, h, all) => (v > all[best] ? h : best), 0) * hz + hz;
  assert.equal(rings(mouth), 1000);
  near(rings(out), 1414, 100, 'where it rings');
  assert.ok(at(out, 1400) - at(out, 1450) > 25, 'its notes are the voice\'s');
});

test('a note held long stays that note when it is moved, and as loud', () => {
  for (const [hz, pitch] of [[150, 7], [220, -5], [440, 3], [220, 2]]) {
    const n = 5 * RATE, tone = Float32Array.from({ length: n }, (_, i) => { let v = 0; for (let h = 1; h <= 5; h++) v += Math.sin((2 * Math.PI * hz * h * i) / RATE + h) / h; return 0.15 * v; });
    const [out] = through([{ name: 'shift', pitch }], both(tone)), f = hz * 2 ** (pitch / 12), size = 1920;
    /* where its wave is every 20 ms beside the note it should be: how fast it moves away is how far off the pitch is */
    const off = [], loud = [];
    let last = null;
    for (let t = RATE / 4; t + size < n - RATE / 4; t += size / 2) {
      let re = 0, im = 0;
      for (let i = 0; i < size; i++) {
        const w = 1 - Math.cos((2 * Math.PI * i) / size), a = (2 * Math.PI * f * (t + i)) / RATE;
        re += w * out[t + i] * Math.cos(a);
        im -= w * out[t + i] * Math.sin(a);
      }
      const turn = Math.atan2(im, re) / (2 * Math.PI);
      if (last !== null) { const d = turn - last; off.push(1200 * Math.log2(1 + ((d - Math.round(d)) * RATE) / (size / 2) / f)); }
      loud.push(dB(re * re + im * im));
      last = turn;
    }
    near(median(off), 0, 1, `${hz} Hz by ${pitch}, cents`);
    assert.ok(off.every((c) => Math.abs(c) < 14), `${hz} Hz by ${pitch}: at most ${Math.max(...off.map(Math.abs)).toFixed(0)} cents away, and never for long`);
    assert.ok(Math.max(...loud) - Math.min(...loud) < 2, `${hz} Hz by ${pitch}: its loudness moves by ${(Math.max(...loud) - Math.min(...loud)).toFixed(2)} dB`);
  }
});

test('a machine speaks on one note, a whisper on none', () => {
  const x = voice(4, 140), [robot] = through([{ name: 'spoken', hz: 110 }], both(x)), [whisper] = through([{ name: 'spoken' }], both(x));
  const notes = pitches(robot).filter(Boolean);
  assert.ok(notes.length > 20 && notes.every((hz) => Math.abs(12 * Math.log2(hz / 110)) < 0.3), `${notes.map(Math.round)}`);
  assert.equal(pitches(whisper).filter(Boolean).length, 0);
  for (const [name, y] of [['robot', robot], ['whisper', whisper]]) near(loudness(both(y)), loudness(both(x)), 2, name);
});

test('a tremble, a crowd and a tone multiplied in are as loud as the voice', () => {
  const x = voice(6, 140);
  for (const step of [
    { name: 'ring', hz: 55, depth: 0.5 },
    { name: 'copies', own: 0, copies: [{ ms: 4, hz: 6.2, sway: 1.1 }], shake: 0.35, shakeHz: 6.2 },
    { name: 'copies', own: 0.8, copies: [{ ms: 17, hz: 0.7, sway: 2.5, side: -0.7, gain: 0.7 }, { ms: 26, hz: 0.9, sway: 3, side: 0.7, gain: 0.7, from: 0.4 }] },
  ]) near(loudness(through([step], both(x))), loudness(both(x)), 1.5, JSON.stringify(step));
});

test('every place and device is as loud as the sound; a room rings on after it, a device lets its own band through', () => {
  const x = voice(6, 140), hiss = noise(3, 0.05, 11);
  /** After the last word there is, how loud what is left is beside the voice (dB). */
  const after = (y) => dB(power(y, 5.7 * RATE, 5.95 * RATE)) - dB(power(y));
  for (const place of PLACE_NAMES) {
    const out = through([{ name: 'place', place, amount: 1 }], both(x));
    near(loudness(out), loudness(both(x)), 2.6, place);
    if (['hall', 'church', 'cave', 'stadium', 'announcement'].includes(place)) assert.ok(after(out[0]) > -40, `${place} rings on: ${after(out[0]).toFixed(1)} dB`);
    if (['phone', 'intercom', 'megaphone'].includes(place)) {
      const [o] = through([{ name: 'place', place, amount: 1 }], both(hiss)), of = (hz) => at(o, hz) - at(hiss, hz);
      const middle = [900, 1300, 1700, 2100].reduce((s, hz) => s + of(hz), 0) / 4;
      assert.ok(middle - of(90) > (place === 'megaphone' ? 15 : 25) && middle - of(9000) > 20, `${place}: ${of(90).toFixed(1)}, ${middle.toFixed(1)}, ${of(9000).toFixed(1)} dB at 90 Hz, 1.5 kHz, 9 kHz`);
    }
  }
  assert.ok(after(through([{ name: 'place', place: 'room', amount: 0.5 }], both(x))[0]) < -45, 'a small room is over at once');
  for (const place of ['wall', 'underwater']) {
    const [o] = through([{ name: 'place', place, amount: 1 }], both(hiss));
    assert.ok(at(o, 200) - at(hiss, 200) - (at(o, 3000) - at(hiss, 3000)) > 30, `${place}: its highs stay outside`);
  }
  /* none of it, and the sound is itself */
  const [none] = through([{ name: 'place', place: 'hall', amount: 0 }], both(x));
  assert.ok(none.every((v, i) => Math.abs(v - x[i]) < 1e-6));
});

/** Every processor, with settings a clip gives it. */
const ALL = [
  { name: 'channels', take: 'swap', balance: 0.3 }, { name: 'equalizer', low: 6, mid: -4, high: 5 },
  { name: 'clean', noise: 0.5 }, { name: 'clean', noise: 1, echo: 1 }, { name: 'voice', amount: 0.8 },
  { name: 'shift', pitch: 5, timbre: 5 }, { name: 'shift', pitch: -4, timbre: 2 }, { name: 'spoken', hz: 110 }, { name: 'spoken' }, { name: 'ring', hz: 55, depth: 0.5 },
  { name: 'copies', own: 0.8, copies: [{ ms: 17, hz: 0.7, sway: 2.5, side: -0.7, gain: 0.7 }], shake: 0.3, shakeHz: 5 },
  { name: 'place', place: 'hall', amount: 0.7 }, { name: 'place', place: 'phone', amount: 1 }, { name: 'place', place: 'valley', amount: 1 },
];

test('the same samples in blocks of any length, and from the middle of a clip as from its start', () => {
  const voiced = voice(7, 130), l = voiced.map((v, i) => v + 0.0005 * Math.sin(i * 1.3)), hum = noise(7, 0.002, 21), r = voiced.map((v, i) => 0.7 * v + hum[i]);
  for (const step of ALL) {
    const what = JSON.stringify(step);
    const whole = feed(clipChain([step]), [l.slice(), r.slice()], [4096]);
    assert.deepEqual(feed(clipChain([step]), [l.slice(), r.slice()], [128]), whole, `${what} in a worklet's blocks`);
    assert.deepEqual(feed(clipChain([step]), [l.slice(), r.slice()], [1, 777, 5000, 63, 2048]), whole, `${what} in blocks of all lengths`);
    /* fed what it says it remembers before a frame, from there on it is what it is all along */
    const { latency, memory } = clipChain([step]), from = Math.floor(4.3 * RATE), start = from - memory;
    assert.ok(start >= 0 && memory < 3 * RATE, `${what} remembers ${(memory / RATE).toFixed(2)} s`);
    const [a, b] = feed(clipChain([step], RATE, start), [l.slice(start), r.slice(start)], [128, 960]);
    let worst = 0;
    for (let i = memory + latency; i < a.length; i++) worst = Math.max(worst, Math.abs(a[i] - whole[0][start + i]), Math.abs(b[i] - whole[1][start + i]));
    assert.ok(worst < 1e-7, `${what} from the middle: ${worst}`);
  }
});

/** A clip of `x` from frame `from` to `to`, alone, given of the rest of `x` what its chain is to be given. */
function clipOf(steps, x, from, to, joined = [0, 0]) {
  const reach = chainReach(steps, { place: from, length: to - from, joined });
  const l = new Float32Array(reach.before + to - from + reach.after);
  l.set(x.subarray(from - reach.before, Math.min(x.length, to + reach.after)));
  const [a] = feed(clipChain(steps, RATE, reach.at, reach.film), [l, l.slice()], [4096]);
  return a.subarray(reach.before + reach.after);
}

test('a clip cut in the middle of a word sounds as it does in the whole recording; what was cut away is not in it', () => {
  const x = voice(6, 130).map((v, i) => v + 0.002 * Math.sin(i * 1.3)), whole = [0, x.length], cut = Math.round(2.3 * RATE) + 77;
  for (const step of ALL) {
    const what = JSON.stringify(step), one = clipOf([step], x, ...whole);
    /* cut in two and left where it was: the two are the one, to the sample */
    const first = clipOf([step], x, 0, cut, [0, x.length - cut]), second = clipOf([step], x, cut, x.length, [cut, 0]);
    let worst = 0;
    for (let i = 0; i < one.length; i++) worst = Math.max(worst, Math.abs(one[i] - (i < cut ? first[i] : second[i - cut])));
    assert.ok(worst < 1e-7, `${what} cut in two: ${worst}`);
    /* alone on the film: the same, but for a room and copies, which would bring in what is not there */
    const alone = clipOf([step], x, cut, x.length), carries = step.name === 'place' || step.name === 'copies';
    if (!carries) assert.ok(alone.every((v, i) => Math.abs(v - second[i]) < 1e-7), `${what} on its own`);
  }
  /* a bang right before the cut: a room does not ring of it */
  const bang = Float32Array.from({ length: 2 * RATE }, (_, i) => (i > RATE - 4800 && i < RATE ? 0.9 * Math.sin(i / 7) : 0));
  const room = [{ name: 'shift', pitch: 2, timbre: 2 }, { name: 'place', place: 'church', amount: 1 }];
  assert.ok(dB(power(clipOf(room, bang, RATE, 2 * RATE))) < -45, 'cut away');
  assert.ok(dB(power(clipOf(room, bang, RATE, 2 * RATE, [RATE, 0]))) > -45, 'there on the film before it');
});

test('a chain taken down where it stands goes on elsewhere as if it had not stopped', () => {
  const x = voice(3, 130), half = Math.round(1.7 * RATE);
  for (const step of ALL) {
    const steps = [step, { name: 'equalizer', low: 2 }];
    const [whole] = feed(clipChain(steps), [x.slice(), x.slice()], [960]);
    const first = clipChain(steps);
    feed(first, [x.slice(0, half), x.slice(0, half)], [960]);
    /* as a message between two threads takes it */
    const [rest] = feed(unpackChain(structuredClone(packChain(first))), [x.slice(half), x.slice(half)], [128]);
    assert.deepEqual(rest, whole.slice(half), JSON.stringify(step));
  }
});

test('nothing in, nothing out: silence stays silence and no processor is left with numbers that are none', () => {
  for (const step of ALL) {
    const chain = clipChain([step]), [l, r] = feed(chain, [new Float32Array(RATE), new Float32Array(RATE)], [4096]);
    assert.ok(l.every((v) => v === 0) && r.every((v) => v === 0), `${JSON.stringify(step)} in silence`);
    const loud = feed(chain, both(voice(1)).map((c) => c.slice()), [4096]);
    assert.ok(loud.every((c) => c.every(Number.isFinite)), JSON.stringify(step));
  }
});
