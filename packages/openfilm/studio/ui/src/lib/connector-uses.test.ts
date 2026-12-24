import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import { givesOf, inOrderOfUse, usedConnectors, purposeOf, PURPOSES } from './connector-uses.ts';

const PLUGINS = new URL('../../../../../../plugins/', import.meta.url);
/* the connectors OpenFilm comes with: a folder with a server of its service's, or a command line it works through */
const shipped = readdirSync(PLUGINS).filter((name) => existsSync(new URL(`${name}/plugin.json`, PLUGINS))
  && (existsSync(new URL(`${name}/mcp.json`, PLUGINS)) || JSON.parse(readFileSync(new URL(`${name}/plugin.json`, PLUGINS), 'utf8')).extensions?.['dev.openfilm']?.commandLine));
const words = readFileSync(new URL('../i18n/en.ts', import.meta.url), 'utf8').split('\n  connectorUses: {\n')[1]?.split('\n  },')[0] ?? '';

test('every connector OpenFilm comes with says what it is for, and none is said twice', () => {
  const known = usedConnectors();
  assert.deepEqual(shipped.filter((id) => !known.has(id)), []);
  assert.deepEqual([...known].filter((id) => !shipped.includes(id)), []);
  for (const id of known) {
    assert.ok(PURPOSES.includes(purposeOf(id)));
    assert.ok(givesOf(id).length >= 1 && givesOf(id).length <= 3, id);
    for (const word of givesOf(id)) assert.match(words, new RegExp(`^ {4}"?${word}"?: `, 'm'), `${id}: ${word}`);
  }
});

test('those used in China come first in Chinese and last in another language', () => {
  const some = [{ id: 'someone--else' }, { id: 'dropbox' }, { id: 'baidu-netdisk' }, { id: 'unsplash' }];
  assert.deepEqual(inOrderOfUse(some, 'zh-CN').map((one) => one.id), ['baidu-netdisk', 'dropbox', 'unsplash', 'someone--else']);
  assert.deepEqual(inOrderOfUse(some, 'en').map((one) => one.id), ['dropbox', 'unsplash', 'baidu-netdisk', 'someone--else']);
});

test('one nobody described goes by what it says it helps make', () => {
  assert.equal(purposeOf('someone--else', 'material'), 'find');
  assert.equal(purposeOf('someone--else', 'edit'), 'make');
  assert.equal(purposeOf('someone--else'), 'read');
  assert.deepEqual(givesOf('someone--else'), []);
});
