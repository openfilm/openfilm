import { test } from 'node:test';
import assert from 'node:assert/strict';
import { communityOpen, eventOpen, eventStatus, phaseAt, publishedIds } from './schedule.ts';

test('Beijing midnight governs each change including the last day of review and payout', () => {
  for (const [utc, left, right] of [
    ['2026-12-29', 'before', 'early'], ['2026-12-31', 'early', 'open'],
    ['2027-01-10', 'open', 'review'], ['2027-01-17', 'review', 'payout'], ['2027-01-24', 'payout', 'ended'],
  ]) {
    const midnight = Date.parse(utc + 'T16:00:00Z');
    assert.equal(phaseAt(midnight - 1), left);
    assert.equal(phaseAt(midnight), right);
  }
});

test('the activity filter follows the participation window, not the results period', () => {
  for (const id of ['film', 'whale', 'contribute', 'invite', 'share', 'promo', 'joint', 'red']) {
    assert.match(eventStatus('early', id), /1 月 1 日 00:00/);
    assert.equal(eventOpen('early', id), false);
    assert.equal(eventOpen('open', id), true);
  }
  for (const id of ['sale', 'thanks', 'free', 'ideas', 'debut']) {
    assert.equal(eventOpen('before', id), false);
    assert.equal(eventStatus('early', id), '进行中');
    assert.equal(eventOpen('open', id), true);
    assert.equal(eventOpen('review', id), false);
  }
  assert.equal(eventOpen('open', 'beta'), false);
  assert.equal(eventStatus('early', 'beta'), '1 月 1 日起分批发放');
  assert.equal(eventStatus('open', 'beta'), '1 月 1 日起分批发放');
});

test('only judged activities and selections are announced', () => {
  assert.deepEqual(publishedIds, ['film', 'whale', 'contribute', 'invite', 'promo', 'joint']);
  for (const id of publishedIds) {
    assert.equal(eventStatus('review', id), '评审中');
    assert.match(eventStatus('payout', id), /公示/);
    assert.equal(eventStatus('ended', id), '结果公示');
  }
  assert.equal(eventStatus('review', 'share'), '已结束');
  assert.equal(eventStatus('payout', 'sale'), '已结束');
});

test('previewing later dates hides expired live events without overriding backend state', () => {
  const item = { running: true, from: '2026-12-24', closes: '2027-01-01T00:00:00Z', until: null };
  assert.equal(communityOpen(item, null), true);
  assert.equal(communityOpen(item, 'early'), true);
  assert.equal(communityOpen(item, 'open'), true);
  assert.equal(communityOpen(item, 'review'), false);
  assert.equal(communityOpen(item, 'payout'), false);
  assert.equal(communityOpen({ ...item, running: false }, 'open'), false);
  const dated = { running: true, from: '2026-12-30', closes: null, until: '2027-01-11' };
  assert.equal(communityOpen(dated, 'before'), false);
  assert.equal(communityOpen(dated, 'review'), true);
  assert.equal(communityOpen(dated, 'payout'), false);
  assert.equal(communityOpen({ ...dated, until: null }, 'ended'), true);
});

test('English participation and results match the same Beijing schedule', () => {
  assert.equal(eventStatus('before', 'sale', true), 'Opens Dec 30 (UTC+8)');
  for (const id of ['promo', 'share', 'joint', 'red']) assert.equal(eventStatus('early', id, true), 'Opens Jan 1 (UTC+8)');
  assert.equal(eventStatus('early', 'film', true), 'Opens Jan 1 (UTC+8)');
  assert.equal(eventStatus('open', 'red', true), 'Live');
  assert.equal(eventStatus('early', 'beta', true), 'Issued in batches from Jan 1 (UTC+8)');
  assert.equal(eventStatus('open', 'beta', true), 'Issued in batches from Jan 1 (UTC+8)');
  assert.equal(eventStatus('review', 'invite', true), 'In review');
  assert.equal(eventStatus('review', 'sale', true), 'Ended');
  assert.equal(eventStatus('payout', 'contribute', true), 'Results & rewards');
  assert.equal(eventStatus('ended', 'joint', true), 'Results');
});
