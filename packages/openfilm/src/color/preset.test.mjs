import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  ADJUST_KEYS,
  ADJUST_RANGE,
  CHAIN_ORDER_CONTRACT,
  COLOR_RULES_VERSION,
  LAYER_OP_ORDER,
  LOOK_FORMAT,
  LOOK_LICENSES,
  LOOK_SCHEMA_VERSION,
  MAX_LOOK_JSON_BYTES,
  MAX_PRESET_LUT_BYTES,
  OFFICIAL_LOOKS,
  adjustIssues,
  bake,
  bakeChainCubeText,
  chainOrderIssues,
  cleanLookName,
  compile,
  cubeText,
  filterCtf,
  filterGradeIssues,
  identityCubeText,
  lookIdOk,
  lookPresetFileText,
  lookPresetForExport,
  lutBasePathFromName,
  lutProjectPath,
  mixCubeText,
  parseColorTransform,
  parseCtf,
  parseCube,
  pointsIssues,
  sha256Hex,
  validateLookPreset,
  verifyLutHash,
  withAdjust,
  withCurves,
} from './index.mjs';

test('shared LUT paths and protected mixing preserve skin while applying the requested strength elsewhere', async () => {
  const { lutParts, mixProtectedCubeText } = await import('./index.mjs');
  const file = 'looks/luts/White-0123456789abcdef.cube';
  assert.deepEqual(lutParts(file), { file, strength: 100, skin: 0 });
  assert.deepEqual(lutParts(file.replace('.cube', '-k70.cube')), { file, strength: 70, skin: 0 });
  assert.deepEqual(lutParts(file.replace('.cube', '~70-100.cube')), { file, strength: 70, skin: 100 });
  const white = 'LUT_3D_SIZE 2\n' + '1 1 1\n'.repeat(8);
  const output = [0, 0, 0];
  const run = compile(parseCube(mixProtectedCubeText(white, 70, 100)));
  run(0.75, 0.5, 0.375, output);
  assert.deepEqual(output, [0.75, 0.5, 0.375]);
  run(0, 0.5, 1, output);
  assert.deepEqual(output.map((v) => +v.toFixed(5)), [0.7, 0.85, 1]);
  compile(parseCube(mixProtectedCubeText(white, 70, 0)))(0.75, 0.5, 0.375, output);
  assert.deepEqual(output.map((v) => +v.toFixed(5)), [0.925, 0.85, 0.8125]);
  assert.throws(() => mixProtectedCubeText(white, 70, 101), /skin/);
});

/** Deep-freezes any value so mutation bugs throw TypeError in strict mode. */
function deepFreeze(v) {
  if (v && typeof v === 'object') {
    Object.freeze(v);
    for (const child of Object.values(v)) deepFreeze(child);
  }
  return v;
}

/** Deterministic PRNG (Mulberry32) for reproducible RGB sampling. */
function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Builds a non-trivial 3D .cube LUT text of given size. */
function makeNonTrivialCube(size = 5) {
  const lut = new Float32Array(size ** 3 * 3);
  let k = 0;
  for (let b = 0; b < size; b++) {
    const zb = b / (size - 1);
    for (let g = 0; g < size; g++) {
      const yg = g / (size - 1);
      for (let r = 0; r < size; r++) {
        const xr = r / (size - 1);
        lut[k++] = Math.min(1, xr * 0.85 + 0.08 * yg + 0.04);
        lut[k++] = Math.min(1, yg * 0.92 + 0.03 * zb);
        lut[k++] = Math.max(0, zb * 0.78 + 0.12 * xr);
      }
    }
  }
  return cubeText({ size, lut }, 'Test Non-Trivial');
}

test('valid full preset round-trips losslessly through lookPresetFileText and validateLookPreset', async () => {
  const cube = makeNonTrivialCube(5);
  const hash = await sha256Hex(cube);
  assert.equal(hash.length, 64);
  assert.equal(await verifyLutHash(cube, hash), true);
  assert.equal(await verifyLutHash(`${cube}#`, hash), false);
  assert.equal(lutBasePathFromName('暖色 Look.cube', hash), `looks/luts/暖色 Look-${hash.slice(0, 16)}.cube`);

  const raw = deepFreeze({
    format: LOOK_FORMAT,
    schemaVersion: LOOK_SCHEMA_VERSION,
    kind: 'look',
    id: 'custom_look-01',
    name: '  Warm   Cinema\x00  ',
    names: { en: 'Warm Cinema', 'zh-CN': '暖色电影' },
    category: 'cinema',
    tags: ['warm', 'cinema', 'warm'],
    favorite: true,
    license: 'MIT',
    defaultAmount: 0.85,
    inputSpace: 'rec709-sdr',
    includes: { adjust: true, curves: true, wheels: true, hsl: true, hueCurves: true, filter: true, lut: true },
    adjustKeys: ['exposure', 'temperature', 'contrast', 'saturation'],
    adjust: { exposure: 0.35, temperature: 22, contrast: 14, saturation: -12 },
    curves: { master: [[0, 0.02], [0.5, 0.52], [1, 0.98]] },
    hueCurves: { hueSat: [[0, 1], [0.5, 1.2], [1, 1]] },
    hsl: { red: { hue: 10, saturation: -15, lightness: 5 } },
    wheels: { shadows: { r: 0.95, g: 1, b: 1.05, m: 1 } },
    filter: {
      id: 'filters/warm-film',
      title: 'Warm Film',
      grade: { mix: [1.05, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0.95, 0], sat: 0.92 },
    },
    filterAmount: 0.7,
    lut: { name: 'Warm.cube', sha256: hash, size: 5, strength: 0.6, text: cube },
    by: 'OpenFilm Test',
    createdAt: '2026-12-23T00:00:00Z',
    updatedAt: '2026-12-23T01:00:00Z',
  });

  const checked = validateLookPreset(raw);
  assert.equal(checked.ok, true);
  assert.equal(checked.preset.name, 'Warm Cinema');
  assert.deepEqual(checked.preset.tags, ['warm', 'cinema']);
  assert.equal(checked.preset.favorite, true);

  const exported = lookPresetForExport(checked.preset);
  assert.equal('favorite' in exported, false);
  assert.equal('updatedAt' in exported, false);
  assert.equal(exported.lut.text, cube);

  const jsonText = lookPresetFileText(raw);
  assert.ok(jsonText.endsWith('\n'));
  const reparsed = validateLookPreset(JSON.parse(jsonText));
  assert.equal(reparsed.ok, true);
  assert.deepEqual(reparsed.preset.adjust, raw.adjust);
  assert.deepEqual(reparsed.preset.curves, raw.curves);
  assert.deepEqual(reparsed.preset.wheels, raw.wheels);
  assert.deepEqual(reparsed.preset.hsl, raw.hsl);
  assert.deepEqual(reparsed.preset.filter, raw.filter);
  assert.equal(reparsed.preset.filterAmount, 0.7);
  assert.equal(reparsed.preset.lut.text, cube);
  assert.equal(reparsed.preset.lut.strength, 0.6);
  assert.equal(reparsed.preset.favorite, false);

  // Constants sanity
  assert.equal(COLOR_RULES_VERSION, 'openfilm-color-rules/1');
  assert.equal(MAX_LOOK_JSON_BYTES, 2 * 1024 * 1024);
  assert.equal(MAX_PRESET_LUT_BYTES, 8 * 1024 * 1024);
  assert.deepEqual(LOOK_LICENSES, ['CC0-1.0', 'CC-BY-4.0', 'MIT']);
  assert.equal(cleanLookName('a'.repeat(50)).length, 40);
  assert.equal(lookIdOk('ok_id-1'), true);
  assert.equal(lookIdOk('bad id!'), false);
  assert.equal(lookIdOk(''), false);
});

test('negative controls: validator rejects unknown fields, out-of-range values, bad LUTs, and newer versions without mutating input', async () => {
  const validHash = await sha256Hex('x');
  const base = { name: 'Test', adjust: { exposure: 0.5 } };

  const cases = [
    ['unknown top-level ffmpeg key', { ...base, ffmpeg: 'eq=contrast=1.4' }, /unknown top-level field 'ffmpeg'/i],
    ['string filter instead of structured object', { ...base, filter: 'eq=contrast=1.4' }, /filter must be a plain object/i],
    ['exposure above range (+5, never clamped)', { name: 'Hi', adjust: { exposure: 5 } }, /exposure.*outside/i],
    ['exposure below range (-5, never clamped)', { name: 'Lo', adjust: { exposure: -5 } }, /exposure.*outside/i],
    ['saturation NaN', { name: 'NaN', adjust: { saturation: Number.NaN } }, /saturation.*finite/i],
    ['filter.grade.r length 16', { name: 'BadR', kind: 'filter-grade', filter: { id: 'f', grade: { r: Array(16).fill(0.5) } } }, /17/],
    ['filter.grade.mix length 11', { name: 'BadMix', kind: 'filter-grade', filter: { id: 'f', grade: { mix: Array(11).fill(0) } } }, /12/],
    ['unknown filter.grade key', { name: 'BadKey', kind: 'filter-grade', filter: { id: 'f', grade: { sat: 1, ffmpeg: 'eq=1' } } }, /unknown filter\.grade key 'ffmpeg'/i],
    ['lut.sha256 not 64 hex', { name: 'BadSha', kind: 'lut3d', lut: { name: 'a.cube', sha256: 'deadbeef' } }, /sha256/i],
    ['lut.text with NaN', { name: 'NanLut', kind: 'lut3d', lut: { name: 'a.cube', sha256: validHash, text: 'LUT_1D_SIZE 2\n0 0 0\n1 NaN 1\n' } }, /non-finite/i],
    ['lut.text broken syntax', { name: 'BrokenLut', kind: 'lut3d', lut: { name: 'a.cube', sha256: validHash, text: 'NOT_A_CUBE 123\n' } }, /not valid \.cube/i],
    ['kind lut3d missing lut', { name: 'NoLut', kind: 'lut3d', adjust: { contrast: 10 } }, /lut3d.*requires/i],
    ['kind filter-grade missing filter', { name: 'NoFilter', kind: 'filter-grade', adjust: { contrast: 10 } }, /filter-grade.*requires/i],
    ['kind look empty content', { name: 'Empty', kind: 'look' }, /at least one grade component/i],
    ['version 2 rejected as newer', { ...base, version: 2 }, /newer version/i],
    ['schemaVersion 2 rejected as newer', { ...base, schemaVersion: 2 }, /newer version/i],
  ];

  for (const [label, input, pattern] of cases) {
    deepFreeze(input);
    const res = validateLookPreset(input);
    assert.equal(res.ok, false, `${label}: expected failure`);
    assert.match(res.error, pattern, `${label}: unexpected error '${res.error}'`);
  }

  // lut.text exceeding MAX_PRESET_LUT_BYTES
  const huge = ' '.repeat(MAX_PRESET_LUT_BYTES + 1);
  const hugeRes = validateLookPreset(deepFreeze({ name: 'Huge', kind: 'lut3d', lut: { name: 'big.cube', sha256: validHash, text: huge } }));
  assert.equal(hugeRes.ok, false);
  assert.match(hugeRes.error, /MAX_PRESET_LUT_BYTES/);

  // Direct helper checks
  assert.ok(adjustIssues({ exposure: 5 }).length > 0);
  assert.equal(adjustIssues({}, { allowEmpty: true }).length, 0);
  assert.ok(filterGradeIssues({ sat: 5 }).length > 0);
  assert.ok(pointsIssues([[0.5, 0.5], [0.5, 0.6]]).length > 0, 'non-increasing x rejected');
  assert.ok(pointsIssues([[0, 0]]).length > 0, 'fewer than 2 points rejected');
});

test('identityCubeText and mixCubeText: 0% exact identity, 100% matches LUT, 50% midpoint, invalid amount throws', () => {
  const id5 = identityCubeText(5);
  assert.equal(id5, cubeText(bake([], { size: 5 }), 'OpenFilm identity'));
  const runId = compile(parseCube(id5));
  const rng = mulberry32(42);
  const out = [0, 0, 0];
  for (let i = 0; i < 100; i++) {
    const r = rng(), g = rng(), b = rng();
    runId(r, g, b, out);
    assert.ok(Math.abs(out[0] - r) < 1e-5 && Math.abs(out[1] - g) < 1e-5 && Math.abs(out[2] - b) < 1e-5);
  }

  const cube = makeNonTrivialCube(5);
  const runOrig = compile(parseCube(cube));
  const run0 = compile(parseCube(mixCubeText(cube, 0)));
  const run50 = compile(parseCube(mixCubeText(cube, 0.5)));
  const run100 = compile(parseCube(mixCubeText(cube, 1)));

  const rng2 = mulberry32(20261223);
  const o0 = [0, 0, 0], o50 = [0, 0, 0], o100 = [0, 0, 0], orig = [0, 0, 0];
  for (let i = 0; i < 500; i++) {
    const r = rng2(), g = rng2(), b = rng2();
    runOrig(r, g, b, orig);
    run0(r, g, b, o0);
    run50(r, g, b, o50);
    run100(r, g, b, o100);
    // 0% strictly identity
    assert.ok(Math.abs(o0[0] - r) < 1e-6 && Math.abs(o0[1] - g) < 1e-6 && Math.abs(o0[2] - b) < 1e-6, `0% mismatch at ${r},${g},${b}`);
    // 100% matches original LUT
    assert.ok(Math.abs(o100[0] - orig[0]) < 1e-5 && Math.abs(o100[1] - orig[1]) < 1e-5 && Math.abs(o100[2] - orig[2]) < 1e-5, `100% mismatch`);
    // 50% halfway between identity and original LUT
    const midR = (r + orig[0]) / 2, midG = (g + orig[1]) / 2, midB = (b + orig[2]) / 2;
    assert.ok(Math.abs(o50[0] - midR) < 1e-4 && Math.abs(o50[1] - midG) < 1e-4 && Math.abs(o50[2] - midB) < 1e-4, `50% mismatch`);
  }

  assert.throws(() => mixCubeText(cube, -0.1), /amount/);
  assert.throws(() => mixCubeText(cube, 1.2), /amount/);
  assert.throws(() => mixCubeText(cube, Number.NaN), /amount/);
});

test('bakeChainCubeText matches manual flatMap + bake byte-for-byte, respects order, and throws on missing file', () => {
  const ctfA = withAdjust(null, { exposure: 0.7, contrast: 35, temperature: 25 }, 'shot-a');
  const ctfB = filterCtf('filters/warm', 'Warm', {
    mix: [1.1, -0.05, 0, 0.04, 0, 0.95, 0.05, 0, 0, 0.05, 0.85, -0.02],
    sat: 0.8,
  }, 1);
  const files = new Map([
    ['looks/shot-a.ctf', ctfA],
    ['looks/filter-warm-100.ctf', ctfB],
  ]);
  const text = (p) => files.get(p) ?? null;

  const orderAB = ['looks/shot-a.ctf', 'looks/filter-warm-100.ctf'];
  const orderBA = ['looks/filter-warm-100.ctf', 'looks/shot-a.ctf'];

  const bakedAB = bakeChainCubeText(orderAB, text, { size: 5, title: 'Order AB' });
  const manualOps = orderAB.flatMap((p) => parseColorTransform(files.get(p), p));
  const manualAB = cubeText(bake(manualOps, { size: 5 }), 'Order AB');
  assert.equal(bakedAB, manualAB);

  const bakedBA = bakeChainCubeText(orderBA, text, { size: 5, title: 'Order AB' });
  assert.notEqual(bakedAB, bakedBA, 'swapping non-commuting ops must change baked cube');

  assert.throws(() => bakeChainCubeText(['looks/shot-a.ctf', 'looks/missing.ctf'], text), /missing\.ctf/);
});

test('CHAIN_ORDER_CONTRACT, LAYER_OP_ORDER, and chainOrderIssues validate canonical and illegal chains', () => {
  assert.deepEqual(CHAIN_ORDER_CONTRACT.parts, ['input', 'layers', 'output', 'after']);
  assert.deepEqual(CHAIN_ORDER_CONTRACT.afterOrder, ['filter-*.ctf', 'looks/luts/*.cube']);
  assert.deepEqual(LAYER_OP_ORDER, ['adjust', 'primary-wheels', 'adjust-tone', 'curves', 'hue-curves', 'hsl', 'zone-saturation', 'adjust-vibrance', 'adjust-fade']);

  // Valid chains
  assert.deepEqual(chainOrderIssues([]), []);
  assert.deepEqual(chainOrderIssues(['looks/filter-warm-80.ctf']), []);
  assert.deepEqual(chainOrderIssues(['looks/luts/teal-0123456789abcdef.cube']), []);
  assert.deepEqual(chainOrderIssues([
    'looks/in-rec709.ctf',
    'looks/shot-a.ctf',
    'looks/out-rec709.ctf',
    'looks/filter-x-80.ctf',
    'looks/luts/a-123.cube',
  ]), []);
  assert.deepEqual(chainOrderIssues(['looks/shot-a.ctf', 'looks/luts/a-123.cube']), []);

  // Illegal chains
  const lutBeforeFilter = chainOrderIssues([
    'looks/in-rec709.ctf',
    'looks/shot-a.ctf',
    'looks/out-rec709.ctf',
    'looks/luts/a-123.cube',
    'looks/filter-x-80.ctf',
  ]);
  assert.ok(lutBeforeFilter.includes('imported LUT must come after filter-*.ctf'));

  const layerAfterOutput = chainOrderIssues([
    'looks/in-rec709.ctf',
    'looks/out-rec709.ctf',
    'looks/shot-a.ctf',
  ]);
  assert.ok(layerAfterOutput.some((m) => /layer.*before output/i.test(m)));

  const layerAfterScreen = chainOrderIssues([
    'looks/filter-x-80.ctf',
    'looks/shot-a.ctf',
  ]);
  assert.ok(layerAfterScreen.some((m) => /layer.*before screen/i.test(m)));

  const twoInputs = chainOrderIssues([
    'looks/in-rec709.ctf',
    'looks/in-slog3.ctf',
    'looks/out-rec709.ctf',
  ]);
  assert.ok(twoInputs.some((m) => /at most 1/i.test(m)));
  assert.ok(twoInputs.some((m) => /index 0/i.test(m)));

  const twoOutputs = chainOrderIssues([
    'looks/in-rec709.ctf',
    'looks/out-rec709.ctf',
    'looks/out-p3.ctf',
  ]);
  assert.ok(twoOutputs.some((m) => /output.*at most 1/i.test(m)));
});

test('OFFICIAL_LOOKS has 12 unique, valid, CC0-1.0, in-range looks that compile cleanly', () => {
  assert.equal(OFFICIAL_LOOKS.length, 12);
  const ids = new Set();
  for (const look of OFFICIAL_LOOKS) {
    assert.ok(lookIdOk(look.id), `invalid id ${look.id}`);
    assert.equal(ids.has(look.id), false, `duplicate id ${look.id}`);
    ids.add(look.id);
    assert.equal(look.license, 'CC0-1.0');
    const res = validateLookPreset(look);
    assert.equal(res.ok, true, `${look.id}: ${res.ok ? '' : res.error}`);
    for (const [k, v] of Object.entries(look.adjust)) {
      assert.ok(ADJUST_KEYS.includes(k), `${look.id}: unknown adjust key ${k}`);
      assert.ok(v >= ADJUST_RANGE[k].min && v <= ADJUST_RANGE[k].max, `${look.id}.${k} out of range`);
    }
    // Verify the look builds a valid CTF that compiles cleanly
    let ctf = withAdjust(null, look.adjust, look.id);
    if (look.curves) ctf = withCurves(ctf, look.curves, look.id);
    assert.doesNotThrow(() => compile(parseCtf(ctf)), `${look.id} CTF must compile`);
  }
});

test('lutProjectPath validates sha256 and sanitizes names; bakeChainCubeText([]) returns identity LUT', async () => {
  const hash = await sha256Hex('sample-lut-payload');
  assert.equal(lutProjectPath('My LUT.cube', hash), `looks/luts/My LUT-${hash.slice(0, 16)}.cube`);
  assert.equal(lutProjectPath('暖色/电影:Look?.CUBE', hash), `looks/luts/暖色-电影-Look--${hash.slice(0, 16)}.cube`);
  assert.equal(lutProjectPath('...   .cube', hash), `looks/luts/LUT-${hash.slice(0, 16)}.cube`);
  const longName = `${'暖'.repeat(60)}.cube`;
  assert.equal(lutProjectPath(longName, hash), `looks/luts/${'暖'.repeat(52)}-${hash.slice(0, 16)}.cube`);

  assert.throws(() => lutProjectPath('a.cube', 'deadbeef'), /64-character/);
  assert.throws(() => lutProjectPath('a.cube', hash.toUpperCase()), /64-character/);
  assert.throws(() => lutProjectPath('a.cube', `${hash}0`), /64-character/);

  const emptyBaked = bakeChainCubeText([], () => null, { size: 5, title: 'OpenFilm identity' });
  assert.equal(emptyBaked, identityCubeText(5, 'OpenFilm identity'));
  const run = compile(parseCube(emptyBaked));
  const out = [0, 0, 0];
  for (const [r, g, b] of [[0, 0, 0], [0.25, 0.5, 0.75], [0.8, 0.2, 0.6], [1, 1, 1]]) {
    run(r, g, b, out);
    assert.ok(Math.abs(out[0] - r) < 1e-6 && Math.abs(out[1] - g) < 1e-6 && Math.abs(out[2] - b) < 1e-6);
  }
});

test('validateLookPreset rejects non-monotone RGB and hue curves via OCIO validateCurve', () => {
  const badHueHue = validateLookPreset(deepFreeze({
    name: 'Bad HueHue',
    hueCurves: {
      hueHue: [[0, 0], [0.1666667, 0.1666667], [0.35, 0.63], [0.5, 0.5], [0.6666667, 0.6666667], [0.8333333, 0.8333333]],
    },
  }));
  assert.equal(badHueHue.ok, false);
  assert.match(badHueHue.error, /hueCurves\.hueHue:.*y coordinate less than the previous one/i);

  const badSatSat = validateLookPreset(deepFreeze({
    name: 'Bad SatSat',
    hueCurves: { satSat: [[0, 0], [0.4, 0.8], [0.7, 0.3], [1, 1]] },
  }));
  assert.equal(badSatSat.ok, false);
  assert.match(badSatSat.error, /hueCurves\.satSat:.*y coordinate less than the previous one/i);

  const badMaster = validateLookPreset(deepFreeze({
    name: 'Bad Master',
    curves: { master: [[0, 0], [0.4, 0.8], [0.7, 0.3], [1, 1]] },
  }));
  assert.equal(badMaster.ok, false);
  assert.match(badMaster.error, /curves\.master:.*y coordinate less than the previous one/i);

  const goodHueHue = validateLookPreset(deepFreeze({
    name: 'Good HueHue',
    hueCurves: {
      hueHue: [[0, 0], [0.1666667, 0.2], [0.35, 0.42], [0.5, 0.5], [0.6666667, 0.6666667], [0.8333333, 0.8333333]],
    },
  }));
  assert.equal(goodHueHue.ok, true);
});
