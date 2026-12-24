import assert from 'node:assert/strict';
import { test } from 'node:test';
import { asHeld } from './home-library.ts';
import type { WorkspaceResource } from './workspace-resources.ts';

const file: WorkspaceResource = { path: 'saved/Trip/Coast.png', name: 'Coast.png', kind: 'image', dir: 'Trip', size: 100, mtimeMs: 0 };
const sources = { file: () => '/original', still: () => '/preview' };

test('draft picks retain local paths and reuse their original media previews', () => {
  const path = '/library/Trip/Coast.png';
  assert.deepEqual(asHeld(file, '/library/', sources, true), {
    key: path, path, file: null, name: file.name, kind: 'image', url: '/preview',
  });
  const movie = { ...file, kind: 'video' as const, path: 'assets/train.mov', name: 'train.mov' };
  const fromProject = asHeld(movie, 'D:\\Films', sources, false);
  assert.equal(fromProject?.path, 'D:\\Films\\assets\\train.mov');
  assert.equal(fromProject?.url, '/original');
  assert.equal(asHeld({ ...file, link: { to: '/disk/photo.png' } }, '/library', sources, true)?.path, '/disk/photo.png');
});

test('a draft omits missing files, invalid paths, pages and clip bundles', () => {
  for (const change of [
    { link: { to: '/disk/photo.png', missing: true } }, { path: 'saved/../outside.png' },
    { path: 'assets/photo.png' }, { kind: 'mg' }, { bundle: { kind: 'clip' } },
  ] as const) assert.equal(asHeld({ ...file, ...change }, '/library', sources, true), null);
  assert.equal(asHeld(file, '', sources, true), null);
});
