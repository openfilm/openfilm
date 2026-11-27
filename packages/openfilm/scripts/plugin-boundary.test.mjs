// The line between the kernel and the plugins only moves one way (plugin-boundary.mjs; internal/plugin-system.md §12):
// what the kernel knows of the plugins and what the plugins reach of the kernel's insides may shrink and never grow.
// The baseline says what is: once a set shrank, it is written again (`node scripts/plugin-boundary.mjs --baseline`), so
// what was taken out does not come back unseen.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { BASELINE, allowed, report } from './plugin-boundary.mjs';

const was = JSON.parse(readFileSync(BASELINE, 'utf8'));
const now = allowed(report);
/** What `b` has that `a` has not. */
const added = (/** @type {string[] | undefined} */ a, /** @type {string[]} */ b) => b.filter((x) => !(a ?? []).includes(x));
const AGAIN = 'smaller than the baseline: write it again with `node scripts/plugin-boundary.mjs --baseline`';

test('a workbench walks into no more of the shell\'s files than it did: what it needs more comes from a public module', () => {
  for (const [name, doors] of Object.entries(now.doors)) {
    assert.deepEqual(added(was.doors[name], doors), [], `${name} imports the shell's insides: use openfilm/studio or openfilm/film`);
  }
  assert.deepEqual(report.page.shellIntoWorkbench, [], 'the shell loads a workbench by name, never its code');
});

test('the kernel reads the film in no more files, and names no more workbenches, than it did', () => {
  assert.deepEqual(added(was.knowsFilm, now.knowsFilm), [], 'a kernel file reading or writing the film: the film library says it, through its hooks (plugin-hooks.mjs) or as its own code');
  assert.deepEqual(added(was.pageReadsPlugins, now.pageReadsPlugins), [], 'the editor\'s page reaching a plugin\'s files by path: through a public module (openfilm/film) or the plugin\'s own page code');
  assert.deepEqual(added(was.pageNamesFilm, now.pageNamesFilm), [], 'an editor file using the film (openfilm/film): the film library brings that feature, through a plug-in point');
  for (const [file, n] of Object.entries(now.namesWorkbench)) {
    assert.ok(n <= (was.namesWorkbench[file] ?? 0), `${file} names a workbench ${n} times (${was.namesWorkbench[file] ?? 0} before): read it from the plugins' manifests`);
  }
});

test('a plugin\'s own folder imports no more of the kernel\'s insides than it did', () => {
  for (const [id, files] of Object.entries(now.pluginImports)) {
    assert.deepEqual(added(was.pluginImports[id], files), [], `${id} imports the kernel's insides by path: use a public module (openfilm/…)`);
  }
});

test('the baseline is what is: a set that shrank is written again', () => {
  const size = (/** @type {ReturnType<typeof allowed>} */ a) => [
    Object.values(a.doors).flat().length, a.knowsFilm.length, (a.pageReadsPlugins ?? []).length, (a.pageNamesFilm ?? []).length,
    Object.values(a.namesWorkbench).reduce((n, x) => n + x, 0), Object.values(a.pluginImports).flat().length,
  ];
  assert.deepEqual(size(now), size(was), AGAIN);
});
