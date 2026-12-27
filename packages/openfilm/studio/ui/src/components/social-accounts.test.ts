import { test } from 'node:test';
import assert from 'node:assert/strict';
import { addAccount, directory, editNote, localAvatar, noteFor } from './library/social/accounts.ts';
import { changeStatus, createDraft, platforms, withAccounts, withDefaultAccounts } from './library/social/model.ts';
import { queuedTargets, selectTargets } from './library/social/flow.ts';
import { replacePlatformReport, type Observation } from './library/social/metrics.ts';

const defaults = withDefaultAccounts([]);
const source = { name: 'Walk.mp4', path: '/movie/walk.mp4', modified: 1, duration: 1, bytes: 100 };
const avatar = 'data:image/png;base64,QUJD';

test('zero accounts keeps the existing platform routes available for writing before login', () => {
  assert.deepEqual(directory(defaults), []);
  assert.equal(createDraft(source, defaults).targets.length, platforms.length);
  for (const p of platforms) {
    const first = addAccount(defaults, p, crypto.randomUUID(), '账号');
    const second = addAccount(first.accounts, p, crypto.randomUUID(), '账号');
    assert.deepEqual(directory(second.accounts).map(a => a.label), ['账号 1', '账号 2']);
    assert.deepEqual(withDefaultAccounts(second.accounts), second.accounts);
    assert.notEqual(first.account.id, second.account.id);
    assert.notEqual(first.account.id, p);
  }
});

test('same visible name never merges sessions. Updating the chosen partition keeps its ID and note', () => {
  const first = addAccount(defaults, 'bilibili', 'a', '账号', { name: 'Studio', avatar });
  const second = addAccount(first.accounts, 'bilibili', 'b', '账号', { name: 'Studio' });
  assert.equal(second.updated, false);
  assert.equal(second.account.label, 'Studio · 2');
  const renamed = editNote(second.accounts, first.account, '  桌面版  ', '账号');
  const updated = addAccount(renamed, 'bilibili', 'a', '账号', { name: 'Studio One', avatar });
  assert.equal(directory(updated.accounts).length, 2);
  assert.equal(updated.account.profile?.name, 'Studio One');
  assert.equal(updated.account.label, '桌面版');
  const cleared = editNote(updated.accounts, updated.account, '', '账号');
  assert.equal(directory(cleared)[0].label, 'Studio One');
  assert.equal(directory(cleared)[0].profile?.avatar, avatar);
});

test('partial page updates keep local notes without pairing a new profile with a stale photo or name', () => {
  const first = addAccount(defaults, 'xiaohongshu', 'a', '账号', { name: 'Studio', avatar });
  const renamed = editNote(first.accounts, first.account, '工作室', '账号');
  const next = addAccount(renamed, 'xiaohongshu', 'a', '账号', { name: 'New' });
  assert.equal(next.account.profile?.name, 'New');
  assert.equal(next.account.profile?.avatar, undefined);
  assert.equal(next.account.label, '工作室');
  const photoOnly = addAccount(next.accounts, 'xiaohongshu', 'a', '账号', { avatar });
  assert.equal(photoOnly.account.profile?.name, undefined);
  assert.equal(photoOnly.account.profile?.avatar, avatar);
  assert.equal(photoOnly.account.profile?.number, 1);
});

test('only a provider identifier matches a repeat authorization, scoped to that platform', () => {
  const first = addAccount(defaults, 'youtube', 'a', 'Account', {}, { subject: '1', name: 'One', avatar });
  const second = addAccount(first.accounts, 'youtube', 'b', 'Account', {}, { subject: '2', name: 'One', handle: '@other' });
  const third = addAccount(second.accounts, 'x', 'c', 'Account', {}, { subject: '1', name: 'One' });
  assert.equal(second.account.label, 'One · @other');
  const again = addAccount(third.accounts, 'youtube', 'd', 'Account', {}, { subject: '1', name: 'Renamed' });
  assert.equal(again.updated, true);
  assert.equal(directory(again.accounts).length, 3);
  assert.equal(again.account.id, 'a');
  assert.equal(again.account.label, 'Renamed');
  assert.equal(again.account.profile?.avatar, avatar);
});

test('old notes and quick targets survive upgrade. Only draft labels follow a rename', () => {
  const legacy = { platform: 'douyin' as const, id: 'old', label: 'Original' };
  const accounts = withDefaultAccounts([legacy]);
  assert.equal(noteFor(legacy), 'Original');
  const draft = createDraft(source, accounts);
  draft.targets[0].selected = true;
  const next = editNote(accounts, legacy, 'Renamed', 'Account');
  assert.equal(withAccounts(draft, next).targets[0].account.label, 'Renamed');
  const sent = changeStatus(changeStatus(draft, 'old', 'checking'), 'old', 'submitted');
  assert.equal(withAccounts(sent, next).targets[0].account.label, 'Original');
  assert.equal(withAccounts(sent, defaults).targets[0].status, 'submitted');
});

test('removal preserves specific copy without redirecting it to a replacement account', () => {
  const first = addAccount([], 'douyin', 'old', '账号');
  const draft = createDraft(source, first.accounts);
  draft.targets[0].selected = true;
  draft.targets[0].overrides.title = 'Only here';
  const second = addAccount([], 'douyin', 'new', '账号');
  const next = withAccounts(draft, second.accounts);
  assert.deepEqual(next.targets.map(t => t.selected), [false, false]);
  assert.equal(next.targets[0].removed, true);
  assert.equal(next.targets[0].overrides.title, 'Only here');
  assert.deepEqual(next.targets[1].overrides, {});
  assert.deepEqual(queuedTargets(selectTargets(next, 'every'), 'prepare').map(t => t.account.id), ['new']);
  const pending = withAccounts(changeStatus(draft, 'old', 'checking'), second.accounts);
  const reset = withAccounts(changeStatus(pending, 'old', 'draft'), second.accounts);
  assert.equal(reset.targets[0].selected, false);
  assert.deepEqual(queuedTargets(reset, 'prepare'), []);
});

test('never expose provider identifiers, remote photos or local photos in draft and analytics records', () => {
  for (const bad of ['https://example.com/photo', 'data:image/svg+xml;base64,QUJD', avatar + 'x'.repeat(100000)]) {
    assert.equal(localAvatar(bad), undefined);
  }
  const added = addAccount([], 'douyin', 'a', '账号', {}, { subject: 'hidden', avatar, name: 'Studio' });
  const draft = createDraft(source, added.accounts);
  const reports = replacePlatformReport([], added.account, '7420000000000000001', [{} as Observation]);
  assert.deepEqual(draft.targets[0].account, { platform: 'douyin', id: 'a', label: 'Studio' });
  assert.deepEqual(reports[0].account, draft.targets[0].account);
  assert.doesNotMatch(JSON.stringify([draft, reports]), /avatar|profile|hidden|image\/png/);
});
