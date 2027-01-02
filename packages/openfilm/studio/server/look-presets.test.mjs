import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { cubeText, sha256Hex } from '../../src/color/index.mjs';
import { HttpError } from './http.mjs';
import {
  MAX_LOOK_PRESETS,
  deleteLookPreset,
  lookPresetsRoute,
  overwriteLookPreset,
  patchLookPreset,
  readLookPresetLut,
  readLookPresets,
  saveLookPreset,
} from './look-presets.mjs';

const prevHome = process.env.OPENFILM_HOME;
const rootTmp = mkdtempSync(join(tmpdir(), 'look-presets-test-'));
let caseIdx = 0;

function freshHome() {
  const dir = join(rootTmp, `case-${++caseIdx}`);
  process.env.OPENFILM_HOME = dir;
  return dir;
}

after(() => {
  if (prevHome === undefined) delete process.env.OPENFILM_HOME;
  else process.env.OPENFILM_HOME = prevHome;
  rmSync(rootTmp, { recursive: true, force: true });
});

function fileSha256(path) {
  return createHash('sha256').update(readFileSync(path)).digest('hex');
}

function makeCube(size = 5) {
  const lut = new Float32Array(size ** 3 * 3);
  let k = 0;
  for (let b = 0; b < size; b++) {
    const zb = b / (size - 1);
    for (let g = 0; g < size; g++) {
      const yg = g / (size - 1);
      for (let r = 0; r < size; r++) {
        const xr = r / (size - 1);
        lut[k++] = Math.min(1, xr * 0.9 + 0.05);
        lut[k++] = Math.min(1, yg * 0.88 + 0.04 * xr);
        lut[k++] = Math.min(1, zb * 0.8 + 0.08 * yg);
      }
    }
  }
  return cubeText({ size, lut }, 'Sidecar Test');
}

test('lifecycle: save -> read -> patch -> overwrite (.bak) -> delete -> restore with keepId', async () => {
  const dir = freshHome();
  assert.deepEqual(readLookPresets(), []);

  const saved = await saveLookPreset({
    preset: {
      id: 'warm_cinema',
      name: '  Warm Cinema  ',
      category: 'cinema',
      tags: ['warm', 'film'],
      adjust: { exposure: 0.4, temperature: 18 },
      adjustKeys: ['exposure', 'temperature'],
      includes: { adjust: true },
    },
  });
  assert.equal(saved.preset.id, 'warm_cinema');
  assert.equal(saved.preset.name, 'Warm Cinema');
  assert.equal(saved.preset.favorite, false);
  assert.ok(saved.preset.createdAt);
  assert.equal(saved.presets.length, 1);

  // Persisted to disk
  const fromDisk = readLookPresets();
  assert.equal(fromDisk.length, 1);
  assert.equal(fromDisk[0].id, 'warm_cinema');
  assert.equal(fromDisk[0].adjust.exposure, 0.4);

  // Patch rename and favorite
  const patched = await patchLookPreset('warm_cinema', { name: 'Warm Cinema v2', favorite: true });
  assert.equal(patched.preset.name, 'Warm Cinema v2');
  assert.equal(patched.preset.favorite, true);
  assert.equal(patched.preset.createdAt, saved.preset.createdAt);
  assert.equal(existsSync(join(dir, 'look-presets.json.bak')), true);

  // Explicit overwrite updates params, preserves id & createdAt, updates .bak
  const beforeBak = readFileSync(join(dir, 'look-presets.json'), 'utf8');
  const overwritten = await overwriteLookPreset('warm_cinema', {
    preset: {
      name: 'Warm Cinema v3',
      adjust: { exposure: 0.8, contrast: 15 },
      adjustKeys: ['exposure', 'contrast'],
      includes: { adjust: true },
    },
  });
  assert.equal(overwritten.preset.id, 'warm_cinema');
  assert.equal(overwritten.preset.createdAt, saved.preset.createdAt);
  assert.equal(overwritten.preset.adjust.exposure, 0.8);
  assert.equal(overwritten.preset.favorite, true);
  assert.equal(readFileSync(join(dir, 'look-presets.json.bak'), 'utf8'), beforeBak);

  // Delete returns deleted snapshot
  const del = deleteLookPreset('warm_cinema');
  assert.equal(del.presets.length, 0);
  assert.equal(del.deleted?.id, 'warm_cinema');
  assert.equal(del.deleted?.name, 'Warm Cinema v3');
  assert.equal(readLookPresets().length, 0);

  // Undo-delete restore with keepId preserves original id
  const restored = await saveLookPreset({ preset: del.deleted, keepId: true });
  assert.equal(restored.preset.id, 'warm_cinema');
  assert.equal(restored.preset.createdAt, saved.preset.createdAt);
  assert.equal(readLookPresets().length, 1);
  assert.equal(readLookPresets()[0].id, 'warm_cinema');
});

test('primary wheels survive save and full PATCH replacement without stale Log wheels', async () => {
  freshHome();
  const { preset } = await saveLookPreset({ preset: { name: 'Wheels', wheels: { shadows: { r: 1.1 } } } });
  const primaryWheels = { lift: { r: 1.12, g: 0.95, b: 1.01, m: 1.08 }, gain: { m: 1.25 } };
  await patchLookPreset(preset.id, { preset: { name: 'Primary', primaryWheels, includes: { primaryWheels: true } } });
  const [stored] = readLookPresets();
  assert.deepEqual(stored.primaryWheels, primaryWheels);
  assert.equal(stored.wheels, undefined);
  assert.equal(stored.includes.primaryWheels, true);
});

test('LUT sidecar keeps original bytes across protected strength changes', async () => {
  freshHome();
  const text = makeCube(), sha256 = await sha256Hex(text);
  const lut = { name: 'White.cube', sha256, strength: 0.7, skin: 100 };
  const { preset } = await saveLookPreset({ preset: { name: 'Protected', lut: { ...lut, text } } });
  assert.deepEqual(readLookPresets()[0].lut, lut);
  await patchLookPreset(preset.id, { preset: { name: 'Adjusted', lut: { ...lut, strength: 0.4 } } });
  assert.deepEqual(readLookPresets()[0].lut, { ...lut, strength: 0.4 });
  assert.equal((await readLookPresetLut(sha256)).text, text);
});

test('an imported official look gets a personal id, including on duplicate import', async () => {
  freshHome();
  const preset = { id: 'official-film-teal-orange', name: 'Film copy', adjust: { temperature: 10 } };
  const first = await saveLookPreset({ preset });
  assert.notEqual(first.preset.id, preset.id);
  const again = await saveLookPreset({ preset });
  assert.equal(again.skippedDuplicate, true);
  assert.equal(again.preset.id, first.preset.id);
});

test('renaming a localized import replaces the display name in every language', async () => {
  freshHome();
  const { preset } = await saveLookPreset({ preset: {
    name: 'Film copy', names: { en: 'Film copy', 'zh-CN': '胶片青橙' }, adjust: { temperature: 10 },
  } });
  assert.deepEqual((await patchLookPreset(preset.id, { favorite: true })).preset.names, preset.names);
  await patchLookPreset(preset.id, { name: '自选胶片' });
  const [renamed] = readLookPresets();
  assert.equal(renamed.name, '自选胶片');
  assert.equal(renamed.names, undefined);
});

test('legacy official id collisions are addressable without modifying the library on read', async () => {
  const dir = freshHome();
  mkdirSync(dir);
  const file = join(dir, 'look-presets.json');
  const id = 'official-film-teal-orange';
  const rows = [{ id, name: 'Imported', adjust: { temperature: 8 } }, { id: `u-${id}`, name: 'Other', adjust: { fade: 1 } }];
  writeFileSync(file, JSON.stringify({ presets: rows }));
  const hash = fileSha256(file);
  const [imported, other] = readLookPresets();
  assert.notEqual(imported.id, id);
  assert.notEqual(imported.id, other.id);
  assert.equal(other.id, rows[1].id);
  assert.equal(readLookPresets()[0].id, imported.id);
  assert.equal(fileSha256(file), hash);
  assert.equal(deleteLookPreset(imported.id).deleted?.name, 'Imported');
  assert.deepEqual(readLookPresets(), [rows[1]]);
});

test('id collision on normal save never overwrites existing preset', async () => {
  freshHome();
  const first = await saveLookPreset({
    preset: { id: 'dup-id', name: 'Original', adjust: { exposure: 0.25 } },
  });
  const second = await saveLookPreset({
    preset: { id: 'dup-id', name: 'Second Copy', adjust: { exposure: -0.5 } },
  });

  assert.equal(first.preset.id, 'dup-id');
  assert.notEqual(second.preset.id, 'dup-id');
  assert.match(second.preset.id, /^u-[0-9a-f]{10}$/);

  const all = readLookPresets();
  assert.equal(all.length, 2);
  const orig = all.find((p) => p.id === 'dup-id');
  const copy = all.find((p) => p.id === second.preset.id);
  assert.equal(orig?.name, 'Original');
  assert.equal(orig?.adjust.exposure, 0.25);
  assert.equal(copy?.name, 'Second Copy');
  assert.equal(copy?.adjust.exposure, -0.5);
});

test('negative controls: bad overwrite leaves disk untouched, bad lut hash rejected, traversal blocked, 200 limit enforced', async () => {
  const dir = freshHome();
  await saveLookPreset({
    preset: { id: 'safe-1', name: 'Safe One', adjust: { exposure: 0.3 } },
  });

  const jsonPath = join(dir, 'look-presets.json');
  const hashBefore = fileSha256(jsonPath);

  // Bad overwrite (exposure = 99) throws HttpError and leaves look-presets.json byte-identical
  await assert.rejects(
    () => saveLookPreset({
      overwrite: true,
      preset: { id: 'safe-1', name: 'Broken', adjust: { exposure: 99 } },
    }),
    (err) => err instanceof HttpError && err.status === 400,
  );
  assert.equal(fileSha256(jsonPath), hashBefore);

  // Mismatched LUT sha256 rejected
  const cube = makeCube(5);
  const wrongSha = '0'.repeat(64);
  await assert.rejects(
    () => saveLookPreset({
      preset: {
        name: 'Tampered LUT',
        kind: 'lut3d',
        lut: { name: 'Bad.cube', sha256: wrongSha, strength: 1 },
      },
      lutText: cube,
    }),
    (err) => err instanceof HttpError && err.status === 400,
  );
  assert.equal(fileSha256(jsonPath), hashBefore);

  // Path traversal in readLookPresetLut blocked even if target file exists
  writeFileSync(join(dir, 'secret'), 'TOP_SECRET', 'utf8');
  for (const bad of ['../../x', '../secret', 'secret', '0'.repeat(63), 'Z'.repeat(64)]) {
    await assert.rejects(
      () => readLookPresetLut(bad),
      (err) => err instanceof HttpError && err.status === 400,
    );
  }

  // Corrupt JSON: readLookPresets returns [] gracefully, save refuses to overwrite (500)
  const corruptDir = freshHome();
  const corruptFile = join(corruptDir, 'look-presets.json');
  await saveLookPreset({ preset: { name: 'Seed', adjust: { contrast: 10 } } });
  writeFileSync(corruptFile, '{not valid json', 'utf8');
  assert.deepEqual(readLookPresets(), []);
  await assert.rejects(
    () => saveLookPreset({ preset: { name: 'Should Refuse', adjust: { contrast: 5 } } }),
    (err) => err instanceof HttpError && err.status === 500,
  );
  assert.equal(readFileSync(corruptFile, 'utf8'), '{not valid json');

  // 200 preset limit: 200th succeeds, 201st rejected
  const limitDir = freshHome();
  await saveLookPreset({ preset: { id: 'seed-0', name: 'Seed 0', adjust: { contrast: 1 } } });
  const seeded = Array.from({ length: MAX_LOOK_PRESETS - 1 }, (_, i) => ({
    format: 'openfilm/look-preset',
    schemaVersion: 1,
    kind: 'look',
    id: `seed-${i}`,
    name: `Seed ${i}`,
    category: 'custom',
    tags: [],
    favorite: false,
    license: 'CC0-1.0',
    defaultAmount: 1,
    inputSpace: 'rec709-sdr',
    includes: { adjust: true },
    adjustKeys: ['contrast'],
    adjust: { contrast: 1 },
    createdAt: '2026-12-23T00:00:00.000Z',
    updatedAt: '2026-12-23T00:00:00.000Z',
  }));
  writeFileSync(join(limitDir, 'look-presets.json'), JSON.stringify({ presets: seeded }), 'utf8');

  const twoHundredth = await saveLookPreset({
    preset: { name: 'Preset 200', adjust: { contrast: 2 } },
  });
  assert.equal(twoHundredth.presets.length, MAX_LOOK_PRESETS);

  await assert.rejects(
    () => saveLookPreset({ preset: { name: 'Preset 201', adjust: { contrast: 3 } } }),
    (err) => err instanceof HttpError && err.status === 400 && /200/.test(err.message),
  );
});

test('LUT sidecar strips text from JSON index, returns exact text, and routes work end-to-end', async () => {
  const dir = freshHome();
  const cube = makeCube(5);
  const sha = await sha256Hex(cube);

  const saved = await saveLookPreset({
    preset: {
      id: 'lut-sidecar-1',
      name: 'Film Print',
      kind: 'lut3d',
      lut: { name: 'Film Print.cube', sha256: sha, size: 5, strength: 0.75, text: cube },
    },
  });
  assert.equal('text' in saved.preset.lut, false);

  const rawJsonText = readFileSync(join(dir, 'look-presets.json'), 'utf8');
  assert.equal(rawJsonText.includes('LUT_3D_SIZE'), false);
  assert.ok(rawJsonText.length < cube.length, 'JSON index must not embed cube body');

  const sidecar = await readLookPresetLut(sha);
  assert.equal(sidecar.text, cube);

  // Route smoke test (GET list, GET lut, unknown path -> false)
  const makeRes = () => {
    let status = 0;
    let body = '';
    return {
      writeHead(code) { status = code; },
      end(chunk = '') { body += chunk; },
      result: () => ({ status, json: body ? JSON.parse(body) : null }),
    };
  };
  const makeReq = (method, payload) => {
    const stream = Readable.from(payload !== undefined ? [JSON.stringify(payload)] : []);
    stream.method = method;
    return stream;
  };

  const resList = makeRes();
  assert.equal(await lookPresetsRoute([], makeReq('GET'), resList), true);
  assert.equal(resList.result().status, 200);
  assert.equal(resList.result().json.presets.length, 1);

  const resLut = makeRes();
  assert.equal(await lookPresetsRoute(['lut', sha], makeReq('GET'), resLut), true);
  assert.equal(resLut.result().status, 200);
  assert.equal(resLut.result().json.text, cube);

  const resUnknown = makeRes();
  assert.equal(await lookPresetsRoute(['unknown', 'path'], makeReq('GET'), resUnknown), false);
});

test('non-overwrite save deduplicates identical content (ignoring favorite) while keeping distinct edits under new id', async () => {
  freshHome();
  const basePreset = {
    id: 'street-warm',
    name: '街拍暖阳测试',
    category: 'custom',
    tags: ['street', 'warm'],
    adjust: { exposure: 0.35, temperature: 14 },
    adjustKeys: ['exposure', 'temperature'],
    includes: { adjust: true },
    favorite: false,
  };

  // 1) Saving the exact same preset twice skips the duplicate and keeps 1 entry
  const first = await saveLookPreset({ preset: basePreset });
  assert.equal(first.preset.id, 'street-warm');
  assert.equal(first.skippedDuplicate, undefined);
  assert.equal(first.presets.length, 1);

  const second = await saveLookPreset({
    preset: {
      ...basePreset,
      adjust: { temperature: 14, exposure: 0.35 },
    },
  });
  assert.equal(second.skippedDuplicate, true);
  assert.equal(second.preset.id, first.preset.id);
  assert.equal(second.presets.length, 1);
  assert.equal(readLookPresets().length, 1);

  // 2) Different favorite still counts as identical content and is skipped
  const diffFav = await saveLookPreset({
    preset: { ...basePreset, id: 'other-id', favorite: true },
  });
  assert.equal(diffFav.skippedDuplicate, true);
  assert.equal(diffFav.preset.id, first.preset.id);
  assert.equal(diffFav.presets.length, 1);
  assert.equal(readLookPresets().length, 1);

  // 3) Same name & id but different adjust value is not skipped and gets a fresh id (total 2)
  const modified = await saveLookPreset({
    preset: {
      ...basePreset,
      adjust: { exposure: 0.65, temperature: 14 },
    },
  });
  assert.equal(modified.skippedDuplicate, undefined);
  assert.notEqual(modified.preset.id, first.preset.id);
  assert.match(modified.preset.id, /^u-[0-9a-f]{10}$/);
  assert.equal(modified.presets.length, 2);
  assert.equal(readLookPresets().length, 2);
});
