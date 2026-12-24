import { test } from 'node:test';
import assert from 'node:assert/strict';
import { newYearOf, seasonOf } from './season.ts';

test('the New Year home runs from December 1 through January 6 by local time', () => {
  assert.equal(seasonOf(new Date(2026, 10, 30, 23, 59, 59)), null);
  assert.equal(seasonOf(new Date(2026, 11, 1)), 'new-year');
  assert.equal(seasonOf(new Date(2026, 11, 25)), 'new-year');
  assert.equal(seasonOf(new Date(2027, 0, 6, 23, 59, 59)), 'new-year');
  assert.equal(seasonOf(new Date(2027, 0, 7)), null);
  assert.equal(seasonOf(new Date(2027, 6, 1)), null);
});

test('each season welcomes the same year throughout December and early January', () => {
  for (const year of [2027, 2028, 2029]) {
    for (const day of [new Date(year - 1, 11, 1), new Date(year - 1, 11, 31), new Date(year, 0, 1), new Date(year, 0, 6)]) {
      assert.equal(seasonOf(day), 'new-year');
      assert.equal(newYearOf(day), year);
    }
  }
});
