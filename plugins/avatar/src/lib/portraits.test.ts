import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { portraitUrl } from './portraits.ts';
import { presenters } from './presenters.ts';

test('every preset presenter ships with a distinct JPEG to preview and animate', () => {
  const photos: Buffer[] = [];
  for (const { id } of presenters) {
    const file = readFileSync(new URL(portraitUrl(id)));
    assert.deepEqual([...file.subarray(0, 3)], [0xff, 0xd8, 0xff], id);
    assert.ok(!photos.some((photo) => photo.equals(file)), id);
    photos.push(file);
  }
});
