import assert from 'node:assert/strict';
import { test } from 'node:test';
import { entryTags, filmTags, shownParts, tagParts, tagsIn, TAGS_MOST, withoutTags, withTags } from './film-tags.ts';

test('a # and its word is a tag, in any script, where people write one', () => {
  assert.deepEqual(tagsIn('你不是一个人在长大。#火影忍者 #鸣人 #动漫'), ['火影忍者', '鸣人', '动漫']);
  assert.deepEqual(tagsIn('真好看#科普，下集再见'), ['科普']);
  assert.deepEqual(tagsIn('#ai#video ＃短片'), ['ai', 'video', '短片']);
  assert.deepEqual(tagsIn('Made with #GPT6.3 and #Three.js. #été'), ['GPT6.3', 'Three.js', 'été']);
  assert.deepEqual(tagsIn('#Rain, then #rain again'), ['Rain'], 'once, as first written');
});

test('a # in a name, an address, a heading or a number is none', () => {
  for (const text of ['Written in C# last year', 'https://openfilm.dev/docs#cut and /a/#b', '# Title', 'We came #1 of #20', '#', '# ', `#${'x'.repeat(25)}`]) assert.deepEqual(tagsIn(text), [], text);
});

test('the text is all there in its parts, and past the most a film has the rest are words', () => {
  const text = Array.from({ length: TAGS_MOST + 2 }, (_, i) => `#t${i}`).join(' ');
  assert.equal(tagsIn(text).length, TAGS_MOST);
  for (const one of [text, 'a #b c\n#d', '', '#x']) assert.equal(tagParts(one).map((part) => part.text).join(''), one);
});

test('what is said without the tags at its ends', () => {
  assert.equal(withoutTags('#每周好片1 雨夜的一扇窗 #雨 #夜'), '雨夜的一扇窗');
  assert.equal(withoutTags('I love #Paris in spring.\n\n#travel'), 'I love #Paris in spring.');
  assert.equal(withoutTags('#a #b '), '');
});

test('tags added to a text go after its words, those it has left as they are', () => {
  assert.equal(withTags('', ['每周好片1']), '#每周好片1 ');
  assert.equal(withTags('Rain on a window.', ['rain', 'night']), 'Rain on a window.\n#rain #night');
  assert.equal(withTags('Rain on a window. #rain', ['Rain', 'night']), 'Rain on a window. #rain #night');
  assert.equal(withTags('Rain. #rain', ['rain']), 'Rain. #rain');
  const tags = ['GPT6.3', 'Three.js', '每周好片1', '音乐视频'];
  assert.deepEqual(tagsIn(withTags('雨夜', tags)), tags, 'read back as they were');
});

test('a listed film has the tags it was sent with and those left in its description', () => {
  assert.deepEqual(filmTags({ tags: ['rain'], description: 'A window. #Rain #night' }), ['rain', 'night']);
  assert.deepEqual(filmTags({}), []);
});

test('a translation leads to the tags of the original', () => {
  assert.deepEqual(shownParts('Growing up. #Naruto #anime', '长大。#火影忍者 #动漫').filter((part) => part.tag), [{ text: '#Naruto', tag: '火影忍者' }, { text: '#anime', tag: '动漫' }]);
  assert.deepEqual(shownParts('Growing up. #Naruto', '长大。#火影忍者 #动漫').filter((part) => part.tag), []);
  assert.deepEqual(shownParts('A #one', 'A #One').at(-1), { text: '#one', tag: 'One' });
});

test('an activity tag survives rewriting the description and a full list of personal tags', () => {
  const written = tagsIn('#One #Two #Three #Four #Five #Six #Seven #Eight');
  assert.deepEqual(entryTags([], 'citywalk'), ['citywalk']);
  assert.deepEqual(entryTags(written, 'citywalk'), ['citywalk', ...written.slice(0, TAGS_MOST - 1)]);
  assert.equal(entryTags(written, 'six'), written);
  assert.equal(entryTags(written, null), written);
  assert.equal(written.length, TAGS_MOST);
});
