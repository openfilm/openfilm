// The line between the kernel and the plugins (plugin-boundary.mjs; internal/plugin-system.md §12): the kernel knows no
// plugin, and a plugin reaches the kernel and the other plugins only by their public names.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { report } from './plugin-boundary.mjs';

test('the kernel knows no plugin: it reaches none of their files, names none of their files, folders, routes or workbenches, imports none of their packages', () => {
  assert.deepEqual(report.kernel.reachesPlugins, [], 'a kernel file reaching a plugin\'s files by path: the plugin brings that, through a hook or a plug-in point');
  assert.deepEqual(report.kernel.namesPluginFiles, [], 'a kernel file naming a plugin\'s file (its manifest\'s `opens`, `shares`), its folder or its routes: read what the plugins declare instead');
  assert.deepEqual(report.kernel.importsPlugins, [], 'a kernel file importing a plugin\'s package (`@openfilm/…`): the plugin fills a plug-in point instead');
  assert.deepEqual(report.kernel.namesWorkbench, [], 'a kernel file naming a workbench by its id: read it from the plugins\' manifests');
  assert.deepEqual(report.page.shellIntoWorkbench, [], 'the shell loads a workbench by name, never its code');
});

test('the kernel\'s tests are its own: one reaching a plugin is that plugin\'s (plugins/<id>/test) or the product\'s (e2e/)', () => {
  assert.deepEqual(report.kernel.testsReachPlugins, []);
});

test('a plugin reaches the kernel, and the other plugins, only by their public names (its tests too)', () => {
  for (const w of report.page.workbenches) assert.deepEqual(w.doors, [], `${w.name} imports the shell's insides: use openfilm/studio or @openfilm/film/page`);
  assert.deepEqual(report.plugins.imports, {}, 'a plugin importing the kernel\'s insides by path: use a public module (openfilm/…)');
  assert.deepEqual(report.plugins.reach, {}, 'a plugin reaching another plugin\'s files by path: use its package (`@openfilm/<id>`, `@openfilm/film/page`)');
});
