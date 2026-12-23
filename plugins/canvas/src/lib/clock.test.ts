import { test } from 'node:test';
import assert from 'node:assert/strict';
import { tenthsClock } from './clock.ts';

test('a trim clock carries rounded tenths into the minute', () => {
  assert.equal(tenthsClock(0), '0:00.0');
  assert.equal(tenthsClock(2.34), '0:02.3');
  assert.equal(tenthsClock(59.94), '0:59.9');
  assert.equal(tenthsClock(59.96), '1:00.0');
  assert.equal(tenthsClock(62.3), '1:02.3');
  assert.equal(tenthsClock(119.97), '2:00.0');
});
