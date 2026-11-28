// The line between the kernel and the plugins (plugin-boundary.mjs; internal/plugin-system.md §12): the kernel knows no
// plugin, and a plugin reaches the kernel and the other plugins only by their public names. These hold always. What
// is left to move (a workbench's doors into the shell, the kernel's code naming a workbench by its id, the kernel's
// tests that are a plugin's or the product's) may only shrink: the baseline says what is, written again once a set
// shrank (`node scripts/plugin-boundary.mjs --baseline`), so what was taken out does not come back unseen.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { BASELINE, allowed, report } from './plugin-boundary.mjs';

const was = JSON.parse(readFileSync(BASELINE, 'utf8'));
const now = allowed(report);
/** What `b` has that `a` has not. */
const added = (/** @type {string[] | undefined} */ a, /** @type {string[]} */ b) => b.filter((x) => !(a ?? []).includes(x));
const AGAIN = 'smaller than the baseline: write it again with `node scripts/plugin-boundary.mjs --baseline`';

test('the kernel knows no plugin: it reaches none of their files, names none of their files, folders or routes, imports none of their packages', () => {
  assert.deepEqual(report.kernel.reachesPlugins, [], 'a kernel file reaching a plugin\'s files by path: the plugin brings that, through a hook or a plug-in point');
  assert.deepEqual(report.kernel.namesPluginFiles, [], 'a kernel file naming a plugin\'s file (its manifest\'s `opens`, `shares`), its folder or its routes: read what the plugins declare instead');
  assert.deepEqual(report.kernel.importsPlugins, [], 'a kernel file importing a plugin\'s package (`@openfilm/…`): the plugin fills a plug-in point instead');
  assert.deepEqual(report.page.shellIntoWorkbench, [], 'the shell loads a workbench by name, never its code');
});

test('a plugin reaches the kernel, and the other plugins, only by their public names (its tests too)', () => {
  assert.deepEqual(report.plugins.imports, {}, 'a plugin importing the kernel\'s insides by path: use a public module (openfilm/…)');
  assert.deepEqual(report.plugins.reach, {}, 'a plugin reaching another plugin\'s files by path: use its package (`@openfilm/<id>`, `@openfilm/film/page`)');
});

test('a workbench walks into no more of the shell\'s files than it did; the kernel names no more workbenches, and has no more of the plugins\' tests', () => {
  for (const [name, doors] of Object.entries(now.doors)) {
    assert.deepEqual(added(was.doors[name], doors), [], `${name} imports the shell's insides: use openfilm/studio or @openfilm/film/page`);
  }
  for (const [file, n] of Object.entries(now.namesWorkbench)) {
    assert.ok(n <= (was.namesWorkbench[file] ?? 0), `${file} names a workbench ${n} times (${was.namesWorkbench[file] ?? 0} before): read it from the plugins' manifests`);
  }
  assert.deepEqual(added(was.testsReachPlugins, now.testsReachPlugins), [], 'a kernel test reaching a plugin: it is that plugin\'s test (plugins/<id>/test) or the product\'s (e2e/)');
});

test('the baseline is what is: a set that shrank is written again', () => {
  const size = (/** @type {ReturnType<typeof allowed>} */ a) => [
    Object.values(a.doors).flat().length, Object.values(a.namesWorkbench).reduce((n, x) => n + x, 0), (a.testsReachPlugins ?? []).length,
  ];
  assert.deepEqual(size(now), size(was), AGAIN);
});
