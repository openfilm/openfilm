import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, readFileSync } from 'node:fs';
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
