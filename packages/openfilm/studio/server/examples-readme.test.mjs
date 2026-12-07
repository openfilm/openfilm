/**
 * A film's 说明 as the Community's index carries it (examples.mjs readmeOf): passed on to its page as it is, the
 * languages it was also written in with it; one not well formed, or an index without it (a Community of before), none.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readExamples } from './examples.mjs';

const film = (readme) => ({ owner: 'mira', name: 'night', title: 'Night', via: 'openfilm', hosted: { manifest: 'a'.repeat(64) }, ...(readme === undefined ? {} : { readme }) });

test('a film\'s 说明 from the index reaches its page; one not well formed, or none, is left out', () => {
  const readme = { text: '# Night\n\nRain on a window.', whole: false, languages: ['ja', 'zh-CN'] };
  assert.deepEqual(readExamples({ examples: [film(readme)] })[0]?.readme, readme);
  assert.deepEqual(readExamples({ examples: [film({ text: 'All of it.', whole: true, languages: ['zh-CN', 'not a language', 7, 'zh-CN'] })] })[0]?.readme, { text: 'All of it.', whole: true, languages: ['zh-CN'] });
  for (const bad of [undefined, null, 'text', { text: '', whole: true }, { text: 'x' }, { text: 'x'.repeat(8001), whole: false }, { text: 7, whole: true }]) {
    assert.equal(readExamples({ examples: [film(bad)] })[0]?.readme, undefined, JSON.stringify(bad));
  }
});
