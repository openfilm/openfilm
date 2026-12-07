// What a timeline lists: its project's media as it names it, and what its own folder keeps. A timeline is a part of its
// project as the film library declares (plugins/film/plugin.json `parts`), so this is the product's test (Studio with
// the plugins it comes with), not the kernel's, which knows no plugin (packages/openfilm/scripts/plugin-boundary.test.mjs).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { filesFrom } from '../../../packages/openfilm/studio/server/server.mjs';

const listing = (files, pages, folders = []) => ({ files: files.map((path) => ({ path, kind: 'audio', size: 1, mtime: 0, added: 0 })), pages: pages.map((path) => ({ path, kind: 'page', size: 1, mtime: 0, added: 0 })), folders, made: [], links: {}, others: [], otherFolders: [] });

test('a timeline lists its project\'s media as it names it, and what its own folder keeps beside it, once', () => {
  const project = listing(['assets/a.mp4', 'timelines/Vertical/still.png', 'timelines/Teaser/b.png'], ['film.html', 'timelines/Vertical/film.html'], ['assets']);
  const own = listing(['assets/ding.mp3', 'still.png'], ['film.html', 'saved/snow/index.html'], ['assets']);
  const seen = filesFrom(project, 'timelines/Vertical', own);
  assert.equal(seen.assets, '../../assets');
  assert.deepEqual(seen.files.map((f) => f.path), ['../../assets/a.mp4', 'still.png', 'assets/ding.mp3']);
  assert.deepEqual(seen.pages.map((p) => p.path), ['../../film.html', 'film.html', 'saved/snow/index.html']);
  /* without its own listing, as before */
  assert.deepEqual(filesFrom(project, 'timelines/Vertical').files.map((f) => f.path), ['../../assets/a.mp4', 'still.png']);
});
