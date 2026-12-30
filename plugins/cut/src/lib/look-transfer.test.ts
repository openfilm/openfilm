import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  bakeChainCubeText,
  compile,
  cubeText,
  mixCubeText,
  mixProtectedCubeText,
  withChain,
  filterCtf,
  lutProjectPath,
  parseCube,
  sha256Hex,
  withAdjust,
  withCurves,
} from 'openfilm/color';
import { resolveLutOriginal } from './lut-original.mjs';
import { applyLookWrite, clipLut, lutAmountWrite, lutStrengthWrite, ownPath, readLut, type ColorClip, type ColorFilter, type ColorText } from './clip-color.ts';
import {
  captureLookLut,
  captureLookPreset,
  chainInputSpaceHint,
  exportChainCube,
  exportLookPresetJson,
  lutTextOfPreset,
  readLookPresetJson,
  suggestNextPresetName,
} from './look-transfer.ts';

test('panel capture preserves a fractional LUT percentage with and without a keyframe', async () => {
  const text = makeCube();
  const read = (p: string) => p === 'looks/luts/test.cube' ? text : null;
  for (const keyed of [undefined, 37.5]) {
    const path = `looks/luts/test~${keyed === undefined ? 37.5 : 70}-100.cube`;
    const lut = await captureLookLut(path, read, keyed);
    assert.equal(lut?.strength, 0.375);
    assert.equal(lut?.skin, 100);
    assert.equal(lut?.text, text);
  }
});

const white = 'LUT_3D_SIZE 2\n' + '1 1 1\n'.repeat(8);
const whiteHash = 'e356b4d648113cbbf866675e737214a7735eb0d2e963a6af012005ff898be435';
const whiteBase = 'looks/luts/White-e356b4d648113cbb.cube';

function oldCapsule(skin: number) {
  const layerPath = 'looks/fx-test.ctf';
  const source = whiteBase.replace('.cube', `~75-${skin}.cube`);
  const path = `looks/luts/of-${skin ? 'd0f6956fd211dfa6' : '7bd550f3dcbc16e0'}.cube`;
  const tinted = mixProtectedCubeText(white, 75, skin);
  const files = new Map([[whiteBase, white], [source, tinted], [path, mixCubeText(tinted, 0.5)]]);
  const read = (p: string) => files.get(p) ?? null;
  const clip = { id: 'one', style: withChain(undefined, [layerPath, path]) ?? undefined };
  const entry = { filterId: 'test', layerPath, linkedAfterUrls: [source], amount: 0.5 };
  return { source, path, files, read, clip, entry };
}

for (const skin of [0, 100]) test(`panel recovers 37.5% from the old capsule and keeps skin ${skin}`, async () => {
  const { path, read, clip, entry, source } = oldCapsule(skin);
  for (const record of [entry, { ...entry, linkedAfterUrls: [path], lutSources: [source] }]) {
    const lut = await captureLookLut(path, read, undefined, clip, { test: record });
    assert.deepEqual(lut, { name: 'White.cube', strength: 0.375, skin, text: white, sha256: whiteHash });
  }
});

test('legacy LUT capture refuses an unrelated layer, stale amount, substituted source or missing original', async () => {
  const { path, files, read, clip, entry, source } = oldCapsule(0);
  for (const record of [{ ...entry, layerPath: 'looks/fx-other.ctf' }, { ...entry, amount: 0.4 }]) {
    assert.equal(await captureLookLut(path, read, undefined, clip, { test: record }), null);
  }
  for (const p of [source, whiteBase, path]) {
    const original = files.get(p)!;
    files.set(p, original + '# changed');
    assert.equal(await captureLookLut(path, read, undefined, clip, { test: entry }), null);
    files.set(p, original);
  }
  files.delete(whiteBase);
  assert.equal(await captureLookLut(path, read, 40, clip, { test: entry }), null);
  assert.equal(await captureLookLut(path, read), null);
});

test('legacy LUT detection leaves an actual of.cube import and new capsule suffixes alone', async () => {
  const file = 'looks/luts/of-e356b4d648113cbb.cube';
  const read = (p: string) => p === file ? white : null;
  assert.equal((await captureLookLut(file, read))?.strength, 1);
  const current = file.replace('.cube', '~of-d0f6956fd211dfa6~37.5-100.cube');
  assert.deepEqual(await captureLookLut(current, read), { name: 'of.cube', text: white, strength: 0.375, skin: 100, sha256: whiteHash });
});

for (const skin of [0, 100]) test(`old capsule retunes from the original at 40% with skin ${skin} or refuses the write`, async () => {
  const { path, files, read, clip, entry } = oldCapsule(skin);
  const retune = async () => {
    const original = await resolveLutOriginal(path, read, clip, { test: entry });
    return lutAmountWrite([clip], read, now => ({ ...now, strength: 40 }), () => original);
  };
  const write = await retune();
  const target = whiteBase.replace('.cube', `~40-${skin}.cube`);
  assert.equal(write.styles[0]?.expect, clip.style);
  assert.equal(clipLut({ id: clip.id, style: write.styles[0]?.style ?? undefined }), target);
  assert.deepEqual(write.files.map(f => f.path), [target]);
  const rgb: number[] = [];
  compile(parseCube(write.files[0]!.text))(0, 0, 0, rgb);
  assert.deepEqual(rgb.map(v => Math.round(v * 255)), [102, 102, 102]);
  files.delete(whiteBase);
  assert.deepEqual(await retune(), { files: [], styles: [] });
});

test('legacy LUT with only the hashed original and baked output can be verified without writing intermediate files', async () => {
  const { source, path, files, read, clip, entry } = oldCapsule(0);
  files.delete(source);
  const lut = await captureLookLut(path, read, undefined, clip, { test: entry });
  assert.equal(lut?.strength, 0.375);
  assert.equal(lut?.text, white);
  assert.equal(files.has(source), false);
});

function makeCube(size = 5): string {
  const lut = new Float32Array(size ** 3 * 3);
  let k = 0;
  for (let b = 0; b < size; b++) {
    const zb = b / (size - 1);
    for (let g = 0; g < size; g++) {
      const yg = g / (size - 1);
      for (let r = 0; r < size; r++) {
        const xr = r / (size - 1);
        lut[k++] = Math.min(1, xr * 0.85 + 0.05);
        lut[k++] = Math.min(1, yg * 0.92 + 0.03);
        lut[k++] = Math.min(1, zb * 0.8 + 0.07 * xr);
      }
    }
  }
  return cubeText({ size, lut }, 'Transfer Test LUT');
}

test('captureLookPreset extracts adjust, curves, filter, lut, supports partial includes/adjustKeys, and throws on invalid input', async () => {
  const clip: ColorClip = { id: 'c1', style: '--of-lut: url(looks/in-rec709.ctf) url(looks/shot-c1.ctf) url(looks/out-rec709.ctf)' };
  const bentMaster: [number, number][] = [[0, 0.03], [0.5, 0.56], [1, 0.97]];
  let ctf = withAdjust(null, { exposure: 0.5, temperature: 12 }, 'shot-c1');
  ctf = withCurves(ctf, { master: bentMaster }, 'shot-c1');
  const text: ColorText = (p) => (p === ownPath(clip) ? ctf : null);

  const filter: ColorFilter = {
    id: 'filters/warm-film',
    title: 'Warm Film',
    grade: { mix: [1.04, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0.96, 0], sat: 0.92 },
  };
  const cube = makeCube(5);
  const sha = await sha256Hex(cube);

  const full = captureLookPreset([clip], text, {
    name: 'Warm Sunset',
    category: 'cinema',
    tags: ['warm'],
    filter,
    filterAmount: 0.8,
    lut: { name: 'Sunset.cube', sha256: sha, size: 5, strength: 0.65, text: cube },
  });
  assert.equal(full.name, 'Warm Sunset');
  assert.deepEqual(full.adjustKeys, ['temperature', 'exposure']);
  assert.deepEqual(full.adjust, { temperature: 12, exposure: 0.5 });
  assert.deepEqual(full.curves?.master, bentMaster);
  assert.equal(full.includes.adjust, true);
  assert.equal(full.includes.curves, true);
  assert.equal(full.includes.wheels, false);
  assert.equal(full.includes.filter, true);
  assert.equal(full.includes.lut, true);
  assert.equal(full.filter?.id, 'filters/warm-film');
  assert.equal(full.filterAmount, 0.8);
  assert.equal(full.lut?.sha256, sha);

  // Export JSON round-trips cleanly
  const exportedJson = exportLookPresetJson(full);
  assert.equal(JSON.parse(exportedJson).name, 'Warm Sunset');

  // Subset includes & adjustKeys stores only selected adjustKeys and drops null filter cleanly
  const subset = captureLookPreset([clip], text, {
    name: 'Exposure Only',
    includes: { adjust: true, curves: false, filter: true, lut: false },
    adjustKeys: ['exposure'],
    filter: null,
  });
  assert.deepEqual(subset.adjustKeys, ['exposure']);
  assert.deepEqual(subset.adjust, { exposure: 0.5 });
  assert.equal(subset.curves, undefined);
  assert.equal(subset.filter, undefined);
  assert.equal(subset.includes.filter, false);

  // Validation failures throw
  assert.throws(() => captureLookPreset([clip], text, { name: '   ' }), /name/i);
  assert.throws(() => captureLookPreset([clip], () => null, { name: 'Empty Grade' }), /at least one grade component/i);
});

test('a self-contained 65³ look can be reimported without dropping its LUT', async () => {
  const text = makeCube(65);
  const lut = { name: 'large.cube', sha256: await sha256Hex(text), text };
  const json = exportLookPresetJson({ kind: 'lut3d', name: 'Large', lut });
  const file = new File([json], 'large.oflook.json');
  assert.ok(file.size > 2 * 1024 * 1024);
  assert.deepEqual(await readLookPresetJson(file, 'too large'), JSON.parse(json));
});

test('the 2 MiB JSON budget still applies outside the LUT, and total size is bounded before parsing', async () => {
  const pad = ' '.repeat(2 * 1024 * 1024);
  for (const body of ['{}', JSON.stringify({ lut: { text: makeCube() } })]) {
    await assert.rejects(readLookPresetJson(new File([pad, body], 'p.json'), 'too large'), /too large/);
  }
  const oversized = new File([pad.repeat(5), '!'], 'oversized.json');
  await assert.rejects(readLookPresetJson(oversized, 'too large'), /too large/);
});

test('lutTextOfPreset validates inline hash, falls back to project path and sidecar fetch', async () => {
  const cube = makeCube(5);
  const sha = await sha256Hex(cube);

  // Inline valid text
  assert.equal(await lutTextOfPreset({ lut: { name: 'A.cube', sha256: sha, text: cube } }), cube);

  // Inline mismatched hash throws
  await assert.rejects(
    () => lutTextOfPreset({ lut: { name: 'A.cube', sha256: sha, text: `${cube}#tampered` } }),
    /sha256 mismatch/i,
  );

  // Project text lookup uses lutProjectPath
  const expectedProjPath = lutProjectPath('My LUT.cube', sha);
  const fromProject = await lutTextOfPreset(
    { lut: { name: 'My LUT.cube', sha256: sha } },
    (p) => (p === expectedProjPath ? cube : null),
  );
  assert.equal(fromProject, cube);

  // Sidecar fetch fallback with mocked globalThis.fetch
  const origFetch = globalThis.fetch;
  const requestedUrls: string[] = [];
  try {
    globalThis.fetch = (async (input: string | URL | Request) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      requestedUrls.push(url);
      if (url === `/api/look-presets/lut/${sha}`) {
        return new Response(JSON.stringify({ text: cube }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      return new Response(JSON.stringify({ error: 'not found' }), { status: 404 });
    }) as typeof fetch;

    const fetched = await lutTextOfPreset({ lut: { name: 'My LUT.cube', sha256: sha } }, () => null);
    assert.equal(fetched, cube);
    assert.deepEqual(requestedUrls, [`/api/look-presets/lut/${sha}`]);

    const missing = await lutTextOfPreset({ lut: { name: 'Missing.cube', sha256: 'a'.repeat(64) } }, () => null);
    assert.equal(missing, null);
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('lutProjectPath matches readLut path exactly for the same file and content', async () => {
  const cube = makeCube(5);
  const sha = await sha256Hex(cube);
  const file = new File([cube], 'My LUT.cube', { type: 'text/plain' });
  const imported = await readLut(file);
  assert.equal(imported.path, lutProjectPath('My LUT.cube', sha));
  assert.equal(imported.text, cube);
});

test('exportChainCube bakes 33^3 cube matching bakeChainCubeText, chainInputSpaceHint & suggestNextPresetName work', () => {
  const shotCtf = withAdjust(null, { exposure: 0.4, contrast: 20, temperature: 15 }, 'shot-1');
  const filtCtf = filterCtf('filters/warm', 'Warm', {
    mix: [1.08, 0, 0, 0, 0, 0.98, 0, 0, 0, 0, 0.9, 0],
    sat: 0.9,
  }, 1);
  const files = new Map<string, string>([
    ['looks/shot-1.ctf', shotCtf],
    ['looks/filter-warm-100.ctf', filtCtf],
  ]);
  const text: ColorText = (p) => files.get(p) ?? null;
  const chain = ['looks/shot-1.ctf', 'looks/filter-warm-100.ctf'];

  const exported = exportChainCube(chain, text, 33, 'Cinema Export');
  assert.ok(exported.includes('LUT_3D_SIZE 33'));
  assert.equal(exported, bakeChainCubeText(chain, text, { size: 33, title: 'Cinema Export' }));
  const ops = parseCube(exported);
  assert.ok(ops.some((op) => op.type === 'lut3d' && op.size === 33));

  // chainInputSpaceHint
  assert.equal(chainInputSpaceHint([]), 'Rec.709 SDR');
  assert.equal(chainInputSpaceHint(['looks/in-rec709.ctf', 'looks/shot-1.ctf']), 'Rec.709 SDR');
  assert.equal(chainInputSpaceHint(['looks/shot-1.ctf']), 'Rec.709 SDR');
  const slogHint = chainInputSpaceHint(['looks/in-sony-slog3.ctf', 'looks/shot-1.ctf']);
  assert.notEqual(slogHint, 'Rec.709 SDR');
  assert.equal(slogHint, '该片段自定义输入 (in-sony-slog3.ctf)（非普通 Rec.709）');

  // suggestNextPresetName
  assert.equal(suggestNextPresetName([]), '我的预设 1');
  assert.equal(suggestNextPresetName([{ name: '我的预设 1' }, { name: '我的预设 3' }]), '我的预设 2');
  assert.equal(suggestNextPresetName([{ name: '我的预设 1' }, { name: '我的预设 2' }], '我的预设'), '我的预设 3');
  assert.equal(suggestNextPresetName([{ name: '电影色调 1' }], '电影色调'), '电影色调 2');
});

test('old LUT writers and preset replay never treat a capsule mix or its SHA alias as the original', async () => {
  const { path, read } = oldCapsule(0);
  const text = read(path)!;
  const sha256 = await sha256Hex(text);
  const alias = lutProjectPath('of.cube', sha256);
  for (const file of [path, alias]) {
    const clips = [{ id: 'one', style: `--of-lut: url(${file})` }];
    const onlyMix = (p: string) => p === file ? text : null;
    assert.deepEqual(lutAmountWrite(clips, onlyMix, now => ({ ...now, strength: 40 })), { files: [], styles: [] });
    assert.deepEqual(lutStrengthWrite(clips, onlyMix, 0.4), { files: [], styles: [] });
    assert.equal(await captureLookLut(file, onlyMix), null);
  }
  const preset = { lut: { name: 'of.cube', sha256, text, strength: 0.4 } };
  assert.deepEqual(applyLookWrite([{ id: 'one', style: undefined }], () => null, preset, {}, { lutPath: alias }).write, { files: [], styles: [] });
  const real = lutProjectPath('of.cube', whiteHash);
  const original = [{ id: 'one', style: `--of-lut: url(${real})` }];
  const readReal = (p: string) => p === real ? white : null;
  assert.equal(lutAmountWrite(original, readReal, () => ({ strength: 40, skin: 0 })).files.length, 1);
  assert.equal(lutStrengthWrite(original, readReal, 0.4).files.length, 1);
});
