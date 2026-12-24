import assert from 'node:assert/strict';
import { test } from 'node:test';
import { FIRST } from './library-first.ts';
import { alikeOf, firstOfEach, lengthOf, nameIn, paceOf, PARTS, partsOf, partWords, shelved } from './library-parts.ts';
import type { LibraryItem } from './library.ts';

const item = (id: string, cat: string, tags: string[], more: Partial<LibraryItem> & { bpm?: number } = {}) => ({ id, cat, kind: 'sound', group: 'g', tags, ...more }) as unknown as LibraryItem & { bpm?: number };
const own = (thing: LibraryItem) => thing;

test('a thing is on every shelf it belongs to, and one that belongs to none is among the others', () => {
  const both = item('a', 'music', ['warm', 'calm']);
  const none = item('b', 'music', ['untold']);
  const shelves = shelved('music', [both, none], own, 'zh-CN');
  assert.deepEqual(shelves.map((one) => [one.name, one.things.map((thing) => thing.id)]), [['温暖', ['a']], ['舒缓', ['a']], ['其他', ['b']]]);
});

test('a page with some of everything shows nothing twice, and leaves out a shelf with nothing new', () => {
  const things = [item('a', 'music', ['warm', 'calm']), item('b', 'music', ['warm']), item('c', 'music', ['calm'])];
  assert.deepEqual(firstOfEach(shelved('music', things, own, 'en'), 4).map(({ shelf, shown }) => [shelf.id, shown.map((thing) => thing.id)]), [['warm', ['b', 'a']], ['calm', ['c']]]);
  assert.equal(firstOfEach(shelved('music', things.slice(0, 1), own, 'en'), 4).length, 1);
});

test('what is chosen for a part stands first in it, in the order chosen; then the plainest cases, then as they came', () => {
  const [one, two] = FIRST.sound!.nature!;
  const things = [
    item('many', 'sound', ['nature', 'city']), item('plain', 'sound', ['nature']), item('plain too', 'sound', ['wind']),
    item('second', 'sound', ['rain', 'city'], { cid: two! }), item('first', 'sound', ['rain', 'city', 'cartoon'], { cid: one! }),
  ];
  assert.deepEqual(shelved('sound', things, own, 'en').find((shelf) => shelf.id === 'nature')!.things.map((thing) => thing.id), ['first', 'second', 'plain', 'plain too', 'many']);
});

test('what is chosen is for parts there are, of its own kind, and nothing twice', () => {
  for (const [kind, firsts] of Object.entries(FIRST)) {
    assert.deepEqual(Object.keys(firsts!).filter((id) => !PARTS[kind as 'music'].some((one) => one.id === id)), []);
    const all = Object.values(firsts!).flat();
    assert.equal(new Set(all).size, all.length);
    for (const cid of all) assert.match(cid, new RegExp(`^${kind}/[a-z0-9-]+$`));
  }
});

test('a sound whose tags say nothing of where one looks for it goes by the words of its own name', () => {
  const ids = (cid: string, tags: string[]) => partsOf(item('x', 'sound', tags, { cid })).map((one) => one.id);
  assert.deepEqual(ids('sound/heavy-rain-on-roof-1a2b3c', []), ['nature']);
  assert.deepEqual(ids('sound/heavy-rain-on-roof-1a2b3c', ['door']), ['life'], 'a tag knows better than a name');
  assert.deepEqual(ids('sound/untold-1a2b3c', []), []);
});

test('stickers drawn for films stand first where there is a row of them, and after the emoji where there are one or two', () => {
  const emoji = item('emoji', 'sticker', ['hand'], { kind: 'page', group: 'openfilm/emoji', cid: 'sticker/emoji-thumbs-up' });
  const drawn = (n: number) => Array.from({ length: n }, (_, i) => item(`drawn ${i}`, 'sticker', ['hand'], { kind: 'page', group: 'openfilm/stickers', cid: `sticker/thumb-${i}` }));
  const first = (things: LibraryItem[]) => shelved('sticker', things, own, 'en').find((shelf) => shelf.things.includes(emoji))!.things[0]!.id;
  assert.equal(first([...drawn(2), emoji]), 'emoji');
  assert.equal(first([...drawn(12), emoji]), 'drawn 0');
});

test('every part has a name in every language, and a word of its own among its kind', () => {
  for (const parts of Object.values(PARTS)) {
    for (const one of parts) { assert.equal(one.name.length, 5); assert.ok(one.name.every((name) => name.trim())); }
    for (const at of [0, 1, 2, 3, 4]) assert.equal(new Set(parts.map((one) => one.name[at])).size, parts.length);
  }
  assert.equal(nameIn(PARTS.music[0]!.name, 'ko'), '따뜻한');
  assert.match(partWords(item('a', 'music', ['tense'])), /悬疑/);
});

test('a title page and a style of letters are told apart by what they are, not by a tag both have', () => {
  assert.deepEqual(partsOf(item('a', 'text', ['title'], { kind: 'page' })).map((one) => one.id), ['title']);
  assert.deepEqual(partsOf(item('b', 'text', ['title'], { kind: 'textstyle' })).map((one) => one.id), ['art']);
});

test('pieces alike: itself first, then the ones that share the most, near in pace', () => {
  const from = item('from', 'music', ['warm', 'piano', 'calm'], { bpm: 80 });
  const near = item('near', 'music', ['warm', 'piano', 'calm'], { bpm: 84 });
  const far = item('far', 'music', ['warm', 'piano', 'calm'], { bpm: 160 });
  const other = item('other', 'music', ['electronic'], { bpm: 80 });
  assert.deepEqual(alikeOf(from, [other, far, near, from], own).map((one) => one.id), ['from', 'near', 'far']);
});

test('how fast and how long, as one asks for it', () => {
  assert.deepEqual([60, 84, 85, 117, 118, 174].map(paceOf), ['slow', 'slow', 'middle', 'middle', 'fast', 'fast']);
  assert.deepEqual([9_000, 15_000, 30_000, 36_000, 90_000].map(lengthOf), ['short', 'short', 'half', 'half', 'long']);
});

test('a sticker whose tags say only what it is goes where one looks for it, by its whole name', () => {
  const ids = (cid: string, tags: string[]) => partsOf({ cat: 'sticker', kind: 'motion', group: 'openfilm/emoji', cid: `sticker/emoji-${cid}`, tags }).map((one) => one.id);
  assert.deepEqual(ids('mouse', ['mouse']), ['animal']);
  assert.deepEqual(ids('computer-mouse', ['computer', 'computer-mouse', 'mouse']), ['thing']);
  assert.deepEqual(ids('pretzel', ['pretzel', 'twisted']), ['food']);
  assert.deepEqual(ids('kite', ['fly', 'kite', 'soar']), ['play'], 'not an animal for the word fly');
});
