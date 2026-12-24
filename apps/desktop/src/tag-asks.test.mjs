import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { askOf } from '../chat/src/lib/tag-asks.ts';

const of = (kind, owner = 'library') => ({ kind, owner });
const ASKED = [of('role'), of('brand'), of('connector'), of('watched'), of('voice', 'studio'), of('filter'), of('clip', 'edit'), of('region', 'screening')];

test('a tag alone is asked about by what it is; with words beside it, or without one, nothing is', () => {
  assert.deepEqual(ASKED.map((one) => askOf(' ', 1, one)), ['askRole', 'askBrand', 'askConnector', 'askWatched', 'askVoice', 'askReady', 'askOther', 'askChange']);
  assert.equal(askOf('on the third shot', 1, of('filter')), null);
  assert.equal(askOf('', 0, undefined), null);
  assert.equal(askOf('', 1, undefined), null, "a skill's tag says what it does itself");
});

test('every question is there in every language', () => {
  const locales = new URL('../chat/src/i18n/locales/', import.meta.url);
  for (const file of ['en-US.ts', 'zh-CN.ts', 'ja.ts', 'ko.ts', 'es.ts']) {
    const words = readFileSync(new URL(file, locales), 'utf8');
    for (const one of ASKED) assert.match(words, new RegExp(`^ {4}${askOf('', 1, one)}: "[^"]+",$`, 'm'), `${file}: ${askOf('', 1, one)}`);
  }
});
