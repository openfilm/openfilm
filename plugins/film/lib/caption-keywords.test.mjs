import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cuePlain } from './captions.mjs';
import { carryLooks, keywordUnits, keywordsOf, pickKeywords, unitsNamed, withKeywords } from './caption-keywords.mjs';

const keyed = (text) => { const on = keywordsOf(text); return [...cuePlain(text)].map((ch, i) => (on[i] ? ch : '·')).join(''); };
const pick = (text, words, on = true) => pickKeywords(text, unitsNamed(cuePlain(text), words), on);

test('a caption\'s words picked as keywords are a class on them, side by side as one, and taken off again', () => {
  const line = '五官看着都更立体舒展';
  const one = pick(line, ['五官', '立体舒展']);
  assert.equal(one, '<c.em>五官</c>看着都更<c.em>立体舒展</c>');
  assert.equal(pick(one, ['立体']), one, 'picked already: as it was');
  assert.equal(pick(one, ['立体'], false), '<c.em>五官</c>看着都更立体<c.em>舒展</c>');
  assert.equal(pick(one, ['五官', '立体舒展'], false), line);
  /* words with spaces: whole words, the space between two of them theirs, a mark after the last not */
  assert.equal(pick('This is a big deal, really.', ['big deal']), 'This is a <c.em>big deal</c>, really.');
  assert.deepEqual(keywordUnits('It\'s 3.5% off，真的 AI-made').map((u) => u.text), ['It\'s', '3.5%', 'off', '真', '的', 'AI', 'made'].flatMap((w) => (w === 'AI' ? ['AI-made'] : w === 'made' ? [] : [w])));
  assert.equal(pick('A &amp; B &lt;ok&gt;', ['B']), 'A &amp; <c.em>B</c> &lt;ok&gt;');
});

test('a keyword named is found where it is said, whole words only, in any case; one not said is nothing', () => {
  assert.deepEqual([...unitsNamed('The cat scattered cats. Cat!', ['cat'])], [1, 4]);
  assert.deepEqual([...unitsNamed('减脂根本不用饿到难受', ['不用饿', '运动'])], [4, 5, 6]);
  assert.deepEqual([...unitsNamed('没有', ['', ' '])], []);
});

test('timed words keep their times: each keyword opens after its own, inside who says it, beside other looks', () => {
  const timed = '<v Ana><00:00:01.000>五<00:00:01.200>官<00:00:01.400>好</v>';
  const one = pick(timed, ['五官']);
  assert.equal(one, '<v Ana><00:00:01.000><c.em>五</c><00:00:01.200><c.em>官</c><00:00:01.400>好</v>');
  assert.equal(pick(one, ['五官'], false), timed);
  assert.equal(pick('<c.big>五官</c>好', ['官好']), '<c.big>五<c.em>官</c></c><c.em>好</c>');
  assert.equal(withKeywords('<c.big.em>五官</c>好', [false, false, false]), '<c.big>五官</c>好');
});

test('captions written again of the speech keep the looks their words had', () => {
  const cue = (id, text) => ({ id, start: 0, end: 1, settings: '', text });
  const said = (was, now) => carryLooks(was.map((t, i) => cue(`c${i + 1}`, t)), now.map((t, i) => cue(`c${i + 1}`, t))).map((c) => c.text);
  /* the same lines at other times; a line said twice, marked once */
  assert.deepEqual(said(['<c.em>好</c>的', '好的', '今天<b>算了</b>'], ['<00:00:05.000>好<00:00:05.100>的', '好的', '今天算了']),
    ['<00:00:05.000><c.em>好</c><00:00:05.100>的', '好的', '今天<b>算了</b>']);
  /* a cut took words out of a line, or made two of it; a line of other words has none */
  assert.deepEqual(said(['减脂<c.em>最难的</c>从来不是嘴馋'], ['减脂最难的不是嘴馋', '你好吗']), ['减脂<c.em>最难的</c>不是嘴馋', '你好吗']);
  assert.deepEqual(said(['减脂<c.em>最难的</c>从来不是<c.em>嘴馋</c>'], ['减脂最难的', '从来不是嘴馋']).map(keyed), ['··最难的', '····嘴馋']);
  const same = [cue('c1', '一样')];
  assert.deepEqual(carryLooks(same, same), same);
});

test('reflowing the same speech carries every keyword across joins and single-word splits', () => {
  const cues = (lines) => lines.map((text, i) => ({ id: 'c' + i, start: i, end: i + 1, settings: '', text }));
  const reflow = (was, now) => carryLooks(cues(was), cues(now)).map(c => c.text);
  assert.deepEqual(reflow(['<c.em>红色</c>的车', '<c.em>绿色</c>的灯'], ['红色的车绿色的灯']),
    ['<c.em>红色</c>的车<c.em>绿色</c>的灯']);
  assert.deepEqual(reflow(['<c.em>Five</c> cars'], ['<00:00:00.100>Five', 'cars']),
    ['<00:00:00.100><c.em>Five</c>', 'cars']);
  assert.deepEqual(reflow(['<c.em>New York</c>', '🛩 <b>again</b>'], ['New\nYork 🛩', 'again']),
    ['<c.em>New\nYork</c> 🛩', '<b>again</b>']);
  assert.deepEqual(reflow(['<c.em>yes</c> yes <c.em>yes</c>'], ['<b>yes</b>', 'yes', 'yes']),
    ['<b>yes</b>', 'yes', '<c.em>yes</c>']);
});
