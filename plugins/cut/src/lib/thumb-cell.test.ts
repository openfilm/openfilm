import { test } from 'node:test';
import assert from 'node:assert/strict';
import { thumbCellStyle } from './thumb-cell.ts';
import { sameClipThumbs } from './thumb-cache.ts';

test('thumbnail arrival on another clip does not invalidate this clip after re-indexing', () => {
  const strip = new Map([[0, 'a'], [200, 'b']]);
  assert.ok(sameClipThumbs(undefined, undefined));
  assert.ok(sameClipThumbs(strip, new Map([[200, 'b'], [0, 'a']])));
  assert.equal(sameClipThumbs(strip, undefined), false);
  assert.equal(sameClipThumbs(strip, new Map([[0, 'a']])), false);
  assert.equal(sameClipThumbs(strip, new Map([[0, 'a'], [250, 'b']])), false);
  assert.equal(sameClipThumbs(strip, new Map([[0, 'a'], [200, 'new']])), false);
});

test('a thumbnail cell keeps its own width in a clip narrower than it, so the row has no gaps', () => {
  const style = thumbCellStyle(-50.9, 80, 38);
  assert.equal(style.width, 80);
  assert.equal(style.maxWidth, 'none', 'the page\'s img max-width would squeeze it to the clip');
  assert.equal(style.left, -50.9);
  assert.equal(style.height, 38);
});
