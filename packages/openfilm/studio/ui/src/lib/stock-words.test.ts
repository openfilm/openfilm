import assert from 'node:assert/strict';
import { test } from 'node:test';
import { inEnglish } from './stock-words.ts';

test('what is typed is asked in English: a phrase word by word, the longest known first', () => {
  assert.equal(inEnglish('海边日落', 'zh-CN'), 'beach sunset');
  assert.equal(inEnglish('城市夜景 航拍', 'zh-CN'), 'city night drone');
  assert.equal(inEnglish('下雨的街道', 'zh-CN'), 'rain street');
  assert.equal(inEnglish('桜 夜', 'ja'), 'cherry blossom night');
  assert.equal(inEnglish('bosque verde', 'es'), 'forest verde');
});

test('what is not known is asked as it is; English stays; more names can be given', () => {
  assert.equal(inEnglish('埃菲尔铁塔', 'zh-CN'), '埃菲尔铁塔');
  assert.equal(inEnglish('rainy street', 'en'), 'rainy street');
  assert.equal(inEnglish('NASA 火箭', 'zh-CN'), 'nasa rocket');
  assert.equal(inEnglish('热气球', 'zh-CN', new Map([['热气球', 'hot air balloon']])), 'hot air balloon');
});
