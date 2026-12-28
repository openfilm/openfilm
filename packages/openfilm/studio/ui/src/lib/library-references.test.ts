/** What the AI is told of a thing of the Library that is pointed at: what it is, and the one command that brings it in. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { brandReference, connectorReference, itemReference, lookReference, roleReference, type KeptRole } from './library-references.ts';
import { readReference } from './references.ts';

const ana: KeptRole = { id: 'r1', name: 'Ana', kind: 'person', about: 'Thirty,\n short hair', voice: { name: 'Calm' }, pictures: [{ url: '/api/saved/file?path=ana.jpg' }] };

test('someone of one\'s films: who it is, how she looks and speaks, and how to have the same one', () => {
  const ref = roleReference(ana, 'Character');
  assert.deepEqual([ref.id, ref.owner, ref.kind, ref.label, ref.detail, ref.image?.src], ['library:role:r1', 'library', 'role', 'Ana', 'Character', ana.pictures[0]!.url]);
  assert.match(ref.facts!, /"Ana", a person .*\(role:r1\)\. Looks: Thirty, short hair\. Speaks with "Calm"\. `openfilm media get my-media --take role:r1`/);
  const cup = roleReference({ id: 'r2', name: 'Cup', kind: 'object', pictures: [] }, 'Object');
  assert.equal(cup.icon, 'user');
  assert.match(cup.facts!, /"Cup", a thing /);
  assert.doesNotMatch(cup.facts!, /Looks|Speaks/);
});

test('a brand and a service: what they are for, and the command each is had with', () => {
  assert.match(brandReference({ id: 'b1', name: 'Northwind' }, 'Brand', '/mark.png').facts!, /brand:b1/);
  assert.equal(brandReference({ id: 'b1', name: 'Northwind' }, 'Brand', '/mark.png').image?.src, '/mark.png');
  assert.equal(brandReference({ id: 'b1', name: 'Northwind' }, 'Brand').icon, 'bookmark');
  assert.match(connectorReference({ id: 'notion', title: 'Notion' }, 'Connector').facts!, /`openfilm notion` alone lists/);
  assert.match(connectorReference({ id: 'x/y', title: 'Mine', server: 'mine' }, 'Connector').facts!, /`openfilm mine` alone lists/);
});

test('a connector named like another server is referred to by its own command', () => {
  const server = 'linear';
  for (const id of ['linear', 'local--linear', 'owner--issues']) {
    const ref = connectorReference({ id, title: 'Linear', server }, 'Connector');
    assert.equal(ref.id, `library:connector:${id}`);
    assert.ok(ref.facts.includes(`\`openfilm ${id}\``), ref.facts);
  }
});

test('something ready-made: what it is like, how long, the words typed for it, and that it is not in the project yet', () => {
  const ref = itemReference({ id: 'effects/snow', name: { en: 'Snow' }, tags: ['winter', 'soft'], durationMs: 4000 }, 'effect', { name: '下雪', kind: '特效', picture: '/snow.jpg' });
  assert.deepEqual([ref.id, ref.kind, ref.label, ref.detail, ref.icon], ['library:item:effects/snow', 'effect', '下雪', '特效', 'sparkles']);
  assert.equal(ref.facts, '"Snow", an effect, laid over a shot, from OpenFilm\'s library; it is not in the project yet. It is: winter, soft. 4.0 s long. `openfilm media get my-media --take library:effects/snow` brings it into the project and says how the film uses it.');
  assert.match(itemReference({ id: 't', name: { en: 'Neon' } }, 'text', { name: 'Neon', kind: 'Text', words: 'Hello\nthere' }).facts!, /typed these words for it: "Hello there"/);
});

test('a look one kept: nothing brings it, so the look itself is told, for captions as their rule', () => {
  const look = { id: 'kept-look/a', vars: { '--color': '#ffe04d', '--weight': '800' } };
  assert.match(lookReference(look, 'text', { name: 'Mine 1', kind: 'Text', words: 'Hi' }).facts!, /\{"at":":root","style":\{"--color":"#ffe04d","--weight":"800"\}\}/);
  assert.match(lookReference(look, 'caption', { name: 'Mine 1', kind: 'Captions' }).facts!, /::cue \{ --color: #ffe04d; --weight: 800 \}/);
});

test('all of them are references the chat takes, however long what they say is', () => {
  const long = 'x'.repeat(5000);
  const all = [
    roleReference({ ...ana, about: long }, 'Character'), brandReference({ id: 'b', name: 'B' }, 'Brand'), connectorReference({ id: 'c', title: long }, 'Connector'),
    itemReference({ id: 'i', name: { en: 'I' }, tags: [long] }, 'music', { name: 'I', kind: 'Music', words: long }), lookReference({ id: 'l', vars: { '--a': long } }, 'text', { name: 'L', kind: 'Text' }),
  ];
  for (const ref of all) {
    const read = readReference(ref, 'library');
    assert.ok('reference' in read, JSON.stringify(read));
    assert.equal(read.reference.facts, ref.facts, `${ref.id} is told whole: ${ref.facts.length}`);
  }
});
