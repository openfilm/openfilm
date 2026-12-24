import { test } from 'node:test';
import assert from 'node:assert/strict';
import { seasonOf } from './season.ts';

test('the home is dressed from the first of December until Epiphany', () => {
  const on = (month: number, day: number) => seasonOf(new Date(2026, month - 1, day));
  assert.equal(on(11, 30), null);
  assert.equal(on(12, 1), 'christmas');
  assert.equal(on(12, 26), 'christmas');
  assert.equal(on(12, 27), 'new-year');
  assert.equal(on(12, 31), 'new-year');
  assert.equal(on(1, 1), 'new-year');
  assert.equal(on(1, 6), 'new-year');
  assert.equal(on(1, 7), null);
  assert.equal(on(7, 1), null);
});
