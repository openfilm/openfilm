import assert from 'node:assert/strict';
import fs, { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { setSharedPrefs } from './locations.mjs';
import { readStoreSync } from './store-file.mjs';

test('a store that is not there is empty; one that cannot be read throws', (t) => {
  const home = mkdtempSync(join(tmpdir(), 'openfilm-store-file-'));
  try {
    const at = join(home, 'state.json');
    assert.equal(readStoreSync(at), null);
    writeFileSync(at, '{"kept":true}\n');
    assert.equal(readStoreSync(at), '{"kept":true}\n');
    const read = fs.readFileSync;
    t.mock.method(fs, 'readFileSync', (file, ...rest) => {
      if (String(file) === at) throw Object.assign(new Error('the file is held'), { code: 'EBUSY' });
      return read(file, ...rest);
    });
    syncBuiltinESMExports();
    t.after(() => { t.mock.restoreAll(); syncBuiltinESMExports(); });
    assert.throws(() => readStoreSync(at), (e) => e.code === 'EBUSY');
  } finally { rmSync(home, { recursive: true, force: true }); }
});

test('a shared preferences write keeps the file when it cannot be read', (t) => {
  const home = mkdtempSync(join(tmpdir(), 'openfilm-shared-prefs-'));
  try {
    const at = join(home, 'prefs.json');
    const original = { projectsFolder: '/tmp/projects', skillsOff: ['a'], autoVersions: true, theme: 'dark' };
    writeFileSync(at, JSON.stringify(original));
    const read = fs.readFileSync;
    const before = read(at, 'utf8');
    t.mock.method(fs, 'readFileSync', (file, ...rest) => {
      if (String(file) === at) throw Object.assign(new Error('the file is held'), { code: 'EBUSY' });
      return read(file, ...rest);
    });
    syncBuiltinESMExports();
    t.after(() => { t.mock.restoreAll(); syncBuiltinESMExports(); });
    assert.throws(() => setSharedPrefs({ autoClean: true }, home), (e) => e.code === 'EBUSY');
    assert.equal(read(at, 'utf8'), before);
    /* a file that is not there yet is still created */
    const fresh = mkdtempSync(join(tmpdir(), 'openfilm-shared-prefs-'));
    try {
      assert.deepEqual(setSharedPrefs({ autoClean: true }, fresh), undefined);
      assert.deepEqual(JSON.parse(read(join(fresh, 'prefs.json'), 'utf8')), { autoClean: true });
    } finally { rmSync(fresh, { recursive: true, force: true }); }
  } finally { rmSync(home, { recursive: true, force: true }); }
});

test('plugin changes use one strict snapshot and keep other versions’ choices', async (t) => {
  const { removePlugin, setPluginOn } = await import('./plugins.mjs');
  const home = mkdtempSync(join(tmpdir(), 'openfilm-plugin-prefs-'));
  const at = join(home, 'prefs.json');
  const before = { theme: 'dark', plugins: { cut: false, canvas: true, future: true } };
  writeFileSync(at, JSON.stringify(before));
  const read = fs.readFileSync;
  let reads = 0, busy = false;
  t.after(() => { t.mock.restoreAll(); syncBuiltinESMExports(); rmSync(home, { recursive: true, force: true }); });
  t.mock.method(fs, 'readFileSync', (file, ...rest) => {
    if (String(file) === at && (++reads === 2 || busy)) throw Object.assign(new Error('held'), { code: 'EBUSY' });
    return read(file, ...rest);
  });
  syncBuiltinESMExports();
  setPluginOn('browser', true, home);
  assert.equal(reads, 1);
  const installed = read(at, 'utf8');
  assert.deepEqual(JSON.parse(installed), { theme: 'dark', plugins: { ...before.plugins, browser: true } });
  busy = true;
  assert.throws(() => removePlugin('browser', home), { code: 'EBUSY' });
  assert.throws(() => setPluginOn('canvas', false, home), { code: 'EBUSY' });
  assert.equal(read(at, 'utf8'), installed);
  busy = false;
  removePlugin('browser', home);
  assert.deepEqual(JSON.parse(read(at, 'utf8')), before);
});

test('a damaged preferences file is never reset by a change', (t) => {
  const home = mkdtempSync(join(tmpdir(), 'openfilm-damaged-prefs-'));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const at = join(home, 'prefs.json');
  for (const damaged of ['{"plugins":', 'null', '[]']) {
    writeFileSync(at, damaged);
    assert.throws(() => setSharedPrefs({ autoClean: true }, home));
    assert.equal(readFileSync(at, 'utf8'), damaged);
  }
});
