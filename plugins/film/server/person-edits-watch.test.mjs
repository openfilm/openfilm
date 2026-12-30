import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import io from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { tellWrites } from 'openfilm/kernel/server/atomic';
import { filesWritten, forget, settleFiles, unsettledFiles } from './person-edits.mjs';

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
