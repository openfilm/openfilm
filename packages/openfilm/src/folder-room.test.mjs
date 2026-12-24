import { test } from 'node:test';
import assert from 'node:assert/strict';
import { linkSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { walkRoom } from './folder-room.mjs';

const folder = (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'of-folder-room-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  mkdirSync(join(dir, 'nested', 'deep'), { recursive: true });
  writeFileSync(join(dir, 'nested', 'deep', 'part'), Buffer.alloc(500));
  writeFileSync(join(dir, 'top'), Buffer.alloc(30));
  return dir;
};
const sum = async (dir, options) => { let bytes = 0; await walkRoom(dir, (_, n) => { bytes += n; }, options); return bytes; };

test('each file with the folders it is in; a folder not there holds nothing; an entry of the folder itself can be left out', async (t) => {
  const dir = folder(t);
  const met = [];
  await walkRoom(dir, (below, bytes) => met.push([below.join('/'), bytes]), { below: ['x'] });
  assert.deepEqual(met.sort(), [['x', 30], ['x/nested/deep', 500]]);
  assert.equal(await sum(join(dir, 'gone')), 0);
  assert.equal(await sum(dir, { skip: 'nested' }), 30);
  assert.equal(await sum(dir, { skip: 'deep' }), 530, 'left out at the top alone');
});

test('a file of several names is counted once, between walks that share what they met too; a link elsewhere is not followed', async (t) => {
  const dir = folder(t);
  mkdirSync(join(dir, 'links'));
  for (const name of ['a', 'b', 'c']) linkSync(join(dir, 'nested', 'deep', 'part'), join(dir, 'links', name));
  assert.equal(await sum(dir), 530);
  assert.equal(await sum(join(dir, 'links')), 500);
  const seen = new Set();
  assert.equal(await sum(dir, { seen, skip: 'links' }), 530);
  assert.equal(await sum(join(dir, 'links'), { seen }), 0);
  if (process.platform === 'win32') return;
  symlinkSync(join(dir, 'nested'), join(dir, 'elsewhere'));
  assert.ok(await sum(dir) < 1000);
});

test('Studio still runs while the disk is read', async (t) => {
  const dir = folder(t);
  let turns = 0, walking = true;
  const turn = () => { if (walking) { turns++; setImmediate(turn); } };
  setImmediate(turn);
  await sum(dir);
  walking = false;
  assert.ok(turns > 0);
});
