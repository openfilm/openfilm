import { test } from 'node:test';
import assert from 'node:assert/strict';
import { inLanguage, scriptOfLanguage, textKey, textLanguage, translationBatches } from './translate-text.ts';

test('a comment\'s language is told on this computer by its script and its common words', () => {
  assert.equal(textLanguage('Which model did you use for the haze?'), 'en');
  assert.equal(textLanguage('雾气用的是哪个模型？'), 'zh-CN');
  assert.equal(textLanguage('這個影片是怎麼做的？說說看'), 'zh-TW');
  assert.equal(textLanguage('このシーンの光はどうやって作りましたか'), 'ja');
  assert.equal(textLanguage('이 장면은 어떻게 만들었어요?'), 'ko');
  assert.equal(textLanguage('¿Qué modelo usaste para la niebla? Me encanta'), 'es');
  assert.equal(textLanguage("Bonjour à tous, c'est vraiment très beau"), 'fr');
  assert.equal(textLanguage('Das ist wirklich sehr gut gemacht, danke'), 'de');
  assert.equal(textLanguage('Очень красиво, какую модель вы использовали?'), 'ru');
  /* product names in Latin letters do not make a Chinese line English */
  assert.equal(textLanguage('我用 Seedance 2.0 做了一个短片，效果不错'), 'zh-CN');
  /* links, code and mentions are not its words */
  assert.equal(textLanguage('@kai 看这里 https://example.com/the-best-model-for-this `film.render()` 很清楚'), 'zh-CN');
  /* too short, or no words: not told */
  assert.equal(textLanguage('OK'), null);
  assert.equal(textLanguage('Gut gemacht'), null);
  assert.equal(textLanguage('👍👍'), null);
});

test('only what is not in the reader\'s language wants translating', () => {
  assert.equal(inLanguage('雾气用的是哪个模型？', 'zh-CN'), 'same');
  assert.equal(inLanguage('Which model did you use for the haze?', 'zh-CN'), 'other');
  assert.equal(inLanguage('Which model did you use for the haze?', 'en-GB'), 'same');
  /* 简体 and 繁體 are read apart, as Translate to chooses them */
  assert.equal(inLanguage('這個影片是怎麼做的？說說看', 'zh-CN'), 'other');
  /* han with no kana is Chinese, not Japanese */
  assert.equal(inLanguage('雾气用的是哪个模型？', 'ja'), 'other');
  assert.equal(inLanguage('このシーンの光はどうやって作りましたか', 'ja'), 'same');
  /* nothing to translate */
  assert.equal(inLanguage('👍👍', 'zh-CN'), 'same');
  assert.equal(inLanguage('666', 'en'), 'same');
  /* the reader's letters but too short to tell: unsure (asked only when the page is translated) */
  assert.equal(inLanguage('Gut gemacht', 'en'), 'unsure');
  assert.equal(inLanguage('Great work!', 'zh-CN'), 'other');
});

test('a language\'s script', () => {
  assert.equal(scriptOfLanguage('zh-TW'), 'han');
  assert.equal(scriptOfLanguage('ja'), 'kana');
  assert.equal(scriptOfLanguage('uk'), 'cyrillic');
  assert.equal(scriptOfLanguage('fil'), 'latin');
});

test('a text\'s key is the same for the same words and differs for others', () => {
  assert.equal(textKey('Which model did you use?'), textKey('Which model did you use?'));
  assert.notEqual(textKey('Which model did you use?'), textKey('Which model did you use!'));
  assert.match(textKey(''), /^0\./);
});

test('words are asked in batches, the first small so the top of the page comes back first', () => {
  const lines = ['a'.repeat(500), 'b'.repeat(500), 'c'.repeat(500), 'd'.repeat(3000), 'e'.repeat(100)];
  assert.deepEqual(translationBatches(lines), [[0, 1], [2], [3], [4]]);
  /* at most ten strings in the first, thirty in the others */
  const short = Array.from({ length: 45 }, () => 'hi');
  const batches = translationBatches(short);
  assert.deepEqual(batches.map((b) => b.length), [10, 30, 5]);
  assert.deepEqual(batches.flat(), short.map((_, i) => i));
  assert.deepEqual(translationBatches([]), []);
});
