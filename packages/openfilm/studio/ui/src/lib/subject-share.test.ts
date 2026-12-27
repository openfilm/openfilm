/** A person, a thing or a brand made into what the Community takes, and read back from it as the subject it was. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Brand } from './library-brands.ts';
import type { Role } from './library-roles.ts';
import { brandOfPack, laidOut, packName, packOfBrand, packOfRole, readOut, roleOfPack, subjectOfPack, type Item, type Packed } from './subject-share.ts';

const said = { title: 'Lin Xia', about: 'A tea maker of thirty, for quiet films by a window.', source: { kind: 'own' as const } };
const person: Role = {
  id: 'lin-xia-0a1b2c3d', name: 'Lin Xia', kind: 'person', created: 1, facts: { age: '30', speech: 'Slow | low' }, note: 'Never with glasses',
  voice: { key: 'voice:doubao/warm_1', name: 'Warm' }, looks: [{ id: 'aa', name: 'Tea house' }, { id: 'bb', name: 'Rain coat' }], inks: ['#102030', '#ddccbb'],
  pictures: [
    { role: 'face', file: 'a.jpg', url: '/a', view: 'front', look: 'aa' }, { role: 'expressions', file: 'b.jpg', url: '/b', view: 'expression', look: 'aa', name: 'Smiling' },
    { role: 'other', file: 'c.jpg', url: '/c', view: 'back', look: 'bb' },
  ],
};
const files = person.pictures.map(({ file }, i) => ({ file, path: `saved/.sharing/x/0${i + 1}.jpg` }));
/** As the Community's catalog lists what was sent, in any order. */
const listed = ({ items }: Packed): Item[] => items.map((item) => ({ id: `media/${item.name}`, cid: `media/${item.name}`, name: item.title, about: item.about, tags: item.tags, url: `/api/library/${item.name}` })).reverse();
const pack = (sent: Packed) => ({ id: `ming/${sent.pack.name}`, name: sent.pack.title, about: sent.pack.about, by: 'ming', license: 'CC0-1.0' });

test('everything sent fits what the Community takes', () => {
  const sent = packOfRole(person, files, said, (view) => view);
  for (const { name, title, about } of [...sent.items, sent.pack]) {
    assert.match(name, /^[a-z0-9]+(-[a-z0-9]+)*$/);
    assert.ok(name.length <= 40 && title.length >= 1 && title.length <= 60 && about.length >= 10 && about.length <= 300, `${name}: ${title}: ${about.length}`);
  }
  assert.ok(sent.pack.name.length <= 30);
  assert.ok(sent.items.every(({ tags }) => tags.length <= 5 && tags.every((tag) => /^[a-z0-9]+(-[a-z0-9]+)*$/.test(tag))));
  assert.equal(sent.pack.cover, files[0]!.path);
  assert.ok(packName('林夏-0a1b2c3d').length <= 30 && /^subject-/.test(packName('林夏-0a1b2c3d')));
  assert.equal(packName(person.id), packName(person.id), 'the same one is the same pack: its next version');
});

test('a person is read back with its looks, faces, voice and what is known of it', () => {
  const sent = packOfRole(person, files, said, (view) => view);
  const items = listed(sent);
  assert.equal(subjectOfPack(items), 'person');
  const back = roleOfPack(pack(sent), items)!;
  assert.deepEqual([back.id, back.name, back.kind, back.about, back.ready?.by], [`ready:ming/${sent.pack.name}`, 'Lin Xia', 'person', said.about, 'ming']);
  assert.deepEqual(back.facts, { age: '30', speech: 'Slow / low' });
  /* what one minds of it is for oneself, and is not told to others */
  assert.deepEqual([back.voice, back.note, back.inks], [person.voice, undefined, person.inks]);
  assert.deepEqual(back.looks, [{ id: 'l1', name: 'Tea house' }, { id: 'l2', name: 'Rain coat' }]);
  assert.deepEqual(back.pictures.map(({ view, look, name }) => [view, look, name]), [['front', 'l1', undefined], ['expression', 'l1', 'Smiling'], ['back', 'l2', undefined]]);
  assert.deepEqual(back.ready?.items, sent.items.map(({ name }) => `media/${name}`), 'its pictures in their order');
});

test('each sort of thing keeps its sort; any other pack is no subject', () => {
  const lamp: Role = { id: 'lamp-1f2e3d4c', name: 'Lamp', kind: 'object', subtype: 'product', created: 1, facts: { point1: 'Bends' }, pictures: [{ role: 'face', file: 'a.jpg', url: '/a' }] };
  const sent = packOfRole(lamp, files.slice(0, 1), { ...said, title: 'Lamp' }, (view) => view);
  const back = roleOfPack(pack(sent), listed(sent))!;
  assert.deepEqual([back.kind, back.subtype, back.facts, back.pictures[0]!.view, back.looks], ['object', 'product', { point1: 'Bends' }, 'front', undefined]);
  assert.equal(subjectOfPack([{ tags: ['sky', 'blue'] }]), null);
  assert.equal(subjectOfPack([{ tags: ['subject', 'subject-somethingelse'] }]), null);
  assert.equal(subjectOfPack([]), null);
});

test('a brand is read back with its colors and letters, with or without a logo', () => {
  const brand: Brand = { id: 'north-0a1b2c3d', name: 'North', created: 1, line: 'Slow mornings', inks: [{ hex: '#101820', name: 'Ink' }, { hex: '#f2aa4c' }], title: { family: 'Playfair Display', weight: 700 }, text: { family: 'Inter', weight: 400 } } as Brand;
  for (const drawn of [false, true]) {
    const sent = packOfBrand(brand, 'saved/north/mark.png', drawn, { ...said, title: 'North' });
    const back = brandOfPack(pack(sent), listed(sent))!;
    assert.deepEqual([back.name, back.line, back.inks, back.title, back.text], ['North', 'Slow mornings', brand.inks, brand.title, brand.text]);
    assert.equal(Boolean(back.mark), !drawn);
    assert.equal(roleOfPack(pack(sent), listed(sent)), null);
  }
});

test('what is known is laid out over as many lines as it needs, and what has no room is left out', () => {
  const known = Array.from({ length: 6 }, (_, i) => [`k${i}`, 'x'.repeat(120)] as const);
  const lines = laidOut(['One picture', 'Another'], known);
  assert.ok(lines.every((line) => line.length <= 300));
  assert.equal(readOut(lines).size, 4);
  assert.ok(laidOut(['A'], [])[0]!.length >= 10);
});
