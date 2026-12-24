import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { compile, measuredOf, parseColorTransform, withMeasured, withoutMeasured, withAdjust, adjustOf, elementsOf, type Cdl } from 'openfilm/color';
import { autoCdl, matchCdl, pixelsOf, through, withoutBars, type Grade, type Picture } from './auto-color.ts';

const file = (name: string) => readFileSync(new URL(`../../../../packages/openfilm/src/color/transforms/${name}`, import.meta.url), 'utf8');
const into = compile(parseColorTransform(file('in-rec709.ctf'), 'in-rec709.ctf')) as Grade;
const out = compile(parseColorTransform(file('out-rec709.ctf'), 'out-rec709.ctf')) as Grade;
/** A scene: greys from dark to bright and a few colors, each channel's light times `gain`, squeezed toward grey by `flat`. */
function scene({ gain = [1, 1, 1], flat = 1, vivid = 1 }: { gain?: number[]; flat?: number; vivid?: number } = {}): Float32Array {
  const px: number[] = [];
  const add = (c: number[]) => px.push(...c.map((v, k) => { const l = 0.5 * (1 - flat) + flat * v; return Math.min(1, (l ** 2.4 * gain[k]!) ** (1 / 2.4)); }));
  for (let i = 0; i < 900; i++) { const v = 0.04 + 0.86 * ((i % 100) / 99); add([v, v, v]); }
  for (let i = 0; i < 300; i++) { const v = 0.25 + 0.4 * ((i % 50) / 49), k = 0.18 * vivid; add(i % 3 === 0 ? [v + k, v, v - k] : i % 3 === 1 ? [v - k, v, v + k] : [v, v + k, v - k]); }
  return Float32Array.from(px);
}
const after = (rgb: Float32Array, c: Cdl) => through(through(through(rgb, into), compile([{ type: 'cdl', style: 'FwdNoClamp', slope: c.slope, offset: c.offset, power: [1, 1, 1], saturation: c.saturation }] as never) as Grade), out);
const middle = (rgb: Float32Array) => { const l: number[] = []; for (let i = 0; i < rgb.length; i += 3) l.push(0.2126 * rgb[i]! + 0.7152 * rgb[i + 1]! + 0.0722 * rgb[i + 2]!); l.sort((a, b) => a - b); return { low: l[Math.round(l.length * 0.02)]!, median: l[l.length >> 1]!, high: l[Math.round(l.length * 0.98) - 1]! }; };
/** A grey of the scene: what it is after. */
const grey = (rgb: Float32Array) => [rgb[150]!, rgb[151]!, rgb[152]!];

test('Auto: a cast goes, a dark picture comes up, a flat one gets its ends back; one that is right stays', () => {
  const warm = scene({ gain: [1.35, 1, 0.7] });
  const fixed = after(warm, autoCdl(warm, into, out));
  const off = (c: number[]) => Math.max(...c) - Math.min(...c);
  assert.ok(off(grey(warm)) > 0.1 && off(grey(fixed)) < 0.05, `${grey(warm)} → ${grey(fixed)}`);
  /* a cast stronger than any light is off by is taken down as it is, not turned into another one */
  const yellow = scene({ gain: [1.6, 1, 0.12] });
  const [r, g, b] = grey(after(yellow, autoCdl(yellow, into, out))) as [number, number, number];
  assert.ok(r > g - 0.02 && g > b, `still warm, not green: ${r} ${g} ${b}`);

  const dark = scene({ gain: [0.25, 0.25, 0.25] });
  const lit = after(dark, autoCdl(dark, into, out));
  assert.ok(middle(lit).median > middle(dark).median + 0.07, `${middle(dark).median} → ${middle(lit).median}`);
  assert.ok(middle(lit).high < 0.97, 'nothing blown');

  const flat = scene({ flat: 0.45, vivid: 0.5 });
  const cdl = autoCdl(flat, into, out);
  const crisp = after(flat, cdl);
  assert.ok(middle(crisp).high - middle(crisp).low > middle(flat).high - middle(flat).low + 0.08);
  assert.ok(cdl.saturation > 1.1, 'its color back');

  const fine = scene();
  const same = after(fine, autoCdl(fine, into, out));
  assert.ok(Math.abs(middle(same).median - middle(fine).median) < 0.04 && off(grey(same)) < 0.02);
  /* black and white stays black and white */
  const bw = Float32Array.from(Array.from({ length: 900 }, (_, i) => 0.1 + 0.6 * (Math.floor(i / 3) / 299)));
  assert.equal(autoCdl(bw, into, out).saturation, 1);
});

test('a match brings a picture’s light and color to another’s', () => {
  const mine = scene({ gain: [0.5, 0.55, 0.8] }), theirs = scene({ gain: [1.1, 1, 0.75] });
  const work = (px: Float32Array) => through(px, into);
  const got = after(mine, matchCdl(work(mine), work(theirs)));
  for (const i of [150, 1500, 2850]) for (let c = 0; c < 3; c++) assert.ok(Math.abs(got[i + c]! - theirs[i + c]!) < 0.05, `pixel ${i}: ${got.slice(i, i + 3)} for ${theirs.slice(i, i + 3)}`);
  /* a dull one gets as much color */
  const dull = scene({ vivid: 0.55 }), vivid = scene();
  assert.ok(matchCdl(work(dull), work(vivid)).saturation > 1.25);
});

test('what was measured is worn at a strength and turned up again, before what is set by hand', () => {
  const whole = { slope: [1.2, 1.2, 1.2], offset: [-0.08, -0.1, -0.05], saturation: 1.2 };
  let text = withMeasured(withAdjust(null, { exposure: 0.5 }, 'shot-a'), 'match', { whole, strength: 100 });
  text = withMeasured(text, 'balance', { whole, strength: 50 });
  assert.deepEqual(elementsOf(text).map((e) => e.name), ['balance', 'match', 'adjust']);
  assert.deepEqual(measuredOf(text, 'balance'), { whole, strength: 50 });
  const half = parseColorTransform(text, 'x.ctf')[0] as unknown as Cdl;
  assert.deepEqual([half.slope[0], half.offset[1], half.saturation], [1.1, -0.05, 1.1]);
  text = withMeasured(text, 'balance', { ...measuredOf(text, 'balance')!, strength: 0 });
  assert.deepEqual(measuredOf(text, 'balance'), { whole, strength: 0 }, 'turned all the way down it is still known');
  text = withMeasured(text, 'balance', null);
  assert.deepEqual(elementsOf(text).map((e) => e.name), ['match', 'adjust']);
  assert.deepEqual(elementsOf(withoutMeasured(text)).map((e) => e.name), ['adjust']);
  assert.equal(adjustOf(text).exposure, 0.5);
  /* what it was matched to, whatever its name is made of */
  const like = 'Night <A> & "B".mp4';
  assert.equal(measuredOf(withMeasured(text, 'match', { whole, strength: 70, like }), 'match')?.like, like);
  /* one another tool wrote, with no strength said: worn whole */
  assert.equal(measuredOf(text.replace(/ *<Description>100 %[^<]*<\/Description>\n/, ''), 'match')?.strength, 100);
});

test('the pixels looked at: the bars at a picture’s edges are none of it, several pictures count alike', () => {
  const w = 60, h = 40, rgb = new Float32Array(w * h * 3);
  for (let y = 0; y < h; y++) for (let x = 20; x < 40; x++) rgb.fill(0.5, (y * w + x) * 3, (y * w + x) * 3 + 3);
  const p: Picture = { w, h, rgb };
  assert.deepEqual([withoutBars(p).w, withoutBars(p).h], [20, 40]);
  assert.ok(pixelsOf([p]).every((v) => v === 0.5));
  const big: Picture = { w: 300, h: 200, rgb: new Float32Array(300 * 200 * 3).fill(0.2) };
  const taken = pixelsOf([big, { ...big, rgb: big.rgb.map(() => 0.8) }]);
  assert.ok(taken.length / 3 <= 6001);
  assert.ok(Math.abs([...taken].filter((v) => v > 0.5).length / taken.length - 0.5) < 0.01);
});
