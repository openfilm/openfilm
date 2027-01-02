import test from 'node:test';
import assert from 'node:assert/strict';
import fs, { mkdtempSync, rmSync, readFileSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  beautyPresetsOf,
  beautyVarsOf,
  deleteBeautyPreset,
  readBeautyPresets,
  renameBeautyPreset,
  saveBeautyPreset,
  thumbnailOf,
} from './beauty-presets.mjs';

test('beautyVarsOf and thumbnailOf keep only valid beauty CSS variables and image data URLs', () => {
  assert.deepEqual(
    beautyVarsOf({
      '--of-beauty-smooth': '0.45',
      '--of-beauty-warm': '-0.12',
      '--of-beauty-lip-color': '#a62138',
      '--of-cutout': '1',
      '--of-beauty-bad': 'url(http://evil)',
      color: '#fff',
    }),
    {
      '--of-beauty-smooth': '0.45',
      '--of-beauty-warm': '-0.12',
      '--of-beauty-lip-color': '#a62138',
    },
  );
  const validThumb = 'data:image/webp;base64,UklGRh4AAABXRUJQVlA4TBEAAAAvAAAAAAfQ//73v/+BiOh/AAA=';
  assert.equal(thumbnailOf(validThumb), validThumb);
  assert.equal(thumbnailOf('data:image/svg+xml;base64,PHN2Zz4='), null);
  assert.equal(thumbnailOf('https://example.com/a.png'), null);
  assert.equal(thumbnailOf(null), null);
});

test('save, read, rename and delete beauty presets persist in Studio home', () => {
  const prevHome = process.env.OPENFILM_HOME;
  const dir = mkdtempSync(join(tmpdir(), 'openfilm-beauty-presets-'));
  process.env.OPENFILM_HOME = dir;
  try {
    assert.deepEqual(readBeautyPresets(), []);

    const thumb = 'data:image/webp;base64,UklGRh4AAABXRUJQVlA4TBEAAAAvAAAAAAfQ//73v/+BiOh/AAA=';
    const first = saveBeautyPreset({
      name: 'My preset 1',
      vars: { '--of-beauty-smooth': '0.4', '--of-beauty-light': '0.15', '--of-beauty-lip-color': '#a62138' },
      thumbnail: thumb,
    });
    assert.equal(first.presets.length, 1);
    assert.equal(first.preset.name, 'My preset 1');
    assert.equal(first.preset.thumbnail, thumb);

    const second = saveBeautyPreset({
      name: 'No face preset',
      vars: { '--of-beauty-smooth': '0.25' },
      thumbnail: null,
    });
    assert.equal(second.presets.length, 2);
    assert.equal(second.presets[0].id, second.preset.id);
    assert.equal(second.preset.thumbnail, null);

    const renamed = renameBeautyPreset(first.preset.id, 'Interview look');
    assert.equal(renamed.preset.name, 'Interview look');
    assert.equal(readBeautyPresets().find((p) => p.id === first.preset.id)?.name, 'Interview look');

    const raw = JSON.parse(readFileSync(join(dir, 'beauty-presets.json'), 'utf8'));
    assert.equal(beautyPresetsOf(raw.presets).length, 2);

    const afterDelete = deleteBeautyPreset(second.preset.id);
    assert.equal(afterDelete.presets.length, 1);
    assert.equal(readBeautyPresets().length, 1);
  } finally {
    if (prevHome === undefined) delete process.env.OPENFILM_HOME;
    else process.env.OPENFILM_HOME = prevHome;
    rmSync(dir, { recursive: true, force: true });
  }
});


test('a beauty preset list that cannot be read keeps every preset and fails the save', (t) => {
  const other = mkdtempSync(join(tmpdir(), 'openfilm-beauty-presets-'));
  const had = process.env.OPENFILM_HOME;
  process.env.OPENFILM_HOME = other;
  try {
    saveBeautyPreset({ name: 'Original preset', vars: { '--of-beauty-smooth': '0.4' } });
    const at = join(other, 'beauty-presets.json');
    const read = fs.readFileSync;
    const before = read(at, 'utf8');
    t.mock.method(fs, 'readFileSync', (file, ...rest) => {
      if (String(file) === at) throw Object.assign(new Error('the file is held'), { code: 'EBUSY' });
      return read(file, ...rest);
    });
    syncBuiltinESMExports();
    t.after(() => { t.mock.restoreAll(); syncBuiltinESMExports(); });
    assert.throws(() => saveBeautyPreset({ name: 'New preset', vars: { '--of-beauty-smooth': '0.2' } }), (e) => e.code === 'EBUSY');
    assert.equal(read(at, 'utf8'), before);
  } finally {
    if (had === undefined) delete process.env.OPENFILM_HOME; else process.env.OPENFILM_HOME = had;
    rmSync(other, { recursive: true, force: true });
  }
});

test('a truncated beauty list is kept beside the new one, and a legacy array can still be edited', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'openfilm-damaged-beauty-'));
  const was = process.env.OPENFILM_HOME;
  process.env.OPENFILM_HOME = dir;
  t.after(() => {
    if (was === undefined) delete process.env.OPENFILM_HOME; else process.env.OPENFILM_HOME = was;
    rmSync(dir, { recursive: true, force: true });
  });
  const at = join(dir, 'beauty-presets.json');
  const input = { name: 'First', vars: { '--of-beauty-smooth': '0.4' } };
  const { presets } = saveBeautyPreset(input);
  const damaged = JSON.stringify({ presets }).slice(0, -1);
  fs.writeFileSync(at, damaged);
  assert.equal(saveBeautyPreset({ ...input, name: 'After' }).presets.length, 1);
  const aside = fs.readdirSync(dir).filter((name) => name.startsWith('beauty-presets.json.damaged-'));
  assert.equal(aside.length, 1);
  assert.equal(readFileSync(join(dir, aside[0]), 'utf8'), damaged);
  fs.writeFileSync(at, JSON.stringify(presets));
  assert.equal(saveBeautyPreset({ ...input, name: 'Second' }).presets.length, 2);
});
