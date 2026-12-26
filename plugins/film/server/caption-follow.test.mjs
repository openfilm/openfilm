import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cuePlain, readVtt, saidLines, SAID_NOTE, speechNote, untouchedSpeech, writeVtt } from '../lib/captions.mjs';
import { followSpeech, layCaptions } from './caption-follow.mjs';
import { subtitlesVtt } from './caption-tracks.mjs';
import { FILM_SUBTITLE_DEFAULT } from './film-subtitle.mjs';

/* a voice-over in three files, a line each, as Studio writes their captions (caption-tracks.mjs subtitlesVtt) */
const line = (src, startMs, text, extra = {}) => ({ startMs, durMs: 2500, text, src, line: 0, ...extra });
/* in time order, as the film's captions are (captions.mjs filmCaptions) */
const studio = (lines) => readVtt(subtitlesVtt([...lines].sort((x, y) => x.startMs - y.startMs), FILM_SUBTITLE_DEFAULT));
const ONE = '今天天气很好', TWO = '我们去公园', THREE = '看看花开';
const spoken = (at2 = 3000, at3 = 6000) => [line('vo/1.mp3', 0, ONE), line('vo/2.mp3', at2, TWO), line('vo/3.mp3', at3, THREE)];
const shown = (vtt) => vtt.cues.map((c) => [c.start, c.end, cuePlain(c.text)]);
/** The person's changes: a cue's words, or the cues as they make them. */
const edited = (vtt, change) => ({ ...vtt, cues: change(vtt.cues.map((c) => ({ ...c }))) });
const wordsOf = (cues, i, words) => { cues[i].text = words; return cues; };

test('a caption corrected by hand keeps its words and goes with its voice; a voice cut out takes its caption along', () => {
  const was = edited(studio(spoken()), (cues) => wordsOf(cues, 1, '咱们去公园！'));
  assert.equal(untouchedSpeech(was), false);
  /* the third voice moved up where the second was (the second taken out, the film closed up) */
  const cut = followSpeech(was, studio([line('vo/1.mp3', 0, ONE), line('vo/3.mp3', 3000, THREE)]));
  assert.deepEqual(shown(cut), [[0, 2.5, ONE], [3, 5.5, THREE]]);
  /* the second voice moved later instead: its caption, as the person wrote it, with it */
  const moved = followSpeech(was, studio(spoken(9000)));
  assert.deepEqual(shown(moved), [[0, 2.5, ONE], [6, 8.5, THREE], [9, 11.5, '咱们去公园！']]);
  assert.deepEqual(moved.cues.map((c) => c.id), ['c1', 'c3', 'c2'], 'each caption keeps its id, so its own look');
  assert.equal(untouchedSpeech(moved), false, 'still the person\'s words');
  assert.deepEqual(saidLines(moved).map((l) => [l.src, l.startMs]), [['vo/1.mp3', 0], ['vo/3.mp3', 6000], ['vo/2.mp3', 9000]], 'what is said now noted');
});

test('voices put in another order: every caption follows its own, a mark put in by hand kept', () => {
  const was = edited(studio(spoken()), (cues) => wordsOf(cues, 2, '看看，花开'));
  const swapped = followSpeech(was, studio(spoken(6000, 3000)));
  assert.deepEqual(shown(swapped), [[0, 2.5, ONE], [3, 5.5, '看看，花开'], [6, 8.5, TWO]]);
});

test('nothing said moved: the file stays as the person left it, their timing too', () => {
  const was = edited(studio(spoken()), (cues) => { wordsOf(cues, 1, '咱们去公园'); cues[1].end = 5.9; return cues; });
  const same = followSpeech(was, studio(spoken()));
  assert.equal(writeVtt(same), writeVtt(was));
});

test('a caption already moved with its voice in the editor is not moved again', () => {
  const was = edited(studio(spoken()), (cues) => { wordsOf(cues, 1, '咱们去公园'); cues[1].start = 8; cues[1].end = 10.5; return cues; });
  assert.deepEqual(shown(followSpeech(was, studio(spoken(8000, 6000)))).find((c) => c[2] === '咱们去公园'), [8, 10.5, '咱们去公园']);
});

test('a caption the person cut in two, and two they joined, move with their voice as they made them', () => {
  const split = edited(studio(spoken()), (cues) => [cues[0], { ...cues[1], end: 4.2, text: '我们去' }, { ...cues[1], id: 'c9', start: 4.2, text: '公园' }, cues[2]]);
  assert.deepEqual(shown(followSpeech(split, studio(spoken(10000)))).slice(1), [[6, 8.5, THREE], [10, 11.2, '我们去'], [11.2, 12.5, '公园']]);
  const joined = edited(studio(spoken(2500)), (cues) => [{ ...cues[0], end: 5, text: `${ONE}，${TWO}` }, cues[2]]);
  /* the two voices later together: the caption with them */
  assert.deepEqual(shown(followSpeech(joined, studio(spoken(3500, 7000).map((l) => (l.src === 'vo/1.mp3' ? { ...l, startMs: 1000 } : l))))), [[1, 6, `${ONE}，${TWO}`], [7, 9.5, THREE]]);
  /* far apart now: each its own caption again */
  assert.deepEqual(shown(followSpeech(joined, studio(spoken(9000, 6000)))), [[0, 2.5, ONE], [6, 8.5, THREE], [9, 11.5, TWO]]);
});

test('a caption the person took out stays out, one they added stays where they put it, new speech gets its caption', () => {
  const was = edited(studio(spoken()), (cues) => [cues[0], { ...cues[0], id: 'c7', start: 2.5, end: 3, text: '（笑）' }, { ...cues[1], text: '咱们去公园' }]);
  const later = followSpeech(was, studio([...spoken(3000, 6500), line('vo/4.mp3', 9500, '花开了')]));
  assert.deepEqual(shown(later), [[0, 2.5, ONE], [2.5, 3, '（笑）'], [3, 5.5, '咱们去公园'], [9.5, 12, '花开了']]);
  assert.equal(later.cues.at(-1).settings, later.cues[2].settings, 'placed on the picture as the caption before it');
});

test('a voice made again with other words: its caption is Studio\'s of the new words', () => {
  const was = edited(studio(spoken()), (cues) => wordsOf(cues, 2, '看看花开吧'));
  const again = followSpeech(was, studio([...spoken().slice(0, 2), line('vo/3.mp3', 6000, '看看桃花开', { durMs: 3000 })]));
  assert.deepEqual(shown(again).at(-1), [6, 9, '看看桃花开']);
});

test('a voice sped up: its corrected caption fits its new length, its words\' times with it', () => {
  const timed = spoken().map((l) => (l.src === 'vo/2.mp3' ? { ...l, words: [{ text: '我们', startMs: 3000, durMs: 1000 }, { text: '去公园', startMs: 4000, durMs: 1500 }] } : l));
  const was = edited(studio(timed), (cues) => wordsOf(cues, 1, cues[1].text.replace('我们', '咱们')));
  assert.equal(was.cues[1].text, '<00:00:03.000>咱们<00:00:04.000>去公园');
  const fast = followSpeech(was, studio(timed.map((l) => (l.src === 'vo/2.mp3' ? { ...l, durMs: 1250, words: [{ text: '我们', startMs: 3000, durMs: 500 }, { text: '去公园', startMs: 3500, durMs: 750 }] } : l))));
  assert.deepEqual(fast.cues[1], { ...was.cues[1], end: 4.25, text: '<00:00:03.000>咱们<00:00:03.500>去公园' });
});

test('words of a corrected line cut out of its voice go out of its caption too, the person\'s other words kept', () => {
  const was = edited(studio(spoken()), (cues) => wordsOf(cues, 1, '咱们去公园！'));
  /* the voice's first words cut out, the rest closed up to where it began */
  const trimmed = followSpeech(was, studio([...spoken().filter((l) => l.src !== 'vo/2.mp3'), line('vo/2.mp3', 3000, '去公园', { durMs: 1500 })]));
  assert.deepEqual(shown(trimmed), [[0, 2.5, ONE], [3, 4.5, '去公园！'], [6, 8.5, THREE]]);
  assert.equal(trimmed.cues[1].id, was.cues[1].id, 'its own look kept');
});

test('a corrected line cut in two and a piece moved off: each piece shows the person\'s words of it', () => {
  const was = edited(studio(spoken()), (cues) => wordsOf(cues, 1, '咱们去，公园！'));
  const pieces = (a, b) => [...spoken().filter((l) => l.src !== 'vo/2.mp3'), line('vo/2.mp3', 3000, a, { durMs: 1200 }), line('vo/2.mp3', 9000, b, { durMs: 1300 })];
  const apart = followSpeech(was, studio(pieces('我们去', '公园')));
  assert.deepEqual(shown(apart), [[0, 2.5, ONE], [3, 4.2, '咱们去'], [6, 8.5, THREE], [9, 10.3, '公园！']]);
  assert.deepEqual(apart.cues.map((c) => c.id), ['c1', 'c2', 'c3', 'c4'], 'the piece moved off a caption of its own, with the look of the one it came from');
  /* words the person took out of their caption: the piece of them has none */
  const without = edited(studio(spoken()), (cues) => wordsOf(cues, 1, '去公园'));
  assert.deepEqual(shown(followSpeech(without, studio(pieces('我们', '去公园')))), [[0, 2.5, ONE], [6, 8.5, THREE], [9, 10.3, '去公园']]);
});

test('a corrected line whose words are timed, cut: its words are timed as they are said now', () => {
  const words = [{ text: '我们', startMs: 3000, durMs: 1000 }, { text: '去', startMs: 4000, durMs: 500 }, { text: '公园', startMs: 4500, durMs: 1000 }];
  const timed = spoken().map((l) => (l.src === 'vo/2.mp3' ? { ...l, words } : l));
  const was = edited(studio(timed), (cues) => wordsOf(cues, 1, '<00:00:03.000>咱们<00:00:04.000>逛<00:00:04.500>公园'));
  const cut = timed.map((l) => (l.src === 'vo/2.mp3' ? { ...l, text: '去公园', durMs: 1500, words: [{ text: '去', startMs: 3000, durMs: 500 }, { text: '公园', startMs: 3500, durMs: 1000 }] } : l));
  assert.deepEqual(followSpeech(was, studio(cut)).cues[1], { ...was.cues[1], end: 4.5, text: '<00:00:03.000>逛<00:00:03.500>公园' });
});

test('a caption rewritten whole (another language) goes with its voice, by where it was written', () => {
  const was = edited(studio(spoken()), (cues) => wordsOf(cues, 1, 'Let\'s go to the park'));
  assert.deepEqual(shown(followSpeech(was, studio(spoken(9000)))), [[0, 2.5, ONE], [6, 8.5, THREE], [9, 11.5, 'Let\'s go to the park']]);
  /* words of its voice cut out: the whole of it over what is left */
  const trimmed = followSpeech(was, studio([...spoken().filter((l) => l.src !== 'vo/2.mp3'), line('vo/2.mp3', 3000, '去公园', { durMs: 1500 })]));
  assert.deepEqual(shown(trimmed)[1], [3, 4.5, 'Let\'s go to the park']);
});

test('a clip copied: the caption corrected on it stays, and the copy says the same', () => {
  const was = edited(studio(spoken()), (cues) => wordsOf(cues, 1, '咱们去公园！'));
  const again = line('vo/2.mp3', 9000, TWO);
  const later = followSpeech(was, studio([...spoken(), again]));
  assert.deepEqual(shown(later), [[0, 2.5, ONE], [3, 5.5, '咱们去公园！'], [6, 8.5, THREE], [9, 11.5, '咱们去公园！']]);
  assert.deepEqual(later.cues.map((c) => c.id), ['c1', 'c2', 'c3', 'c4']);
  /* put before it instead: the one that was there is still the one */
  const moved = spoken().map((l) => ({ ...l, startMs: l.startMs + 4000 }));
  const before = followSpeech(edited(studio(moved), (cues) => wordsOf(cues, 1, '咱们去公园！')), studio([line('vo/2.mp3', 0, TWO), ...moved]));
  assert.deepEqual(before.cues.map((c) => [c.id, c.start, cuePlain(c.text)]), [['c4', 0, '咱们去公园！'], ['c1', 4, ONE], ['c2', 7, '咱们去公园！'], ['c3', 10, THREE]]);
  /* a copy of its last words only: those of theirs */
  assert.deepEqual(shown(followSpeech(was, studio([...spoken(), line('vo/2.mp3', 9000, '去公园', { durMs: 1500 })]))).slice(-1), [[9, 10.5, '去公园！']]);
  /* cut in two by the person, or in another language: as they have it, on the copy too */
  const split = edited(studio(spoken()), (cues) => [cues[0], { ...cues[1], end: 4.2, text: '我们去' }, { ...cues[1], id: 'c9', start: 4.2, text: '公园' }, cues[2]]);
  assert.deepEqual(shown(followSpeech(split, studio([...spoken(), again]))).slice(1), [[3, 4.2, '我们去'], [4.2, 5.5, '公园'], [6, 8.5, THREE], [9, 10.2, '我们去'], [10.2, 11.5, '公园']]);
  const other = edited(studio(spoken()), (cues) => wordsOf(cues, 1, 'Let\'s go to the park'));
  assert.deepEqual(shown(followSpeech(other, studio([...spoken(), again]))).map((c) => c[2]), [ONE, 'Let\'s go to the park', THREE, 'Let\'s go to the park']);
  /* one not touched: Studio's on both */
  assert.deepEqual(shown(followSpeech(was, studio([...spoken(), line('vo/3.mp3', 9000, THREE)]))), [[0, 2.5, ONE], [3, 5.5, '咱们去公园！'], [6, 8.5, THREE], [9, 11.5, THREE]]);
});

test('the same clip there twice and one deleted: the caption of the other stays as it was corrected', () => {
  const twice = [line('vo/2.mp3', 0, TWO), line('vo/2.mp3', 10_000, TWO)];
  const was = edited(studio(twice), (cues) => wordsOf(cues, 1, '咱们去公园！'));
  assert.deepEqual(shown(followSpeech(was, studio([twice[1]]))), [[10, 12.5, '咱们去公园！']]);
  assert.deepEqual(shown(followSpeech(was, studio([twice[0]]))), [[0, 2.5, TWO]]);
  /* the film closed up after it */
  assert.deepEqual(shown(followSpeech(was, studio([line('vo/2.mp3', 7500, TWO)]))), [[7.5, 10, '咱们去公园！']]);
  /* two pieces of one line, the first deleted */
  const pieces = [line('vo/2.mp3', 0, '我们去', { durMs: 1200 }), line('vo/2.mp3', 1200, '公园', { durMs: 1300 })];
  const cut = edited(studio(pieces), (cues) => wordsOf(cues, 1, '公园！'));
  assert.deepEqual(shown(followSpeech(cut, studio([line('vo/2.mp3', 0, '公园', { durMs: 1300 })]))), [[0, 1.3, '公园！']]);
});

test('a clip copied or deleted with its captions moved in the same edit, as on the main track: each is on what it says', () => {
  /* a silent shot of 7.5 s between the two copies; the first is deleted, its caption with it, and the rest closes up */
  const said = (...at) => studio(at.map(([start, text]) => line(`vo/${[ONE, TWO, THREE].indexOf(text) + 1}.mp3`, start, text)));
  const at = (cues, i, start) => { cues[i].end = start + cues[i].end - cues[i].start; cues[i].start = start; };
  for (const words of ['咱们去公园！', TWO, 'Let\'s go to the park']) {
    const gone = edited(said([0, ONE], [2500, TWO], [12_500, TWO], [15_000, THREE]), (cues) => {
      wordsOf(cues, 2, words); at(cues, 2, 10); at(cues, 3, 12.5); wordsOf(cues, 0, `${ONE}！`);
      return [cues[0], cues[2], cues[3]];
    });
    assert.deepEqual(shown(followSpeech(gone, said([0, ONE], [10_000, TWO], [12_500, THREE]))), [[0, 2.5, `${ONE}！`], [10, 12.5, words], [12.5, 15, THREE]]);
  }
  /* a copy put in right before it, which it makes room for: one caption on each, the one that was there still its own */
  const room = edited(said([0, ONE], [2500, TWO], [5000, THREE]), (cues) => { wordsOf(cues, 1, '咱们去公园！'); at(cues, 1, 5); at(cues, 2, 7.5); return cues; });
  const both = followSpeech(room, said([0, ONE], [2500, TWO], [5000, TWO], [7500, THREE]));
  assert.deepEqual(both.cues.map((c) => [c.id, c.start, cuePlain(c.text)]), [['c1', 0, ONE], ['c4', 2.5, '咱们去公园！'], ['c2', 5, '咱们去公园！'], ['c3', 7.5, THREE]]);
  assert.equal(both.cues[1].settings, both.cues[2].settings);
  /* the first shot deleted, and the one after it, in another language, now where that was */
  const next = edited(said([0, ONE], [2500, TWO], [5000, THREE]), (cues) => { wordsOf(cues, 1, 'Let\'s go to the park'); at(cues, 1, 0); at(cues, 2, 2.5); return cues.slice(1); });
  assert.deepEqual(shown(followSpeech(next, said([0, TWO], [2500, THREE]))), [[0, 2.5, 'Let\'s go to the park'], [2.5, 5, THREE]]);
});

test('a file from before the note of what is said: its captions laid on what is said now by their words, then noted', () => {
  const old = edited(studio(spoken()), (cues) => wordsOf(cues, 1, '咱们去公园'));
  const was = { ...old, notes: old.notes.filter((n) => !n.startsWith(SAID_NOTE)) };
  const cut = followSpeech(was, studio([line('vo/1.mp3', 0, ONE), line('vo/3.mp3', 3000, THREE), line('vo/4.mp3', 6000, '花开了')]));
  assert.deepEqual(shown(cut), [[0, 2.5, ONE], [3, 5.5, THREE], [6, 8.5, '花开了']], 'the caption of the voice cut out, on speech now, gone');
  assert.ok(saidLines(cut));
  const moved = followSpeech(was, studio(spoken(9000)));
  assert.deepEqual(shown(moved), [[0, 2.5, ONE], [6, 8.5, THREE], [9, 11.5, '咱们去公园']]);
});

test('a file from before the note, every word said as Studio wrote it, voices closed up: a caption taken out stays out', () => {
  const old = edited(studio(spoken()), (cues) => [{ ...cues[0], id: 'c9', end: 1, text: '（音乐）' }, { ...cues[0], text: '今天天气真好' }, cues[2]]);
  const was = { ...old, notes: old.notes.filter((n) => !n.startsWith(SAID_NOTE)) };
  /* the pause before the third voice cut out: it comes in at 5.5 */
  assert.deepEqual(shown(followSpeech(was, studio(spoken(3000, 5500)))), [[0, 1, '（音乐）'], [0, 2.5, '今天天气真好'], [5.5, 8, THREE]]);
});

test('a file with no note of what is said now cannot be followed', () => {
  const was = edited(studio(spoken()), (cues) => wordsOf(cues, 1, '咱们去公园'));
  assert.equal(followSpeech(was, { ...studio(spoken()), notes: [speechNote([])] }), null);
});

test('captions are laid on lines by their words: corrected, cut in two, joined, added and taken out', () => {
  const laid = (texts, at) => texts.map((text, i) => ({ units: [...text], text, startMs: (at?.[i] ?? i) * 1000, endMs: ((at?.[i] ?? i) + 1) * 1000 }));
  const lines = laid(['今天天气很好', '我们去公园', '看看花开', '花开了']);
  assert.deepEqual(layCaptions(laid(['今天天气很好', '咱们去公园', '看看花开', '花开了']), lines).map((g) => [g.x, g.y]), [[[0], [0]], [[1], [1]], [[2], [2]], [[3], [3]]]);
  assert.deepEqual(layCaptions(laid(['今天天气很好', '我们去', '公园', '看看花开花开了']), lines).map((g) => [g.x, g.y]), [[[0], [0]], [[1, 2], [1]], [[3], [2, 3]]]);
  assert.deepEqual(layCaptions(laid(['今天天气很好', '（笑）', '看看花开', '花开了'], [0, 1.5, 2, 3]), lines).map((g) => [g.x, g.y]), [[[0], [0]], [[2], [2]], [[3], [3]]]);
  /* two lines that share a few words are not one, even where the other is */
  assert.deepEqual(layCaptions(laid(['他们明天去学校']), laid(['我们今天去公园'])), []);
});
