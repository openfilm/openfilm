import assert from 'node:assert/strict';
import { test } from 'node:test';
import { TRIES, triesFor } from './home-tries.ts';
import { partsOf, thingsFor } from './home-page.ts';
import { SCENES } from './scene-cards.ts';

const LANGUAGES = ['zh-CN', 'en', 'ja', 'ko', 'es'] as const;

test('every skill of OpenFilm\'s own that stands on the home at first has something to say to it, in every language', () => {
  for (const language of LANGUAGES) for (const { kind, id } of thingsFor(language).map(partsOf)) {
    if (kind !== 'scene') continue;
    const tries = triesFor(SCENES.find((scene) => scene.id === id)!, language);
    assert.ok(tries.length >= 2 && tries.length <= 3, `${id} in ${language}`);
  }
});

test('what is written here is of skills there are, each line once and short enough for a row', () => {
  for (const [id, words] of Object.entries(TRIES)) {
    assert.ok(SCENES.some((scene) => scene.id === id), id);
    for (const language of LANGUAGES) {
      assert.equal(new Set(words[language]).size, words[language].length, `${id} in ${language}`);
      for (const line of words[language]) assert.ok(line.length <= 80 && !/[.。]$/.test(line), line);
    }
  }
});

test('one that takes a line of words has the one its card shows, in the person\'s own language or not at all', () => {
  const why = SCENES.find((scene) => scene.id === 'explain-why')!;
  assert.deepEqual(triesFor(why, 'zh-CN'), [why.words['zh-CN']![3]]);
  assert.deepEqual(triesFor({ id: 'made-up', words: { en: ['A', 'b'] } }, 'en'), []);
});
