import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spaceLocation, spaceScope } from './file-space-scope.ts';

const spaces = [
  { id: 'default', name: '', dir: '', location: '/media/Saved' },
  { id: 'a', name: 'A', dir: 'Space-a', location: '/media/Saved/Space-a' },
  { id: 'b', name: 'B', dir: 'Space-b', location: '/media/Saved/Space-b' },
];
const home = spaceScope({ active: 'default', spaces });
const a = spaceScope({ active: 'a', spaces });

test('only registered top-level directories are excluded from the original files', () => {
  for (const path of ['old.mov', 'old/Space-a/1.jpg', 'Space-a2/2.jpg', 'Space-archive/3.jpg']) {
    assert.ok(home.contains(path));
    assert.ok(!a.contains(path));
  }
  for (const path of ['Space-a', 'Space-a/images', 'Space-b/4.jpg', 'space-a/4.jpg']) assert.ok(!home.contains(path));
  assert.ok(a.includes('saved/Space-a/images/1.jpg'));
  assert.ok(!a.includes('saved/Space-b/images/1.jpg'));
  assert.ok(!a.includes('other/Space-a/images/1.jpg'));
  assert.ok(!home.includes('other/old.mov'));
});

test('space locations show their parent directory and keep stable paths under a rename', () => {
  assert.equal(spaceLocation(home.active), '/media/Saved');
  assert.equal(spaceLocation(a.active), '/media/Saved');
  assert.equal(spaceLocation({ ...a.active, location: 'D:\\Saved\\Space-a' }), 'D:\\Saved');
  const renamed = spaceScope({ active: 'a', spaces: [home.active, { ...a.active, name: 'River' }] });
  assert.equal(renamed.root, a.root);
  assert.ok(renamed.includes('saved/Space-a/images/1.jpg'));
});
