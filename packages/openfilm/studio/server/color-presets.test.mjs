import assert from 'node:assert/strict';
import fs, { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { colorPresetFile, colorPresetsOf, deleteColorPreset, readColorPresets, renameColorPreset, saveColorPreset } from './color-presets.mjs';

const LAYER = '<?xml version="1.0" encoding="UTF-8"?>\n<ProcessList id="shot-a" version="2.0">\n</ProcessList>\n';
const LUT = { path: 'looks/luts/Night-0123456789abcdef.cube', text: 'LUT_3D_SIZE 2\n0 0 0\n1 0 0\n0 1 0\n1 1 0\n0 0 1\n1 0 1\n0 1 1\n1 1 1\n' };
const table = Buffer.alloc(17 ** 3 * 3, 128).toString('base64');
const had = process.env.OPENFILM_HOME;
const home = mkdtempSync(join(tmpdir(), 'openfilm-color-presets-'));
before(() => { process.env.OPENFILM_HOME = home; });
after(() => {
  if (had === undefined) delete process.env.OPENFILM_HOME; else process.env.OPENFILM_HOME = had;
  rmSync(home, { recursive: true, force: true });
});
const stored = () => readdirSync(join(home, 'color-presets')).filter((f) => f !== 'presets.json');

test('a preset is saved with its files, renamed and deleted; a file several wear is kept once, until none does', () => {
  assert.deepEqual(readColorPresets(), []);
  const a = saveColorPreset({ name: '  Night   street ', layer: LAYER, after: [LUT], finish: { '--of-grain': '0.4', '--of-other': '1', '--of-vignette': 'url(x)' }, table }).preset;
  assert.equal(a.name, 'Night street');
  assert.deepEqual(a.finish, { '--of-grain': '0.4' });
  assert.equal(a.table, table);
  assert.equal(colorPresetFile(a.after[0].file), LUT.text);
  const b = saveColorPreset({ name: 'The LUT alone', layer: null, after: [LUT] }).preset;
  assert.deepEqual(readColorPresets().map((p) => p.id), [b.id, a.id], 'the newest first');
  assert.equal(stored().length, 1, 'one file for the two');

  assert.equal(renameColorPreset(a.id, 'Neon').preset.name, 'Neon');
  assert.equal(readColorPresets()[1].name, 'Neon');
  assert.throws(() => renameColorPreset(a.id, '  '), /Name the preset/);
  assert.throws(() => renameColorPreset('cp-none', 'x'), /No such/);

  assert.deepEqual(deleteColorPreset(a.id).presets.map((p) => p.id), [b.id]);
  assert.equal(stored().length, 1, 'the other one still wears it');
  deleteColorPreset(b.id);
  assert.deepEqual([readColorPresets(), stored()], [[], []]);
  assert.throws(() => colorPresetFile(a.after[0].file), /No such file/);
});

test('an attached original is retained through rename and cleanup until its last derived LUT is gone', () => {
  const derived = { path: LUT.path.replace('.cube', '~70-100.cube'), text: 'LUT_3D_SIZE 2\n' + '1 1 1\n'.repeat(8), originalText: LUT.text };
  const a = saveColorPreset({ name: 'Base', after: [LUT] }).preset;
  const b = saveColorPreset({ name: 'Protected', after: [derived] }).preset;
  renameColorPreset(b.id, 'Skin');
  deleteColorPreset(a.id);
  const [saved] = readColorPresets();
  assert.equal(saved.after.length, 1);
  const [ref] = saved.after;
  assert.equal(ref.originalFile, a.after[0].file);
  assert.equal(colorPresetFile(ref.originalFile), LUT.text);
  assert.equal(colorPresetFile(ref.file), derived.text);
  assert.equal(stored().length, 2);
  deleteColorPreset(b.id);
  assert.deepEqual(stored(), []);
  assert.throws(() => saveColorPreset({ after: [{ ...derived, originalText: 42 }] }), /original/i);
  assert.throws(() => saveColorPreset({ after: [{ ...LUT, originalText: derived.text }] }), /original/i);
});

test('what is not a preset is refused, and left out of a list read', () => {
  assert.throws(() => saveColorPreset({ name: 'Empty' }), /Nothing to save/);
  assert.throws(() => saveColorPreset({ layer: 'not a color file' }), /layer/);
  for (const path of ['looks/../index.html', '/etc/passwd', 'looks/a.html', 'media/a.cube', 'looks/a/../../b.cube']) assert.throws(() => saveColorPreset({ after: [{ path, text: 'x' }] }), /after/, path);
  assert.throws(() => colorPresetFile('../presets.json'), /Invalid/);
  assert.throws(() => deleteColorPreset('../x'), /Invalid/);
  assert.deepEqual(colorPresetsOf([null, { id: 'a' }, { id: 'a', name: 'n', layer: LAYER, table: 'short' }, { id: 'a', name: 'twice', layer: LAYER }, { id: 'b', name: 'n', after: [{ path: 'looks/a.cube', file: '../x.cube' }] }]),
    [{ id: 'a', name: 'n', layer: LAYER, after: [], finish: {}, table: '', createdAt: '' }]);
});

test('a preset of several layers keeps each, with its own finish and where it works', () => {
  const OTHER = LAYER.replace('shot-a', 'shot-a~2');
  const finish = { '--of-grain-2': '0.4', '--of-vignette-2': '-0.5', '--of-place-2': 'ellipse x 50 y 40.5 w 30 h 45 feather 20 invert', '--of-place-3': 'pen x 1 path "M0 0C.1 0 .5 .5 1 1Z"' };
  const { id, over, finish: kept } = saveColorPreset({ name: 'Layers', layer: LAYER, over: [LAYER, null, OTHER], finish: { ...finish, '--of-place': 'url(x)', '--of-place-4': 'rect x 1; color: red', '--of-grain-10': '1' }, table }).preset;
  assert.deepEqual([over, kept], [[LAYER, null, OTHER], finish]);
  assert.deepEqual(readColorPresets().find((p) => p.id === id)?.over, [LAYER, null, OTHER]);
  for (const bad of [['x'], [], Array(10).fill(LAYER), [null, null], 'all']) assert.throws(() => saveColorPreset({ layer: LAYER, over: /** @type {any} */ (bad) }), /over/);
  deleteColorPreset(id);
});


test('a saved color preset list that cannot be read keeps every preset and fails the save', (t) => {
  const other = mkdtempSync(join(tmpdir(), 'openfilm-color-presets-'));
  const was = process.env.OPENFILM_HOME;
  process.env.OPENFILM_HOME = other;
  try {
    saveColorPreset({ name: 'Original preset', layer: LAYER });
    const at = join(other, 'color-presets', 'presets.json');
    const read = fs.readFileSync;
    const before = read(at, 'utf8');
    t.mock.method(fs, 'readFileSync', (file, ...rest) => {
      if (String(file) === at) throw Object.assign(new Error('the file is held'), { code: 'EBUSY' });
      return read(file, ...rest);
    });
    syncBuiltinESMExports();
    t.after(() => { t.mock.restoreAll(); syncBuiltinESMExports(); });
    assert.throws(() => saveColorPreset({ name: 'New preset', layer: LAYER }), (e) => e.code === 'EBUSY');
    assert.equal(read(at, 'utf8'), before);
  } finally {
    if (was === undefined) delete process.env.OPENFILM_HOME; else process.env.OPENFILM_HOME = was;
    rmSync(other, { recursive: true, force: true });
  }
});

test('a damaged list is kept beside the new one, and no stored LUT it may name is erased', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'openfilm-damaged-color-'));
  const was = process.env.OPENFILM_HOME;
  process.env.OPENFILM_HOME = dir;
  t.after(() => {
    if (was === undefined) delete process.env.OPENFILM_HOME; else process.env.OPENFILM_HOME = was;
    rmSync(dir, { recursive: true, force: true });
  });
  const original = saveColorPreset({ name: 'Original', after: [LUT] }).preset;
  const at = join(dir, 'color-presets', 'presets.json');
  for (const damaged of [fs.readFileSync(at, 'utf8').slice(0, -2), '{}', '{"presets":[null]}']) {
    fs.writeFileSync(at, damaged);
    const before = new Set(fs.readdirSync(join(dir, 'color-presets')));
    const { presets } = saveColorPreset({ name: 'New', layer: LAYER });
    assert.deepEqual(presets.map((p) => p.name), ['New']);
    renameColorPreset(presets[0].id, 'Edited');
    assert.equal(JSON.parse(fs.readFileSync(at, 'utf8')).presets[0].name, 'Edited');
    const aside = fs.readdirSync(join(dir, 'color-presets')).filter((file) => file.startsWith('presets.json.damaged-') && !before.has(file));
    assert.equal(aside.length, 1);
    assert.equal(fs.readFileSync(join(dir, 'color-presets', aside[0]), 'utf8'), damaged);
    assert.equal(colorPresetFile(original.after[0].file), LUT.text);
  }
});
