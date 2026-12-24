import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { checkJson } from './json-schema.mjs';
import { checkPlugin, PLUGIN_STANDARD } from './plugin-check.mjs';
import { PLUGIN_SCHEMA } from './plugin-manifest.mjs';
import { compareVersions, isName, isOwner, isUid, isVersion, nameFrom } from './plugin-rules.mjs';
import { pluginsDir } from './plugins.mjs';
import { addSkills } from './skills.mjs';

test('one rule for names, owners, uids and versions, as the Community takes them', () => {
  for (const ok of ['cut', 'film-2', 'a', 'x'.repeat(64), 'motion-graphics']) assert.equal(isName(ok), true, ok);
  for (const no of ['Cut', 'cut-', '-cut', 'cu--t', 'cut.v2', 'a b', '', 'x'.repeat(65), 'cut_x', 7]) assert.equal(isName(no), false, String(no));
  for (const ok of ['openfilm', 'local', 'river_chen', 'gitlab-group', '1234']) assert.equal(isOwner(ok), true, ok);
  for (const no of ['_x', 'x-', 'Up', 'a/b', '']) assert.equal(isOwner(no), false, no);
  assert.equal(isUid('alice/grade'), true);
  assert.equal(isUid('alice/Grade'), false);
  assert.equal(isUid('grade'), false);
  for (const ok of ['1.2.3', '0.5.0', '1.0.0-beta.1', '2.0.0+build.7', '1.0.0-rc.1+x']) assert.equal(isVersion(ok), true, ok);
  for (const no of ['1.0', '01.2.3', 'v1.2.3', '1.2.3-', '1.2', '']) assert.equal(isVersion(no), false, no);
  /* Semantic Versioning's order: a pre-release before its release, numbers by number, build data aside */
  const sorted = ['1.0.0', '1.0.0-rc.1', '1.0.0-beta.11', '1.0.0-beta.2', '1.0.0-beta', '1.0.0-alpha.1', '1.0.0-alpha', '0.9.9', '2.0.0'].sort(compareVersions);
  assert.deepEqual(sorted, ['0.9.9', '1.0.0-alpha', '1.0.0-alpha.1', '1.0.0-beta', '1.0.0-beta.2', '1.0.0-beta.11', '1.0.0-rc.1', '1.0.0', '2.0.0']);
  assert.equal(compareVersions('1.0.0+a', '1.0.0+b'), 0);
  assert.equal(nameFrom('  My Great Skill!! v2 '), 'my-great-skill-v2');
  assert.equal(nameFrom('***'), '');
});

test('a value checked by a schema: each thing wrong said where it is', () => {
  const schema = {
    type: 'object', required: ['name'], additionalProperties: false,
    properties: {
      name: { $ref: '#/$defs/name' },
      tags: { type: 'array', maxItems: 2, uniqueItems: true, items: { type: 'string', minLength: 1 } },
      kind: { enum: ['a', 'b'] },
      size: { type: 'integer', minimum: 1, maximum: 5 },
      tab: { oneOf: [{ const: true }, { type: 'object', properties: { icon: { type: 'string', pattern: '^[a-z]+$' } } }] },
    },
    $defs: { name: { type: 'string', pattern: '^[a-z]+$' } },
  };
  assert.deepEqual(checkJson({ name: 'ok', tags: ['x'], kind: 'a', size: 3, tab: true }, schema), []);
  assert.deepEqual(checkJson({ name: 'Bad', tags: ['x', 'x', ''], kind: 'c', size: 9, tab: { icon: 'Big' }, more: 1 }, schema), [
    'name: "Bad" is not written as it must be',
    'tags: must have at most 2',
    'tags: has one twice',
    'tags[2]: must be at least 1 characters',
    'kind: must be one of "a", "b"',
    'size: must be at most 5',
    'tab.icon: "Big" is not written as it must be',
    'more: is not one it may have',
  ]);
  assert.deepEqual(checkJson({}, schema), ['it: must have name']);
  assert.deepEqual(checkJson('x', schema), ['it: must be object, not string']);
  /* Object.prototype keys must not satisfy required or bypass additionalProperties */
  assert.deepEqual(checkJson({ name: 'ok', constructor: 1, toString: 'x' }, schema), [
    'constructor: is not one it may have',
    'toString: is not one it may have',
  ]);
  assert.deepEqual(checkJson({}, { type: 'object', required: ['toString', 'constructor'] }), [
    'it: must have toString',
    'it: must have constructor',
  ]);
});

test('OpenFilm\'s own plugins are written as the standard says, as anyone\'s must be', () => {
  const own = readdirSync(pluginsDir(), { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name);
  assert.ok(own.length >= 5);
  for (const id of own) assert.deepEqual(checkPlugin(join(pluginsDir(), id), { here: true }), { kind: 'plugin', name: id, errors: [], warnings: [] }, id);
  /* theirs alone may name an app's own server on this computer (Figma's): in anyone else's it is said, and left out */
  assert.match(checkPlugin(join(pluginsDir(), 'figma')).warnings.join(), /^mcp\.json: the server "figma" is not one OpenFilm can run/);
  /* the standard names every field the plugins use, and the code reads */
  for (const field of ['about', 'workbench', 'on', 'library', 'extends', 'examples', 'showcase', 'engines', 'blocks', 'opens']) assert.ok(field in PLUGIN_STANDARD.properties, field);
});

test('what keeps one from being installed, and what is only left out of it', () => {
  const dir = mkdtempSync(join(tmpdir(), 'of-plugin-check-'));
  try {
    const put = (name, files) => { mkdirSync(join(dir, name), { recursive: true }); for (const [file, text] of Object.entries(files)) { mkdirSync(join(dir, name, file, '..'), { recursive: true }); writeFileSync(join(dir, name, file), text); } return join(dir, name); };
    const plugin = (name, ours, more = {}) => put(name, { 'plugin.json': JSON.stringify({ $schema: PLUGIN_SCHEMA, name, version: '1.0.0', extensions: { 'dev.openfilm': { title: { en: name }, ...ours } } }), ...more });
    /* written as it must be */
    assert.deepEqual(checkPlugin(plugin('grade', { extends: ['cut'], engines: { openfilm: '>=0.1.0' } }, { 'skills/grade/SKILL.md': '---\nname: grade\ndescription: Grades.\n---\n' })), { kind: 'plugin', name: 'grade', errors: [], warnings: [] });
    /* a later OpenFilm needed, or a network it may reach said wrong: not installed */
    const later = checkPlugin(plugin('later', { engines: { openfilm: '>=99.0.0' } }));
    assert.deepEqual(later.errors, ['extensions["dev.openfilm"].engines.openfilm: it needs OpenFilm 99.0.0 or later (this is ' + later.errors[0].split('this is ')[1]]);
    assert.match(checkPlugin(plugin('reach', { permissions: { network: { domains: ['http://x'] } } })).errors[0], /permissions\.network\.domains\[0\]/);
    /* a name that is no name: no plugin at all */
    const dotted = put('dotted', { 'plugin.json': JSON.stringify({ $schema: PLUGIN_SCHEMA, name: 'my.plugin' }) });
    assert.match(checkPlugin(dotted).errors[0], /its name is not one a plugin may have/);
    /* a field it does not know, one written wrong, a skill named otherwise than its folder: left out, installed */
    const odd = checkPlugin(plugin('odd', { later: 1, constructor: 2, icon: 'Big Icon' }, { 'skills/odd/SKILL.md': '---\nname: Odd One\ndescription: x\n---\n' }));
    assert.deepEqual(odd.errors, []);
    assert.deepEqual(odd.warnings, [
      'extensions["dev.openfilm"].later: OpenFilm does not know it, and leaves it out',
      'extensions["dev.openfilm"].constructor: OpenFilm does not know it, and leaves it out',
      'extensions["dev.openfilm"].icon: "Big Icon" is not written as it must be (left out)',
      'skills/odd/SKILL.md: its name is "Odd One", and is taken as "odd", its folder\'s',
    ]);
    /* neither a plugin nor a skill */
    assert.equal(checkPlugin(put('empty', { 'readme.txt': 'x' })).kind, null);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('a connector on this computer whose checksum names no package: said, and its program run as its command says', () => {
  const dir = mkdtempSync(join(tmpdir(), 'of-plugin-check-package-'));
  try {
    const integrity = `sha512-${'A'.repeat(86)}==`;
    const connector = (name, args) => {
      mkdirSync(join(dir, name));
      writeFileSync(join(dir, name, 'plugin.json'), JSON.stringify({ $schema: PLUGIN_SCHEMA, name, version: '1.0.0', extensions: { 'dev.openfilm': { title: { en: name }, local: { app: 'Acme', integrity } } } }));
      writeFileSync(join(dir, name, 'mcp.json'), JSON.stringify({ mcpServers: { [name]: { type: 'stdio', command: 'npx', args } } }));
      return checkPlugin(join(dir, name));
    };
    assert.deepEqual(connector('exact', ['-y', '@acme/mcp@1.2.3']), { kind: 'plugin', name: 'exact', errors: [], warnings: [] });
    const loose = connector('loose', ['-y', '@acme/mcp@latest']);
    assert.deepEqual(loose.errors, []);
    assert.deepEqual(loose.warnings, ['extensions["dev.openfilm"].local.integrity: its mcp.json runs no npm package at one exact version (`npx -y <name>@<version>`), so nothing is fetched by it']);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('adding one that is not to be installed adds none of what was asked', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'of-plugin-check-add-'));
  try {
    const from = join(dir, 'from');
    for (const [name, json] of [['fine', { title: { en: 'Fine' } }], ['later', { engines: { openfilm: '>=99.0.0' } }]]) {
      mkdirSync(join(from, name), { recursive: true });
      writeFileSync(join(from, name, 'SKILL.md'), `---\nname: ${name}\ndescription: ${name}.\n---\n`);
      writeFileSync(join(from, name, 'openfilm.json'), JSON.stringify(json));
    }
    const mine = join(dir, 'mine');
    await assert.rejects(addSkills(from, { mine }), /later is not installed: openfilm\.json\.engines\.openfilm: it needs OpenFilm 99\.0\.0 or later/);
    assert.equal(existsSync(mine), false, 'nothing added, not even its folder');
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('a skill\'s SKILL.md as every agent reads it: a plugin\'s skill with no description, or one a YAML reader refuses, is said and installed', () => {
  const dir = mkdtempSync(join(tmpdir(), 'of-plugin-check-skill-file-'));
  try {
    const put = (name, files) => { mkdirSync(join(dir, name), { recursive: true }); for (const [file, text] of Object.entries(files)) { mkdirSync(join(dir, name, file, '..'), { recursive: true }); writeFileSync(join(dir, name, file), text); } return join(dir, name); };
    const bare = checkPlugin(put('remake', { 'SKILL.md': '---\nname: remake\ndescription: Remake a video: yours.\n---\n' }));
    assert.deepEqual(bare.errors, []);
    assert.deepEqual(bare.warnings, ['SKILL.md: its description has `: `, ` #` or a first character a YAML reader takes as its own, and is not quoted: Pi and Codex do not read it. Put it in double quotes']);
    /* a bare skill's missing description is said where sharing requires it (src/publish-cli.mjs) */
    assert.deepEqual(checkPlugin(put('plain', { 'SKILL.md': '---\nname: plain\n---\n' })).warnings, []);
    const plugin = checkPlugin(put('grade', {
      'plugin.json': JSON.stringify({ $schema: PLUGIN_SCHEMA, name: 'grade', version: '1.0.0', extensions: { 'dev.openfilm': { title: { en: 'Grade' } } } }),
      'skills/grade/SKILL.md': '---\nname: grade\n---\n\nGrade it.\n',
    }));
    assert.deepEqual(plugin.warnings, ['skills/grade/SKILL.md: it has no description: an agent chooses a skill by it alone, so one without is never chosen']);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
