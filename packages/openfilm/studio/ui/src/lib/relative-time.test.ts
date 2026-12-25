import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import { ago } from './relative-time.ts';

const now = Date.parse('2026-03-10T12:00:00Z');
const before = (seconds: number) => ago(new Date(now - seconds * 1000).toISOString(), 'en');

test.beforeEach(() => mock.timers.enable({ apis: ['Date'], now }));
test.afterEach(() => mock.timers.reset());

test('a time that rounds up to the next unit is said in that unit', () => {
  assert.equal(before(59.6), '1 minute ago');
  assert.equal(before(59 * 60 + 50), '1 hour ago');
  assert.equal(before(23 * 3600 + 40 * 60), 'yesterday');
  assert.equal(before(6 * 86400 + 13 * 3600), 'last week');
  assert.equal(before(350 * 86400), 'last year');
  assert.equal(before(364 * 86400), 'last year');
  assert.equal(ago(new Date(now + (59 * 60 + 50) * 1000).toISOString(), 'en'), 'in 1 hour');
});

test('a time below the next unit keeps its own', () => {
  assert.equal(before(0.2), 'now');
  assert.equal(before(42), '42 seconds ago');
  assert.equal(before(59 * 60 + 20), '59 minutes ago');
  assert.equal(before(23 * 3600 + 20 * 60), '23 hours ago');
  assert.equal(before(3 * 86400), '3 days ago');
  assert.equal(before(340 * 86400), '11 months ago');
});

test('a time that is not one says nothing', () => {
  assert.equal(ago('', 'en'), '');
});
