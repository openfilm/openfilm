import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs, { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { hiddenItemsOf, libraryCategoriesOf, packNamesOf, prefsOf, readPrefs, writePrefs } from './prefs.mjs';

test('the version whose notes were last shown: a version, else none', () => {
  assert.equal(prefsOf(null).seenVersion, null, 'a new install has none');
  assert.equal(prefsOf({ seenVersion: '0.1.6' }).seenVersion, '0.1.6');
  assert.equal(prefsOf({ seenVersion: '1.0.0-beta.2' }).seenVersion, '1.0.0-beta.2');
  assert.equal(prefsOf({ seenVersion: '../../etc' }).seenVersion, null);
  assert.equal(prefsOf({ seenVersion: 7 }).seenVersion, null);
  assert.deepEqual(prefsOf({ seenVersion: '0.1.6' }).proxies, { on: true, height: 720 }, 'the rest as before');
});

test('what a newer OpenFilm keeps in prefs.json stays when this one writes it', () => {
  const home = mkdtempSync(join(tmpdir(), 'of-prefs-'));
  const was = process.env.OPENFILM_HOME;
  process.env.OPENFILM_HOME = home;
  try {
    writeFileSync(join(home, 'prefs.json'), JSON.stringify({ proxies: { on: true, height: 720, codec: 'h265' }, seenVersion: null, theme: 'dark' }));
    writePrefs({ proxies: { on: false } });
    const written = JSON.parse(readFileSync(join(home, 'prefs.json'), 'utf8'));
    assert.equal(written.theme, 'dark');
    assert.equal(written.proxies.codec, 'h265');
    assert.equal(written.proxies.on, false);
  } finally {
    if (was === undefined) delete process.env.OPENFILM_HOME; else process.env.OPENFILM_HOME = was;
  }
});

test('the keyboard shortcuts are kept as given, in shape only; none is null', () => {
  assert.equal(prefsOf(null).keys, null);
  assert.equal(prefsOf({ keys: 'premiere' }).keys, null);
  assert.equal(prefsOf({ keys: { scheme: '../x' } }).keys, null);
  const keys = { scheme: 'custom1', custom: { custom1: { base: 'premiere', keys: { split: ['mod+e'], refer: [] } } } };
  assert.deepEqual(prefsOf({ keys }).keys, keys);
  const odd = prefsOf({ keys: { scheme: 'fcp', custom: { custom1: { base: 'fcp', keys: { split: ['mod+e', 7, 'x'.repeat(41)] } }, custom7: { base: 'fcp', keys: {} }, custom2: { keys: {} } } } }).keys;
  assert.deepEqual(odd, { scheme: 'fcp', custom: { custom1: { base: 'fcp', keys: { split: ['mod+e'] } } } });
});

test('the keyboard shortcuts written are read back, and the rest of prefs.json stays', () => {
  const home = mkdtempSync(join(tmpdir(), 'of-prefs-'));
  const was = process.env.OPENFILM_HOME;
  process.env.OPENFILM_HOME = home;
  try {
    writePrefs({ proxies: { on: false } });
    const keys = { scheme: 'custom2', custom: { custom2: { base: 'fcp', keys: { loop: ['shift+l'] } } } };
    assert.deepEqual(writePrefs({ keys }).keys, keys);
    const written = JSON.parse(readFileSync(join(home, 'prefs.json'), 'utf8'));
    assert.deepEqual(written.keys, keys);
    assert.equal(written.proxies.on, false);
    assert.deepEqual(writePrefs({ seenVersion: '0.2.3' }).keys, keys, 'another change leaves them');
  } finally {
    if (was === undefined) delete process.env.OPENFILM_HOME; else process.env.OPENFILM_HOME = was;
  }
});

test('auto versions are off, and not listed, unless the person turned them on', () => {
  assert.equal(prefsOf(null).autoVersions, false);
  assert.equal(prefsOf(null).showAutoVersions, false);
  assert.equal(prefsOf({ showAutoVersions: true }).showAutoVersions, true);
  assert.equal(prefsOf({ autoVersions: 'yes' }).autoVersions, false);
  assert.equal(prefsOf({ autoVersions: true }).autoVersions, true);
});

test('the library\'s categories are kept in shape: names once each, nothing else', () => {
  assert.equal(prefsOf({}).libraryCategories, null);
  /* names given others' packs: by the pack's id, short, none empty */
  assert.equal(prefsOf({}).packNames, null);
  assert.deepEqual(packNamesOf({ 'mika/light-fx': '  我的  光效 ', 'bad id!': 'x', 'openfilm/basic': '', other: 3 }), { 'mika/light-fx': '我的 光效' });
  /* things taken out of packs: by their ids, each once */
  assert.equal(prefsOf({}).hiddenItems, null);
  assert.deepEqual(hiddenItemsOf(['effects/snow', 'effects/snow', 'mika/light-fx/glow', 'bad id', 3]), ['effects/snow', 'mika/light-fx/glow']);
  const communityFile = 'community/v1/media/city-lights-night-v1-028fcec04fbc45be83a5be8a74eb5b48fb91969d527efe03ae23165ac8ebc5f1/community-media-city-lights-night.mp4';
  assert.deepEqual(hiddenItemsOf([communityFile]), [communityFile]);
  assert.deepEqual(libraryCategoriesOf({ order: ['text', 'text', 'Bad Name', 3, 'sticker'], off: 'skill' }), { order: ['text', 'sticker'], off: [] });
  assert.equal(libraryCategoriesOf(['text']), null);
  /* a plugin's tab is named by the plugin's id: OpenFilm's own, or one someone made (owner/name) */
  assert.deepEqual(libraryCategoriesOf({ order: ['captions', 'river/notes', 'a/b/c', '../x'], off: ['river/notes'] }), { order: ['captions', 'river/notes'], off: ['river/notes'] });
});


test('a preferences file that cannot be read is not written over with defaults', (t) => {
  const home = mkdtempSync(join(tmpdir(), 'of-prefs-'));
  const was = process.env.OPENFILM_HOME;
  process.env.OPENFILM_HOME = home;
  try {
    const at = join(home, 'prefs.json');
    const original = { proxies: { on: false, height: 1080 }, autoVersions: true, filesStay: true,
      keys: { scheme: 'custom1', custom: { custom1: { base: 'fcp', keys: { split: ['shift+s'] } } } }, theme: 'dark' };
    writeFileSync(at, JSON.stringify(original));
    const read = fs.readFileSync;
    t.mock.method(fs, 'readFileSync', (file, ...rest) => {
      if (String(file) === at) throw Object.assign(new Error('the file is held'), { code: 'EBUSY' });
      return read(file, ...rest);
    });
    syncBuiltinESMExports();
    t.after(() => { t.mock.restoreAll(); syncBuiltinESMExports(); });
    assert.throws(() => writePrefs({ proxies: { on: true } }), (e) => e.code === 'EBUSY');
    assert.deepEqual(JSON.parse(read(at, 'utf8')), original);
  } finally {
    if (was === undefined) delete process.env.OPENFILM_HOME; else process.env.OPENFILM_HOME = was;
  }
});

test('a preferences write whose read fails once does not rebuild from defaults on the next read', (t) => {
  const home = mkdtempSync(join(tmpdir(), 'of-prefs-'));
  const was = process.env.OPENFILM_HOME;
  process.env.OPENFILM_HOME = home;
  try {
    const at = join(home, 'prefs.json');
    const original = { proxies: { on: false, height: 1080 }, autoVersions: true, filesStay: true, theme: 'dark' };
    writeFileSync(at, JSON.stringify(original));
    const read = fs.readFileSync;
    let calls = 0;
    t.mock.method(fs, 'readFileSync', (file, ...rest) => {
      if (String(file) === at && calls++ === 0) throw Object.assign(new Error('the file is held'), { code: 'EBUSY' });
      return read(file, ...rest);
    });
    syncBuiltinESMExports();
    t.after(() => { t.mock.restoreAll(); syncBuiltinESMExports(); });
    assert.throws(() => writePrefs({ proxies: { on: true } }), (e) => e.code === 'EBUSY');
    assert.deepEqual(JSON.parse(read(at, 'utf8')), original, 'the failed write changed nothing');
    /* the next read succeeds: the previous defaults from the failed read must not survive in the result */
    const next = writePrefs({ proxies: { on: true } });
    assert.equal(next.autoVersions, true);
    assert.equal(next.filesStay, true);
    assert.equal(next.proxies.height, 1080);
    assert.equal(next.proxies.on, true);
    const stored = JSON.parse(read(at, 'utf8'));
    assert.equal(stored.autoVersions, true);
    assert.equal(stored.filesStay, true);
    assert.equal(stored.theme, 'dark');
    assert.deepEqual(stored.proxies, { on: true, height: 1080 });
  } finally {
    if (was === undefined) delete process.env.OPENFILM_HOME; else process.env.OPENFILM_HOME = was;
  }
});

test('changing a preference goes on after a truncated file, which is kept for recovery', (t) => {
  const home = mkdtempSync(join(tmpdir(), 'of-damaged-prefs-'));
  const was = process.env.OPENFILM_HOME;
  process.env.OPENFILM_HOME = home;
  t.after(() => {
    if (was === undefined) delete process.env.OPENFILM_HOME; else process.env.OPENFILM_HOME = was;
    fs.rmSync(home, { recursive: true, force: true });
  });
  const at = join(home, 'prefs.json');
  const damaged = '{"theme":"dark","proxies":';
  writeFileSync(at, damaged);
  writePrefs({ autoVersions: true });
  assert.equal(readPrefs().autoVersions, true);
  const aside = fs.readdirSync(home).filter((name) => name.startsWith('prefs.json.damaged-'));
  assert.equal(aside.length, 1);
  assert.equal(readFileSync(join(home, aside[0]), 'utf8'), damaged);
});
