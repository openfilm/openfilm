import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtemp, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { recentExports, rememberExport } from './export-history.mjs';

test('finished exports survive in one Studio profile, scoped to the same registered project; live work is never restored', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'of-export-hist-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const home = join(dir, 'profile');
  const root = join(dir, 'project');
  const make = (i, status = 'done') => ({
    id: i.toString(16).padStart(12, '0'), project: 'a-project', name: 'Project A', label: 'Video', kind: 'video',
    ask: { kind: 'video', codec: 'h264' }, at: 1700000000000 + i, finishedAt: 1700000000010 + i, status,
    outputs: status === 'done' ? [join(dir, i + '.mp4')] : [], mediaStats: [{ detail: 'diagnostics' }], draftPictures: {},
  });
  await Promise.all(['done', 'failed', 'cancelled', 'running', 'waiting'].map((s,i) => rememberExport(root, make(i,s), home)));
  const result = await recentExports('a-project', root, home);
  assert.deepEqual(result.map((r) => r.status), ['cancelled','failed','done']);
  assert.deepEqual(result.at(-1).outputs, [join(dir,'0.mp4')]);
  assert.equal('mediaStats' in result[0], false);
  assert.equal('draftPictures' in result[0], false);
  assert.deepEqual(await recentExports('other',root,home), []);
  assert.deepEqual(await recentExports('a-project',join(dir,'copy'),home), []);
  assert.deepEqual(await recentExports('a-project',root,join(dir,'other-profile')), []);

  const [sub] = await readdir(join(home,'export-history'));
  const records = join(home,'export-history',sub);
  const [first,second] = await readdir(records);
  const stale = JSON.parse(await readFile(join(records,second),'utf8'));
  // Windows stat mirrors the read/write attribute across all three classes, independently of the ACL.
  assert.equal((await stat(join(records, first))).mode & 0o777, process.platform === 'win32' ? 0o666 : 0o600);
  await Promise.all([writeFile(join(records,first),'{'),writeFile(join(records,second),JSON.stringify({...stale,outputs:['relative.mov']}))]);
  assert.equal((await recentExports('a-project',root,home)).length,1);
  for (let i=10; i<112; i++) await rememberExport(root,make(i),home);
  const latest = await recentExports('a-project',root,home);
  assert.equal(latest.length,100);
  assert.equal(latest[0].id,make(111).id);
  assert.equal(latest.at(-1).id,make(12).id);
  assert.equal((await readdir(records)).length,100);
});
