import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cssRules, cueNodes, cuePlain, indexCues, timedText } from './captions.mjs';

test('caption lookup matches file order through long overlaps, equal starts, gaps and backward seeks', () => {
  const a = { start: 0, end: 12 }, b = { start: 1, end: 2 }, c = { start: 1, end: 4 }, d = { start: 13, end: 15 };
  for (const cues of [[], [a, b, c, d], [d, b, a, c]]) {
    const at = indexCues(cues);
    for (const t of [14, 1.5, 4, 0, -1, 2, 1, 12, 12.5, 13, 15, 3]) {
      assert.deepEqual([...at(t)], cues.filter((cue) => cue.start <= t && t < cue.end));
    }
  }
});

test('caption playback reuses a set only until the next cue starts or ends, including gaps and out-of-order tracks', () => {
  const a = { start: 0, end: 3 }, b = { start: 1, end: 2 }, c = { start: 5, end: 6 };
  for (const cues of [[a, b, c], [c, b, a]]) {
    const at = indexCues(cues);
    const first = at(.25);
    assert.equal(at(.75), first);
    assert.deepEqual([...at(1)], cues.filter(cue => cue !== c));
    assert.deepEqual([...first], [a]);
    assert.deepEqual([...at(2)], [a]);
    assert.equal(at(3), at(4));
    assert.deepEqual([...at(5)], [c]);
    assert.deepEqual([...at(1.5)], cues.filter(cue => cue !== c));
  }
});

test('words with no times timed across their cue by their length: a Chinese character each, a word each, spaces kept', () => {
  const zh = timedText('你好，世界', 1, 3);
  assert.equal(cuePlain(zh), '你好，世界');
  const times = (text) => cueNodes(text).filter((n) => n.type === 'text' && n.t != null).map((n) => n.t);
  assert.deepEqual(times(zh), [1, 1.475, 1.95, 2.425], 'a punctuation mark goes with the character before it');
  const en = timedText('Hello there & you', 0, 2);
  assert.equal(cuePlain(en), 'Hello there & you');
  const t = times(en);
  assert.equal(t.length, 4);
  assert.equal(t[0], 0);
  assert.ok(t.every((x, i) => i === 0 || x > t[i - 1]), 'in order');
  assert.ok(t[3] < 1.9, 'the last before the cue ends');
  assert.equal(timedText('', 0, 1), '');
});

test('a style sheet made to be slow (thousands of comments never closed) is read at once, its comments dropped as before', () => {
  const started = performance.now();
  assert.deepEqual(cssRules('/*a'.repeat(100_000)), []);
  assert.ok(performance.now() - started < 2000, `read in ${Math.round(performance.now() - started)} ms`);
  /* a comment dropped; one never closed stays with what follows it */
  assert.deepEqual(cssRules('::cue { color: red } /* a { b } */ ::cue(#b) { color: blue } /* open x { y }'), [
    { prelude: '::cue', block: ' color: red ' }, { prelude: '::cue(#b)', block: ' color: blue ' }, { prelude: '/* open x', block: ' y ' },
  ]);
});
