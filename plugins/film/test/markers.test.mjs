import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import fsPromises from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { MARKERS_FILE, mergeMarkers, parseMarkers, readMarkers, writeMarkers } from '../markers.mjs';

test('markers are read one by one: what is not one is left out', () => {
  assert.deepEqual(parseMarkers([
    { id: 'm1', t: 1.23456, color: 'red', name: ' Drop ' },
    { id: 'm1', t: 3 },
    { id: 'm2', t: -2 },
    { id: 'm3', t: 4, clip: 'shot', color: 'mauve' },
    null,
  ]), [{ id: 'm1', t: 1.235, name: 'Drop', color: 'red' }, { id: 'm3', t: 4, clip: 'shot', color: 'blue' }]);
  assert.deepEqual(parseMarkers({ markers: [] }), []);
});

test('a project keeps its markers in .openfilm/markers.json, outside film.html', async () => {
  const root = mkdtempSync(join(tmpdir(), 'of-markers-'));
  try {
    assert.deepEqual(await readMarkers(root), [], 'none yet');
    const kept = await writeMarkers(root, [{ id: 'm1', t: 2, color: 'green', name: 'Beat' }]);
    assert.deepEqual(kept, [{ id: 'm1', t: 2, name: 'Beat', color: 'green' }]);
    assert.deepEqual(JSON.parse(readFileSync(join(root, MARKERS_FILE), 'utf8')), kept);
    assert.deepEqual(await readMarkers(root), kept);
    await assert.rejects(writeMarkers(root, 'nope'), /markers: a list/);
    /* a file written wrong reads as no markers */
    mkdirSync(join(root, '.openfilm'), { recursive: true });
    writeFileSync(join(root, MARKERS_FILE), '{ not json');
    assert.deepEqual(await readMarkers(root), []);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('a change is done to the markers as they are now: what another page wrote since its list stays', () => {
  const a = { id: 'm1', t: 1, color: 'blue' };
  const b = { id: 'm2', t: 2, color: 'green' };
  const c = { id: 'm3', t: 3, color: 'red' };
  /* this page had [a] and added b; another page added c meanwhile */
  assert.deepEqual(mergeMarkers([a], [a, b], [a, c]), [a, c, b]);
  /* this page took a away and named nothing else: c, written elsewhere, stays */
  assert.deepEqual(mergeMarkers([a, b], [b], [a, b, c]), [b, c]);
  /* ⌘Z of adding b (b made back into nothing) takes b away alone */
  assert.deepEqual(mergeMarkers([a, b], [a], [a, b, c]), [a, c]);
  /* a marker renamed here is renamed, whatever else changed */
  assert.deepEqual(mergeMarkers([a, c], [{ ...a, name: 'Drop' }, c], [a, { ...c, color: 'purple' }]), [{ ...a, name: 'Drop' }, { ...c, color: 'purple' }]);
  /* one added here under an id another page took meanwhile gets an id of its own; the same marker twice is one */
  assert.deepEqual(mergeMarkers([a], [a, { id: 'm2', t: 5, color: 'blue' }], [a, b]), [a, b, { id: 'm3', t: 5, color: 'blue' }]);
  assert.deepEqual(mergeMarkers([a], [a, b], [a, b]), [a, b]);
});

test('writes with the list they were made from are done one at a time, each on what the last one wrote', async () => {
  const root = mkdtempSync(join(tmpdir(), 'of-markers-'));
  try {
    await writeMarkers(root, [{ id: 'm1', t: 1, color: 'blue' }]);
    const base = await readMarkers(root);
    /* two pages, each from the same list, at once */
    const [one, two] = await Promise.all([
      writeMarkers(root, [...base, { id: 'm2', t: 2, color: 'blue' }], { base }),
      writeMarkers(root, [...base, { id: 'm2', t: 4, color: 'red' }], { base }),
    ]);
    assert.deepEqual(one.map((m) => m.t), [1, 2]);
    assert.deepEqual(two.map((m) => [m.id, m.t]), [['m1', 1], ['m2', 2], ['m3', 4]]);
    assert.deepEqual(await readMarkers(root), two);
    await assert.rejects(writeMarkers(root, [], { base: 'nope' }), /markers: a list/);
    /* without one, the list is written whole, as before */
    assert.deepEqual(await writeMarkers(root, []), []);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

/** `path` cannot be read the first `times` times, as while another program has it open on Windows. */
function heldFor(t, path, times, platform = 'win32') {
  const { readFile: read } = fsPromises;
  const was = Object.getOwnPropertyDescriptor(process, 'platform');
  Object.defineProperty(process, 'platform', { ...was, value: platform });
  t.mock.method(fsPromises, 'readFile', async (file, ...rest) => {
    if (String(file) === path && times-- > 0) throw Object.assign(new Error('the file is held'), { code: 'EBUSY' });
    return read(file, ...rest);
  });
  syncBuiltinESMExports();
  const letGo = () => { t.mock.restoreAll(); syncBuiltinESMExports(); Object.defineProperty(process, 'platform', was); };
  t.after(letGo);
  return letGo;
}

test('a marker added while another program holds the file keeps the others; held for good, nothing is written', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'of-markers-held-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const kept = await writeMarkers(root, [{ id: 'm1', t: 1, color: 'red' }, { id: 'm2', t: 2, color: 'red' }]);
  let letGo = heldFor(t, join(root, MARKERS_FILE), 2);
  const more = await writeMarkers(root, [...kept, { id: 'm3', t: 3, color: 'blue' }], { base: kept });
  letGo();
  assert.deepEqual(more.map((m) => m.id), ['m1', 'm2', 'm3']);
  letGo = heldFor(t, join(root, MARKERS_FILE), Infinity, 'linux');
  await assert.rejects(writeMarkers(root, [], { base: [] }), { code: 'EBUSY' });
  await assert.rejects(readMarkers(root), { code: 'EBUSY' }, 'nor is it read as no markers');
  letGo();
  assert.deepEqual(await readMarkers(root), more);
});
