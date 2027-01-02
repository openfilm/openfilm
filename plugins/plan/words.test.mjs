// @ts-check
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { wordsFor } from './words.mjs';

test('the words answer from the shipped dictionaries, zh-CN and en', () => {
  const zh = wordsFor('zh-CN');
  assert.equal(zh('status.done'), '已完成');
  assert.equal(zh('cat.edit'), '剪辑');
  const en = wordsFor('en');
  assert.ok(typeof en('status.done') === 'string' && en('status.done') && en('status.done') !== 'status.done', `en answers a word, got ${en('status.done')}`);
});

test('a key the language lacks falls back to English, then to the key itself', () => {
  const zh = wordsFor('zh-CN');
  assert.equal(zh('no.such.key.here'), 'no.such.key.here', 'a key neither dictionary has comes back as itself');
});

test('a language other than the shipped ones reads as en', () => {
  const odd = wordsFor('fr-FR');
  const en = wordsFor('en');
  assert.equal(odd('status.todo'), en('status.todo'));
});

test('{name} in a string is filled from the second argument', () => {
  const zh = wordsFor('zh-CN');
  assert.equal(zh('common.blocked', { task: 't-aaaaaa' }), '等t-aaaaaa');
});

test('the words are made once per language: the same function comes back', () => {
  assert.equal(wordsFor('en'), wordsFor('en'));
  assert.equal(wordsFor('zh-CN'), wordsFor('zh-CN'));
  assert.equal(wordsFor('unknown-lang'), wordsFor('en'), 'a fallback shares the en words');
});
