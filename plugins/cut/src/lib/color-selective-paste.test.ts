import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  adjustOf,
  curvesOf,
  filterCtf,
  filterUrl,
  hslOf,
  primaryWheelsOf,
  wheelsOf,
  withAdjust,
  withChannelMixer,
  withContrastPivot,
  withCurves,
  withHsl,
  withMeasured,
  withPrimaryWheels,
  withWheels,
} from 'openfilm/color';
import { declared, type Motion } from '@openfilm/film/page';
import { clipFilter, clipLut, ownPath, type ColorClip, type ColorText } from './clip-color.ts';
import {
  ALL_COLOR_KEYS,
  STYLE_COLOR_KEYS,
  buildSelectiveColorPasteWrite,
  summarizeSelectiveOverwrite,
  type SelectiveColorKey,
} from './color-selective-paste.ts';

const STANDARD = {
  'looks/in-rec709.ctf': '<ProcessList version="2.5" id="in"></ProcessList>',
  'looks/out-rec709.ctf': '<ProcessList version="2.5" id="out"></ProcessList>',
};

const WARM_FILTER_URL = filterUrl('warm-cinema', 0.8);
const WARM_FILTER_TEXT = filterCtf('warm-cinema', 'Warm Cinema', { sat: 1.1 }, 0.8);

function makeReader(map: Record<string, string>): ColorText {
  const revisions = new Map<string, string | null>(Object.keys(map).map((k) => [k, `rev:${k}`]));
  return Object.assign((path: string) => (path in map ? map[path]! : null), { revisions });
}

test('style-only paste copies saturation, filter, curves, HSL, and Log wheel RGB while preserving target exposure, highlights, temperature, measured balance, and unchecked animations', () => {
  // Source A: rich style (look filter 80%, sat +16, HSL orange hue +8, S-curve, Log shadow cool RGB, primary gain)
  let aOwn = withAdjust(null, { saturation: 16, exposure: 0, highlights: 0, shadows: 0 }, 'shot-a');
  aOwn = withHsl(aOwn, { orange: { hue: 8 } }, 'shot-a');
  aOwn = withCurves(aOwn, { master: [[0, 0], [0.25, 0.2], [0.75, 0.82], [1, 1]] }, 'shot-a');
  aOwn = withWheels(aOwn, { shadows: { r: 0.9, g: 1, b: 1.15, m: 1 } }, 'shot-a');
  aOwn = withPrimaryWheels(aOwn, { gain: { r: 1.08, g: 1, b: 0.96, m: 1 } }, 'shot-a');

  // Target B: custom base exposure +1.05, highlights -16, shadows +12, temperature -14, measured Auto balance, and animated exposure + animated saturation
  let bOwn = withAdjust(null, { exposure: 1.05, highlights: -16, shadows: 12, temperature: -14, saturation: 4 }, 'shot-b');
  bOwn = withMeasured(bOwn, 'balance', { whole: { slope: [1.05, 1, 0.95], offset: [0, 0, 0], power: [1, 1, 1], saturation: 1 }, strength: 80 }, 'shot-b');
  const bMotion: Motion = {
    scale: [{ t: 0, v: 1 }, { t: 2, v: 1.1 }],
    'color-exposure': [{ t: 0, v: 0.8 }, { t: 2, v: 1.3 }],
    'color-highlights': [{ t: 0, v: -10 }, { t: 2, v: -25 }],
    'color-saturation': [{ t: 0, v: 2 }, { t: 2, v: 10 }],
  };

  // Target C: exposure -0.55, highlights -68, tint +4
  const cOwn = withAdjust(null, { exposure: -0.55, highlights: -68, tint: 4 }, 'shot-c');

  // Unselected Clip D: must never be touched
  const dOwn = withAdjust(null, { exposure: 2.0, saturation: -40 }, 'shot-d');

  const clipA: ColorClip = {
    id: 'a',
    style: `--of-lut: url(looks/in-rec709.ctf) url(looks/shot-a.ctf) url(looks/out-rec709.ctf) url(${WARM_FILTER_URL}); --of-grain: 0.25`,
  };
  const clipB: ColorClip = {
    id: 'b',
    style: '--of-lut: url(looks/in-rec709.ctf) url(looks/shot-b.ctf) url(looks/out-rec709.ctf); --of-local: 15 24 50 50 18 32 28 10 0 0 1',
  };
  const clipC: ColorClip = {
    id: 'c',
    style: '--of-lut: url(looks/in-rec709.ctf) url(looks/shot-c.ctf) url(looks/out-rec709.ctf)',
  };
  const clipD: ColorClip = {
    id: 'd',
    style: '--of-lut: url(looks/in-rec709.ctf) url(looks/shot-d.ctf) url(looks/out-rec709.ctf)',
  };

  const text = makeReader({
    ...STANDARD,
    'looks/shot-a.ctf': aOwn,
    'looks/shot-b.ctf': bOwn,
    'looks/shot-c.ctf': cOwn,
    'looks/shot-d.ctf': dOwn,
    [WARM_FILTER_URL]: WARM_FILTER_TEXT,
  });

  const styleSet = new Set<SelectiveColorKey>(STYLE_COLOR_KEYS);

  // 1. Overwrite summary must report saturation animation overwrite on B, and explicitly preserve B/C exposure & highlights.
  const report = summarizeSelectiveOverwrite(
    { clip: clipA },
    [{ clip: clipB, name: 'B · 暖光餐厅', motion: bMotion }, { clip: clipC, name: 'C · 日光街角' }],
    styleSet,
    text,
    true,
  );
  assert.equal(report.hasAnyChange, true);
  assert.equal(report.hasConflict, true, 'B saturation is overwritten');
  const bReport = report.targets.find((t) => t.clipId === 'b')!;
  assert.equal(bReport.overwrites.some((o) => o.key === 'saturation' && o.replacesAnimation), true);
  assert.equal(bReport.preserves.some((p) => p.key === 'exposure' && p.animated), true);
  assert.equal(bReport.preserves.some((p) => p.key === 'highlights' && p.animated), true);
  assert.equal(bReport.preserves.some((p) => p.key === 'shadows'), true);
  assert.equal(bReport.preserves.some((p) => p.key === 'local'), true);
  const cReport = report.targets.find((t) => t.clipId === 'c')!;
  assert.equal(cReport.overwrites.length, 0, 'C had no style overrides to replace');
  assert.equal(cReport.preserves.some((p) => p.key === 'exposure'), true);
  assert.equal(cReport.preserves.some((p) => p.key === 'highlights'), true);

  // 2. Build atomic ColorWrite for B and C (never touching D or A).
  const { write, changedClipIds } = buildSelectiveColorPasteWrite(
    { clip: clipA },
    [{ clip: clipB, motion: bMotion }, { clip: clipC }],
    styleSet,
    text,
    STANDARD,
  );
  assert.deepEqual(changedClipIds, ['b', 'c']);
  assert.equal(write.styles.some((s) => s.id === 'd' || s.id === 'a'), false);

  // Verify B's own layer: style applied, base correction & Log wheel shadows.m (from shadows +12) preserved!
  const bNextText = write.files.find((f) => f.clipId === 'b')!.text;
  const bAdj = adjustOf(bNextText);
  assert.equal(bAdj.exposure, 1.05, 'B exposure preserved');
  assert.equal(bAdj.highlights, -16, 'B highlights preserved');
  assert.equal(bAdj.shadows, 12, 'B shadows preserved even though Log shadow wheel RGB was copied!');
  assert.equal(bAdj.temperature, -14, 'B temperature preserved');
  assert.equal(bAdj.saturation, 16, 'B saturation copied from A');
  assert.equal(hslOf(bNextText)?.orange.hue, 8, 'B HSL orange hue copied');
  assert.deepEqual(curvesOf(bNextText).master, [[0, 0], [0.25, 0.2], [0.75, 0.82], [1, 1]]);
  assert.equal(wheelsOf(bNextText).shadows.r, 0.9, 'B Log wheel RGB copied');
  assert.equal(wheelsOf(bNextText).shadows.b, 1.15, 'B Log wheel RGB copied');
  assert.deepEqual(primaryWheelsOf(bNextText).gain, { r: 1.08, g: 1, b: 0.96, m: 1 });
  assert.ok(bNextText.includes('name="balance"'), 'B measured balance op preserved');

  // Verify B's style: filter + grain copied, local color preserved!
  const bStyle = write.styles.find((s) => s.id === 'b')!.style!;
  assert.equal(clipFilter({ id: 'b', style: bStyle })?.url, WARM_FILTER_URL);
  assert.equal(declared(bStyle, '--of-grain'), '0.25');
  assert.equal(declared(bStyle, '--of-local'), '15 24 50 50 18 32 28 10 0 0 1', 'B local color preserved');

  // Verify B's keyframes: scale, color-exposure, color-highlights preserved; color-saturation cleared!
  const bNextMotion = write.motions?.find((m) => m.id === 'b')?.motion;
  assert.ok(bNextMotion);
  assert.deepEqual(bNextMotion.scale, bMotion.scale);
  assert.deepEqual(bNextMotion['color-exposure'], bMotion['color-exposure']);
  assert.deepEqual(bNextMotion['color-highlights'], bMotion['color-highlights']);
  assert.equal(bNextMotion['color-saturation'], undefined);

  // Verify C: exposure -0.55, highlights -68, tint +4 preserved; style copied.
  const cNextText = write.files.find((f) => f.clipId === 'c')!.text;
  const cAdj = adjustOf(cNextText);
  assert.equal(cAdj.exposure, -0.55);
  assert.equal(cAdj.highlights, -68);
  assert.equal(cAdj.tint, 4);
  assert.equal(cAdj.saturation, 16);
  assert.equal(clipFilter({ id: 'c', style: write.styles.find((s) => s.id === 'c')!.style ?? undefined })?.url, WARM_FILTER_URL);
  assert.ok(write.base?.some((b) => b.id === 'a') && write.base?.some((b) => b.id === 'b') && write.base?.some((b) => b.id === 'c'));
  // Verify D wasn't touched at all
  assert.equal(adjustOf(text(ownPath(clipD))!).exposure, 2.0);
});

test('single-parameter paste onto one target changes only that parameter and never touches sibling targets or extra ops', () => {
  const aOwn = withAdjust(null, { exposure: 0.7, highlights: -42, contrast: 18 }, 'shot-a');
  let bOwn = withAdjust(null, { exposure: 1.05, highlights: -16, contrast: 10 }, 'shot-b');
  bOwn = withContrastPivot(bOwn, 0.35, 'shot-b');
  bOwn = withChannelMixer(bOwn, { matrix: [0.9, 0.1, 0, 0, 1, 0, 0, 0, 1], offset: [0, 0, 0] }, 'shot-b');
  const clipA: ColorClip = { id: 'a', style: '--of-lut: url(looks/in-rec709.ctf) url(looks/shot-a.ctf) url(looks/out-rec709.ctf)' };
  const clipB: ColorClip = { id: 'b', style: '--of-lut: url(looks/in-rec709.ctf) url(looks/shot-b.ctf) url(looks/out-rec709.ctf)' };
  const text = makeReader({ ...STANDARD, 'looks/shot-a.ctf': aOwn, 'looks/shot-b.ctf': bOwn });

  const { write, changedClipIds } = buildSelectiveColorPasteWrite(
    { clip: clipA },
    [{ clip: clipB }],
    new Set<SelectiveColorKey>(['highlights']),
    text,
    STANDARD,
  );
  assert.deepEqual(changedClipIds, ['b']);
  const nextB = write.files.find((f) => f.clipId === 'b')!.text;
  assert.equal(adjustOf(nextB).highlights, -42);
  assert.equal(adjustOf(nextB).exposure, 1.05);
  assert.equal(adjustOf(nextB).contrast, 10);
  assert.ok(nextB.includes('extra-channel-mixer'), 'unchecked extra channel mixer preserved');
  assert.ok(nextB.includes('contrast="0.35"'), 'unchecked contrast pivot preserved');
});

test('full paste copies LUT with skin protection and source keyframes, while preserving unselected local color unless explicitly checked', () => {
  const cubePath = 'looks/luts/Film-0123456789abcdef~70-85.cube';
  const basePath = 'looks/luts/Film-0123456789abcdef.cube';
  const cubeText = 'LUT_3D_SIZE 2\n' + '0 0 0\n'.repeat(8);
  const aOwn = withAdjust(null, { exposure: 0.4, saturation: 20 }, 'shot-a');
  const aMotion: Motion = { 'color-exposure': [{ t: 0, v: 0 }, { t: 2, v: 0.8 }] };
  const bOwn = withAdjust(null, { exposure: -1.0 }, 'shot-b');
  const clipA: ColorClip = {
    id: 'a',
    style: `--of-lut: url(looks/in-rec709.ctf) url(looks/shot-a.ctf) url(looks/out-rec709.ctf) url(${cubePath}); --of-local: 200 24 50 50 18 32 28 20 0 0 1`,
  };
  const clipB: ColorClip = {
    id: 'b',
    style: '--of-lut: url(looks/in-rec709.ctf) url(looks/shot-b.ctf) url(looks/out-rec709.ctf)',
  };
  const text = makeReader({
    ...STANDARD,
    'looks/shot-a.ctf': aOwn,
    'looks/shot-b.ctf': bOwn,
    [cubePath]: cubeText,
    [basePath]: cubeText,
  });

  const { write } = buildSelectiveColorPasteWrite(
    { clip: clipA, motion: aMotion },
    [{ clip: clipB }],
    new Set<SelectiveColorKey>(ALL_COLOR_KEYS),
    text,
    STANDARD,
  );
  const bStyle = write.styles.find((s) => s.id === 'b')!.style!;
  assert.equal(clipLut({ id: 'b', style: bStyle }), cubePath, 'skin-protected LUT path preserved');
  assert.equal(declared(bStyle, '--of-local'), undefined, 'local color not copied unless explicitly checked');
  assert.deepEqual(write.motions?.find((m) => m.id === 'b')?.motion['color-exposure'], aMotion['color-exposure']);

  // Now explicitly include local color -> copied cleanly.
  const withLocal = buildSelectiveColorPasteWrite(
    { clip: clipA, motion: aMotion },
    [{ clip: clipB }],
    new Set<SelectiveColorKey>(['local']),
    text,
    STANDARD,
  );
  const bLocalStyle = withLocal.write.styles.find((s) => s.id === 'b')!.style!;
  assert.equal(declared(bLocalStyle, '--of-local'), '200 24 50 50 18 32 28 20 0 0 1');
});

test('missing source LUT file throws explicitly rather than silently producing a partial write', () => {
  const clipA: ColorClip = { id: 'a', style: '--of-lut: url(looks/luts/Missing-0123456789abcdef.cube)' };
  const clipB: ColorClip = { id: 'b', style: undefined };
  const text = makeReader({ ...STANDARD });
  assert.throws(() => buildSelectiveColorPasteWrite({ clip: clipA }, [{ clip: clipB }], new Set<SelectiveColorKey>(['lut']), text, STANDARD), /Missing source LUT file/);
});

test('an unreadable source or second target layer stops the entire paste before writing defaults', () => {
  const clip = (id: string) => ({ id, style: `--of-lut: url(looks/in-rec709.ctf) url(looks/shot-${id}.ctf) url(looks/out-rec709.ctf)` });
  for (const missing of ['a', 'c']) {
    const layers = Object.fromEntries(['a', 'b', 'c'].filter(id => id !== missing).map(id => [
      `looks/shot-${id}.ctf`, withAdjust(null, { exposure: 1, saturation: id === 'a' ? 40 : 5 }, `shot-${id}`),
    ]));
    assert.throws(() => buildSelectiveColorPasteWrite({ clip: clip('a') }, [{ clip: clip('b') }, { clip: clip('c') }],
      new Set(['saturation']), makeReader({ ...STANDARD, ...layers }), STANDARD), new RegExp(`shot-${missing}.ctf`));
  }
});

test('an unchanged target in a mixed paste has no file, style or motion edit', () => {
  const a = { id: 'a', style: '--of-lut: url(looks/in-rec709.ctf) url(looks/shot-a.ctf) url(looks/out-rec709.ctf)' };
  const b = { id: 'b', style: '--of-lut: url(looks/in-rec709.ctf) url(looks/shot-b.ctf) url(looks/out-rec709.ctf)' };
  const c = { id: 'c', style: 'opacity: 0.8' };
  const text = makeReader({ ...STANDARD, 'looks/shot-a.ctf': withAdjust(null, { saturation: 12 }, 'shot-a'),
    'looks/shot-b.ctf': withAdjust(null, { saturation: 12, exposure: 1.05 }, 'shot-b') });
  const targets = [{ clip: b, name: 'B' }, { clip: c, name: 'C' }];
  const keys = new Set(STYLE_COLOR_KEYS);
  const summary = summarizeSelectiveOverwrite({ clip: a }, targets, keys, text);
  assert.deepEqual(summary.targets.map(t => t.noop), [true, false]);
  const { write, changedClipIds } = buildSelectiveColorPasteWrite({ clip: a }, targets, keys, text, STANDARD);
  assert.deepEqual(changedClipIds, ['c']);
  assert.deepEqual(write.styles.map(s => s.id), ['c']);
  assert.deepEqual(write.files.map(f => f.path), ['looks/shot-c.ctf']);
  assert.match(write.styles[0]!.style!, /in-rec709.ctf.*shot-c.ctf.*out-rec709.ctf/);
  assert.match(write.styles[0]!.style!, /opacity: 0.8/);
});

test('missing filter rejects the paste and shared inputs remain revision-checked after preview', () => {
  const lut = 'looks/luts/Film-0123456789abcdef.cube';
  const source = { clip: { id: 'a', style: `--of-lut: url(${WARM_FILTER_URL}) url(${lut})` } };
  const target = { clip: { id: 'b', style: undefined } };
  const keys = new Set<SelectiveColorKey>(['filter', 'lut']);
  assert.throws(() => buildSelectiveColorPasteWrite(source, [target], keys, makeReader({ [lut]: 'cube' }), STANDARD), /Missing source filter/);
  const text = makeReader({ [lut]: 'cube', [WARM_FILTER_URL]: WARM_FILTER_TEXT });
  const { write } = buildSelectiveColorPasteWrite(source, [target], keys, text, STANDARD);
  const revisions = new Map(write.base?.find(b => b.id === 'a')?.revisions);
  assert.equal(revisions.get(lut), `rev:${lut}`);
  assert.equal(revisions.get(WARM_FILTER_URL), `rev:${WARM_FILTER_URL}`);
});

test('animation-only paste detects stale keyframes even when CSS animation names are unchanged', async () => {
  const { canWriteColorFiles } = await import('./clip-color.ts');
  const a = { id: 'a', style: 'animation: a--color-exposure 2s linear both' };
  const b = { id: 'b', style: 'animation: b--color-exposure 2s linear both' };
  const motion = (v: number): Motion => ({ 'color-exposure': [{ t: 0, v }, { t: 2, v: 1 }] });
  const source = { clip: a, motion: motion(0.5) };
  const target = { clip: b, motion: { ...motion(0.2), scale: [{ t: 0, v: 1 }] }, name: 'B' };
  const text = makeReader(STANDARD);
  const keys = new Set<SelectiveColorKey>(['exposure']);
  const report = summarizeSelectiveOverwrite(source, [target], keys, text);
  assert.equal(report.targets[0]!.overwrites[0]!.replacesAnimation, true);
  const { write } = buildSelectiveColorPasteWrite(source, [target], keys, text, STANDARD);
  assert.deepEqual(write.motions?.[0]?.motion, { ...motion(0.5), scale: target.motion.scale });
  assert.equal(canWriteColorFiles(write, [a, b], id => id === 'a' ? source.motion : target.motion), true);
  assert.equal(canWriteColorFiles(write, [a, b], id => id === 'a' ? motion(0.9) : target.motion), false);
  assert.equal(canWriteColorFiles(write, [a, b], id => id === 'a' ? source.motion : { ...target.motion, scale: [{ t: 0, v: 2 }] }), false);
});
