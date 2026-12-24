import { test } from 'node:test';
import assert from 'node:assert/strict';
import { TEXT_DEFAULTS, currentOf, firstWords, hasLook, keptLook, lookOnly, moveRuns, runValue, styleRuns, textRuns, textVars, textWords, tidyRuns, withLetters, withLine, withLook, withMotion, withoutRunKeys, withRuns, withUnderline, withVars, withWords } from './text-look.ts';

const clip = [{ fade: [0.2, 0] }, { at: ':root', style: { '--clip-length': '3s', '--color': 'red', '--stroke': '0.1em', '--size': '9vw', '--in': 'pop' } }, { at: '.t', text: 'Hi' }];

test('a text clip reads its own variables over the page\'s, and its words', () => {
  const vars = textVars(clip);
  assert.equal(vars['--color'], 'red');
  assert.equal(vars['--weight'], TEXT_DEFAULTS['--weight']);
  assert.equal(textWords(clip), 'Hi');
  assert.equal(textWords([]), null);
  /* a title's lines have names of their own; what says nothing is passed over */
  assert.equal(firstWords([null, { overrides: [{ at: ':root', style: {} }] }, { overrides: [{ at: '.name', text: ' ' }, { at: '.role', text: 'Baker' }] }, { overrides: clip }]), 'Baker');
  assert.equal(firstWords([{ overrides: clip }]), 'Hi');
  assert.equal(firstWords([{}, undefined]), '');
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

test('the words\' own CSS is kept with the words, and none is where it is as the page has it', () => {
  const clip = [{ at: '.t', text: 'Hi' }, { at: ':root', style: { '--color': 'red' } }];
  const set = withVars(clip, { 'text-decoration': 'underline', 'writing-mode': 'vertical-rl', 'line-height': '1.5', '--spacing': '0.1em' });
  assert.deepEqual(set, [{ at: '.t', text: 'Hi', style: { textDecoration: 'underline', writingMode: 'vertical-rl', lineHeight: '1.5' } }, { at: ':root', style: { '--color': 'red', '--spacing': '0.1em' } }]);
  const vars = textVars(set);
  assert.equal(vars['text-decoration'], 'underline');
  assert.equal(vars['writing-mode'], 'vertical-rl');
  assert.equal(vars['text-transform'], 'none');
  assert.deepEqual(withVars(set, { 'text-decoration': 'none', 'writing-mode': 'horizontal-tb', 'line-height': '1.15' }, ['--spacing']), clip, 'as it was');
  /* the page's own words have an entry only for their CSS, and it goes with it */
  assert.deepEqual(withVars([], { 'text-transform': 'uppercase' }), [{ at: '.t', style: { textTransform: 'uppercase' } }]);
  assert.deepEqual(withVars([{ at: '.t', style: { textTransform: 'uppercase' } }], { 'text-transform': 'none' }), []);
  /* an arc of nothing is no arc */
  assert.deepEqual(withVars([], { '--arc': '30' }), [{ at: ':root', style: { '--arc': '30' } }]);
  assert.deepEqual(withVars([{ at: ':root', style: { '--arc': '30' } }], { '--arc': '0' }), []);
  /* the line named by its path, and what an agent wrote */
  const path = [{ at: 'body > div.stage > div.box > span.t', text: 'Hi', style: { lineHeight: '120%', textDecorationLine: 'underline' } }];
  assert.equal(textVars(path)['line-height'], '1.2');
  assert.equal(textVars(path)['text-decoration'], 'underline');
  assert.deepEqual(withVars(path, { 'text-decoration': 'none', 'line-height': '2' }), [{ at: path[0]!.at, text: 'Hi', style: { lineHeight: '2' } }]);
});

test('a kept look has the letters\' underline and case, and the layout where it is not as usual', () => {
  const vars = textVars([{ at: '.t', text: 'Hi', style: { textDecoration: 'underline', writingMode: 'vertical-rl' } }, { at: ':root', style: { '--color': 'red', '--size': '40vh', '--in': 'rise' } }]);
  const kept = keptLook(vars);
  assert.equal(kept['text-decoration'], 'underline');
  assert.equal(kept['text-transform'], 'none');
  assert.equal(kept['writing-mode'], 'vertical-rl');
  assert.ok(!('line-height' in kept) && !('--arc' in kept) && !('--size' in kept) && !('--in' in kept));
  assert.ok(hasLook(vars, kept));
  assert.ok(!hasLook({ ...vars, 'text-decoration': 'none' }, kept));
  /* one of the library says nothing of them: put on, they stay; it is the one on whatever they are */
  const library = { '--color': 'blue', '--stroke': '0.1em' };
  const on = withLook([{ at: '.t', text: 'Hi', style: { writingMode: 'vertical-rl' } }], lookOnly(library));
  assert.equal(textVars(on)['writing-mode'], 'vertical-rl');
  assert.ok(hasLook(textVars(on), library));
  assert.deepEqual(textVars(withLook([], kept))['writing-mode'], 'vertical-rl');
});

test('a change of the whole line is all of its characters\'', () => {
  const clip = [{ at: '.t', text: 'abcd', runs: [{ from: 0, to: 2, style: { color: 'red', fontStyle: 'italic' } }] }];
  assert.deepEqual(textRuns(withLine(clip, { '--fill': 'linear-gradient(red, blue)' })), [{ from: 0, to: 2, style: { fontStyle: 'italic' } }]);
  assert.deepEqual(textRuns(withLine(clip, { '--italic': 'normal' })), [{ from: 0, to: 2, style: { color: 'red' } }]);
  assert.deepEqual(textRuns(withLine(clip, { '--spacing': '0' })), textRuns(clip));
});

test('an underline on some characters, off some of an underlined line\'s, and the line\'s again', () => {
  const line = [{ at: '.t', text: 'abcd' }];
  const some = withUnderline(line, true, 1, 3);
  assert.deepEqual(some, [{ at: '.t', text: 'abcd', runs: [{ from: 1, to: 3, style: { textDecoration: 'underline' } }] }]);
  const all = withUnderline(some, true);
  assert.deepEqual(all, [{ at: '.t', text: 'abcd', style: { textDecoration: 'underline' } }]);
  const off = withUnderline(all, false, 1, 2);
  assert.equal(textVars(off)['text-decoration'], 'none');
  assert.deepEqual(textRuns(off), [{ from: 0, to: 1, style: { textDecoration: 'underline' } }, { from: 2, to: 4, style: { textDecoration: 'underline' } }]);
  assert.deepEqual(withUnderline(off, true, 1, 2), all, 'every one of them: the line');
  assert.deepEqual(withUnderline(all, false), line);
});

test('a change of the letters is of those picked, or of the whole line', () => {
  const line = withWords(withVars([], { '--color': '#ff0000' }), 'abcdef');
  const some = withLetters(line, 'color', '#00ff00', { from: 1, to: 3 });
  assert.deepEqual(textRuns(some), [{ from: 1, to: 3, style: { color: '#00ff00' } }]);
  assert.deepEqual(textRuns(withLetters(some, 'color', '#ff0000', { from: 1, to: 3 })), [], 'as the line has it: nothing of their own');
  const all = withLetters(some, 'color', '#0000ff', null);
  assert.equal(textVars(all)['--color'], '#0000ff');
  assert.deepEqual(textRuns(all), []);
  assert.deepEqual(textRuns(withLetters(line, 'textDecoration', 'underline', { from: 0, to: 2 })), [{ from: 0, to: 2, style: { textDecoration: 'underline' } }]);
  assert.deepEqual(textRuns(withLetters(line, 'fontSize', '1em', { from: 0, to: 2 })), []);
});

test('characters of a color of their own keep it while the colors of the fill change', () => {
  const fill = (css: string) => ({ '--color': 'transparent', '--fill': css });
  const line = withWords(withLine([], fill('linear-gradient(0deg, red, blue)')), 'abcdef');
  const some = withLetters(line, 'color', '#00ff00', { from: 0, to: 2 });
  assert.equal(textRuns(withLine(some, fill('linear-gradient(90deg, red, blue)'))).length, 1);
  assert.equal(textRuns(withLine(some, { '--color': '#ffffff', '--fill': 'none' })).length, 0, 'one color for all of them');
  assert.equal(textRuns(withLine(withLetters(withWords([], 'abc'), 'color', '#00ff00', { from: 0, to: 2 }), fill('linear-gradient(0deg, red, blue)'))).length, 0, 'a fill for all of them');
});
