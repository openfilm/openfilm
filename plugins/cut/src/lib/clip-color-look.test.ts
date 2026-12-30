import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Motion } from '@openfilm/film/page';
import { captureLookPreset, exportLookPresetJson, readLookPresetJson } from './look-transfer.ts';
import { momentOf, momentWrite } from './color-moment.ts';
import { numbersAt } from './color-keys.ts';
import {
  applyLookWrite,
  composeColorWrites,
  draftOf,
  lutBasePath,
  lutStrengthOf,
  lutStrengthPath,
  lutStrengthWrite,
  lutWrite,
  ownPath,
  type ColorClip,
  type ColorText,
} from './clip-color.ts';
import {
  LAYER_OP_ORDER,
  OFFICIAL_LOOKS,
  PLAIN_CURVE,
  adjustOf,
  chainOf,
  chainOrderIssues,
  compile,
  cubeText,
  curvesOf,
  elementsOf,
  hslOf,
  hueCurvesOf,
  isImportedLut,
  mixProtectedCubeText,
  movingGrade,
  parseCube,
  primaryWheelsOf,
  sha256Hex,
  validateLookPreset,
  wheelsOf,
  withPrimaryWheels,
  withWheels,
  withAdjust,
  withCurves,
} from 'openfilm/color';

const STANDARD = { 'looks/in-rec709.ctf': '<in/>', 'looks/out-rec709.ctf': '<out/>' };

test('primary wheels at the playhead round-trip separately from Log and replace just their own keys', async () => {
  const clip = { id: 'a', style: '--of-lut: url(looks/in-rec709.ctf) url(looks/shot-a.ctf) url(looks/out-rec709.ctf)' };
  const log = { shadows: { r: 1.1, g: 1, b: 1, m: 1 } };
  const primary = {
    lift: { r: 1.1, g: 1.2, b: 0.9, m: 0.8 },
    gamma: { r: 0.8, g: 1.3, b: 0.7, m: 1.1 },
    gain: { r: 1.3, g: 1.2, b: 1.1, m: 0.9 },
  };
  const source = withPrimaryWheels(withWheels(null, log), { gamma: primary.gamma, gain: primary.gain });
  const now = momentOf(clip, { 'color-lift': [{ t: 0, v: [1, 1, 1, 1] }, { t: 2, v: [1.2, 1.4, 0.8, 0.6] }] }, 1, () => source, () => null, STANDARD);
  const read = (path: string) => now.files.find((f) => f.path === path)?.text;
  const captured = captureLookPreset([now.clip], read, { name: 'Primary', includes: { primaryWheels: true } });
  assert.deepEqual(captured.primaryWheels, primary);
  assert.equal(captured.wheels, undefined);
  const file = new File([exportLookPresetJson(captured)], 'primary.oflook.json');
  const checked = validateLookPreset(await readLookPresetJson(file, 'size'));
  assert.ok(checked.ok);
  const kept: Motion = { 'color-wheel-shadows': [{ t: 0, v: [1, 1, 1] }] };
  const motion: Motion = { ...kept, 'color-lift': [{ t: 0, v: [1, 1, 1, 1] }], 'color-gamma': [{ t: 0, v: [1, 1, 1, 1] }], 'color-gain': [{ t: 0, v: [1, 1, 1, 1] }] };
  const { write } = applyLookWrite([clip], () => withWheels(null, log), checked.preset, STANDARD, { motions: [motion] });
  const saved = write.files.find((f) => f.path === ownPath(clip))!.text;
  assert.deepEqual(primaryWheelsOf(saved), primary);
  assert.deepEqual(wheelsOf(saved).shadows, log.shadows);
  assert.deepEqual(write.motions, [{ id: 'a', motion: kept }]);
  const legacy = applyLookWrite([clip], () => saved, { adjust: { exposure: 1 } }, STANDARD, { motions: [motion] });
  assert.deepEqual(primaryWheelsOf(legacy.write.files.find((f) => f.path === ownPath(clip))!.text), primary);
  assert.equal(legacy.write.motions, undefined);
  const partial = applyLookWrite([clip], () => saved, { primaryWheels: { lift: { m: 1.25 } } }, STANDARD, { motions: [motion] });
  assert.deepEqual(primaryWheelsOf(partial.write.files.find((f) => f.path === ownPath(clip))!.text), { ...primary, lift: { ...primary.lift, m: 1.25 } });
  assert.deepEqual(partial.write.motions?.[0]?.motion, { ...kept, 'color-gamma': motion['color-gamma'], 'color-gain': motion['color-gain'] });
  for (const invalid of [{ shadows: { r: 1 } }, { lift: { m: 2 } }, { gamma: { a: 1 } }, { gain: { b: NaN } }]) {
    assert.equal(validateLookPreset({ ...captured, primaryWheels: invalid }).ok, false);
  }
});

test('protected LUT capture, JSON import and apply keep the original and replay once at the playhead strength', async () => {
  const { captureLookLut } = await import('./look-transfer.ts');
  const text = 'LUT_3D_SIZE 2\n' + '1 1 1\n'.repeat(8);
  const sha256 = await sha256Hex(text);
  const path = `looks/luts/White-${sha256.slice(0, 16)}.cube`;
  const source = (p: string) => p === path ? text : 'LUT_3D_SIZE 2\n' + '0 0 0\n'.repeat(8);
  const lut = await captureLookLut(path.replace('.cube', '~20-100.cube'), source, 70);
  assert.deepEqual(lut, { name: 'White.cube', sha256, strength: 0.7, skin: 100, text });
  const clip = { id: 'a', style: undefined };
  const captured = captureLookPreset([clip], () => null, { name: 'Skin', lut });
  const checked = validateLookPreset(JSON.parse(exportLookPresetJson(captured)));
  assert.ok(checked.ok);
  assert.equal(checked.preset.lut.skin, 100);
  const { write } = applyLookWrite([clip], () => null, checked.preset, STANDARD, { lutPath: path });
  const derived = path.replace('.cube', '~70-100.cube');
  assert.deepEqual(chainOf(write.styles[0]!.style), [derived]);
  assert.equal(write.files.find((f) => f.path === path)?.text, text);
  const run = compile(parseCube(write.files.find((f) => f.path === derived)!.text));
  const output = [0, 0, 0];
  run(0.75, 0.5, 0.375, output);
  assert.deepEqual(output, [0.75, 0.5, 0.375]);
  run(0, 0, 0, output);
  assert.ok(output.every((v) => Math.abs(v - 0.7) < 1e-5));
  const worn = { id: 'a', style: write.styles[0]!.style! };
  const retuned = lutStrengthWrite([worn], (p) => write.files.find((f) => f.path === p)?.text, 0.4);
  assert.deepEqual(chainOf(retuned.styles[0]!.style), [path.replace('.cube', '~40-100.cube')]);
  const retunedRun = compile(parseCube(retuned.files[0]!.text));
  retunedRun(0.75, 0.5, 0.375, output);
  assert.deepEqual(output, [0.75, 0.5, 0.375]);
  retunedRun(0, 0, 0, output);
  assert.ok(output.every((v) => Math.abs(v - 0.4) < 1e-5));
  assert.deepEqual(lutStrengthWrite([worn], (p) => p === derived ? text : null, 0.4), { files: [], styles: [] });
  for (const skin of [101, -1, '20', NaN]) assert.equal(validateLookPreset({ ...captured, lut: { ...lut, skin } }).ok, false);
});

function makeNonTrivialCube(size = 5): string {
  const lut = new Float32Array(size ** 3 * 3);
  let k = 0;
  for (let b = 0; b < size; b++) {
    const zb = b / (size - 1);
    for (let g = 0; g < size; g++) {
      const yg = g / (size - 1);
      for (let r = 0; r < size; r++) {
        const xr = r / (size - 1);
        lut[k++] = Math.min(1, xr * 0.8 + 0.05);
        lut[k++] = Math.min(1, yg * 0.95 + 0.02);
        lut[k++] = Math.min(1, zb * 0.7 + 0.1 * xr);
      }
    }
  }
  return cubeText({ size, lut }, 'Teal Test');
}

test('lutStrengthOf / lutBasePath / lutStrengthPath round-trip and handle boundaries', () => {
  const base = 'looks/luts/Teal-0123456789abcdef.cube';
  assert.equal(lutStrengthOf(base), 1);
  assert.equal(lutBasePath(base), base);
  assert.equal(lutStrengthPath(base, 1), base);

  const p50 = lutStrengthPath(base, 0.5);
  assert.equal(p50, 'looks/luts/Teal-0123456789abcdef-k50.cube');
  assert.equal(lutStrengthOf(p50), 0.5);
  assert.equal(lutBasePath(p50), base);
  assert.equal(lutStrengthPath(p50, 0.25), 'looks/luts/Teal-0123456789abcdef-k25.cube');

  const p0 = lutStrengthPath(base, 0);
  assert.equal(p0, 'looks/luts/Teal-0123456789abcdef-k0.cube');
  assert.equal(lutStrengthOf(p0), 0);
  assert.equal(lutBasePath(p0), base);

  assert.equal(lutStrengthOf('looks/luts/Teal-0123456789abcdef-k100.cube'), 1);
  assert.equal(lutStrengthOf('looks/luts/Teal-0123456789abcdef-k150.cube'), 1);
});

for (const suffix of ['-k70', '~70-0', '~70-100']) test(`lutStrengthWrite: ${suffix} needs the original to retune from 70% to 40%`, () => {
  const raw = 'LUT_3D_SIZE 2\n' + '1 1 1\n'.repeat(8);
  const base = 'looks/luts/White-0123456789abcdef.cube';
  const path = base.replace('.cube', `${suffix}.cube`);
  const baked = mixProtectedCubeText(raw, 70, suffix.endsWith('-100') ? 100 : 0);
  const clips = [{ id: 'a', style: `--of-lut: url(${path})` }];
  const black = (text: string) => {
    const rgb: number[] = [];
    compile(parseCube(text))(0, 0, 0, rgb);
    return rgb.map(v => Math.round(v * 100));
  };
  assert.deepEqual(black(baked), [70, 70, 70]);
  const retuned = lutStrengthWrite(clips, p => p === base ? raw : p === path ? baked : null, 0.4);
  assert.deepEqual(black(retuned.files[0]!.text), [40, 40, 40]);
  const missing = lutStrengthWrite(clips, p => p === path ? baked : null, 0.4);
  assert.deepEqual(missing.files.map(f => black(f.text)), []);
  assert.deepEqual(missing.styles, []);
});

test('lutStrengthWrite: 0.5 mixes & preserves base, 0 is strict identity, 1 restores base, non-LUT clips untouched, out-of-range throws', () => {
  const basePath = 'looks/luts/Teal-0123456789abcdef.cube';
  const cube = makeNonTrivialCube(5);
  const clipA: ColorClip = { id: 'a', style: `--of-lut: url(${basePath})` };
  const clipPlain: ColorClip = { id: 'b', style: 'opacity: 0.9' };

  // Composing with lutWrite supplies the original before the derived -k50 is made.
  const composed50 = composeColorWrites(
    [{ id: 'a', style: undefined }, clipPlain],
    [
      (cur) => lutWrite([cur[0]!], { path: basePath, text: cube }),
      (cur, curText) => lutStrengthWrite(cur, curText, 0.5),
    ],
  );
  assert.equal(composed50.styles.length, 1);
  assert.equal(composed50.styles[0]!.id, 'a');
  const chain50 = chainOf(composed50.styles[0]!.style);
  assert.deepEqual(chain50.filter(isImportedLut), ['looks/luts/Teal-0123456789abcdef-k50.cube']);
  assert.ok(composed50.files.some((f) => f.path === basePath), 'base LUT file present');
  assert.ok(composed50.files.some((f) => f.path === 'looks/luts/Teal-0123456789abcdef-k50.cube'), '-k50 derived LUT present');

  // The derived file alone cannot serve as an original, even for an unprotected LUT.
  const k80Path = lutStrengthPath(basePath, 0.8);
  const onlyCurText: ColorText = (p) => (p === k80Path ? cube : null);
  const fromK80 = lutStrengthWrite([{ id: 'a', style: `--of-lut: url(${k80Path})` }, clipPlain], onlyCurText, 0.5);
  assert.deepEqual(fromK80.files, []);
  assert.deepEqual(fromK80.styles, []);

  // Store files for subsequent strength changes
  const store = new Map<string, string>(composed50.files.map((f) => [f.path, f.text]));
  const text: ColorText = (p) => store.get(p) ?? null;
  const clipAt50: ColorClip = { id: 'a', style: composed50.styles[0]!.style! };

  // 0% -> -k0.cube, strict identity
  const at0 = lutStrengthWrite([clipAt50, clipPlain], text, 0);
  assert.equal(at0.styles.length, 1);
  const k0Path = 'looks/luts/Teal-0123456789abcdef-k0.cube';
  assert.deepEqual(chainOf(at0.styles[0]!.style).filter(isImportedLut), [k0Path]);
  const k0File = at0.files.find((f) => f.path === k0Path);
  assert.ok(k0File);
  const run0 = compile(parseCube(k0File.text));
  const out = [0, 0, 0];
  for (const [r, g, b] of [[0, 0, 0], [0.25, 0.5, 0.75], [0.83, 0.17, 0.61], [1, 1, 1]]) {
    run0(r, g, b, out);
    assert.ok(Math.abs(out[0] - r) < 1e-6 && Math.abs(out[1] - g) < 1e-6 && Math.abs(out[2] - b) < 1e-6);
  }

  // 100% -> back to basePath
  const clipAt0: ColorClip = { id: 'a', style: at0.styles[0]!.style! };
  const at1 = lutStrengthWrite([clipAt0, clipPlain], text, 1);
  assert.equal(at1.styles.length, 1);
  assert.deepEqual(chainOf(at1.styles[0]!.style).filter(isImportedLut), [basePath]);
  assert.deepEqual(at1.files, [], 'basePath already in store, no redundant write');

  // Idempotent no-op when already at basePath (100%)
  const noop = lutStrengthWrite([clipA], text, 1);
  assert.deepEqual(noop, { styles: [], files: [] });

  // Out-of-range throws
  assert.throws(() => lutStrengthWrite([clipA], text, 2), /strength/);
  assert.throws(() => lutStrengthWrite([clipA], text, -0.05), /strength/);
  assert.throws(() => lutStrengthWrite([clipA], text, Number.NaN), /strength/);
});

test('composeColorWrites + applyLookWrite: adjust + curves + wheels merge in same shot CTF without clobbering, and filter + lut keep valid chain order', () => {
  const clipA: ColorClip = { id: 'a', style: undefined };
  const clipB: ColorClip = { id: 'b', style: 'opacity: 0.8' };
  const text: ColorText = () => null;
  const basePath = 'looks/luts/Teal-0123456789abcdef.cube';
  const cube = makeNonTrivialCube(5);
  const bentMaster: [number, number][] = [[0, 0.02], [0.4, 0.35], [0.75, 0.82], [1, 0.99]];

  const { write, skipped } = applyLookWrite(
    [clipA, clipB],
    text,
    {
      adjust: { exposure: 1, temperature: 20 },
      curves: { master: bentMaster },
      wheels: { shadows: { r: 1.1, g: 1, b: 0.92, m: 1 } },
      filter: {
        id: 'filters/warm-film',
        title: 'Warm Film',
        grade: { mix: [1.05, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0.95, 0], sat: 0.9 },
      },
      filterAmount: 0.8,
      lut: { name: 'Teal.cube', sha256: '0123456789abcdef'.repeat(4), strength: 0.5, text: cube, path: basePath },
    },
    STANDARD,
  );

  assert.deepEqual(skipped, []);
  // Each clip id appears at most once in styles
  assert.deepEqual(write.styles.map((s) => s.id), ['a', 'b']);

  const shotA = write.files.find((f) => f.path === ownPath(clipA));
  assert.ok(shotA, 'shot-a.ctf must be written');
  const adj = adjustOf(shotA.text);
  assert.equal(adj.exposure, 1);
  assert.equal(adj.temperature, 20);
  assert.deepEqual(curvesOf(shotA.text).master, bentMaster);
  const w = wheelsOf(shotA.text);
  assert.equal(w.shadows.r, 1.1);
  assert.equal(w.shadows.b, 0.92);

  // Intra-layer op order follows LAYER_OP_ORDER
  const opNames = elementsOf(shotA.text).map((e) => e.name);
  assert.deepEqual(opNames, ['adjust', 'adjust-tone', 'curves']);
  const indices = opNames.map((n) => LAYER_OP_ORDER.indexOf(n!));
  assert.ok(indices.every((idx, i) => i === 0 || idx > indices[i - 1]!));

  // Chain order satisfies CHAIN_ORDER_CONTRACT
  const chainA = chainOf(write.styles[0]!.style);
  assert.deepEqual(chainOrderIssues(chainA), []);
  assert.deepEqual(chainA, [
    'looks/in-rec709.ctf',
    'looks/shot-a.ctf',
    'looks/out-rec709.ctf',
    'looks/filter-warm-film-80.ctf',
    'looks/luts/Teal-0123456789abcdef-k50.cube',
  ]);
  // Both base LUT and -k50 derived LUT are present in files
  assert.ok(write.files.some((f) => f.path === basePath));
  assert.ok(write.files.some((f) => f.path === 'looks/luts/Teal-0123456789abcdef-k50.cube'));
});

test('switching official looks gives the direct result, including after teal and monochrome', () => {
  function apply(...ids: string[]) {
    const clip: ColorClip = { id: 'a', style: undefined };
    const files = new Map<string, string>();
    for (const id of ids) {
      const look = OFFICIAL_LOOKS.find((p) => p.id === `official-${id}`)!;
      const { write } = applyLookWrite([clip], (p) => files.get(p), look, STANDARD);
      for (const f of write.files) files.set(f.path, f.text);
      if (write.styles.length) clip.style = write.styles[0]!.style ?? undefined;
    }
    const layer = files.get(ownPath(clip));
    return { adjust: adjustOf(layer), curves: curvesOf(layer) };
  }
  const night = apply('film-teal-orange', 'bw-cinema', 'night-blue');
  assert.equal(night.adjust.saturation, 0);
  assert.equal(night.adjust.temperature, -22);
  assert.deepEqual(night.curves.blue, PLAIN_CURVE.blue);
  assert.deepEqual(night, apply('night-blue'));
  assert.deepEqual(apply('natural-clear', 'warm-vintage', 'film-teal-orange'), apply('film-teal-orange'));
});

test('a file-only preset change still targets the clip for preview and commit checks', () => {
  const style = '--of-lut: url(looks/in-rec709.ctf) url(looks/shot-a.ctf) url(looks/out-rec709.ctf)';
  const files = { ...STANDARD, 'looks/shot-a.ctf': withAdjust(null, { saturation: -100 }, 'shot-a') };
  const { write } = applyLookWrite([{ id: 'a', style }], (p) => files[p as keyof typeof files], { adjust: { saturation: 10 } }, STANDARD);
  assert.deepEqual(write.files.map((f) => f.path), ['looks/shot-a.ctf']);
  assert.deepEqual(write.styles, [{ id: 'a', style, expect: style }]);
});

test('Warm Vintage replaces a mixed grade even when all four warm sliders match, then repeats without a write', () => {
  const clip = { id: 'a', style: '--of-lut: url(looks/in-rec709.ctf) url(looks/shot-a.ctf) url(looks/out-rec709.ctf)' };
  const path = ownPath(clip);
  const old = withAdjust(null, {
    temperature: 18, highlights: -12, fade: 12, saturation: -8, exposure: 0.15, contrast: 10, shadows: 8, vibrance: 8,
  }, 'shot-a');
  const files = new Map(Object.entries(STANDARD));
  files.set(path, withCurves(old, { blue: [[0, 0.04], [0.5, 0.49], [1, 0.95]] }, 'shot-a'));
  const warm = OFFICIAL_LOOKS.find((p) => p.id === 'official-warm-vintage')!;
  const apply = () => applyLookWrite([clip], (p) => files.get(p), warm, STANDARD).write;
  const write = apply();
  assert.deepEqual(write.files.map((f) => f.path), [path]);
  const layer = write.files[0]!.text;
  assert.deepEqual(draftOf(write, 'a')?.texts, { [path]: layer });
  assert.equal(adjustOf(layer).contrast, 0);
  assert.equal(adjustOf(layer).temperature, 18);
  assert.deepEqual(curvesOf(layer).blue, PLAIN_CURVE.blue);
  files.set(path, layer);
  assert.deepEqual(apply(), { styles: [], files: [] });
});

test('applyLookWrite adjustKeys partially overrides only specified sliders and preserves untouched ones', () => {
  const clip: ColorClip = {
    id: 'a',
    style: '--of-lut: url(looks/in-rec709.ctf) url(looks/shot-a.ctf) url(looks/out-rec709.ctf)',
  };
  const existingCtf = withAdjust(null, { temperature: 30, saturation: 40 }, 'shot-a');
  const files = new Map<string, string>([
    ['looks/in-rec709.ctf', STANDARD['looks/in-rec709.ctf']],
    ['looks/out-rec709.ctf', STANDARD['looks/out-rec709.ctf']],
    ['looks/shot-a.ctf', existingCtf],
  ]);
  const text: ColorText = (p) => files.get(p) ?? null;

  const { write, skipped } = applyLookWrite(
    [clip],
    text,
    {
      adjust: { contrast: 20, temperature: -40 },
      adjustKeys: ['contrast'],
    },
    STANDARD,
  );
  assert.deepEqual(skipped, []);
  const updated = write.files.find((f) => f.path === 'looks/shot-a.ctf');
  assert.ok(updated);
  const after = adjustOf(updated.text);
  assert.equal(after.contrast, 20);
  assert.equal(after.temperature, 30, 'temperature outside adjustKeys must be preserved');
  assert.equal(after.saturation, 40, 'saturation outside adjustKeys must be preserved');
});

test('preset exposure replaces its animation in preview and commit, leaving unselected sliders and opacity moving', () => {
  const clip = { id: 'a', style: '--of-lut: url(looks/in-rec709.ctf) url(looks/shot-a.ctf) url(looks/out-rec709.ctf)' };
  const layer = withAdjust(null, { exposure: 0.25 }, 'shot-a');
  const text = (p: string) => p === ownPath(clip) ? layer : null;
  const kept: Motion = { 'color-contrast': [{ t: 0, v: 20 }], opacity: [{ t: 0, v: 0.8 }] };
  const motion: Motion = { ...kept, 'color-exposure': [{ t: 0, v: 0 }, { t: 2, v: 1 }] };
  const { write } = applyLookWrite([clip], text, { adjust: { exposure: -1, contrast: 15 }, adjustKeys: ['exposure'] }, STANDARD, { motions: [motion] });
  const preview = momentWrite(write, [clip], () => motion, () => 1, text, () => null, STANDARD);
  const shown = adjustOf(draftOf(preview, clip.id)!.texts[ownPath(clip)]);
  assert.equal(shown.exposure, -1);
  assert.equal(shown.contrast, 20);
  assert.equal(adjustOf(write.files.find((f) => f.path === ownPath(clip))!.text).exposure, -1);
  assert.deepEqual(write.motions, [{ id: clip.id, motion: kept }]);
});

test('a preset that only removes an overriding animation still previews the existing static grade', () => {
  const clip = { id: 'a', style: '--of-lut: url(looks/in-rec709.ctf) url(looks/shot-a.ctf) url(looks/out-rec709.ctf)' };
  const files = new Map(Object.entries(STANDARD));
  files.set(ownPath(clip), withAdjust(null, { exposure: -1 }, 'shot-a'));
  const text = (p: string) => files.get(p);
  const motion: Motion = { 'color-exposure': [{ t: 0, v: 0.5 }] };
  const { write } = applyLookWrite([clip], text, { adjust: { exposure: -1 } }, STANDARD, { motions: [motion] });
  assert.deepEqual(write.files, []);
  assert.deepEqual(write.motions, [{ id: clip.id, motion: {} }]);
  const preview = momentWrite(write, [clip], () => motion, () => 0, text, () => null, STANDARD);
  assert.deepEqual(draftOf(preview, clip.id)?.files, chainOf(clip.style));
});

for (const strength of [0, 0.5, 1]) {
  test(`LUT preset at ${strength * 100}% previews and plays once over a keyed 50% LUT`, () => {
    const path = 'looks/luts/White-0123456789abcdef.cube';
    const cube = 'LUT_3D_SIZE 2\n' + '1 1 1\n'.repeat(8);
    const clip = { id: 'a', style: `--of-lut: url(${path})` };
    const text = (p: string) => p === path ? cube : null;
    const motion: Motion = { 'color-lut': [{ t: 0, v: 0 }, { t: 2, v: 100 }] };
    const lut = { name: 'White.cube', sha256: '0123456789abcdef'.repeat(4), path, strength, text: cube };
    const { write } = applyLookWrite([clip], text, { lut }, STANDARD, { motions: [motion] });
    const shown = draftOf(momentWrite(write, [clip], () => motion, () => 1, text, () => null, STANDARD), clip.id)!;
    const output = [0, 0, 0];
    compile(parseCube(shown.texts[shown.files[0]!]!))(0, 0, 0, output);
    assert.equal(output[0], strength, 'preview on black');
    const url = chainOf(write.styles[0]!.style)[0]!;
    const keyed = numbersAt(write.motions?.[0]?.motion ?? motion, 'color-lut', 1);
    const grade = movingGrade([{ name: url, url, text: write.files.find((f) => f.path === url)!.text }], { size: 2 });
    assert.equal(grade.at(keyed ? { lut: keyed } : {})[0], strength, 'playback on black');
    assert.deepEqual(write.motions, [{ id: 'a', motion: {} }]);
  });
}

test('a partial look replaces just its filter, curve, wheel and allowed HSL channels on each clip', () => {
  const clips = [{ id: 'a', style: undefined }, { id: 'b', style: undefined }];
  const key = [{ t: 0, v: 20 }];
  const kept: Motion = { 'color-lut': key, 'color-red-lightness': key, 'color-shadows': key, 'of-grain': key };
  const motions: Motion[] = [
    { ...kept, 'color-red-hue': key, 'color-filter': key, 'color-curve': [{ t: 0, v: [0, 0, 1, 1] }] },
    { 'color-wheel-shadows': [{ t: 0, v: [1, 1, 1] }], 'color-brilliance': key, 'color-wheel-midtones': [{ t: 0, v: [1, 1, 1] }] },
  ];
  const preset = {
    filter: { id: 'filters/warm-film', title: 'Warm', grade: { sat: 0.9 } },
    curves: { master: [[0, 0], [0.5, 0.6], [1, 1]] as [number, number][] },
    wheels: { shadows: { r: 1.1 }, midtones: { m: 1.02 } },
    hsl: { red: { hue: 15 } },
    lut: { name: 'Missing.cube', sha256: 'a'.repeat(64) },
  };
  const allowed = applyLookWrite(clips, () => null, preset, STANDARD, { motions });
  assert.deepEqual(allowed.skipped, ['lut-text-missing']);
  assert.deepEqual(allowed.write.motions, [{ id: 'a', motion: kept }, { id: 'b', motion: { 'color-wheel-midtones': motions[1]!['color-wheel-midtones'] } }]);
  const blocked = applyLookWrite(clips, () => null, preset, STANDARD, { motions, allowHue: false });
  assert.deepEqual(blocked.write.motions?.[0]?.motion, { ...kept, 'color-red-hue': key });
});

test('applyLookWrite respects allowHue: false skips hsl & hueCurves, true writes both', () => {
  const clip: ColorClip = { id: 'h1', style: undefined };
  const text: ColorText = () => null;
  const preset = {
    adjust: { contrast: 10 },
    hsl: { red: { hue: 15, saturation: 20, lightness: -5 } },
    hueCurves: { hueSat: [[0, 1], [0.5, 1.3], [0.85, 1]] as [number, number][] },
  };

  const blocked = applyLookWrite([clip], text, preset, STANDARD, { allowHue: false });
  assert.deepEqual(blocked.skipped, ['hsl', 'hue-curves']);
  const blockedCtf = blocked.write.files.find((f) => f.path === ownPath(clip))!;
  assert.ok(!blockedCtf.text.includes('GradingHueCurve'), 'no GradingHueCurve written when allowHue is false');
  assert.equal(adjustOf(blockedCtf.text).contrast, 10);

  const allowed = applyLookWrite([clip], text, preset, STANDARD, { allowHue: true });
  assert.deepEqual(allowed.skipped, []);
  const allowedCtf = allowed.write.files.find((f) => f.path === ownPath(clip))!;
  assert.ok(allowedCtf.text.includes('GradingHueCurve'));
  assert.equal(hslOf(allowedCtf.text)?.red.hue, 15);
  assert.equal(hslOf(allowedCtf.text)?.red.saturation, 20);
  assert.equal(hueCurvesOf(allowedCtf.text).hueSat[1]![1], 1.3);
});
