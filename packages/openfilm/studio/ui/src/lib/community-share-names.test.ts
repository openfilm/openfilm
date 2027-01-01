import { test } from 'node:test';
import assert from 'node:assert/strict';
import { itemNames, namesFor, slugOf, wordsOf } from './community-share-names.ts';

test('an item\'s name comes from its title\'s Latin letters and digits; a title with none gets its kind and a mark of the moment', () => {
  assert.equal(slugOf('Rain Window (take 2)'), 'rain-window-take-2');
  assert.deepEqual(namesFor([{ title: 'Rain Window', media: 'video' }, { title: '水洼', media: 'image' }, { title: '雨', media: 'image' }], 'm3k9'), ['rain-window', 'image-m3k91', 'image-m3k92']);
  /* two of one title in one share stay two items */
  assert.deepEqual(namesFor([{ title: 'Rain', media: 'video' }, { title: 'rain!', media: 'video' }], 'x'), ['rain', 'rain-2']);
  /* a pack's name within the Community's 30, an item's within 40, never ending in a dash */
  assert.deepEqual(namesFor([{ title: 'Hand drawn arrows and marks for explainers', media: 'pack' }, { title: 'Hand drawn arrows and marks for explainers', media: 'image' }], 'x'), ['hand-drawn-arrows-and-marks', 'hand-drawn-arrows-and-marks-for-explaine']);
  /* shared on another day, an untitled one never takes the first one's name */
  assert.notDeepEqual(namesFor([{ title: '雨', media: 'video' }], 'a1'), namesFor([{ title: '雨', media: 'video' }], 'b2'));
});

test('search words are split at commas of either kind, trimmed, each once, eight at most', () => {
  assert.deepEqual(wordsOf(' rain, 雨，night street 、rain,, '), ['rain', '雨', 'night street']);
  assert.equal(wordsOf('a,b,c,d,e,f,g,h,i,j').length, 8);
});

test('two file packs never share a name, a file keeps the name it went out under, and every name fits', () => {
  const files = ['01', '01', 'A very long title of a picture that goes on and on', 'A very long title of a picture that goes on forever', '雨'].map((title) => ({ title, media: 'image' }));
  const one = itemNames(files, 'aaaa1111', true), two = itemNames(files, 'bbbb2222', true);
  assert.deepEqual(one.slice(0, 2), ['01-aaaa1111', '01-2-aaaa1111']);
  assert.equal(new Set([...one, ...two]).size, 10);
  for (const name of [...one, ...two]) assert.match(name, /^[a-z0-9]+(?:-[a-z0-9]+)*$/), assert.ok(name.length <= 40, name);
  assert.deepEqual(itemNames([{ title: 'New', media: 'image' }, { title: 'Renamed', media: 'image', shared: 'new' }], 'aaaa1111', false), ['new-2', 'new']);
  assert.deepEqual(itemNames([{ title: 'Renamed', media: 'image', shared: '01' }, { title: '01', media: 'image' }], 'aaaa1111', true), ['01', '01-aaaa1111']);
});
