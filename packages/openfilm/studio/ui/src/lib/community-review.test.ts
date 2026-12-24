import { test } from 'node:test';
import assert from 'node:assert/strict';
import { reviewNote } from './community-review.ts';

const t = (key: string) => key === 'works.checkSource' ? '未通过校验「{file}」' : '未提供原因';

test('verification notes name the relevant file and keep the exact original for troubleshooting', () => {
  for (const [path, file] of [['../../题字.html', '题字.html'], ['assets\\part 1\\$&.mp4', '$&.mp4']]) {
    const original = `Project verification failed at ${path}. Check the source files and publish again.`;
    assert.deepEqual(reviewNote(original, t), { summary: `未通过校验「${file}」`, original });
  }
});

test('reviewer notes, additional instructions and empty diagnostics are never hidden', () => {
  for (const summary of ['Please change the title.', 'Project verification failed at ./a.html. Check the source files and publish again. See the license.', 'Project verification failed at ../. Check the source files and publish again.']) {
    assert.deepEqual(reviewNote(summary, t), { summary, original: null });
  }
  assert.deepEqual(reviewNote(null, t), { summary: '未提供原因', original: null });
});
