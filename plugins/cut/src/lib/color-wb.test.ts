import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import {
  adjustOf,
  curvesOf,
  hslOf,
  primaryWheelsOf,
  wheelsOf,
  withAdjust,
  withChannelMixer,
  withCurves,
  withHsl,
  withPrimaryWheels,
  withWheels,
} from 'openfilm/color';
import { declared, type Motion } from '@openfilm/film/page';
import { clipLut, ownPath, type ColorClip, type ColorText } from './clip-color.ts';
import { buildWhiteBalanceWrite } from './color-wb.ts';

const IN_REC709 = readFileSync(new URL(import.meta.resolve('openfilm/color/transforms/in-rec709.ctf')), 'utf8');
const OUT_REC709 = readFileSync(new URL(import.meta.resolve('openfilm/color/transforms/out-rec709.ctf')), 'utf8');
const STANDARD = { 'looks/in-rec709.ctf': IN_REC709, 'looks/out-rec709.ctf': OUT_REC709 };

function makeReader(map: Record<string, string>): ColorText {
  const revisions = new Map<string, string | null>(Object.keys(map).map((k) => [k, `rev:${k}`]));
  return Object.assign((path: string) => (path in map ? map[path]! : null), { revisions });
}

test('buildWhiteBalanceWrite updates ONLY temperature and tint, leaving extreme exposure, HSL, curves, wheels, mixer, LUT, and local color untouched', () => {
  let layer = withAdjust(null, { exposure: 4, contrast: 22, highlights: -30, shadows: 18, saturation: 14, temperature: 10, tint: -5 }, 'shot-a');
  layer = withHsl(layer, { orange: { hue: 12, saturation: -8 } }, 'shot-a');
  layer = withCurves(layer, { master: [[0, 0], [0.5, 0.58], [1, 1]] }, 'shot-a');
  layer = withWheels(layer, { shadows: { r: 0.92, g: 1, b: 1.1, m: 1.144 } }, 'shot-a');
  layer = withPrimaryWheels(layer, { gain: { r: 1.05, g: 1, b: 0.95, m: 1 } }, 'shot-a');
  layer = withChannelMixer(layer, { matrix: [0.95, 0.05, 0, 0, 1, 0, 0, 0, 1], offset: [0, 0, 0] }, 'shot-a');

  const clip: ColorClip = {
    id: 'a',
    style: '--of-lut: url(looks/in-rec709.ctf) url(looks/shot-a.ctf) url(looks/out-rec709.ctf) url(looks/luts/Film-0123456789abcdef~70-80.cube); --of-grain: 0.3; --of-local: 15 24 50 50 18 32 28 10 0 0 1',
  };
  const motion: Motion = {
    'color-exposure': [{ t: 0, v: 3.5 }, { t: 2, v: 4.0 }],
  };
  const text = makeReader({ ...STANDARD, 'looks/shot-a.ctf': layer });

  const res = buildWhiteBalanceWrite(clip, text, motion, 1, 1 / 25, [168, 156, 140], 'original', STANDARD);
  assert.equal(res.unchanged, false);
  assert.equal(res.blocked, false);
  assert.ok(res.temperature < 0, 'warm cast corrected cooler');
  assert.ok(res.write);
  assert.equal(res.write.motions, undefined, 'unrelated exposure keyframes untouched');

  const nextText = res.write.files.find((f) => f.path === ownPath(clip))!.text;
  const adj = adjustOf(nextText);
  assert.equal(adj.temperature, res.temperature);
  assert.equal(adj.tint, res.tint);
  assert.equal(adj.exposure, 4);
  assert.equal(adj.contrast, 22);
  assert.equal(adj.highlights, -30);
  assert.equal(adj.shadows, 18);
  assert.equal(adj.saturation, 14);
  assert.equal(hslOf(nextText)?.orange.hue, 12);
  assert.deepEqual(curvesOf(nextText).master, [[0, 0], [0.5, 0.58], [1, 1]]);
  assert.equal(wheelsOf(nextText).shadows.b, 1.1);
  assert.deepEqual(primaryWheelsOf(nextText).gain, { r: 1.05, g: 1, b: 0.95, m: 1 });
  assert.ok(nextText.includes('extra-channel-mixer'));

  const nextStyle = res.write.styles.find((s) => s.id === 'a')!.style!;
  assert.equal(clipLut({ id: 'a', style: nextStyle }), 'looks/luts/Film-0123456789abcdef~70-80.cube');
  assert.equal(declared(nextStyle, '--of-grain'), '0.3');
  assert.equal(declared(nextStyle, '--of-local'), '15 24 50 50 18 32 28 10 0 0 1');
});

test('buildWhiteBalanceWrite respects temperature keyframes when playhead is on vs off the clip', () => {
  const clip: ColorClip = {
    id: 'k',
    style: '--of-lut: url(looks/in-rec709.ctf) url(looks/shot-k.ctf) url(looks/out-rec709.ctf)',
  };
  const layer = withAdjust(null, { exposure: 0.5 }, 'shot-k');
  const motion: Motion = {
    'color-temperature': [{ t: 0, v: 0 }, { t: 2, v: 20 }],
    'color-exposure': [{ t: 0, v: 0.2 }, { t: 2, v: 0.8 }],
  };
  const text = makeReader({ ...STANDARD, 'looks/shot-k.ctf': layer });

  // Playhead off clip -> blocked, nothing written.
  const off = buildWhiteBalanceWrite(clip, text, motion, null, 1 / 25, [168, 156, 140], 'original', STANDARD);
  assert.equal(off.blocked, true);
  assert.equal(off.write, null);

  // Playhead at t=1 -> writes keyframe at t=1 for temperature, static tint in file, exposure keyframes untouched.
  const on = buildWhiteBalanceWrite(clip, text, motion, 1, 1 / 25, [168, 156, 140], 'original', STANDARD);
  assert.equal(on.blocked, false);
  assert.ok(on.write?.motions?.length === 1);
  const nextMotion = on.write.motions[0]!.motion;
  assert.ok(nextMotion['color-temperature']!.some((k) => k.t === 1 && k.v === on.temperature));
  assert.deepEqual(nextMotion['color-exposure'], motion['color-exposure']);
});

test('buildWhiteBalanceWrite returns unchanged=true for an already-neutral pixel without creating a write', () => {
  const clip: ColorClip = { id: 'n', style: undefined };
  const text = makeReader({ ...STANDARD });
  const res = buildWhiteBalanceWrite(clip, text, {}, 0, 1 / 25, [128, 128, 128], 'original', STANDARD);
  assert.equal(res.unchanged, true);
  assert.equal(res.write, null);
});

test('an unreadable existing grade cannot be replaced by an eyedropper write', () => {
  const clip = { id: 'a', style: '--of-lut: url(looks/in-rec709.ctf) url(looks/shot-a.ctf) url(looks/out-rec709.ctf)' };
  assert.throws(() => buildWhiteBalanceWrite(clip, makeReader(STANDARD), {}, 1, 1 / 25, [168, 156, 140], 'original', STANDARD), /shot-a.ctf/);
});
