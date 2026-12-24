// @ts-check
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { checkSaveLibraryInput, saveLibraryProjectPaths } from './save-library.mjs';

const rootHome = { root: '/proj', part: '', folder: '/proj' };
const partHome = { root: '/proj', part: 'timelines/Vertical', folder: '/proj/timelines/Vertical' };

test('input: files and nodes are exclusive, non-empty lists of at most 50 strings', () => {
  assert.throws(() => checkSaveLibraryInput({}), /either files .* or nodes/);
  assert.throws(() => checkSaveLibraryInput({ files: ['a.png'], nodes: ['n1'] }), /not both/);
  assert.throws(() => checkSaveLibraryInput({ files: [] }), /1 to 50/);
  assert.throws(() => checkSaveLibraryInput({ nodes: [''] }), /1 to 50/);
  assert.throws(() => checkSaveLibraryInput({ files: Array(51).fill('a.png') }), /1 to 50/);
  assert.deepEqual(checkSaveLibraryInput({ files: ['a.png'], into: 'saved/道具', board: 'main' }), { files: ['a.png'], into: 'saved/道具', board: 'main' });
  assert.deepEqual(checkSaveLibraryInput({ nodes: ['n1'] }), { nodes: ['n1'] });
});

test('input: into must be a clean saved/... folder path', () => {
  assert.equal(checkSaveLibraryInput({ files: ['a.png'], into: 'saved' }).into, 'saved');
  for (const bad of ['props', '/abs', 'saved/', 'saved/../x', 'saved/a/./b', 'saved/a\\\\b', '']) {
    assert.throws(() => checkSaveLibraryInput({ files: ['a.png'], into: bad }), /into/);
  }
});

test('files: resolved from cwd into main-project paths, deduplicated, never outside the project', () => {
  const paths = saveLibraryProjectPaths({ files: ['a.png', './a.png', '../assets/b.png'] }, { cwd: '/proj/assets', home: rootHome });
  assert.deepEqual(paths, ['assets/a.png', 'assets/b.png']);
  assert.throws(() => saveLibraryProjectPaths({ files: ['../../outside.png'] }, { cwd: '/proj', home: rootHome }), /leaves the project/);
  assert.throws(() => saveLibraryProjectPaths({ files: ['/etc/passwd'] }, { cwd: '/proj', home: rootHome }), /leaves the project/);
});

test('nodes: saves each node\'s current shown path and refuses notes, groups, cuts, unmade nodes and unknown ids', () => {
  const canvas = {
    nodes: [
      { id: 'f', x: 0, y: 0, path: 'assets/pic.png' },
      { id: 'm', x: 0, y: 0, make: 'image', versions: ['assets/v1.png', 'assets/v2.png'], path: 'assets/v2.png' },
      { id: 'note', x: 0, y: 0, text: 'hello' },
      { id: 'grp', x: 0, y: 0, group: 'G' },
      { id: 'cut', x: 0, y: 0, cut: true },
      { id: 'todo', x: 0, y: 0, make: 'image', prompt: 'not made' },
    ],
  };
  assert.deepEqual(saveLibraryProjectPaths({ nodes: ['f', 'm', 'f'] }, { cwd: '/proj', home: rootHome, canvas }), ['assets/pic.png', 'assets/v2.png']);
  assert.throws(() => saveLibraryProjectPaths({ nodes: ['missing'] }, { cwd: '/proj', home: rootHome, canvas }), /not on this canvas/);
  for (const id of ['note', 'grp', 'cut', 'todo']) {
    assert.throws(() => saveLibraryProjectPaths({ nodes: [id] }, { cwd: '/proj', home: rootHome, canvas }), new RegExp(id));
  }
});

test('timeline part: board paths named by the part and files named from cwd both map to main-project paths', () => {
  const canvas = { nodes: [{ id: 'shared', path: '../../assets/pic.png' }, { id: 'own', path: 'local.png' }] };
  assert.deepEqual(
    saveLibraryProjectPaths({ nodes: ['shared', 'own'] }, { cwd: partHome.folder, home: partHome, canvas }),
    ['assets/pic.png', 'timelines/Vertical/local.png'],
  );
  assert.deepEqual(
    saveLibraryProjectPaths({ files: ['../../assets/pic.png', 'local.png'] }, { cwd: partHome.folder, home: partHome }),
    ['assets/pic.png', 'timelines/Vertical/local.png'],
  );
});
