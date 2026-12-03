import { test } from 'node:test';
import assert from 'node:assert/strict';
import { languageName, sameLanguage, translateLanguageFor } from './translate-to.ts';

test('the computer\'s first language is the one translated into, Chinese by its script', () => {
  assert.equal(translateLanguageFor(['de-DE', 'en-US']), 'de', 'a language the app is not in');
  assert.equal(translateLanguageFor(['zh-Hant-TW']), 'zh-TW');
  assert.equal(translateLanguageFor(['zh-HK', 'en']), 'zh-TW');
  assert.equal(translateLanguageFor(['zh', 'en']), 'zh-CN');
  assert.equal(translateLanguageFor(['zh-Hans-CN']), 'zh-CN');
  assert.equal(translateLanguageFor(['nb-NO']), 'no');
  assert.equal(translateLanguageFor(['is-IS', 'en']), 'is', 'one not listed is still its own');
  assert.equal(translateLanguageFor([]), null);
});

test('the same language to read: 简体 and 繁體 apart, others by their base', () => {
  assert.ok(sameLanguage('en', 'en-GB'));
  assert.ok(sameLanguage('zh-CN', 'zh'));
  assert.ok(!sameLanguage('zh-CN', 'zh-TW'));
  assert.ok(!sameLanguage('de', 'en'));
  assert.ok(!sameLanguage(null, 'en'));
});

test('a language named in the one shown, Chinese by its script', () => {
  assert.equal(languageName('de', 'zh-CN'), '德语');
  assert.equal(languageName('zh-TW', 'en'), 'Traditional Chinese');
  assert.equal(languageName('zh-CN', 'zh-CN'), '简体中文');
});
