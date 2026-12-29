import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cueRule, readVtt, type Vtt } from '../model.ts';
import { keywordCount, keywordLook, withKeywordLook, withNamed, withPicked, withoutKeywords } from './caption-keywords.ts';

const track = (style: string, ...lines: string[]): Vtt => readVtt(`WEBVTT\n\n${style ? `STYLE\n${style}\n\n` : ''}${lines.map((l, i) => `c${i + 1}\n00:00:0${i}.000 --> 00:00:0${i + 1}.000\n${l}\n`).join('\n')}`);
const texts = (vtt: Vtt) => vtt.cues.map((c) => c.text);

test('the first keyword gives them a look, one the words do not have themselves; the look is one for all', () => {
  const vtt = track('::cue { color: #fff; }', '五官看着都更立体舒展', '明天算了');
  const one = withPicked(vtt, new Map([['c1', new Set([0, 1])]]), true);
  assert.deepEqual(texts(one), ['<c.em>五官</c>看着都更立体舒展', '明天算了']);
  assert.deepEqual(cueRule(one, '::cue(.em)'), { color: '#ffd400' });
  assert.equal(keywordCount(one), 1);
  const big = withKeywordLook(one, { color: '#f00', size: 130 });
  assert.deepEqual(keywordLook(big), { color: '#f00', size: 130 });
  assert.equal(cueRule(big, '::cue(.em)')['font-size'], '1.3em');
  assert.equal(cueRule(withKeywordLook(big, { size: 100 }), '::cue(.em)')['font-size'], undefined);
  const none = withoutKeywords(big);
  assert.deepEqual(texts(none), texts(vtt));
  assert.deepEqual(keywordLook(none), { color: '#f00', size: 130 }, 'kept for the next ones');
  assert.notEqual(keywordLook(track('::cue { --color: #ffe14d; }', 'a')).color, '#ffd400', 'yellow words');
});

test('words named by an agent are marked where they are said; a line the person marked is left as it is', () => {
  const vtt = track('', '减脂最难的从来不是嘴馋', '<c.em>明天</c>算了', '时间久了');
  const next = withNamed(vtt, new Map([[1, ['最难的', '不在这里']], [2, ['算了']], [9, ['没有这句']]]));
  assert.deepEqual(texts(next), ['减脂<c.em>最难的</c>从来不是嘴馋', '<c.em>明天</c>算了', '时间久了']);
});

test('a keyword keeps its color as words light one by one, and gives way to the ink of a box behind them', () => {
  const rules = (vtt: Vtt) => [...vtt.styles.join('\n').matchAll(/::cue\((.*?)\)/g)].map((m) => m[1]);
  assert.deepEqual(rules(withKeywordLook(track('::cue(:past) { color: #ff0; }', 'a'), {})), [':past', '.em']);
  assert.deepEqual(rules(withKeywordLook(track('::cue(:past) { background: #ff0; color: #000; }', 'a'), {})), ['.em', ':past']);
});
