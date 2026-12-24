import assert from 'node:assert/strict';
import { test } from 'node:test';
import { NAMES } from './library-names.ts';

test('a look for words is called one thing, its own, in every language', () => {
  for (const lang of ['en', 'zh-CN', 'ja', 'ko', 'es'] as const) {
    const names = Object.values(NAMES).map((name) => name[lang]?.trim());
    assert.ok(names.every(Boolean), lang);
    assert.equal(new Set(names).size, names.length, lang);
  }
  for (const cid of Object.keys(NAMES)) assert.match(cid, /^text\/[a-z-]+$/);
});
