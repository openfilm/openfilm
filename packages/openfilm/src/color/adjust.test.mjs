import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseColorTransform, parseCtf } from './ctf.mjs';
import { compile } from './ops.mjs';
import { cdlXml, elementsOf, primaryXml, setOp, newCtf } from './edit.mjs';
import { ADJUST_KEYS, ADJUST_RANGE, HSL_COLORS, adjustOf, curvesOf, hslOf, withHsl, filterAt, filterCtf, filterOfUrl, filterUrl, hueCurvesOf, isEmptyLayer, isNeutral, PLAIN_CURVE, wheelAt, wheelColor, wheelsOf, withAdjust, withCurves, withHueCurves, withWheels, PRIMARY_ZONES, primaryWheelsOf, withPrimaryWheels, measuredOf, withMeasured, withoutMeasured, BALANCE_OP, MATCH_OP, withZoneSaturation, zoneSaturationOf } from './adjust.mjs';

const T = new URL('./transforms/', import.meta.url);
const chain = (/** @type {string} */ layer) => compile([
  ...parseColorTransform(readFileSync(new URL('in-rec709.ctf', T), 'utf8'), 'in-rec709.ctf'),
  ...parseCtf(layer),
  ...parseColorTransform(readFileSync(new URL('out-rec709.ctf', T), 'utf8'), 'out-rec709.ctf'),
]);
const shown = (/** @type {string} */ layer, /** @type {number[]} */ rgb) => { const o = [0, 0, 0]; chain(layer)(rgb[0], rgb[1], rgb[2], o); return o; };

test('the sliders read back as they were written, and each moves the picture its own way', () => {
  const set = { temperature: 30, tint: -10, exposure: 0.5, contrast: 20, highlights: -40, shadows: 25, saturation: 15 };
  const text = withAdjust(null, set, 'shot-s7');
  assert.deepEqual(adjustOf(text), { ...Object.fromEntries(ADJUST_KEYS.map((k) => [k, 0])), ...set });
  assert.deepEqual(elementsOf(text).map((e) => e.name), ['adjust', 'adjust-tone']);
  /* one at a time, on mid grey and on a colour, through the clip's whole chain */
  const grey = [0.45, 0.45, 0.45], blue = [0.3, 0.45, 0.7];
  const one = (/** @type {string} */ k, /** @type {number} */ v) => withAdjust(null, { [k]: v });
  assert.ok(shown(one('exposure', 1), grey)[1] > shown(one('exposure', 0), grey)[1] + 0.08, 'brighter');
  const warm = shown(one('temperature', 60), grey);
  assert.ok(warm[0] > warm[2] + 0.03, `warmer: red over blue ${warm}`);
  const magenta = shown(one('tint', 60), grey);
  assert.ok(magenta[1] < magenta[0] - 0.02, `more magenta: green under red ${magenta}`);
  assert.ok(shown(one('highlights', -80), [0.85, 0.85, 0.85])[1] < shown(one('highlights', 0), [0.85, 0.85, 0.85])[1] - 0.02, 'highlights down');
  assert.ok(shown(one('shadows', 80), [0.12, 0.12, 0.12])[1] > shown(one('shadows', 0), [0.12, 0.12, 0.12])[1] + 0.01, 'shadows up');
  const bw = shown(one('saturation', -100), blue);
  assert.ok(Math.abs(bw[0] - bw[2]) < 0.002, `black and white ${bw}`);
  /* nothing set: no operations at all, so the layer changes nothing */
  assert.equal(elementsOf(withAdjust(text, Object.fromEntries(ADJUST_KEYS.map((k) => [k, 0])))).length, 0);
  assert.ok(isNeutral(adjustOf(newCtf('x'))));
});

test('whites, blacks, brilliance, vibrance and fade: read back, each its own way, in one order whichever came first', () => {
  const set = { whites: 40, blacks: -30, brilliance: 50, vibrance: 60, fade: 40 };
  const text = withAdjust(null, set, 'shot-s7');
  assert.deepEqual(adjustOf(text), { ...Object.fromEntries(ADJUST_KEYS.map((k) => [k, 0])), ...set });
  assert.deepEqual(elementsOf(text).map((e) => e.name), ['adjust-tone', 'adjust-vibrance', 'adjust-fade']);
  const one = (/** @type {string} */ k, /** @type {number} */ v) => withAdjust(null, { [k]: v });
  const g = (/** @type {number} */ v) => [v, v, v];
  assert.ok(shown(one('whites', 80), g(0.9))[1] > shown(one('whites', 0), g(0.9))[1] + 0.02, 'whites up');
  assert.ok(Math.abs(shown(one('whites', 80), g(0.2))[1] - 0.2) < 0.005, 'whites leave the dark alone');
  assert.ok(shown(one('blacks', -80), g(0.05))[1] < shown(one('blacks', 0), g(0.05))[1] - 0.01, 'blacks down');
  assert.ok(Math.abs(shown(one('blacks', -80), g(0.8))[1] - 0.8) < 0.005, 'blacks leave the bright alone');
  const lit = shown(one('brilliance', 80), g(0.35));
  assert.ok(lit[1] > 0.42, `brilliance lifts the middle ${lit}`);
  assert.ok(shown(one('brilliance', 80), g(1))[1] > 0.99 && shown(one('brilliance', 80), g(0))[1] < 0.01, 'and keeps the ends');
  /* vibrance: a pale color gains more saturation than a vivid one */
  const sat = (/** @type {number[]} */ c) => Math.max(...c) - Math.min(...c);
  const pale = [0.55, 0.6, 0.66], vivid = [0.05, 0.3, 0.95];
  const gain = (/** @type {number[]} */ c) => sat(shown(one('vibrance', 100), c)) / sat(c);
  assert.ok(gain(pale) > 1.3, `pale gains ${gain(pale)}`);
  assert.ok(Math.abs(gain(vivid) - 1) < 0.03, `vivid stays ${gain(vivid)}`);
  /* fade: black lifted, white dulled, color a little gone */
  const faded = (/** @type {number[]} */ c) => shown(one('fade', 100), c);
  assert.ok(faded(g(0))[1] > 0.1 && faded(g(1))[1] < 0.97, `faded ${faded(g(0))} ${faded(g(1))}`);
  assert.ok(sat(faded(vivid)) < sat(vivid) * 0.8, 'less color');
  /* one order whichever was touched first: the fade last, the primary first */
  const late = withAdjust(withAdjust(withAdjust(null, { fade: 30 }), { vibrance: 20 }), { exposure: 0.2, shadows: 10 });
  assert.deepEqual(elementsOf(late).map((e) => e.name), ['adjust', 'adjust-tone', 'adjust-vibrance', 'adjust-fade']);
  assert.equal(elementsOf(withAdjust(late, Object.fromEntries(ADJUST_KEYS.map((k) => [k, 0])))).length, 0);
});

test('soft contrast opens up midtones but retains more separation at both ends than normal contrast', () => {
  const normal = withAdjust(null, { contrast: 75 });
  const soft = withAdjust(null, { 'soft-contrast': 75 });
  const flat = withAdjust(null, { 'soft-contrast': -75 });
  const grey = (/** @type {string} */ text, /** @type {number} */ n) => shown(text, [n, n, n])[1];
  const middle = (/** @type {string} */ text) => grey(text, 0.5) - grey(text, 0.3);
  assert.ok(middle(soft) > 0.24 && middle(flat) < 0.19);
  assert.ok(Math.abs(middle(soft) - middle(normal)) < 0.01, 'matched midtone strength');
  assert.ok(grey(soft, 0.04) > grey(normal, 0.04) + 0.01, 'more shadow detail');
  assert.ok(grey(soft, 0.97) < grey(normal, 0.97) - 0.005, 'highlight headroom');
  assert.equal(adjustOf(normal)['soft-contrast'], 0);
  assert.equal(withAdjust(normal, { 'soft-contrast': 0 }), normal);
  const old = withCurves(withAdjust(normal, { shadows: 26 }), { red: [[0, 0], [0.5, 0.6], [1, 1]] });
  const both = withAdjust(old, { 'soft-contrast': 75 });
  assert.equal(adjustOf(both).contrast, 75);
  assert.equal(adjustOf(withAdjust(both, { highlights: 20 }))['soft-contrast'], 75);
  assert.equal(withAdjust(both, { 'soft-contrast': 0 }), old, 'reset leaves the curve and other controls intact');
});

test('every slider at each end of its range writes a file the engine takes', () => {
  for (const k of ADJUST_KEYS) {
    for (const v of [ADJUST_RANGE[k].min, ADJUST_RANGE[k].max]) {
      const text = withAdjust(null, { [k]: v });
      assert.doesNotThrow(() => chain(text), `${k} ${v}`);
      assert.equal(adjustOf(text)[k], v, `${k} ${v} reads back`);
    }
  }
  /* a wheel pushed past what a zone allows is held at its limit */
  const far = withWheels(null, { shadows: { r: 1, g: 1, b: 1, m: 1.99 }, highlights: { r: 1, g: 1, b: 1, m: 0.01 }, midtones: { r: 1, g: 1, b: 1, m: 1.99 } });
  assert.doesNotThrow(() => chain(far));
  assert.deepEqual([wheelsOf(far).shadows.m, wheelsOf(far).highlights.m, wheelsOf(far).midtones.m], [1.8, 0.2, 1.9]);
  /* a file an older OpenFilm wrote past the limit is read at it, and put right by the next change */
  const old = far.replace('master="1.8"', 'master="1.9"');
  assert.throws(() => parseCtf(old));
  assert.equal(adjustOf(old).shadows, 100);
  assert.doesNotThrow(() => chain(withAdjust(old, { exposure: 0.1 })));
});

test('a color at a time: one of eight changed, the others and grey left alone', () => {
  const hsv = (/** @type {number} */ h, /** @type {number} */ s, /** @type {number} */ v) => { const f = (/** @type {number} */ n) => { const k = (n + h / 60) % 6; return v - v * s * Math.max(0, Math.min(k, 4 - k, 1)); }; return [f(5), f(3), f(1)]; };
  const sat = (/** @type {number[]} */ c) => Math.max(...c) - Math.min(...c);
  const screen = { red: 0, orange: 30, yellow: 60, green: 120, cyan: 180, blue: 232, purple: 270, magenta: 300 };
  for (const c of HSL_COLORS) {
    const text = withHsl(null, { [c]: { saturation: -100 } }, 'shot-s7');
    assert.deepEqual(elementsOf(text).map((e) => e.name), ['hsl']);
    assert.equal(hslOf(text)?.[c].saturation, -100);
    const own = hsv(screen[c], 0.6, 0.8);
    assert.ok(sat(shown(text, own)) < sat(own) * 0.45, `${c} loses its color: ${sat(shown(text, own)) / sat(own)}`);
    /* the color across the wheel keeps its own */
    const other = hsv((screen[c] + 180) % 360, 0.6, 0.8);
    assert.ok(Math.abs(sat(shown(text, other)) / sat(other) - 1) < 0.08, `${c}: the color opposite stays (${sat(shown(text, other)) / sat(other)})`);
  }
  /* every color at each end of every slider is a file the engine takes; grey is not moved */
  for (const v of [-100, 100]) {
    const all = withHsl(null, Object.fromEntries(HSL_COLORS.map((c) => [c, { hue: v, saturation: v, lightness: v }])));
    assert.doesNotThrow(() => chain(all));
    const grey = shown(all, [0.45, 0.45, 0.45]);
    assert.ok(grey.every((x) => Math.abs(x - 0.45) < 0.004), `grey ${grey}`);
    assert.deepEqual(hslOf(all), Object.fromEntries(HSL_COLORS.map((c) => [c, { hue: v, saturation: v, lightness: v }])));
  }
  /* hue: red turned toward orange; lightness: blue darker */
  const turned = shown(withHsl(null, { red: { hue: 100 } }), hsv(0, 0.7, 0.8));
  assert.ok(turned[1] > hsv(0, 0.7, 0.8)[1] + 0.02, `red toward orange ${turned}`);
  const dark = shown(withHsl(null, { blue: { lightness: -100 } }), hsv(232, 0.7, 0.8));
  assert.ok(Math.max(...dark) < 0.75, `blue darker ${dark}`);
  /* all back: no operation; an agent's `hsl` of other points is not read as sliders */
  assert.equal(elementsOf(withHsl(withHsl(null, { red: { hue: 20 } }), { red: { hue: 0 } })).length, 0);
  const theirs = withHsl(null, { red: { saturation: 10 } }).replace('0.2 1.1', '0.21 1.1');
  assert.equal(hslOf(theirs), null);
});

test('a slider changes only what it says: others\' operations, comments and the rest of an operation are kept', () => {
  let text = newCtf('shot-s7');
  text = setOp(text, 'balance', cdlXml('balance', { offset: [0.01, 0, -0.02] }));
  /* an agent's adjust with a gamma and a red brightness of its own */
  text = setOp(text, 'adjust', primaryXml('adjust', { brightness: { r: 4, g: 0, b: 0, m: 0 }, gamma: { r: 1, g: 1, b: 1, m: 1.1 } }));
  text = text.replace('<ASC_CDL', '<!-- theirs -->\n    <ASC_CDL');
  const before = adjustOf(text);
  const after = withAdjust(text, { exposure: 0.3 });
  assert.deepEqual(adjustOf(after), { ...before, exposure: 0.3 });
  assert.match(after, /<!-- theirs -->/);
  assert.deepEqual(parseCtf(after).find((o) => o.type === 'cdl')?.offset, [0.01, 0, -0.02]);
  assert.equal(parseCtf(after).find((o) => o.type === 'gradingPrimary')?.gamma.m, 1.1, 'its gamma kept');
});

test('a library filter as a file grades exactly as its SVG filter draws it', () => {
  const items = JSON.parse(readFileSync(new URL('fixtures/filter-grades.json', import.meta.url), 'utf8')).items;
  assert.equal(items.length, 8, 'filters of the library');
  for (const item of items) {
    for (const amount of [1, 0.6]) {
      const f = filterAt(item.grade, amount);
      const run = compile(parseCtf(filterCtf(item.id, item.name.en, item.grade, amount)));
      /* the SVG filter (color-interpolation-filters sRGB): the matrix, clamped; saturate; each channel's table */
      const svg = (/** @type {number[]} */ c) => {
        let v = c;
        if (f.mix) v = [0, 1, 2].map((r) => Math.min(1, Math.max(0, f.mix[r * 4] * c[0] + f.mix[r * 4 + 1] * c[1] + f.mix[r * 4 + 2] * c[2] + f.mix[r * 4 + 3])));
        const s = f.sat, l = [0.2126, 0.7152, 0.0722];
        const y = l[0] * v[0] + l[1] * v[1] + l[2] * v[2];
        v = v.map((x) => Math.min(1, Math.max(0, y + s * (x - y))));
        if (f.curves) v = v.map((x, k) => { const t = f.curves[['r', 'g', 'b'][k]]; const p = x * 16, i = Math.min(15, Math.floor(p)); return t[i] + (t[i + 1] - t[i]) * (p - i); });
        return v;
      };
      for (const c of [[0.1, 0.2, 0.3], [0.9, 0.5, 0.1], [0.5, 0.5, 0.5], [0.02, 0.95, 0.6], [1, 1, 1]]) {
        const o = [0, 0, 0];
        run(c[0], c[1], c[2], o);
        const want = svg(c);
        assert.ok(o.every((v, k) => Math.abs(v - want[k]) < 2e-4), `${item.id} ${amount} ${c}: ${o} vs ${want}`);
      }
    }
  }
  assert.equal(filterUrl('filters/teal-orange', 0.8), 'looks/filter-teal-orange-80.ctf');
  assert.equal(filterUrl('filter/teal-orange', 0.8), 'looks/filter-teal-orange-80.ctf', 'by its name in the Community');
  assert.deepEqual(filterOfUrl('looks/filter-teal-orange-80.ctf'), { slug: 'teal-orange', amount: 0.8 });
  assert.equal(filterOfUrl('looks/shot-s7.ctf'), null);
});

test('wheels, curves and hue curves read back as written, move the picture their way, and go when plain', () => {
  const warmShadows = wheelAt({ r: 1, g: 1, b: 1, m: 1 }, 0, 0.6);
  assert.ok(warmShadows.r > 1 && warmShadows.b < 1, 'hue 0 is toward red');
  const back = wheelColor(warmShadows);
  assert.ok(Math.abs(back.hue) < 1e-3 || Math.abs(back.hue - 1) < 1e-3);
  assert.ok(Math.abs(back.far - 0.6) < 1e-3);
  let t = withWheels(null, { shadows: warmShadows, highlights: { r: 1, g: 1, b: 1, m: 1.3 } });
  assert.deepEqual(wheelsOf(t).shadows, warmShadows);
  assert.ok(adjustOf(t).highlights > 30, 'the highlights ring is the highlights slider');
  const dark = [0.15, 0.15, 0.15];
  const o = shown(t, dark);
  assert.ok(o[0] > o[2] + 0.01, `shadows warmer ${o}`);
  t = withCurves(t, { master: [[0, 0], [0.42, 0.36], [1, 1]] });
  assert.deepEqual(curvesOf(t).master, [[0, 0], [0.42, 0.36], [1, 1]]);
  assert.deepEqual(curvesOf(t).red, PLAIN_CURVE.red);
  assert.deepEqual(curvesOf(withCurves(null, { red: [[0, 0], [0.5, 0.5], [0.7, 0.8], [1, 1]] })).red, [[0, 0], [0.5, 0.5], [0.7, 0.8], [1, 1]], 'a point on the line stays');
  assert.ok(shown(t, [0.45, 0.45, 0.45])[1] < shown(withCurves(t, { master: PLAIN_CURVE.master }), [0.45, 0.45, 0.45])[1] - 0.01, 'the master curve pulled down darkens the middle');
  t = withHueCurves(t, { hueSat: [[0, 1], [0.6, 1], [0.76, 1.4], [0.9, 1]] });
  assert.equal(hueCurvesOf(t).hueSat[2][1], 1.4);
  /* each taken back to plain: nothing left in the layer */
  t = withHueCurves(withCurves(withWheels(t, { shadows: { r: 1, g: 1, b: 1, m: 1 }, highlights: { r: 1, g: 1, b: 1, m: 1 } }), { master: PLAIN_CURVE.master }), { hueSat: PLAIN_CURVE.hueSat });
  assert.ok(isEmptyLayer(t), t);
});

test('the primary wheels: read back, each on its own end of the picture, a color no brighter, gone when plain', () => {
  const plain = { r: 1, g: 1, b: 1, m: 1 };
  const grey = (/** @type {number} */ v) => [v, v, v];
  const moved = (/** @type {string} */ t, /** @type {number} */ v) => shown(t, grey(v))[1] - v;
  /* each turned up by itself: lift the dark most, gamma the middle, gain the bright */
  const up = Object.fromEntries(PRIMARY_ZONES.map((z) => [z, withPrimaryWheels(null, { [z]: { ...plain, m: 1.5 } })]));
  for (const z of PRIMARY_ZONES) {
    assert.deepEqual(primaryWheelsOf(up[z])[z], { ...plain, m: 1.5 }, z);
    assert.deepEqual(elementsOf(up[z]).map((e) => e.name), ['primary-wheels']);
    assert.ok(moved(up[z], 0.45) > 0.01, `${z} brightens`);
  }
  const at = (/** @type {number} */ v) => PRIMARY_ZONES.map((z) => moved(up[z], v));
  const dark = at(0.1), bright = at(0.9);
  assert.ok(dark[0] > dark[2] + 0.01, `the dark most by lift: ${dark}`);
  assert.ok(bright[2] > bright[0] + 0.01, `the bright most by gain: ${bright}`);
  const middle = at(0.45);
  assert.ok(middle[1] > moved(up.gamma, 0.03) && middle[1] > moved(up.gamma, 0.97), 'the middle most by gamma');
  /* a color pushed: grey tinted that way, about as bright as it was */
  const warm = wheelAt(plain, 0, 0.5);
  for (const z of PRIMARY_ZONES) {
    const o = shown(withPrimaryWheels(null, { [z]: warm }), grey(0.45));
    assert.ok(o[0] > o[1] + 0.005 && o[0] > o[2] + 0.005, `${z} toward red: ${o}`);
  }
  /* beside the log wheels, before them, each kept when the other changes; the extremes are files the engine takes */
  let t = withPrimaryWheels(withWheels(null, { shadows: wheelAt(plain, 0.6, 0.4) }), { gain: warm });
  assert.deepEqual(elementsOf(t).map((e) => e.name), ['primary-wheels', 'adjust-tone']);
  t = withWheels(t, { shadows: { ...wheelsOf(t).shadows, m: 1.2 } });
  assert.ok(PRIMARY_ZONES.every((z) => ['r', 'g', 'b', 'm'].every((c) => Math.abs(primaryWheelsOf(t)[z][/** @type {'r'} */ (c)] - (z === 'gain' ? warm : plain)[/** @type {'r'} */ (c)]) < 1e-3)));
  for (const v of [-3, 5]) {
    const all = { r: v, g: v, b: v, m: v };
    assert.doesNotThrow(() => shown(withPrimaryWheels(null, { lift: all, gamma: all, gain: all }), grey(0.5)));
  }
  assert.ok(isEmptyLayer(withPrimaryWheels(up.lift, { lift: plain })));
});

test('what is measured of a picture: worn at a strength with the whole of it kept, before everything set by hand', () => {
  const whole = { slope: [1.2, 1, 0.9], offset: [-0.02, 0, 0.04], saturation: 1.3 };
  let t = withAdjust(null, { exposure: 0.4 });
  t = withMeasured(t, MATCH_OP, { whole, strength: 100, like: 'Beach & <sky> "2"' });
  t = withMeasured(t, BALANCE_OP, { whole, strength: 50 });
  assert.deepEqual(elementsOf(t).map((e) => e.name), ['balance', 'match', 'adjust'], 'balance, then the match, then the person’s');
  assert.deepEqual(measuredOf(t, BALANCE_OP), { whole, strength: 50 });
  assert.deepEqual(measuredOf(t, MATCH_OP), { whole, strength: 100, like: 'Beach & <sky> "2"' });
  /* the file does what the strength says */
  const half = shown(withMeasured(null, BALANCE_OP, { whole: { slope: [1, 1, 1], offset: [0, 0, 0.1], saturation: 1 }, strength: 50 }), [0.45, 0.45, 0.45]);
  const all = shown(withMeasured(null, BALANCE_OP, { whole: { slope: [1, 1, 1], offset: [0, 0, 0.1], saturation: 1 }, strength: 100 }), [0.45, 0.45, 0.45]);
  assert.ok(half[2] > half[0] + 0.02 && all[2] > half[2] + 0.02, `${half} ${all}`);
  assert.deepEqual(shown(withMeasured(null, BALANCE_OP, { whole, strength: 0 }), [0.45, 0.4, 0.3]).map((v) => Math.round(v * 1000)), shown(newCtf('x'), [0.45, 0.4, 0.3]).map((v) => Math.round(v * 1000)));
  /* an agent's balance, written without a strength, is worn whole; for another picture, all of them come off */
  const agent = setOp(newCtf('x'), 'balance', cdlXml('balance', { offset: [0.01, 0, -0.01] }));
  assert.equal(measuredOf(agent, BALANCE_OP)?.strength, 100);
  assert.deepEqual(elementsOf(withoutMeasured(t)).map((e) => e.name), ['adjust']);
  assert.equal(measuredOf(null, BALANCE_OP), null);
  assert.equal(elementsOf(withMeasured(t, MATCH_OP, null)).length, 2);
});

test('the saturation of the dark, the middle and the bright parts, each by itself', () => {
  const far = (/** @type {readonly number[]} */ v) => Math.max(...v) - Math.min(...v);
  const patches = { shadows: [0.13, 0.09, 0.07], midtones: [0.44, 0.39, 0.37], highlights: [0.8, 0.74, 0.72] };
  for (const [zone, patch] of Object.entries(patches)) {
    const gray = withZoneSaturation(null, { [zone]: -100 }), more = withZoneSaturation(null, { [zone]: 100 });
    assert.deepEqual(zoneSaturationOf(gray), { shadows: 0, midtones: 0, highlights: 0, [zone]: -100 });
    for (const [other, color] of Object.entries(patches)) {
      const plain = far(shown(newCtf('x'), color)), less = far(shown(gray, color)), up = far(shown(more, color));
      if (other === zone) assert.ok(less < plain * 0.35 && up > plain * 1.5, `${zone}: ${less} ${plain} ${up}`);
      else if (![zone, other].includes('midtones')) assert.ok(Math.abs(less - plain) < plain * 0.1, `${zone} leaves the ${other}: ${less} ${plain}`);
    }
  }
  const t = withAdjust(withZoneSaturation(withAdjust(null, { vibrance: 20 }), { shadows: 30 }), { saturation: 10 });
  assert.deepEqual(elementsOf(t).map((e) => e.name), ['adjust', 'zone-saturation', 'adjust-vibrance']);
  assert.deepEqual([zoneSaturationOf(t).shadows, adjustOf(t).saturation, adjustOf(t).vibrance], [30, 10, 20]);
  assert.ok(isEmptyLayer(withZoneSaturation(withZoneSaturation(null, { shadows: 30 }), { shadows: 0 })));
});

test('withCurves and withHueCurves reject non-monotone curves before writing invalid CTF XML', () => {
  assert.throws(
    () => withCurves(null, { master: [[0, 0], [0.4, 0.8], [0.7, 0.3], [1, 1]] }, 't'),
    /master curve:.*y coordinate less than the previous one/i,
  );
  assert.throws(
    () => withHueCurves(null, { hueHue: [[0, 0], [0.1666667, 0.1666667], [0.35, 0.63], [0.5, 0.5], [0.6666667, 0.6666667], [0.8333333, 0.8333333]] }, 't'),
    /hueHue curve:.*y coordinate less than the previous one/i,
  );
  assert.throws(
    () => withHueCurves(null, { satSat: [[0, 0], [0.4, 0.8], [0.7, 0.3], [1, 1]] }, 't'),
    /satSat curve:.*y coordinate less than the previous one/i,
  );
  // Valid monotone hueHue and master curves still serialize and parse back cleanly
  const okHue = withHueCurves(null, { hueHue: [[0, 0], [0.1666667, 0.2], [0.35, 0.42], [0.5, 0.5], [0.6666667, 0.6666667], [0.8333333, 0.8333333]] }, 't');
  assert.doesNotThrow(() => parseColorTransform(okHue, 't.ctf'));
  const okRgb = withCurves(null, { master: [[0, 0], [0.4, 0.5], [0.7, 0.75], [1, 1]] }, 't');
  assert.doesNotThrow(() => parseColorTransform(okRgb, 't.ctf'));
});
