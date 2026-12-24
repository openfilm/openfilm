import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import { buildMentionMenu } from '../chat/src/components/prompt-editor/mention-menu.ts';

/* the pure half of the module, without what the page gives it (its words, React) */
const references = new URL('../../../packages/openfilm/studio/ui/src/lib/library-references.ts', import.meta.url).href;
const { roleReference } = await import(references);
const source = readFileSync(new URL('../chat/src/lib/role-mentions.ts', import.meta.url), 'utf8').replace('openfilm/studio-ui/lib/library-references.ts', references)
  .replace(/^import (?!type|.*library-references).*$/gm, '').replace(/\/\*\* The group for the menu[\s\S]*$/, '');
const { roleItems } = await import(`data:text/javascript,${encodeURIComponent(stripTypeScriptTypes(source))}`);

const mia = { id: 'role-1', name: '小满', kind: 'person', about: '棕色长发，\n爱穿浅色开衫', voice: { name: '邻家女孩' }, pictures: [{ url: '/api/library/roles/role-1/files/face-1.jpg' }, { url: '/other' }] };
const cafe = { id: 'role-2', name: '街角咖啡馆', kind: 'place', pictures: [] };
const word = (kind) => ({ person: '人物', place: '场景', object: '物品' })[kind];

test('one picked in a project is a pill: its picture, and for the agent who it is and how to have the same one', () => {
  const taken = [];
  const items = roleItems([mia, cafe], word, { take: (refs) => { taken.push(...refs); return refs.map((ref) => ({ id: ref.id, kind: 'thing', label: ref.label })); } });
  const group = (query) => buildMentionMenu([{ id: 'roles', groupLabel: '角色', items }], query).map((entry) => entry.item.label);
  assert.deepEqual(group(''), ['小满', '街角咖啡馆']);
  assert.deepEqual(group('小'), ['小满']);
  assert.deepEqual(group('场景'), ['街角咖啡馆'], 'found by what it is');
  assert.deepEqual(items[0].select(), [{ id: 'library:role:role-1', kind: 'thing', label: '小满' }]);
  const [ref] = taken;
  assert.equal(ref.image.src, mia.pictures[0].url);
  assert.match(ref.facts, /"小满", a person .*role:role-1.*Looks: 棕色长发， 爱穿浅色开衫\..*"邻家女孩".*--take role:role-1/);
  assert.equal(ref.shows, false);
  assert.equal(roleReference(cafe, '场景').image, undefined);
  assert.match(roleReference(cafe, '场景').facts, /a place/);
});

test('where there is no project yet its name is written in the sentence', () => {
  const written = [];
  const [first] = roleItems([mia], word, { write: (words) => written.push(words) });
  assert.equal(first.action, true);
  assert.equal(first.select(), null);
  assert.deepEqual(written, ['@小满 ']);
});
