import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync, mkdirSync } from 'node:fs';
import fs from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { frameRateOf, parseProjectSettings, patchProjectSettings, PROJECT_SETTINGS_FILE, readProjectSettings } from './project-settings.mjs';

const folder = () => mkdtempSync(join(tmpdir(), 'of-settings-'));

test('a probed rate is named as editors name it; other rates are not project rates', () => {
  assert.equal(frameRateOf(29.97002997), 29.97);
  assert.equal(frameRateOf(23.976023976), 23.976);
  assert.equal(frameRateOf(25), 25);
  assert.equal(frameRateOf(12), null);
  assert.equal(frameRateOf('30'), null);
});

test('settings are read field by field: what is not one is left out', () => {
  assert.deepEqual(parseProjectSettings({ fps: 24, trackNames: [{ name: ' Dialogue ', index: 2, clips: ['a', 3] }, { name: '', index: 0 }], other: 1 }),
    { fps: 24, trackNames: [{ name: 'Dialogue', index: 2, clips: ['a'] }] });
  assert.deepEqual(parseProjectSettings({ fps: 31 }), {});
  assert.deepEqual(parseProjectSettings(null), {});
});

test('a project keeps its settings in .openfilm/settings.json; null takes one away', async () => {
  const root = folder();
  try {
    assert.deepEqual(await readProjectSettings(root), {}, 'none yet');
    assert.deepEqual(await patchProjectSettings(root, { fps: 29.97 }), { fps: 29.97 });
    assert.deepEqual(await patchProjectSettings(root, { trackNames: [{ name: 'Music', index: 3, clips: [] }] }), { fps: 29.97, trackNames: [{ name: 'Music', index: 3, clips: [] }] });
    assert.deepEqual(JSON.parse(readFileSync(join(root, PROJECT_SETTINGS_FILE), 'utf8')).fps, 29.97);
    assert.deepEqual(await patchProjectSettings(root, { fps: null }), { trackNames: [{ name: 'Music', index: 3, clips: [] }] });
    await assert.rejects(patchProjectSettings(root, { fps: 12 }), /fps: one of/);
    const motionBlur = { enabled: true, samples: 12, shutter: 0.25 };
    await patchProjectSettings(root, { motionBlur });
    await assert.rejects(patchProjectSettings(root, { motionBlur: { ...motionBlur, samples: 1.5 } }), /motionBlur/);
    assert.deepEqual((await readProjectSettings(root)).motionBlur, motionBlur, 'refusing a bad sample count keeps the prior settings');
    /* a file written wrong reads as no settings */
    mkdirSync(join(root, '.openfilm'), { recursive: true });
    writeFileSync(join(root, PROJECT_SETTINGS_FILE), '{ not json');
    assert.deepEqual(await readProjectSettings(root), {});
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('track heights are kept with the clips their tracks had, within the heights a track can be', async () => {
  assert.deepEqual(parseProjectSettings({ trackHeights: [{ height: 400, index: 1, clips: ['a'] }, { height: 'big', index: 0 }, { height: 36, index: 2 }] }),
    { trackHeights: [{ height: 160, index: 1, clips: ['a'] }, { height: 36, index: 2, clips: [] }] });
  const root = folder();
  try {
    assert.deepEqual(await patchProjectSettings(root, { trackHeights: [{ height: 90, index: 0, clips: ['shot'] }] }), { trackHeights: [{ height: 90, index: 0, clips: ['shot'] }] });
    assert.deepEqual(await patchProjectSettings(root, { fps: 25 }), { fps: 25, trackHeights: [{ height: 90, index: 0, clips: ['shot'] }] });
    assert.deepEqual(await patchProjectSettings(root, { trackHeights: null }), { fps: 25 });
    await assert.rejects(patchProjectSettings(root, { trackHeights: 'tall' }), /trackHeights: a list/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

/** `path` cannot be read the first `times` times, as while another program has it open on Windows. */
function heldFor(t, path, times, platform = 'win32') {
  const { readFile: read } = fs;
  const was = Object.getOwnPropertyDescriptor(process, 'platform');
  Object.defineProperty(process, 'platform', { ...was, value: platform });
  t.mock.method(fs, 'readFile', async (file, ...rest) => {
    if (String(file) === path && times-- > 0) throw Object.assign(new Error('the file is held'), { code: 'EBUSY' });
    return read(file, ...rest);
  });
  syncBuiltinESMExports();
  const letGo = () => { t.mock.restoreAll(); syncBuiltinESMExports(); Object.defineProperty(process, 'platform', was); };
  t.after(letGo);
  return letGo;
}

test('a setting changed while another program holds the file keeps the film\'s frame rate; held for good, nothing is written', async (t) => {
  const root = folder();
  try {
    const at = join(root, PROJECT_SETTINGS_FILE);
    await patchProjectSettings(root, { fps: 24 });
    let letGo = heldFor(t, at, 1);
    assert.equal((await readProjectSettings(root)).fps, 24, 'waited for');
    letGo();
    letGo = heldFor(t, at, 2);
    await patchProjectSettings(root, { trackNames: [{ name: 'Music', index: 3, clips: [] }] });
    letGo();
    assert.equal((await readProjectSettings(root)).fps, 24);
    letGo = heldFor(t, at, Infinity, 'linux');
    await assert.rejects(patchProjectSettings(root, { trackNames: null }), { code: 'EBUSY' });
    letGo();
    assert.equal((await readProjectSettings(root)).trackNames?.length, 1);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('two settings changed at once both stay', async (t) => {
  const root = folder();
  try {
    const at = join(root, PROJECT_SETTINGS_FILE);
    const { readFile: read } = fs;
    // A missing file would throw before the read barrier.
    await patchProjectSettings(root, { fps: 30 });
    /* Both reads finish before either writer returns, so without serialization they hand back the same old text.
       A read that is serialized by the lock does not find a second reader and continues after the bounded wait. */
    let reads = 0, timer;
    const both = Promise.withResolvers();
    t.mock.method(fs, 'readFile', async (file, ...rest) => {
      const text = await read(file, ...rest);
      if (String(file) === at) {
        if (reads++ === 0) {
          timer = setTimeout(both.resolve, 1000);
          await both.promise;
          clearTimeout(timer);
        } else {
          both.resolve();
        }
      }
      return text;
    });
    syncBuiltinESMExports();
    t.after(() => { clearTimeout(timer); t.mock.restoreAll(); syncBuiltinESMExports(); });
    await Promise.all([
      patchProjectSettings(root, { fps: 25 }),
      patchProjectSettings(root, { trackNames: [{ name: 'Music', index: 3, clips: [] }] }),
    ]);
    assert.equal(reads, 2);
    assert.deepEqual(await readProjectSettings(root), { fps: 25, trackNames: [{ name: 'Music', index: 3, clips: [] }] });
  } finally { rmSync(root, { recursive: true, force: true }); }
});
