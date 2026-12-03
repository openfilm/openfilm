import { test } from 'node:test';
import assert from 'node:assert/strict';
import { TEXT_DEFAULTS, currentOf, moveRuns, runValue, styleRuns, textRuns, textVars, textWords, tidyRuns, withLook, withMotion, withoutRunKeys, withRuns, withVars, withWords } from './text-look.ts';

const clip = [{ fade: [0.2, 0] }, { at: ':root', style: { '--clip-length': '3s', '--color': 'red', '--stroke': '0.1em', '--size': '9vw', '--in': 'pop' } }, { at: '.t', text: 'Hi' }];

test('a text clip reads its own variables over the page\'s, and its words', () => {
  const vars = textVars(clip);
  assert.equal(vars['--color'], 'red');
  assert.equal(vars['--weight'], TEXT_DEFAULTS['--weight']);
  assert.equal(textWords(clip), 'Hi');
  assert.equal(textWords([]), null);
});

test('a look takes the last look off (not the size, the motions or the length) and puts its own on', () => {
  const next = withLook(clip, { '--color': 'transparent', '--fill': 'linear-gradient(red, blue)' });
  assert.deepEqual(next[1], { at: ':root', style: { '--clip-length': '3s', '--size': '9vw', '--in': 'pop', '--color': 'transparent', '--fill': 'linear-gradient(red, blue)' } });
  assert.deepEqual(next[0], { fade: [0.2, 0] });
});

test('a motion replaces only its own slot', () => {
  const next = withMotion(clip, 'in', { '--in': 'fade', '--in-time': '0.6s' });
  assert.equal(next[1].style['--in'], 'fade');
  assert.equal(next[1].style['--color'], 'red');
  const none = withMotion(clip, 'out', { '--out': 'sink', '--out-time': '0.5s' });
  assert.equal(none[1].style['--out'], 'sink');
  assert.equal(none[1].style['--in'], 'pop');
});

test('variables set and taken away; an entry left empty goes; words set and cleared', () => {
  assert.deepEqual(withVars([{ at: ':root', style: { '--color': 'red' } }], {}, ['--color']), []);
  assert.deepEqual(withVars(undefined, { '--size': '5vw' }), [{ at: ':root', style: { '--size': '5vw' } }]);
  assert.equal(textWords(withWords(clip, 'Bye')), 'Bye');
  assert.equal(textWords(withWords(clip, '')), null);
  /* the line named by its path (typed in place on the picture): read as its words, and given up when they are set */
  const typed = [{ at: 'body > div.stage > div.box > span.t', text: 'Typed' }, { at: '.t', text: 'Default text' }];
  assert.equal(textWords(typed.slice(0, 1)), 'Typed');
  assert.deepEqual(withWords(typed, 'New'), [{ at: '.t', text: 'New' }]);
  assert.deepEqual(withWords([], 'New'), [{ at: '.t', text: 'New' }]);
});

test('the inspector lights the look or motion the clip has now', () => {
  const looks = [{ id: 'a', vars: { '--color': 'red', '--stroke': '0.1em' } }, { id: 'b', vars: { '--color': 'blue' } }];
  assert.equal(currentOf(textVars(clip), looks, ['--color', '--stroke'])?.id, 'a');
  assert.equal(currentOf(textVars(clip), looks.slice(1), ['--color', '--stroke']), null);
});

/* the report of 2026-12-01: "走行政序列 · 九级到一级", its first two characters in another font and size */
const line = '走行政序列 · 九级到一级';
const big = { fontFamily: "'ZCOOL KuaiLe', sans-serif", fontSize: '1.5em' };
const styled = [{ at: ':root', style: { '--size': '40vh' } }, { at: '.t', text: line, runs: [{ from: 0, to: 2, style: big }] }];

test('two characters styled apart: set on the words, read back, the rest of the line untouched', () => {
  const runs = styleRuns([], [...line].length, 0, 2, big);
  assert.deepEqual(runs, [{ from: 0, to: 2, style: big }]);
  assert.deepEqual(withRuns([{ at: '.t', text: line }], runs), [{ at: '.t', text: line, runs }]);
  assert.deepEqual(textRuns(styled), runs);
  /* one more key on one of them: two stretches; taken off again: one */
  const two = styleRuns(runs, [...line].length, 1, 2, { color: '#ffd400' });
  assert.deepEqual(two, [{ from: 0, to: 1, style: big }, { from: 1, to: 2, style: { ...big, color: '#ffd400' } }]);
  assert.deepEqual(styleRuns(two, [...line].length, 1, 2, { color: null }), runs);
  /* every key taken off: no runs, and the entry goes back to the words alone */
  assert.deepEqual(withRuns(styled, styleRuns(runs, [...line].length, 0, 2, { fontFamily: null, fontSize: null }))[1], { at: '.t', text: line });
  /* a whole-line change takes that key off every stretch */
  assert.deepEqual(textRuns(withoutRunKeys(styled, ['fontSize'])), [{ from: 0, to: 2, style: { fontFamily: big.fontFamily } }]);
  assert.deepEqual(withoutRunKeys(styled, ['fontSize', 'fontFamily'])[1], { at: '.t', text: line });
});

test('what a stretch has: its own, the line\'s where it has none, null where they differ; a caret reads all of it', () => {
  const runs = textRuns(styled), n = [...line].length;
  assert.equal(runValue(runs, n, 0, 2, 'fontSize', '1em'), '1.5em');
  assert.equal(runValue(runs, n, 2, 5, 'fontSize', '1em'), '1em');
  assert.equal(runValue(runs, n, 1, 3, 'fontSize', '1em'), null);
  assert.equal(runValue(runs, n, 4, 4, 'fontSize', '1em'), null, 'no characters: the whole line, which differs');
  assert.equal(runValue([], n, 4, 4, 'color', '#fff'), '#fff');
});

test('runs keep to their characters as the words change, as a text editor does', () => {
  const runs = [{ from: 0, to: 2, style: big }];
  /* typed after the stretch: the new character takes its look; before it, at the start: it too (the first one's) */
  assert.deepEqual(moveRuns(line, '走行!政序列 · 九级到一级', runs), [{ from: 0, to: 3, style: big }]);
  assert.deepEqual(moveRuns(line, '!走行政序列 · 九级到一级', runs), [{ from: 0, to: 3, style: big }]);
  /* typed later in the line: the stretch stays where it is; text before it moves it */
  assert.deepEqual(moveRuns(line, '走行政序列 · 九级到一级。', runs), runs);
  const later = [{ from: 8, to: 10, style: big }];
  assert.deepEqual(moveRuns(line, '新' + line, later), [{ from: 9, to: 11, style: big }]);
  /* typed right before a stretch that is not at the start: the character before's look (none) */
  assert.deepEqual(moveRuns(line, line.slice(0, 8) + '新' + line.slice(8), later), [{ from: 9, to: 11, style: big }]);
  /* typed over it: the new words take its look; part of it taken out: the rest keeps it */
  assert.deepEqual(moveRuns(line, '奔跑政序列 · 九级到一级', runs), [{ from: 0, to: 2, style: big }]);
  assert.deepEqual(moveRuns(line, '走政序列 · 九级到一级', runs), [{ from: 0, to: 1, style: big }]);
  /* all of it taken out: no run */
  assert.deepEqual(moveRuns(line, '政序列 · 九级到一级', runs), []);
  /* characters beyond one UTF-16 unit count as one */
  assert.deepEqual(moveRuns('😀走行', '😀走行!', [{ from: 1, to: 3, style: big }]), [{ from: 1, to: 4, style: big }]);
});

test('new words keep the runs with their characters; no words, no runs', () => {
  const next = withWords(styled, '走行政序列 · 一级到九级');
  assert.deepEqual(next.find((o) => o.at === '.t'), { at: '.t', text: '走行政序列 · 一级到九级', runs: [{ from: 0, to: 2, style: big }] });
  assert.deepEqual(withWords(styled, '').find((o) => o.at === '.t'), undefined);
  /* words typed in place on the picture (the line named by its path): the runs moved to the words' one entry */
  const typed = [{ at: 'body > div.stage > div.box > span.t', text: line, runs: [{ from: 0, to: 2, style: big }] }];
  assert.deepEqual(withWords(typed, line + '!'), [{ at: '.t', text: line + '!', runs: [{ from: 0, to: 2, style: big }] }]);
});

test('runs tidied: cut to the words, overlapping ones split with the later on top, alike neighbours joined', () => {
  assert.deepEqual(tidyRuns([{ from: 0, to: 3, style: { color: 'red' } }, { from: 2, to: 9, style: { color: 'blue' } }], 5),
    [{ from: 0, to: 2, style: { color: 'red' } }, { from: 2, to: 5, style: { color: 'blue' } }]);
  assert.deepEqual(tidyRuns([{ from: 0, to: 1, style: { color: 'red' } }, { from: 1, to: 2, style: { color: 'red' } }], 5), [{ from: 0, to: 2, style: { color: 'red' } }]);
});
