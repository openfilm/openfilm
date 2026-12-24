import { test } from 'node:test';
import assert from 'node:assert/strict';
import { toneOfColor, toneOfPixels, type CoverTone } from './cover-tone.ts';

type Rgb = [red: number, green: number, blue: number];
const rgb = (hex: string): Rgb => [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16)) as Rgb;
/** A picture's pixels, each row given as its colours from left to right. */
const pixels = (rows: string[][]) => ({ data: rows.flat().flatMap((hex) => [...rgb(hex), 255]), width: rows[0]!.length });
const toneOf = (rows: string[][]) => { const { data, width } = pixels(rows); return toneOfPixels(data, width)!; };
const said = ({ ground }: CoverTone) => { const [l, c, h] = /^oklch\(([\d.]+) ([\d.]+) ([\d.]+)\)$/.exec(ground)!.slice(1).map(Number); return { l: l!, c: c!, h: h! }; };

/** A ground as the screen draws it (sRGB, 0 to 1). */
function drawn(tone: CoverTone): Rgb {
  const { l, c, h } = said(tone);
  const a = c * Math.cos((h * Math.PI) / 180), b = c * Math.sin((h * Math.PI) / 180);
  const [long, medium, short] = [l + 0.3963377774 * a + 0.2158037573 * b, l - 0.1055613458 * a - 0.0638541728 * b, l - 0.0894841775 * a - 1.291485548 * b].map((x) => x ** 3) as Rgb;
  return [
    4.0767416621 * long - 3.3077115913 * medium + 0.2309699292 * short,
    -1.2684380046 * long + 2.6097574011 * medium - 0.3413193965 * short,
    -0.0041960863 * long - 0.7034186147 * medium + 1.707614701 * short,
  ].map((x) => { const v = Math.min(1, Math.max(0, x)); return v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055; }) as Rgb;
}
const luminance = (colour: Rgb) => { const [r, g, b] = colour.map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)) as Rgb; return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
const contrast = (one: Rgb, other: Rgb) => { const [a, b] = [luminance(one), luminance(other)]; return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05); };

test('a light cover keeps its own ground, under dark words', () => {
  const tone = toneOf([['#efe9da', '#efe9da', '#c8321e', '#c8321e'], ['#efe9da', '#efe9da', '#c8321e', '#c8321e']]);
  assert.equal(tone.light, true);
  assert.ok(drawn(tone).every((c, i) => Math.abs(c - rgb('#efe9da')[i]! / 255) < 0.01), tone.ground);
});

test('any other is taken down under white words, in the colour it had', () => {
  const red = toneOf([['#b03a2e', '#b03a2e', '#ffffff', '#ffffff']]);
  assert.equal(red.light, false);
  assert.ok(said(red).l <= 0.28 && said(red).c > 0.03, red.ground);
  assert.ok(Math.abs(said(red).h - 30) < 12, red.ground);
  /* a night stays as dark as it is; black is not quite black, so the banner still has an edge on a dark page */
  assert.ok(said(toneOf([['#0c1a2e', '#0c1a2e', '#0c1a2e', '#0c1a2e']])).l < 0.23);
  assert.equal(said(toneOf([['#000000', '#000000', '#000000', '#000000']])).l, 0.16);
});

test('a grey is given no colour', () => {
  assert.ok(said(toneOf([['#808080', '#808080', '#808080', '#808080']])).c < 0.005);
});

test('it is the ground at the left edge: not what else is in the picture, nor a face or lettering that reaches the edge', () => {
  const night = ['#14213d', '#14213d'], day = ['#fca311', '#fca311', '#fca311', '#fca311', '#fca311', '#fca311'];
  const blue = toneOf([[...night, ...day], [...night, ...day]]);
  assert.ok(said(blue).h > 240 && said(blue).h < 290, blue.ground);
  /* one row in three of the edge is a face's */
  const face = ['#d99a78', '#d99a78'];
  assert.deepEqual(toneOf([[...night, ...day], [...face, ...day], [...night, ...day]]), blue);
});

test('the words read on any ground: the title, and the quiet ones beside it', () => {
  const steps = [0, 51, 102, 153, 204, 255];
  for (const r of steps) for (const g of steps) for (const b of steps) {
    const tone = toneOfColor(`#${[r, g, b].map((c) => c.toString(16).padStart(2, '0')).join('')}`)!;
    const ground = drawn(tone);
    /* CommunityHome.module.css .hero: --words and --quiet, on a dark ground and on a light one */
    const [words, quiet, alpha] = tone.light ? [rgb('#16171a').map((c) => c / 255) as Rgb, 0, 0.62] : [[1, 1, 1] as Rgb, 1, 0.74];
    assert.ok(contrast(words, ground) >= 7, `words on ${tone.ground}: ${contrast(words, ground)}`);
    const over = ground.map((c) => c * (1 - alpha) + quiet * alpha) as Rgb;
    assert.ok(contrast(over, ground) >= 4.5, `quiet words on ${tone.ground}: ${contrast(over, ground)}`);
  }
});

test('no picture and no colour give no ground', () => {
  assert.equal(toneOfPixels([], 16), null);
  assert.equal(toneOfColor('red'), null);
});
