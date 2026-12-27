// @ts-check
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { parseVtt } from 'openfilm/kernel/server/transcripts';
import { cuePlain, readVtt, writeVtt } from '../lib/captions.mjs';
import { heardRows, lineUp, timeLines, writtenRows } from './caption-lines.mjs';
import { captionsOf } from './caption-write.mjs';
import { syncSpeechCaptions } from './caption-tracks.mjs';

/** A transcript of words said one after another, `step` seconds each; a number is a pause of so many seconds. @param {readonly (string | number)[]} said */
function heard(said, step = 0.25) {
  let t = 1, text = '';
  const stamp = (/** @type {number} */ s) => new Date(s * 1000).toISOString().slice(11, 23);
  for (const w of said) {
    if (typeof w === 'number') { t += w; continue; }
    text += `<${stamp(t)}>${w}`;
    t += step;
  }
  return `WEBVTT\n\n${stamp(1)} --> ${stamp(t)}\n${text}\n`;
}
const linesOf = (/** @type {readonly (string | number)[]} */ said) => parseVtt(heard(said)).lines;

test('what was heard reads as a breath a row, and an abbreviation ends no sentence', () => {
  const rows = heardRows(linesOf(['我', '们', '走', 1.2, '今', '天', '讲', '开', '源', '。', '好']));
  assert.deepEqual(rows.map((r) => r.text), ['我们走', '今天讲开源。', '好']);
  assert.equal(Math.round(rows[1].startMs / 100), 30, 'a row starts with its first word');
  assert.deepEqual(heardRows(linesOf(['Ask ', 'Mr. ', 'Porter ', 'now. ', 'He ', 'knows.'])).map((r) => r.text), ['Ask Mr. Porter now.', 'He knows.']);
});

test('a name put right takes the time of what was misheard, and every line the time of its words', () => {
  const said = linesOf(['除', '了', 'Enthepic', '之', '外', '啊', '几', '乎', '全', '员', '到', '期']);
  const { lines, notes } = timeLines(said, ['除了Anthropic之外', '几乎全员到齐']);
  assert.deepEqual(lines.map((l) => [l.text, l.startMs]), [['除了Anthropic之外', 1000], ['几乎全员到齐', 2500]]);
  assert.equal(lines[0].marks?.find((m) => m.index === 2)?.startMs, 1500, 'the name is timed where it was said');
  assert.deepEqual(notes.changed.map((c) => [c.from, c.to]), [['Enthepic', 'Anthropic'], ['期', '齐']]);
  assert.deepEqual([notes.left, notes.added], [[], []], 'a particle left out is no loss');
});

test('what was said and is in no caption, and what nobody said, are both told', () => {
  const said = linesOf([...'今天我们讲开源模型到底是什么以及怎么赚钱']);
  assert.deepEqual(timeLines(said, ['今天我们讲开源模型']).notes.left.map((x) => x.text), ['到底是什么以及怎么赚钱']);
  assert.deepEqual(timeLines(said, ['今天我们讲开源模型', '到底是什么以及怎么赚钱', '记得点赞关注']).notes.added.map((x) => x.text), ['记得点赞关注']);
});

/** Speech with no word said twice in a row: `n` characters. @param {number} n @param {number} seed */
const speech = (n, seed) => { const of = '山水火木金土日月天地人心手足口目耳風雨雪花草鳥魚馬牛羊犬竹米衣食住行車門窗書筆紙刀弓石田力男女子父母兄弟王臣民国城市村路橋船'; let x = seed; return Array.from({ length: n }, () => { x = (x * 1103515245 + 12345) % 2147483648; return of[Math.floor((x / 2147483648) * of.length)]; }); };

test('lines of a part of the recording are timed there, and what no line is of stays as it was heard', () => {
  const before = speech(200, 3), after = speech(200, 11), middle = [...'大家都在讲开元模型到底怎么赚钱'];
  const said = linesOf([...before, 1, ...middle, 1, ...after]);
  /* the first and the last character put right: neither looks for its like minutes away */
  const { lines, notes } = timeLines(said, ['山家都在讲开源模型', '到底怎么赚钱']);
  const mine = lines.filter((l) => /赚|开源/.test(l.text));
  assert.deepEqual(mine.map((l) => [l.text, l.startMs]), [['山家都在讲开源模型', 52000], ['到底怎么赚钱', 54250]]);
  assert.equal(lines.map((l) => l.text).join('').length, before.length + middle.length + after.length);
  assert.equal(lines.map((l) => l.text).join(''), [...before, '山家都在讲开源模型到底怎么赚钱', ...after].join(''));
  for (let i = 1; i < lines.length; i += 1) assert.ok(lines[i - 1].endMs <= lines[i].startMs);
  assert.deepEqual(notes.apart, [{ fromMs: 1000, toMs: 52000 }, { fromMs: 56750, toMs: Infinity }]);
  assert.deepEqual([notes.left, notes.added, notes.changed.map((c) => `${c.from}${c.to}`)], [[], [], ['大山', '元源']]);
  /* less than that is what somebody left out */
  assert.deepEqual(timeLines(linesOf([...before.slice(0, 40), 1, ...middle]), ['大家都在讲开源模型到底怎么赚钱']).notes.apart, []);
});

test('a caption holds to the next close by, else a little after its last word, and never into the next', () => {
  const { lines } = timeLines(linesOf([...'第一句话', 0.3, ...'第二句话', 3, ...'第三句话']), ['第一句话', '第二句话', '第三句话']);
  assert.equal(lines[0].endMs, lines[1].startMs);
  assert.ok(lines[1].endMs < lines[2].startMs - 2000, 'the screen is clear in a silence');
  for (let i = 1; i < lines.length; i += 1) assert.ok(lines[i - 1].endMs <= lines[i].startMs);
});

test('a line too long for a glance or too quick to read is told, by the frame’s shape', () => {
  const said = linesOf([...'这一步就决定了模型的底子好不好啊对吧']);
  assert.equal(timeLines(said, ['这一步就决定了模型的底子好不好']).notes.long.length, 0);
  assert.equal(timeLines(said, ['这一步就决定了模型的底子好不好'], { tall: true }).notes.long.length, 1);
  assert.equal(timeLines(parseVtt(heard([...'这一步就决定了模型的底子好不好'], 0.05)).lines, ['这一步就决定了模型的底子好不好']).notes.fast.length, 1);
});

test('an hour of speech is lined up in a moment, said twice or not', () => {
  const words = '的一是在不了有和人这中大为上个国我以要他时来用们生到作地于出就分对成会可主发年动同工也能下过子说产种面而方后多定行学法所民得经'.split('');
  let seed = 7;
  const next = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
  const a = Array.from({ length: 20_000 }, () => words[Math.floor(next() * words.length)]);
  const b = a.flatMap((ch, i) => (i % 97 === 0 ? [] : i % 53 === 0 ? ['错'] : [ch]));
  const from = Date.now();
  const pairs = lineUp(a, b);
  assert.ok(Date.now() - from < 5000);
  assert.ok(pairs.filter(([i, j]) => a[i] === b[j]).length > 19_000);
  for (let i = 1; i < pairs.length; i += 1) assert.ok(pairs[i][0] > pairs[i - 1][0] && pairs[i][1] > pairs[i - 1][1]);
});

test('a lines file: a time a line starts with, notes and empty lines are left out', () => {
  assert.deepEqual(writtenRows('# talk\n\n0:07.4  今天讲开源\n1:02:07 第二 参数\n10:30 见\n……\n'), ['今天讲开源', '第二 参数', '见']);
});

test('lines become the film’s caption track; a caption moved off something stays there when words change', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'caption-lines-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  await mkdir(join(root, 'assets')); await mkdir(join(root, '.openfilm'));
  await writeFile(join(root, 'film.html'), '<!doctype html>\n<html><head><meta charset="utf-8">\n<meta name="viewport" content="width=1920, height=1080">\n</head>\n<body>\n<section>\n  <audio id="talk" src="assets/talk.wav#t=0,9"></audio>\n</section>\n</body>\n</html>\n');
  await writeFile(join(root, 'assets/talk.wav'), '');
  await writeFile(join(root, 'assets/talk.vtt'), heard([...'今天讲开元', 0.6, ...'大家都来了', 0.6, ...'那就开始吧']));
  const read = await captionsOf(root, {}, root);
  assert.equal(read.ok, true);
  assert.match(read.lines.join('\n'), /0:01\.0 {2}今天讲开元/);

  await writeFile(join(root, 'lines.txt'), '今天讲开源\n大家都来了\n那就开始吧\n');
  const made = await captionsOf(root, { lines: 'lines.txt' }, root);
  assert.match(made.lines.join('\n'), /元 → 源/);
  const file = join(root, 'captions/字幕.vtt');
  const track = readVtt(await readFile(file, 'utf8'));
  assert.deepEqual(track.cues.map((c) => cuePlain(c.text)), ['今天讲开源', '大家都来了', '那就开始吧']);
  assert.match(await readFile(join(root, 'film.html'), 'utf8'), /<track kind="captions" src="captions\/字幕\.vtt"/);

  /* the second one put higher, in a look of the film's own */
  track.regions.push('REGION\nid:up\nwidth:100%\nlines:3\nregionanchor:50%,100%\nviewportanchor:50%,40%');
  track.styles = ['STYLE\n::cue { color: #ffe08a; }'];
  track.cues[1].settings = 'region:up align:center';
  await writeFile(file, writeVtt(track));
  assert.deepEqual(await syncSpeechCaptions(root, { label: 'Captions' }), {}, 'nothing said changed: left as it is');
  await writeFile(join(root, 'lines.txt'), '今天讲讲开源\n大家都来了\n那就开始吧\n');
  await captionsOf(root, { lines: 'lines.txt' }, root);
  const again = readVtt(await readFile(file, 'utf8'));
  assert.deepEqual(again.cues.map((c) => [cuePlain(c.text), c.settings]), [['今天讲讲开源', 'region:main align:center'], ['大家都来了', 'region:up align:center'], ['那就开始吧', 'region:main align:center']]);
  assert.match(again.styles.join('\n'), /#ffe08a/);
});

test('one part after another: the lines of the first stay when those of the second are given', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'caption-parts-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  await mkdir(join(root, 'assets'));
  await writeFile(join(root, 'film.html'), '<!doctype html>\n<html><head><meta charset="utf-8">\n<meta name="viewport" content="width=1080, height=1920">\n</head>\n<body>\n<section>\n  <audio id="talk" src="assets/talk.wav#t=0,9"></audio>\n</section>\n</body></html>\n');
  await writeFile(join(root, 'assets/talk.wav'), '');
  const first = [...'今天讲开元模型'], second = [...'大家都来乐'], rest = speech(120, 5);
  await writeFile(join(root, 'assets/talk.vtt'), heard([...first, 1, ...rest, 1, ...second]));
  await writeFile(join(root, 'one.txt'), '今天讲\n开源模型\n');
  assert.match((await captionsOf(root, { src: 'assets/talk.wav', lines: 'one.txt' }, root)).lines.join('\n'), /^2 captions[\s\S]*No line was given for these parts[\s\S]*– the end/);
  await writeFile(join(root, 'two.txt'), '大家都来了\n');
  await captionsOf(root, { src: 'assets/talk.wav', lines: 'two.txt' }, root);
  const kept = parseVtt(await readFile(join(root, 'assets/talk.vtt'), 'utf8')).lines.map((l) => l.text);
  assert.deepEqual(kept.slice(0, 2), ['今天讲', '开源模型']);
  assert.equal(kept.at(-1), '大家都来了');
  assert.equal(kept.slice(2, -1).join(''), rest.join(''));
});
