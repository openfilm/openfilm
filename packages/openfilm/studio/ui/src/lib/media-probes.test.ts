import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mediaProbeTargets, pageFailureOf, withPageFailure } from './media-probes.ts';

test('timeline media outside assets gets probed without duplicating listed media or media fragments', () => {
  const listing = { files: [{ path: 'assets/a.mp4', kind: 'video' as const, mtime: 42, size: 1 }], pages: [], folders: [] };
  assert.deepEqual(mediaProbeTargets(listing, ['assets/a.mp4', 'opening/assets/ai-cut-v1.mp4', 'opening/assets/ai-cut-v1.mp4#t=1,3', 'footage.wav', 'part/reel.html', 'https://example.test/a.mp4'], 7), [
    { path: 'assets/a.mp4', page: false, version: 42 },
    { path: 'opening/assets/ai-cut-v1.mp4', page: false, version: 7 },
    { path: 'footage.wav', page: false, version: 7 },
    { path: 'part/reel.html', page: true, version: 7 },
  ]);
  assert.deepEqual(mediaProbeTargets(null, ['take.mov'], 9), [{ path: 'take.mov', page: false, version: 9 }]);
});

test('a page\'s failed probe is kept with the files it missed, and only a change of it is a new map', () => {
  const failure = pageFailureOf({ error: 'film.ready failed: 404 assets/art/a.png', missing: ['assets/art/a.png', 3, ''] });
  assert.deepEqual(failure, { error: 'film.ready failed: 404 assets/art/a.png', missing: ['assets/art/a.png'] });
  assert.deepEqual(pageFailureOf({ error: 'no data.json' }), { error: 'no data.json', missing: [] });
  assert.equal(pageFailureOf({ missing: ['a.png'] }), null, 'an answer with no error says nothing');
  assert.equal(pageFailureOf(null), null);
  const none = new Map();
  const one = withPageFailure(none, 'scene.html', failure);
  assert.deepEqual([...one], [['scene.html', failure]]);
  assert.equal(withPageFailure(one, 'scene.html', { ...failure!, missing: [...failure!.missing] }), one, 'the same failure again');
  assert.notEqual(withPageFailure(one, 'scene.html', { error: 'other', missing: [] }), one);
  assert.equal(withPageFailure(none, 'scene.html', null), none, 'nothing to clear');
  assert.equal(withPageFailure(one, 'scene.html', null).size, 0);
});
