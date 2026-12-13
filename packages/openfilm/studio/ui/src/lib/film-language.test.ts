import { test } from 'node:test';
import assert from 'node:assert/strict';
import { filmWordsLanguage, subtitlesLanguage } from './film-language.ts';

/* subtitles as a film's caption track says them, a cue to a line */
const ZH = '今天，咱们一起\n看看这部片子是怎么做出来的\n先从剧本开始';
const JA = '雨の夜、窓の外を見ていた。\n街の光がゆっくりと流れていく。\nもう一度、ここから始めよう。';
const KO = '자정\n편의점 불빛 아래에서\n우리는 다시 만났다';
const EN = 'Every storm begins with a single drop.\nThis is where the rain begins,\nand you can see it from the window.';
const ES = 'Cada tormenta empieza con una sola gota.\nMira dónde empieza la lluvia,\ny por qué nunca para.';

test('a film\'s words start in the language its subtitles are written in, one of the Community\'s five', () => {
  assert.equal(filmWordsLanguage('', ZH), 'zh-CN');
  assert.equal(filmWordsLanguage('', JA), 'ja');
  assert.equal(filmWordsLanguage('', KO), 'ko');
  assert.equal(filmWordsLanguage('', EN), 'en');
  assert.equal(filmWordsLanguage('', ES), 'es');
  /* the Community's Chinese is one: 繁體 is Chinese too */
  assert.equal(subtitlesLanguage('今天，我們一起來看看這部電影是怎麼做出來的'), 'zh-CN');
  /* English words in Chinese subtitles leave them Chinese */
  assert.equal(subtitlesLanguage('用 OpenFilm 剪一部片子\n先把素材放进时间线'), 'zh-CN');
});

test('with no subtitles, or none whose language can be told or is one of the five, a film\'s words start in English', () => {
  assert.equal(filmWordsLanguage('', ''), 'en');
  assert.equal(filmWordsLanguage('', null), 'en');
  assert.equal(filmWordsLanguage(undefined, undefined), 'en');
  /* too little to tell */
  assert.equal(filmWordsLanguage('', 'OK'), 'en');
  assert.equal(subtitlesLanguage('♪ ♪'), null);
  /* a language the Community does not list */
  assert.equal(subtitlesLanguage('Bonjour à tous, merci pour ce film. C\'est très beau et je suis très content.'), null);
  assert.equal(filmWordsLanguage('', 'Bonjour à tous, merci pour ce film. C\'est très beau et je suis très content.'), 'en');
});

test('the language the person chose (in its draft, or the film\'s as listed) is kept, whatever its subtitles say', () => {
  assert.equal(filmWordsLanguage('ja', ZH), 'ja');
  assert.equal(filmWordsLanguage('en', KO), 'en');
  assert.equal(filmWordsLanguage('zh-CN', ''), 'zh-CN');
  /* one that is not the Community's is not a choice: its subtitles say it */
  assert.equal(filmWordsLanguage('fr', ES), 'es');
});
