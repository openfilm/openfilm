import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { LibraryVoice } from './library-voices.ts';
import { inOrder, languageName, mannersOf, usesOf, voiceFinds } from './voice-words.ts';

const voice = (over: Partial<LibraryVoice>): LibraryVoice => ({ provider: 'x', id: 'a', name: 'Ana', description: null, gender: 'f', age: null, language: 'en-US', accent: null, tags: [], sample: null, ...over });

test('how a voice sounds: its tags before its description, two words, in the person’s language', () => {
  const one = voice({ tags: ['Calm and Trustworthy', 'narrative story'], description: 'A deep, warm voice.' });
  assert.deepEqual(mannersOf(one, 'zh-CN'), ['平静', '温暖']);
  assert.deepEqual(mannersOf(one, 'en'), ['Calm', 'Warm']);
  assert.deepEqual(mannersOf(voice({ tags: ['Taiwanese Query Specialist'] }), 'zh-CN'), []);
  /* a word inside another is not it: "software" is not soft */
  assert.deepEqual(mannersOf(voice({ description: 'For software demos' }), 'en'), []);
});

test('what it is for, by an English service’s words and a Chinese one’s', () => {
  assert.deepEqual(usesOf(voice({ tags: ['narrative story', 'casual'] })), ['story', 'chat']);
  assert.deepEqual(usesOf(voice({ tags: ['视频配音', '指令遵循'] })), ['video']);
});

test('in Chinese the voices people know from other apps come first, then what their service picks out, then the most used', () => {
  const doubao = (id: string, tags: string[] = [], language = 'zh-CN') => voice({ id, provider: 'doubao', language, tags });
  const voices = [voice({ id: 'used', uses: 9 }), doubao('english', [], 'en-US'), voice({ id: 'picked', featured: true }), doubao('home'), doubao('known', ['抖音同款']), doubao('known twice', ['抖音同款', '剪映同款'])];
  assert.deepEqual(inOrder(voices).map((one) => one.id), ['known twice', 'known', 'home', 'picked', 'used', 'english']);
  assert.equal(voices[0]!.id, 'used', 'what was given stays as it was');
});

test('one that speaks a dialect says so before anything else', () => {
  assert.deepEqual(mannersOf(voice({ tags: ['gentle', '四川话'], language: 'zh-CN' }), 'zh-CN'), ['四川话', '温柔']);
  assert.deepEqual(mannersOf(voice({ tags: ['粤语'], language: 'zh-CN' }), 'en'), ['Cantonese']);
});

test('it is found by what it is shown as', () => {
  assert.equal(languageName('zh', 'zh-CN'), '中文');
  const finds = voiceFinds(voice({ tags: ['gentle'], language: 'zh-CN' }), 'zh-CN');
  assert.ok(finds.includes('温柔') && finds.includes('中文') && finds.includes('ana'));
});
