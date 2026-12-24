// What is noted beside a project's versions (history-records.mjs): none of it, damaged, takes the versions with it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { clonedMedia, dropRecord, readDeletedVersions, readNames, readRecord, writeDeletedVersions, writeNames, writeRecord } from './history-records.mjs';

const folder = (t) => { const dir = mkdtempSync(join(tmpdir(), 'of-records-')); t.after(() => rmSync(dir, { recursive: true, force: true })); return dir; };
const id = (c) => c.repeat(40);

test('a record comes back as it was written; none is null', async (t) => {
  const dir = folder(t);
  assert.equal(await readRecord(dir, 'a.json', (raw) => raw), null);
  await writeRecord(dir, 'a.json', { n: 1 });
  assert.deepEqual(await readRecord(dir, 'a.json', (raw) => raw), { n: 1 });
  await dropRecord(dir, 'a.json');
  assert.deepEqual([await readRecord(dir, 'a.json', (raw) => raw), readdirSync(dir)], [null, []]);
});

test('one left empty, or that says something else, is read as it was before; with neither, it is put aside', async (t) => {
  const dir = folder(t);
  const of = (raw) => { if (typeof raw?.n !== 'number') throw new Error('n'); return raw.n; };
  await writeRecord(dir, 'a.json', { n: 1 });
  await writeRecord(dir, 'a.json', { n: 2 });
  for (const bad of ['', '{"n":', '{"n":"two"}', 'null']) {
    writeFileSync(join(dir, 'a.json'), bad);
    assert.equal(await readRecord(dir, 'a.json', of), 1, JSON.stringify(bad));
  }
  writeFileSync(join(dir, 'a.json.last'), '');
  assert.equal(await readRecord(dir, 'a.json', of), null);
  assert.ok(readdirSync(dir).some((n) => /^a\.json\.damaged-\d+$/.test(n)), 'kept, for whoever looks into it');
  await writeRecord(dir, 'a.json', { n: 3 });
  assert.equal(await readRecord(dir, 'a.json', of), 3);
});

test('the versions deleted: as the last Studio wrote them, and with when their footage went', async (t) => {
  const dir = folder(t);
  assert.deepEqual(await readDeletedVersions(dir), new Map());
  writeFileSync(join(dir, 'deleted-versions.json'), JSON.stringify({ format: 1, commits: { [id('a')]: { at: 5, parents: [id('b')] } } }));
  const read = await readDeletedVersions(dir);
  assert.deepEqual(read, new Map([[id('a'), { at: 5, parents: [id('b')] }]]));
  read.get(id('a')).purged = 9;
  await writeDeletedVersions(dir, read);
  assert.deepEqual((await readDeletedVersions(dir)).get(id('a')), { at: 5, parents: [id('b')], purged: 9 });
  assert.equal(JSON.parse(readFileSync(join(dir, 'deleted-versions.json'), 'utf8')).format, 1, 'which the last Studio reads');
});

test('names given to versions; what is not a version\'s id is left out', async (t) => {
  const dir = folder(t);
  await writeNames(dir, new Map([[id('a'), '客户确认版'], [id('b'), '']]));
  assert.deepEqual(await readNames(dir), new Map([[id('a'), '客户确认版'], [id('b'), '']]));
  writeFileSync(join(dir, 'version-names.json'), JSON.stringify({ names: { nope: 'x', [id('c')]: 7, [id('d')]: 'D' } }));
  assert.deepEqual(await readNames(dir), new Map([[id('d'), 'D']]));
});

test('footage a version shares with the project takes no room of its own, while the project has it as it was', async (t) => {
  const root = folder(t);
  const store = join(root, '.openfilm', 'history', 'media');
  mkdirSync(store, { recursive: true });
  mkdirSync(join(root, '.openfilm', 'cache'));
  assert.deepEqual(await clonedMedia(root), new Set());
  const files = {}, noted = {};
  for (const [c, how] of [['a', 'clone'], ['b', 'copy'], ['c', 'clone'], ['d', undefined]]) {
    const sha = c.repeat(64), rel = `${c}.mp4`;
    writeFileSync(join(root, rel), c);
    writeFileSync(join(store, sha), c);
    const st = statSync(join(root, rel), { bigint: true });
    files[rel] = [`${st.size}:${st.mtimeNs}:${st.ino}`, sha, ''];
    if (how) noted[sha] = [how, 'x'];
  }
  /* the project's changed since */
  writeFileSync(join(root, 'c.mp4'), 'another take');
  writeFileSync(join(root, '.openfilm', 'cache', 'history-files.json'), JSON.stringify({ v: 1, algo: 'sha1', files }));
  writeFileSync(join(root, '.openfilm', 'history', 'media.json'), JSON.stringify({ v: 1, files: noted }));
  const cloned = await clonedMedia(root);
  assert.deepEqual([...'abc'].map((c) => cloned.has(c.repeat(64))), [true, false, false]);
  if (process.platform !== 'darwin') assert.equal(cloned.has('d'.repeat(64)), false, 'one from before this was noted: only macOS surely cloned it');
});
