import { test } from 'node:test';
import assert from 'node:assert/strict';
import { contestIds, poolFor, poolCredits, tiersFor, totalPool } from './prizes.ts';

test('both film competitions have their own 22 fixed awards', () => {
  for (const id of ['film', 'whale']) {
    assert.deepEqual(tiersFor(id).map(({ count, points }) => [count, points]),
      [[1, 200_000], [2, 50_000], [4, 5_000], [15, 2_000]]);
    assert.deepEqual(poolFor(id), { usd: 1200, cny: 8450, points: 350_000, count: 22 });
  }
});

test('community contributions have 17 independently judged awards', () => {
  assert.deepEqual(tiersFor('contribute').map(({ count, points }) => [count, points]),
    [[1, 100_000], [2, 20_000], [4, 5_000], [10, 2_000]]);
  assert.deepEqual(poolFor('contribute'), { usd: 1100, cny: 7650, points: 180_000, count: 17 });
});

test('referrers have more gift card recipients and fewer fixed credits', () => {
  assert.deepEqual(tiersFor('invite').map(({ count, points }) => [count, points]),
    [[1, 60_000], [2, 10_000], [6, 2_500], [25, 1_000]]);
  assert.deepEqual(poolFor('invite'), { usd: 1500, cny: 10_550, points: 120_000, count: 34 });
});

test('alternate card currencies are counted separately for the same 95 awards', () => {
  assert.deepEqual(contestIds, ['film', 'whale', 'contribute', 'invite']);
  for (const id of contestIds) {
    assert.deepEqual(tiersFor(id).map(({ usd, cny }) => [usd, cny]),
      [[500, 3500], [100, id === 'contribute' ? 725 : 750], [50, 300], [20, 150]]);
  }
  assert.deepEqual(totalPool, { usd: 5000, cny: 35_100, points: 1_000_000, count: 95 });
});

test('other festival events do not count toward the fixed prize pool', () => {
  assert.deepEqual(tiersFor('promo'), []);
  assert.deepEqual(poolFor('red'), { usd: 0, cny: 0, points: 0, count: 0 });
});

test('each fixed tier has more seats and a smaller individual award than the preceding one', () => {
  assert.equal(poolCredits(totalPool.points), '百万积分');
  for (const id of contestIds) {
    const rows = tiersFor(id);
    for (const [index, row] of rows.slice(1).entries()) {
      const prev = rows[index];
      assert.ok(prev.count < row.count && prev.usd > row.usd && prev.cny > row.cny && prev.points > row.points, id);
    }
  }
});

test('English prize descriptions use full counts and a readable million', () => {
  assert.equal(poolCredits(totalPool.points, true), '1 million credits');
  assert.equal(poolCredits(poolFor('film').points, true), '350,000 credits');
  assert.equal(poolCredits(poolFor('invite').points, true), '120,000 credits');
});
