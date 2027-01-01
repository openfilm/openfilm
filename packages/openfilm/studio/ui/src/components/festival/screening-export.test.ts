import assert from 'node:assert/strict';
import { test } from 'node:test';
import { screeningFormat } from './screening-export.ts';

test('a screening accepts only a private movie reference within the size limit', () => {
  const valid = 'private:mp4:4294967296:' + 'a'.repeat(64);
  assert.deepEqual(screeningFormat(valid), { type:'video/mp4', size:4_294_967_296 });
  assert.equal(screeningFormat(valid.replace('mp4', 'webm')).size, 4_294_967_296);
  assert.equal(screeningFormat(valid.replace('4294967296', '100000000')).size, 100_000_000);
  for (const ref of ['https://outside.invalid/file.mp4', valid.replace('4294967296','4294967297'), '']) {
    assert.throws(() => screeningFormat(ref), { code:'invalid_video' });
  }
});
