import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { socialStore, registerSocialStoreIpc } from './social-store.mjs';

test('creator studio keeps versions per account across restarts and refuses stale writes and deletes', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'openfilm-studio-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const store = socialStore(dir);
  const key = randomUUID();
  const owner = 'local';
  const row = { owner, key, previous: 0, json: JSON.stringify({ revision: 1, id: key }) };
  assert.deepEqual(await Promise.all([store.save(row), store.save(row)]), [true, false]);
  assert.deepEqual(await socialStore(dir).load(owner), { [key]: row.json });
  assert.deepEqual(await store.load('user:local'), {});
  await assert.rejects(store.save({ ...row, key: '../settings' }));
  await assert.rejects(store.save({ ...row, previous: 1 }));
  assert.equal(await store.save({ ...row, json: null }), false);
  assert.equal(await store.save({ ...row, previous: 1, json: null }), true);
  assert.equal(await store.save({ ...row, previous: 1 }), false);
  assert.deepEqual(await store.load(owner), {});
});

test('creator records are unavailable outside trusted top frames', () => {
  const calls = [];
  registerSocialStoreIpc({ ipcMain: { handle: (_, fn) => calls.push(fn) }, fromPage: () => false });
  assert.equal(calls.length, 2);
  for (const call of calls) assert.throws(() => call({}, 'local'), /Studio/);
});

test('concurrent imports of one file leave a single draft. A second export is independent', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'openfilm-studio-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const store = socialStore(dir);
  const add = (store, modified) => {
    const key = randomUUID();
    return store.save({ owner: 'local', key, previous: 0, json: JSON.stringify({
      id: key, revision: 1, source: { path: 'ride.mp4', bytes: 320, modified },
    }) });
  };
  assert.deepEqual(await Promise.all([add(store, 1), add(store, 1)]), [true, false]);
  assert.equal(await add(socialStore(dir), 1), false);
  assert.equal(await add(store, 2), true);
  assert.equal(Object.keys(await store.load('local')).length, 2);
});

test('saved cover sets deduplicate frozen JPEGs, restore on both readers and reject invalid references', async t => {
  const { packSocialDraft, unpackSocialDraft } = await import('openfilm/kernel/social-profiles');
  const dir = await mkdtemp(join(tmpdir(), 'openfilm-social-covers-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const store = socialStore(dir);
  const owner = 'local', key = randomUUID();
  const jpeg = 'data:image/jpeg;base64,';
  const common = { title: '0', cover: jpeg + 'AA==', coverRatio: '4:3', covers: { '3:4': jpeg + 'AQ==' } };
  const draft = { id: key, revision: 1, common, targets: Array.from({ length: 13 }, () => ({
    overrides: common, beforeCheck: { cover: jpeg + 'AQ==' },
  })) };
  const packed = packSocialDraft(draft);
  assert.equal(packed.coverPool.length, 2);
  assert.equal((JSON.stringify(packed).match(/data:image/g) ?? []).length, 2);
  assert.equal(await store.save({ key, owner, previous: 0, json: JSON.stringify(packed) }), true);
  assert.deepEqual(await socialStore(dir).read(owner, key), draft);
  assert.deepEqual(unpackSocialDraft(JSON.parse((await store.load(owner))[key])), draft);
  packed.targets[0].overrides.covers['3:4'] = 23;
  packed.revision++;
  await assert.rejects(store.save({ key, owner, previous: 1, json: JSON.stringify(packed) }), /reference/);
  assert.deepEqual(await store.read(owner, key), draft);
});
