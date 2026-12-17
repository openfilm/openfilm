import { test } from 'node:test';
import assert from 'node:assert/strict';
import { failedPageAt, failedPagesOf, pageFailureWhy } from './page-failures.ts';

const words: Record<string, string> = { 'plugin.cut.project.pageFilesMissing': '{files} not found in the project' };
const t = (key: string) => words[key] ?? key;

test('a page that failed says the files it missed, else what it said', () => {
  assert.equal(pageFailureWhy({ error: 'film.ready failed: EncodingError: The source image cannot be decoded.; failed to load: 404 assets/art/hero.png', missing: ['assets/art/hero.png'] }, t),
    'assets/art/hero.png not found in the project');
  assert.equal(pageFailureWhy({ error: 'film.ready failed: no data.json', missing: [] }, t), 'no data.json');
});

test('the film\'s clips of a page that failed are named by their src, once each', () => {
  const failures = new Map([['scene2.html', { error: 'x', missing: ['assets/art/scene2.png'] }]]);
  const blocks = [{ src: 'scene1.html' }, { src: 'scene2.html' }, { src: 'scene2.html' }, {}];
  assert.deepEqual([...failedPagesOf(blocks, failures, t)], [['scene2.html', 'assets/art/scene2.png not found in the project']]);
  assert.equal(failedPagesOf(blocks, new Map(), t).size, 0);
});

test('the failed page under the playhead, on a track that is seen and a clip that is on', () => {
  const failed = new Map([['scenes/two.html', 'assets/two.png not found in the project']]);
  const clip = { src: 'scenes/two.html', startMs: 3000, endMs: 6000 };
  assert.deepEqual(failedPageAt([{ blocks: [{ src: 'one.html', startMs: 0, endMs: 3000 }, clip] }], failed, 4000),
    { file: 'two.html', why: 'assets/two.png not found in the project' });
  assert.equal(failedPageAt([{ blocks: [clip] }], failed, 6000), null, 'past its end');
  assert.equal(failedPageAt([{ hidden: true, blocks: [clip] }], failed, 4000), null, 'its track hidden');
  assert.equal(failedPageAt([{ blocks: [{ ...clip, off: true }] }], failed, 4000), null, 'the clip turned off');
});
