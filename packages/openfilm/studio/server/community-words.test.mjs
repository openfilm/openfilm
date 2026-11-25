import { test } from 'node:test';
import assert from 'node:assert/strict';
import { wordsOf } from './community-words.mjs';

test('a record\'s words in every language are read as they hold, the rest left out', () => {
  const words = wordsOf({
    source: 'en', authored: { name: ['zh-CN'] }, machine: { about: ['zh-CN', 'ja', 'xx'], 'section:0': ['ko'], 'bad key!': ['es'] }, from: 'f',
    about: { en: 'Particles.', 'zh-CN': '粒子。', xx: 'no', ja: 7, ko: '  ' },
  });
  assert.deepEqual(words, { source: 'en', machine: { about: ['zh-CN', 'ja'], 'section:0': ['ko'] }, about: { en: 'Particles.', 'zh-CN': '粒子。' } });
  assert.equal(wordsOf({ source: 'fr' }), undefined);
  assert.equal(wordsOf('words'), undefined);
  assert.equal(wordsOf({ source: 'ja', machine: {}, title: { en: 'x'.repeat(200) } })?.title?.en.length, 80);
});
