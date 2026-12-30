import { test } from 'node:test';
import assert from 'node:assert/strict';
import { formatDiskSize, formatSize } from './byte-sizes.ts';

test('disk sizes move to GB, and to whole GB, when they round up to it', () => {
  assert.equal(formatDiskSize(0), '1 MB');
  assert.equal(formatDiskSize(999_400_000), '999 MB');
  assert.equal(formatDiskSize(999_600_000), '1.0 GB');
  assert.equal(formatDiskSize(4_250_000_000), '4.3 GB');
  assert.equal(formatDiskSize(99_960_000_000), '100 GB');
  assert.equal(formatDiskSize(250_000_000_000), '250 GB');
});

test('sizes move to the next unit when the whole number shown would reach 1000', () => {
  assert.equal(formatSize(999, 'en'), '999 B');
  assert.equal(formatSize(940_000, 'en'), '940 KB');
  assert.equal(formatSize(999_499, 'en'), '999 KB');
  assert.equal(formatSize(999_999, 'en'), '1 MB');
  assert.equal(formatSize(4_200_000, 'en'), '4.2 MB');
  assert.equal(formatSize(999_999_999, 'en'), '1 GB');
  assert.equal(formatSize(1_500_000_000_000, 'en'), '1,500 GB');
});
