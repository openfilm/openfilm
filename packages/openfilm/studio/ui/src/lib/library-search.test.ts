import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { LibraryItem } from './library.ts';
import { answers, conditionWord, findFiles, findItems, groupOf, isCondition, meets, narrowed, parseSearch, toggleCondition, whyFound, type Condition } from './library-search.ts';
import type { OwnFile } from './library-wall.ts';

const NOW = new Date(2026, 11, 22, 15).getTime();
const file = (path: string, more: Partial<OwnFile> = {}): OwnFile => ({ path: `saved/${path}`, name: path.split('/').at(-1)!, dir: path.split('/').slice(0, -1).join('/'), kind: 'image', size: 1, mtimeMs: NOW, takenMs: NOW, ...more }) as OwnFile;
const none = { starred: new Set<string>(), now: NOW };

test('conditions are told from words, in the language of the app, wherever they stand', () => {
  assert.deepEqual(parseSearch('竖屏  海边 没用过', 'zh-CN'), { conditions: ['tall', 'unused'], words: ['海边'] });
  assert.deepEqual(parseSearch('beach Under 10 s vertical', 'en'), { conditions: ['short', 'tall'], words: ['beach'] });
  /* a word that only holds one is a word */
  assert.deepEqual(parseSearch('视频素材', 'zh-CN'), { conditions: [], words: ['视频素材'] });
  assert.deepEqual(parseSearch('   ', 'zh-CN'), { conditions: [], words: [] });
});

test('a condition pressed is one typed, pressed again it is taken out', () => {
  assert.equal(toggleCondition('海边', 'tall', 'zh-CN'), '竖屏 海边');
  assert.equal(toggleCondition('竖屏 海边', 'tall', 'zh-CN'), '海边');
  assert.equal(toggleCondition('竖屏 没用过 海边', 'wide', 'zh-CN'), '竖屏 没用过 横屏 海边');
});

test('files answer by name, folder, note and what took them; those named so come first', () => {
  const files = [file('海边/IMG_1.jpg', { takenMs: NOW }), file('旅行/海边日落.jpg', { takenMs: NOW - 5 }), file('旅行/b.jpg', { note: '海边的狗' }), file('产品/c.jpg')];
  assert.deepEqual(findFiles(files, parseSearch('海边', 'zh-CN'), none).map((one) => one.name), ['海边日落.jpg', 'IMG_1.jpg', 'b.jpg']);
  assert.deepEqual(findFiles([file('a.mov', { by: 'Apple iPhone 17 Pro' })], parseSearch('iphone', 'zh-CN'), none).length, 1);
});

test('what each condition means', () => {
  const tall = file('a.jpg', { w: 900, h: 1600 });
  const is = (one: OwnFile, id: Condition, known = none) => meets(one, id, known);
  assert.equal(is(tall, 'tall'), true);
  assert.equal(is(tall, 'wide'), false);
  assert.equal(is(file('a.mov', { by: 'Apple iPhone 17 Pro' }), 'phone'), true);
  assert.equal(is(file('a.mp4', { by: 'DJI FC3582' }), 'camera'), false);
  assert.equal(is(file('a.mp4', { by: 'DJI FC3582' }), 'drone'), true);
  assert.equal(is(file('a.jpg', { used: ['p1'] }), 'unused'), false);
  assert.equal(is(file('a.jpg', { takenMs: NOW - 86400e3 }), 'yesterday'), true);
  assert.equal(is(file('a.jpg'), 'starred', { ...none, starred: new Set(['saved/a.jpg']) }), true);
  assert.deepEqual((['wide', 'pano', 'square'] as const).map((id) => is(file('a.jpg', { w: 3000, h: 1000 }), id)), [true, true, false]);
  assert.equal(is(file('a.jpg', { w: 1000, h: 1000 }), 'square'), true);
  assert.deepEqual([9_000, 10_000, 59_000, 60_000].map((durationMs) => (['short', 'mid', 'long'] as const).find((id) => is(file('a.mp4', { durationMs }), id))), ['short', 'mid', 'mid', 'long']);
  assert.deepEqual((['month', 'earlier', 'on:2026-11', 'on:2026', 'on:2025'] as const).map((id) => is(file('a.jpg', { takenMs: new Date(2026, 10, 30, 23).getTime() }), id)), [false, true, true, true, false]);
  assert.deepEqual((['own', 'made', 'free'] as const).map((id) => [file('a.jpg'), file('b.jpg', { made: true }), file('c.jpg', { from: { credit: 'x' } })].findIndex((one) => is(one, id))), [0, 1, 2]);
  assert.equal(meets(file('a.jpg'), 'sees:ocean', { ...none, sees: () => new Set(['ocean']) }), true);
  assert.equal(is(file('a.jpg'), 'sees:ocean'), false);
  assert.deepEqual((['color:blue', 'color:red'] as const).map((id) => is(file('a.jpg'), id, { ...none, colors: () => new Set(['blue', 'white']) })), [true, false]);
  assert.equal(is(file('a.jpg'), 'color:blue'), false);
  assert.deepEqual((['en', 'zh-CN', 'ja', 'ko', 'es'] as const).map((lang) => conditionWord('color:blue', lang)), ['blue', '蓝色', '青', '파란색', 'azul']);
  assert.equal(conditionWord('drone', 'ko'), '드론');
});

test('a month and a year are told as they are said', () => {
  const told = (query: string, lang: string) => parseSearch(query, lang, NOW).conditions;
  assert.deepEqual(told('2026年10月 海边', 'zh-CN'), ['on:2026-10']);
  assert.deepEqual(told('没用过 2025年', 'zh-CN'), ['unused', 'on:2025']);
  assert.deepEqual(told('3月', 'zh-CN'), ['on:2026-03']);
  assert.deepEqual(parseSearch('Sept 2025 beach', 'en', NOW), { conditions: ['on:2025-09'], words: ['beach'] });
  assert.deepEqual(told('in 2025', 'en'), ['on:2025']);
  assert.deepEqual(told('2026년 1월', 'ko'), ['on:2026-01']);
  assert.deepEqual(told('octubre de 2026', 'es'), ['on:2026-10']);
  /* a number alone is a word: a folder may be called so */
  assert.deepEqual(parseSearch('2025', 'zh-CN', NOW), { conditions: [], words: ['2025'] });
  for (const lang of ['en', 'zh-CN', 'ja', 'ko', 'es']) for (const id of ['on:2026-05', 'on:2025', 'square', 'mid', 'made', 'used'] as const) assert.deepEqual(told(conditionWord(id, lang), lang), [id], `${lang} ${id}`);
});

test('any of one group will do, of different groups all are asked', () => {
  const files = [file('a.jpg', { w: 900, h: 1600 }), file('b.jpg', { w: 1000, h: 1000, used: ['p'] }), file('c.jpg', { w: 1600, h: 900 }), file('d.jpg', { w: 1000, h: 1000 })];
  const names = (conditions: Condition[]) => narrowed(files, conditions, none).map((one) => one.name);
  assert.deepEqual(names(['tall', 'square']), ['a.jpg', 'b.jpg', 'd.jpg']);
  assert.deepEqual(names(['tall', 'square', 'unused']), ['a.jpg', 'd.jpg']);
  assert.deepEqual(names([]).length, 4);
  assert.equal(groupOf('on:2026-10'), 'day');
  assert.equal(groupOf('color:blue'), 'color');
  assert.deepEqual(['tall', 'on:2026-10', 'on:2026-13', 'sees:ocean', 'blurry', 'color:teal', 'color:mauve'].map(isCondition), [true, true, false, true, false, true, false]);
});

test('a thing of the library is found by its name in any language and by what it feels like, its name first', () => {
  const item = (id: string, name: Record<string, string>, tags: string[]) => ({ id, name, tags, cat: 'music', kind: 'sound', group: 'g' }) as unknown as LibraryItem;
  const items = [item('a', { en: 'Long Road', 'zh-CN': '长路' }, ['warm']), item('b', { en: 'Warm Hands', 'zh-CN': '暖手' }, ['calm'])];
  assert.deepEqual(findItems(items, ['warm']).map((one) => one.id), ['b', 'a']);
  assert.deepEqual(findItems(items, ['温暖']).map((one) => one.id), ['a']);
  assert.deepEqual(findItems(items, ['长路']).map((one) => one.id), ['a']);
  assert.deepEqual(findItems(items, []), []);
});

test('files that answer, by why they do: their name, the folder they are in, what was written of them', () => {
  const files = [file('旅行/海边日落.jpg'), file('海边/一月/IMG_1.jpg'), file('海边/IMG_2.jpg'), file('旅行/b.jpg', { note: '海边的狗' }), file('旅行/c.jpg', { by: '海边 X100' })];
  const why = whyFound(files, ['海边']);
  assert.deepEqual(why.named.map((one) => one.name), ['海边日落.jpg']);
  assert.deepEqual(why.folders.map((one) => [one.dir, one.name, one.files.length]), [['海边', '海边', 2]]);
  assert.deepEqual([why.noted, why.taken].map((list) => list.map((one) => one.name)), [['b.jpg'], ['c.jpg']]);
  /* one word in the folder, the other in the name */
  assert.deepEqual(whyFound([file('海边/2026/日落.jpg')], ['海边', '日落']).folders.map((one) => one.dir), ['海边']);
  assert.equal(answers(['Warm', '讲故事'], 'warm · 讲故事'), true);
  assert.equal(answers([], 'anything'), false);
});
