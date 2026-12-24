import { test } from 'node:test';
import assert from 'node:assert/strict';
import { changeStatus, copyFor, counts, createDraft, platforms, postLink, reviewable, sameFile, validLink, withAccounts } from './library/social/model.ts';

const video = { name: 'Ride.mp4', path: '/movies/Ride.mp4', modified: 1234, duration: 8, bytes: 6000 };
const accounts = platforms.map(platform => ({ platform, id: platform, label: '' }));
function batch() {
  const draft = createDraft(video, accounts);
  draft.targets[0].selected = true;
  draft.targets[1].selected = true;
  draft.targets[0].overrides = { body: 'Short caption' };
  draft.common.cover = 'first frame';
  return draft;
}

test('handoff freezes only one selected task and keeps the original overrides on an explicit reset', () => {
  const d = batch();
  const started = changeStatus(d, 'douyin', 'checking');
  assert.equal(started.targets[0].status, 'checking');
  assert.equal(changeStatus(started, 'douyin', 'checking'), started);
  assert.equal(changeStatus(started, 'bilibili', 'checking'), started);
  assert.equal(changeStatus(started, 'douyin', 'live'), started);
  assert.equal(changeStatus(started, 'douyin', 'scheduled'), started);
  const next = { ...started, common: { ...d.common, title: 'Ride again', cover: 'second frame' } };
  assert.equal(copyFor(next, next.targets[0]).title, 'Ride');
  assert.equal(copyFor(next, next.targets[0]).cover, 'first frame');
  assert.equal(copyFor(next, next.targets[1]).cover, 'second frame');
  const back = changeStatus(next, 'douyin', 'draft');
  assert.deepEqual(back.targets[0].overrides, d.targets[0].overrides);
  assert.equal(copyFor(back, back.targets[0]).title, 'Ride again');
  assert.equal(copyFor(back, back.targets[0]).body, 'Short caption');
});

test('submit, schedule and public are distinct. A new output never inherits destinations or history', () => {
  const d = batch();
  d.common.time = '2099-12-23T12:00';
  const planned = changeStatus(changeStatus(d, 'douyin', 'checking'), 'douyin', 'scheduled');
  assert.equal(planned.targets[0].status, 'scheduled');
  const submitted = changeStatus(planned, 'douyin', 'submitted', 'https://www.douyin.com/video/100');
  assert.equal(submitted.targets[0].status, 'submitted');
  assert.ok(submitted.targets[0].recordedAt);
  assert.equal(changeStatus(submitted, 'douyin', 'checking'), submitted);
  assert.equal(changeStatus(submitted, 'douyin', 'draft'), submitted);
  assert.deepEqual(counts(submitted.targets), { selected: 2, pending: 1, platforms: 2, recorded: 1 });
  const other = createDraft({ ...video, modified: 9876 }, accounts);
  assert.equal(sameFile(video, other.source), false);
  assert.notEqual(other.id, d.id);
  assert.equal(counts(other.targets).selected, 0);
  assert.equal(other.common.time, '');
  assert.equal(reviewable({ ...d.common, time: '2001-07-01T10:00' }), false);
  assert.equal(reviewable({ ...d.common, title: ' ' }), false);
});

test('only a full BV number on Bilibili resolves to a canonical permalink', () => {
  assert.equal(postLink('bilibili', ' BV1ab411c7XY '), 'https://www.bilibili.com/video/BV1ab411c7XY/');
  assert.equal(postLink('douyin', 'BV1ab411c7XY'), 'BV1ab411c7XY');
  for (const invalid of ['BV1ab411c7X', 'BV1ab411c7XY//', 'BV1ab411c7?Y']) {
    assert.equal(validLink('bilibili', postLink('bilibili', invalid)), false);
  }
});

test('platform links reject deceptive hostnames, credentials and another site', () => {
  for (const link of ['javascript:alert(1)', 'https://douyin.com/', 'http://v.douyin.com/1', 'https://foo.douyin.com@evil.com/1',
    'https://test@douyin.com/1', 'https://douyin.com.evil.com/v', 'https://b23.tv/1', 'https://notdouyin.com/1']) {
    assert.equal(validLink('douyin', link), false);
  }
  assert.equal(validLink('douyin', 'https://v.douyin.com/video'), true);
  assert.equal(validLink('bilibili', 'https://b23.tv/123'), true);
});

test('two accounts on one platform are separate tasks, removing a label never erases a selected post', () => {
  const second = { id: 'alias', platform: 'douyin' as const, label: 'Rides' };
  const draft = withAccounts(batch(), [...accounts, second]);
  const task = draft.targets.find(t => t.account.id === second.id)!;
  assert.equal(task.selected, false);
  task.selected = true;
  const done = changeStatus(changeStatus(draft, 'alias', 'checking'), 'alias', 'submitted');
  const kept = withAccounts(done, accounts);
  assert.equal(kept.targets[0].status, 'draft');
  assert.deepEqual(counts(kept.targets), { selected: 3, pending: 2, recorded: 1, platforms: 2 });
});

test('a local kit contains selected drafts and only their own covers, without paths or service data', async () => {
  const { strFromU8, unzipSync } = await import('fflate');
  const { prepareKit } = await import('./library/social/kit.ts');
  const d = batch();
  d.common.cover = 'data:image/jpeg;base64,Y292ZXI=';
  d.targets[0].overrides.cover = '';
  d.targets[0].account = { ...d.targets[0].account, label: '../../other' };
  const files = unzipSync(prepareKit(d, 'zh-CN'));
  assert.deepEqual(Object.keys(files), ['1-douyin/caption.txt', '1-douyin/links.txt', '1-douyin/account.txt',
    '2-xiaohongshu/caption.txt', '2-xiaohongshu/links.txt', '2-xiaohongshu/cover.jpg']);
  assert.equal(strFromU8(files['1-douyin/links.txt']), '抖音\n\n打开原站投稿\nhttps://creator.douyin.com/creator-micro/content/upload' +
    '\n\n查看作品数据\nhttps://creator.douyin.com/creator-micro/content/manage');
  assert.equal(strFromU8(files['1-douyin/caption.txt']), 'Ride\n\nShort caption');
  assert.equal(strFromU8(files['2-xiaohongshu/cover.jpg']), 'cover');
});
