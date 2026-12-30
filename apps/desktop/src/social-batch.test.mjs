import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { EventEmitter } from 'node:events';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import test from 'node:test';
import { createSocialBatches } from './social-batch.mjs';

const tab = () => Object.assign(new EventEmitter(), { isDestroyed: () => false });
// A local 16 x 16 JPEG, as in social-media.test.mjs.
const cover = 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAgAAAQABAAD//gAQTGF2YzYyLjI4LjEwMgD/2wBDAAgGBgcGBwgICAgICAkJCQoKCgkJCQkKCgoKCgoMDAwKCgoKCgoKDAwMDA0ODQ0NDA0ODg8PDxISEREVFRUZGR//xABMAAEBAAAAAAAAAAAAAAAAAAAABwEBAQAAAAAAAAAAAAAAAAAABQcQAQAAAAAAAAAAAAAAAAAAAAARAQAAAAAAAAAAAAAAAAAAAAD/wAARCAAQABADASIAAhEAAxEA/9oADAMBAAIRAxEAPwCOAL+Kf//Z';

function setup(t) {
  const owner = 'local';
  const sender = tab();
  const draftId = randomUUID();
  const video = { path: join(tmpdir(), 'original.mp4'), bytes: 105, modified: 3 };
  const second = { path: join(tmpdir(), 'short.mp4'), bytes: 210, modified: 7, stamp: 'vertical' };
  const files = new Map([[video.path, { ...video, stamp: 'landscape' }], [second.path, { ...second }]]);
  const account = { platform: 'instagram', id: randomUUID(), label: 'Travel' };
  const accounts = [{ ...account }];
  const draft = { id: draftId, revision: 2, source: video,
    common: { title: 'Main', body: 'Waves', tags: '#sea', time: '', cover: '' },
    targets: [{ account: { platform: 'bilibili', id: 'bilibili', label: '' }, status: 'draft', selected: true, overrides: {} },
      { account, video: second, placement: 'feed', status: 'draft', selected: true, overrides: { title: 'Sunset', cover } },
      { account: { platform: 'youtube', id: 'youtube', label: '' }, status: 'draft', selected: true, overrides: {} }],
  };
  const read = async (who, key) => {
    assert.equal(who, owner);
    if (key === 'accounts') return { accounts: structuredClone(accounts) };
    assert.equal(key, draftId);
    return structuredClone(draft);
  };
  const targets = draft.targets.map(({ account }) => ({ accountId: account.id, platform: account.platform }));
  const args = { op: 'approveBatch', owner, draftId, revision: draft.revision, targets };
  const state = { now: Date.parse('2026-10-01T01:00:00Z'), draft, targets, args, accounts, files, sender };
  const batches = createSocialBatches({ store: { read }, media: { allowed: async path => files.get(path) },
    nativeImage: { createFromBuffer: () => ({ isEmpty: () => false, getSize: () => ({ width: 16, height: 16 }) }) },
    platforms: new Set(['bilibili', 'instagram', 'youtube', 'douyin']), now: () => state.now });
  t.after(() => batches.stop());
  const approve = (confirm = () => true) => batches.approve(sender, args, confirm);
  const request = (batchId, index = 0) => ({ batchId, ...targets[index], owner, draftId,
    requestId: randomUUID(), op: 'prepare', revision: draft.revision });
  const claim = (req, source = sender) => batches.claim(source, req, structuredClone(draft));
  return Object.assign(state, { batches, approve, request, claim });
}

test('a single native confirmation shows only the saved effective media, copy and destinations', async t => {
  const f = setup(t);
  const rows = [];
  const id = await f.approve((items, signal) => {
    assert.ok(Object.isFrozen(items) && items.every(Object.isFrozen));
    assert.ok(!signal.aborted);
    rows.push(...items);
    return true;
  });
  assert.ok(id);
  assert.equal(rows.length, 3);
  assert.equal(rows[0].destination, 'member.bilibili.com');
  assert.deepEqual(rows.map(r => [r.label, r.file, r.bytes, r.placement, r.title, r.cover]), [
    ['', 'original.mp4', 105, '', 'Main', false], ['Travel', 'short.mp4', 210, 'feed', 'Sunset', true],
    ['', 'original.mp4', 105, '', 'Main', false],
  ]);
  assert.equal(rows[1].body, 'Waves');
  assert.equal(rows[1].tags, '#sea');
  assert.doesNotMatch(JSON.stringify(rows), /data:image|vertical|landscape/);
  assert.equal(await f.approve(), null);
  assert.equal(f.draft.revision, 2);
  const req = f.request(id);
  const first = await f.claim(req);
  assert.ok(await first.valid());
  Object.assign(f.draft.targets[0], { status: 'checking', handoff: { id: req.requestId, status: 'checking' },
    overrides: { ...f.draft.common } });
  ++f.draft.revision;
  assert.ok(await first.valid(f.draft));
  f.draft.targets[0].handoff.status = 'prepared';
  ++f.draft.revision;
  assert.ok(!await first.valid());
  first.finish();
  assert.ok(!await first.valid());
  const next = await f.claim(f.request(id, 1));
  assert.ok(await next.valid());
  next.finish(); // A login challenge skipped the target before any mutation.
  const last = await f.claim(f.request(id, 2));
  assert.ok(await last.valid());
  last.finish();
  assert.deepEqual(f.sender.eventNames(), []);
});

test('stale, ambiguous, unapproved and ineligible targets cannot reach the confirmation dialog', async t => {
  for (const mutate of [
    f => { f.draft.revision++; },
    f => { f.args.targets = []; },
    f => f.targets.push(f.targets[0]),
    f => { f.targets[1].platform = 'unrecognized'; },
    f => { f.targets[1].file = '/not-saved.mp4'; },
    f => { f.targets[1].accountId = 'non-uuid'; },
    f => { f.draft.targets[1].selected = false; },
    f => { f.draft.targets[1].status = 'submitted'; },
    f => { f.draft.targets[1].handoff = { id: randomUUID(), status: 'partial' }; },
    f => { f.draft.targets[1].video = null; },
    f => { f.draft.targets[1].video.stamp = 'replacement'; },
    f => { f.draft.targets[1].overrides.cover = 'file:///image.jpg'; },
    f => { f.draft.targets.push(structuredClone(f.draft.targets[0])); },
    f => { f.draft.common.title = ' '; f.draft.common.body = ''; },
    f => { f.draft.common.time = 'not a date'; },
    f => { f.draft.common.time = '2026-01-01T00:00:00Z'; },
    f => { f.files.delete(f.draft.source.path); },
    f => { f.accounts.length = 0; },
    f => { f.accounts[0].label = 'Someone else'; },
    f => { f.accounts.push(f.accounts[0]); },
  ]) {
    const f = setup(t);
    mutate(f);
    let dialogs = 0;
    assert.equal(await f.approve(() => { dialogs++; return true; }), null, String(mutate));
    assert.equal(dialogs, 0, String(mutate));
    assert.deepEqual(f.sender.eventNames(), []);
  }
});

test('confirmation requires explicit acceptance and an unchanged snapshot even at the same revision', async t => {
  const f = setup(t);
  for (const result of [false, undefined, { accepted: true }, 1]) {
    assert.equal(await f.approve(() => result), null);
  }
  assert.equal(await f.approve(() => { throw Error('no dialog'); }), null);
  assert.equal(await f.approve(() => { f.draft.common.body = 'Changed'; return true; }), null);
  assert.equal(await f.approve(() => { f.files.get(f.draft.source.path).stamp = 'new'; return true; }), null);
  assert.deepEqual(f.sender.eventNames(), []);
});

test('a change of requested slot revokes approval even for identical JPEG data', async t => {
  const f = setup(t);
  f.draft.targets[0].account = { platform: 'douyin', id: 'douyin', label: '' };
  f.targets[0] = { accountId: 'douyin', platform: 'douyin' };
  f.draft.common = { ...f.draft.common, cover, coverRatio: '3:4' };
  const id = await f.approve();
  assert.ok(id);
  f.draft.common.coverRatio = '4:3';
  assert.equal(await f.claim(f.request(id)), null);
});

test('a changed portrait cover invalidates the approval even if the primary picture is unchanged', async t => {
  const f = setup(t);
  f.draft.targets[0].account = { platform: 'douyin', id: 'douyin', label: '' };
  f.targets[0] = { accountId: 'douyin', platform: 'douyin' };
  f.draft.common = { ...f.draft.common, cover, coverRatio: '4:3', covers: { '3:4': 'file:///other.jpg' } };
  assert.equal(await f.approve(), null);
  f.draft.common.covers['3:4'] = cover;
  const id = await f.approve();
  assert.ok(id);
  f.draft.common.covers['3:4'] = '';
  assert.equal(await f.claim(f.request(id)), null);
});

test('a batch cannot be transferred or used to authorize an additional account, read, or duplicate handoff', async t => {
  const f = setup(t);
  f.args.targets = f.targets.slice(0, 2);
  const id = await f.approve();
  const req = f.request(id);
  assert.equal(await f.claim(f.request(id, 2)), null);
  for (const bad of [{ op: 'report' }, { owner: 'other' }, { platform: 'douyin' }, { draftId: randomUUID() },
    { batchId: randomUUID() }, { requestId: 'x' }, { revision: 1 }]) {
    assert.equal(await f.claim({ ...req, ...bad }), null);
  }
  f.batches.revoke(tab(), id);
  assert.equal(await f.claim(req, tab()), null);
  const [grant, duplicate] = await Promise.all([f.claim(req), f.claim({ ...req, requestId: randomUUID() })]);
  assert.ok(await grant.valid());
  assert.equal(duplicate, null);
  grant.finish();
  assert.equal(await f.claim(req), null);
});

test('stored changes after approval invalidate only the affected target and consume the failed attempt', async t => {
  for (const mutate of [
    f => { f.draft.targets[1].placement = 'reels'; },
    f => { f.draft.targets[1].overrides.cover = ''; },
    f => { f.draft.targets[1].overrides.tags = 'new'; },
    f => { f.draft.targets[1].overrides.time = '2027-01-01T00:00:00Z'; },
    f => { f.draft.targets[1].overrides.title = 'changed'; },
    f => { f.draft.targets[1].account.label = 'changed'; },
    f => { f.draft.targets[1].account.platform = 'douyin'; },
    f => { delete f.draft.targets[1].video; },
    f => { f.accounts.length = 0; },
    f => { f.files.get(f.draft.targets[1].video.path).stamp = 'changed'; },
  ]) {
    const f = setup(t);
    const id = await f.approve();
    const request = f.request(id, 1);
    const prior = structuredClone(f.draft);
    mutate(f);
    assert.equal(await f.claim(request), null, String(mutate));
    const valid = await f.claim(f.request(id));
    assert.ok(await valid.valid(), String(mutate));
    valid.finish();
    Object.assign(f.draft, prior);
    assert.equal(await f.claim(request), null);
  }
});

test('recheck during reservation refuses a changed grant, copy, receipt or file even with the old snapshot', async t => {
  const f = setup(t);
  const id = await f.approve();
  const req = f.request(id);
  const grant = await f.claim(req);
  const before = structuredClone(f.draft);
  ++f.draft.revision;
  const target = f.draft.targets[0];
  target.status = 'checking';
  target.handoff = { status: 'checking', id: req.requestId };
  assert.ok(await grant.valid(before));
  target.handoff.id = randomUUID();
  assert.ok(!await grant.valid(before));
  target.handoff.id = req.requestId;
  target.overrides.body = 'changed';
  assert.ok(!await grant.valid(before));
  delete target.overrides.body;
  f.files.get(f.draft.source.path).stamp = 'replacement';
  assert.ok(!await grant.valid(before));
});

test('navigation, shutdown, stop and account changes revoke both pending dialogs and active work', async t => {
  for (const end of [
    f => f.sender.emit('destroyed'), f => f.sender.emit('did-navigate'), f => f.sender.emit('did-navigate-in-page'),
    f => f.sender.emit('render-process-gone'), f => f.batches.stop(), f => f.batches.leave('local'),
    f => f.batches.leave('local', 'instagram', f.targets[1].accountId), f => f.batches.revoke(f.sender),
  ]) {
    const f = setup(t);
    assert.equal(await f.approve((_items, signal) => {
      end(f);
      assert.ok(signal.aborted);
      return true;
    }), null);
    const id = await f.approve();
    const grant = await f.claim(f.request(id));
    f.batches.leave('other');
    assert.ok(await grant.valid());
    end(f);
    assert.ok(grant.signal.aborted);
    assert.ok(!await grant.valid());
    assert.equal(await f.claim(f.request(id, 1)), null);
    assert.deepEqual(f.sender.eventNames(), []);
  }
});

test('only earlier reservations from the same batch can advance the draft revision', async t => {
  for (const [writes, reserved, same, allowed] of [
    [0, false, false, true], [1, false, false, false], [1, true, true, true],
    [2, true, true, true], [3, true, true, false], [1, true, false, false],
  ]) {
    const f = setup(t);
    const id = await f.approve();
    const req = f.request(id);
    const first = await f.claim(req);
    first.finish();
    f.draft.revision += writes;
    if (reserved) {
      Object.assign(f.draft.targets[0], {
        status: 'checking', handoff: { id: same ? req.requestId : randomUUID(), status: 'checking' },
      });
    }
    const next = await f.claim(f.request(id, 1));
    assert.equal(Boolean(next), allowed);
    next?.finish();
  }
});

test('one-hour limit blocks fresh claims without cutting off an already started upload', async t => {
  const f = setup(t);
  const id = await f.approve();
  const grant = await f.claim(f.request(id));
  f.now += 60 * 60 * 1000;
  assert.equal(await f.claim(f.request(id, 1)), null);
  assert.ok(await grant.valid());
  grant.finish();
  assert.deepEqual(f.sender.eventNames(), []);
});
