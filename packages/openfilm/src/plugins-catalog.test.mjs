/*
 * How the plugins in a catalog are got, turned and removed, and what an agent is given of them, on a catalog of
 * made-up plugins (OPENFILM_PLUGINS): what OpenFilm comes with is src/plugins.test.mjs's. The catalog is read once,
 * as the module loads, so the folder is named before it is imported.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PLUGIN_SCHEMA } from './plugin-manifest.mjs';

const catalog = mkdtempSync(join(tmpdir(), 'of-plugins-catalog-'));
const words = (en) => ({ en, 'zh-CN': en, ja: en, ko: en, es: en });
/** A plugin of the catalog: its plugin.json, OpenFilm's part under its namespace, and each skill it brings. */
const put = (id, ours, skills = {}) => {
  mkdirSync(join(catalog, id), { recursive: true });
  writeFileSync(join(catalog, id, 'plugin.json'), JSON.stringify({ $schema: PLUGIN_SCHEMA, name: id, extensions: { 'dev.openfilm': { title: words(id), summary: words(`The ${id}.`), ...ours } } }));
  for (const [name, requires] of Object.entries(skills)) {
    const folder = join(catalog, id, 'skills', name);
    mkdirSync(folder, { recursive: true });
    writeFileSync(join(folder, 'SKILL.md'), `---\nname: ${name}\ndescription: How the ${name} is worked with, read when the person asks for it or points at it.\n---\n\n# The ${name}\n`);
    writeFileSync(join(folder, 'openfilm.json'), JSON.stringify({ requires, title: words(name), summary: words(`The ${name}.`) }));
  }
};
put('reel', { library: true, order: 0, about: 'the reel the others cut' }, { reel: [] });
put('tape', { library: true, order: 1, about: 'the tape the others play' }, { tape: [] });
put('cutter', { order: 1, on: true, workbench: 'cutter', start: true, requires: ['reel', 'tape'], about: 'the cutter, where the reel is cut' });
put('board', { order: 2, on: true, workbench: 'board', kept: true, requires: ['tape'], about: 'the board beside the cutter' }, { board: ['tape'] });
put('grade', { order: 3, workbench: 'grade', view: 'cutter', requires: ['reel'], about: 'the grade of the reel, a view of the cutter' }, { grade: ['reel'] });
put('mixer', { order: 4, soon: true, workbench: 'mixer', about: 'the mixer, not made yet' });
process.env.OPENFILM_PLUGINS = catalog;

const { PLUGINS, pluginStates, pluginsOffLine, removePlugin, setPluginOn, workbenchesOn } = await import('./plugins.mjs');
const { offeredSkills, promptSkills } = await import('./skills.mjs');

const home = () => mkdtempSync(join(tmpdir(), 'of-plugins-catalog-home-'));
const where = (h) => ({ home: h, mine: join(h, 'mine'), official: join(h, 'official') });

test('the catalog is read from the folder named, in its order', () => {
  assert.deepEqual(PLUGINS.map((p) => [p.id, p.library ?? false, p.on]), [['reel', true, false], ['cutter', false, true], ['tape', true, false], ['board', false, true], ['grade', false, false], ['mixer', false, false]]);
});

test('a plugin is got before it is the person\'s, as an editor\'s extensions: one OpenFilm comes with is only turned off', () => {
  const h = home();
  const state = (id) => { const p = pluginStates(h).find((x) => x.id === id); return [p.installed, p.on, p.builtIn]; };
  /* on from the start: it comes with OpenFilm; off from the start: in the store until got */
  assert.deepEqual(state('cutter'), [true, true, true]);
  assert.deepEqual(state('grade'), [false, false, false]);
  /* got, turned off, it stays the person's; removed, it is back to never got and nothing of it is kept */
  setPluginOn('grade', true, h);
  assert.deepEqual(workbenchesOn(h), ['cutter', 'board', 'grade']);
  setPluginOn('grade', false, h);
  assert.deepEqual(state('grade'), [true, false, false]);
  removePlugin('grade', h);
  assert.deepEqual(state('grade'), [false, false, false]);
  assert.deepEqual(JSON.parse(readFileSync(join(h, 'prefs.json'), 'utf8')).plugins, {});
  assert.throws(() => removePlugin('cutter', h), /comes with OpenFilm/);
});

test('what is not made yet is never on, has no switch, and no agent hears of it', () => {
  const h = home();
  mkdirSync(h, { recursive: true });
  writeFileSync(join(h, 'prefs.json'), JSON.stringify({ plugins: { mixer: true } }));
  const mixer = pluginStates(h).find((p) => p.id === 'mixer');
  assert.deepEqual([mixer.workbench, mixer.soon, mixer.on], ['mixer', true, false]);
  assert.throws(() => setPluginOn('mixer', true, h), /not made yet/);
  assert.doesNotMatch(String(pluginsOffLine(h)), /mixer/);
  assert.equal(workbenchesOn(h).includes('mixer'), false);
});

test('a plugin got brings its skill after those it builds on; the libraries go first, there while one on needs them', () => {
  const h = home();
  const names = () => offeredSkills(where(h)).given.map((s) => s.name);
  const on = (id) => pluginStates(h).find((p) => p.id === id).on;
  assert.deepEqual(names(), ['reel', 'tape', 'board']);
  /* one not got yet is named, with what it is for, so an agent can say what getting it would give */
  assert.match(pluginsOffLine(h), /Community › Plugins\): grade \(the grade of the reel, a view of the cutter\)\. /);
  setPluginOn('grade', true, h);
  assert.deepEqual(names(), ['reel', 'tape', 'board', 'grade']);
  assert.match(promptSkills(h), /^- `grade` \(after `reel`\):/m);
  assert.equal(pluginsOffLine(h), null);
  /* the cutter off, the reel is still needed by the grade; both off, it is not */
  setPluginOn('cutter', false, h);
  assert.deepEqual([on('reel'), on('tape')], [true, true]);
  setPluginOn('grade', false, h);
  assert.deepEqual([on('reel'), on('tape')], [false, true], 'the board still needs the tape');
  assert.deepEqual(names(), ['tape', 'board']);
  assert.throws(() => setPluginOn('reel', true, h), /is a library/);
});
