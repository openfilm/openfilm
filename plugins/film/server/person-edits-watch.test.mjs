import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import io from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { tellWrites } from 'openfilm/kernel/server/atomic';
import { filmHtml, readFilmFile } from '../lib/film-doc.mjs';
import { editProjectFilm, settleProjectFilm } from './film.mjs';
import { filesWritten, forget, replaceIfStill, settleFiles, unsettledFiles } from './person-edits.mjs';

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'of-person-watch-'));
  t.after(() => { forget(root); rmSync(root, { recursive: true, force: true }); });
  const name = 'shot.ctf', path = join(root, name);
  const edit = (before, after, undo = false) => {
    writeFileSync(path, after);
    filesWritten(root, { [name]: before }, { [name]: after }, { undo });
  };
  return { root, name, path, edit };
}

for (const undo of [false, true]) {
  test(`a watcher read finishing after ${undo ? 'undo' : 'a newer edit'} cannot restore the old preset`, async (t) => {
    const { root, name, path, edit } = fixture(t);
    const base = 'exposure 1\n', preset = `${base}warm\n`, latest = undo ? base : 'exposure 2\n';
    edit(null, base);
    edit(base, preset);
    const read = io.readFile;
    let sampled;
    io.readFile = async (file, ...args) => {
      const bytes = await read(file, ...args);
      if (file === path && !sampled) {
        sampled = bytes.toString();
        edit(preset, latest, undo);
      }
      return bytes;
    };
    syncBuiltinESMExports();
    try { await settleFiles(root, [name]); }
    finally { io.readFile = read; syncBuiltinESMExports(); }
    assert.equal(sampled, preset);
    const pending = await unsettledFiles(root, [name]);
    await settleFiles(root, [name]);
    assert.equal(readFileSync(path, 'utf8'), latest);
    assert.deepEqual(pending, []);
  });
}

for (const change of ['undo', 'outside edit', 'replacement of an outside edit']) {
  test(`a merge overtaken during journal notification respects a later ${change}`, async (t) => {
    const person = change === 'undo';
    const { root, name, path, edit } = fixture(t);
    const base = 'exposure 1\n', preset = `${base}warm\n`;
    edit(base, preset);
    const stale = change === 'replacement of an outside edit' ? 'superseded\n' : '';
    writeFileSync(path, stale + base);
    let candidate;
    tellWrites({
      wants: (file) => file === path,
      wrote: (file, bytes) => {
        if (candidate) return;
        candidate = bytes.toString();
        if (person) edit(preset, base, true); // same disk bytes, different Studio record
        else writeFileSync(file, `title\n${base}`);
      },
    });
    t.after(() => tellWrites(null));
    await settleFiles(root, [name]);
    assert.equal(candidate, stale + preset);
    assert.equal(readFileSync(path, 'utf8'), person ? base : `title\n${preset}`);
    assert.deepEqual(await unsettledFiles(root, [name]), []);
    assert.deepEqual(readdirSync(root), [name]);
  });
}

test('a timed grade keeps a different clip’s source changed during the film write notification', async (t) => {
  const { root } = fixture(t);
  const path = join(root, 'film.html');
  const text = filmHtml({ tracks: [{ clips: [
    { id: 'a', src: 'a.mp4', time: [0, 4], at: 0 },
    { id: 'b', src: 'b.mp4', time: [0, 4], at: 4 },
  ] }] });
  writeFileSync(path, text);
  const before = await settleProjectFilm(root);
  const layer = { id: 'day', startMs: 0, endMs: 4000, steps: [{ id: 'one', key: 'exposure', value: 1, origin: 'user' }] };
  const onDisk = () => readFilmFile(readFileSync(path, 'utf8')).value;
  let changed = false;
  tellWrites({
    wants: file => file === path,
    wrote() {
      if (changed) return;
      changed = true;
      writeFileSync(path, text.replace('b.mp4', 'other.mp4'));
      assert.equal(onDisk().tracks[0].clips[1].src, 'other.mp4');
    },
  });
  t.after(() => tellWrites(null));
  const saved = await editProjectFilm(root, before.rev, [{ op: 'color-layer', id: layer.id, from: null, to: layer }]);
  assert.equal(changed, true);
  assert.equal(onDisk().tracks[0].clips[1].src, 'other.mp4');
  const reopened = await settleProjectFilm(root);
  assert.equal(reopened.rev, saved.rev);
  assert.equal(reopened.value.tracks[0].clips[1].src, 'other.mp4');
  assert.deepEqual(reopened.value.colorLayers, [layer]);
});

test('a first save can create a missing file but cannot replace one created during notification', async (t) => {
  const { root } = fixture(t);
  const path = join(root, 'film.html');
  tellWrites({ wants: file => file === path, wrote: () => writeFileSync(path, 'outside') });
  t.after(() => tellWrites(null));
  assert.equal(await replaceIfStill(path, '', 'mine'), false);
  assert.equal(readFileSync(path, 'utf8'), 'outside');
  assert.equal(await replaceIfStill(join(root, 'new.html'), '', 'mine'), true);
  assert.equal(readFileSync(join(root, 'new.html'), 'utf8'), 'mine');
  assert.deepEqual(readdirSync(root).sort(), ['film.html', 'new.html']);
});
