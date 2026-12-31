import assert from 'node:assert/strict';
import { test } from 'node:test';
import { spokenLines } from '../studio/server/transcripts.mjs';
import { oneScript, piecesOf, timedWords, withLanguage } from './local-asr.mjs';

test('Chinese is timed character by character, the piece\'s time shared; marks go with the word before them, full-width', () => {
  const { text, words } = timedWords([
    { text: '为了不再剪视频', timestamp: [0.14, 1.54] },
    { text: ', 我做了一个', timestamp: [1.54, 2.54] },
    { text: ' Cloud', timestamp: [2.6, 3] },
    { text: ' Code。', timestamp: [3, 3.4] },
  ], 4);
  assert.equal(text, '为了不再剪视频，我做了一个 Cloud Code。');
  assert.deepEqual(words.map((w) => w.token), ['为', '了', '不', '再', '剪', '视', '频，', '我', '做', '了', '一', '个', 'Cloud', 'Code。']);
  assert.deepEqual([words[0].start, words[0].end, words[6].end, words[7].start], [0.14, 0.34, 1.54, 1.54]);
  /* every word is where the text has it, in order (transcripts.mjs places them so) */
  let at = 0;
  for (const w of words) { at = text.indexOf(w.token, at); assert.ok(at >= 0, w.token); at += w.token.length; }
});

test('a last piece with no end ends with the recording; words between spaces stay whole', () => {
  const { words } = timedWords([{ text: ' Give ideas', timestamp: [0.2, 0.9] }, { text: ' a place.', timestamp: [1, null] }], 2.5);
  assert.deepEqual(words.map((w) => [w.token, w.end]), [['Give', 0.511], ['ideas', 0.9], ['a', 1.429], ['place.', 2.5]]);
  assert.deepEqual(piecesOf('— well, ok'), [{ token: 'well,', weight: 2 }, { token: 'ok', weight: 1 }]);
});

test('a transcript drifting between simplified and traditional Chinese is kept in the script most of it is in', () => {
  assert.equal(oneScript('为了不再剪视频，說不清的地方')('說不清的地方'), '说不清的地方');
  assert.equal(oneScript('說不清的地方，視頻也一樣，说')('说'), '說');
  assert.equal(oneScript('give ideas a place')('a place'), 'a place');
});

test('Chinese and Japanese pieces keep the time the model gave them; Latin words and numbers split into tokens join again', () => {
  const zh = timedWords([
    { text: '今天', timestamp: [0.76, 1.18] },
    { text: '天', timestamp: [1.18, 1.44] },
    { text: '气', timestamp: [1.44, 1.9] },
    { text: '很好，', timestamp: [1.9, 2.62] },
    { text: 'Chat', timestamp: [2.7, 2.8] },
    { text: 'G', timestamp: [2.8, 2.9] },
    { text: 'P', timestamp: [2.9, 3] },
    { text: 'T', timestamp: [3, 3.1] },
    { text: ' 20', timestamp: [3.1, 3.2] },
    { text: '26', timestamp: [3.2, 3.3] },
    { text: '年。', timestamp: [3.3, 3.5] },
  ], 4, 'zh');
  assert.equal(zh.text, '今天天气很好，ChatGPT 2026年。');
  assert.deepEqual(zh.words, [
    { token: '今天', start: 0.76, end: 1.18 },
    { token: '天', start: 1.18, end: 1.44 },
    { token: '气', start: 1.44, end: 1.9 },
    { token: '很好，', start: 1.9, end: 2.62 },
    { token: 'ChatGPT', start: 2.7, end: 3.1 },
    { token: '2026', start: 3.1, end: 3.3 },
    { token: '年。', start: 3.3, end: 3.5 },
  ]);
  /* every word is where the text has it, in order (transcripts.mjs places them so) */
  let at = 0;
  for (const w of zh.words) { at = zh.text.indexOf(w.token, at); assert.ok(at >= 0, w.token); at += w.token.length; }

  const ja = timedWords([
    { text: '「', timestamp: [0.5, 0.52] },
    { text: 'こんにちは', timestamp: [0.6, 0.9] },
    { text: '」', timestamp: [0.9, 0.92] },
    { text: 'と', timestamp: [0.95, 1] },
    { text: 'Chat', timestamp: [1.05, 1.1] },
    { text: 'G', timestamp: [1.1, 1.15] },
    { text: 'P', timestamp: [1.15, 1.2] },
    { text: 'T', timestamp: [1.2, 1.25] },
    { text: 'です。', timestamp: [1.3, 1.5] },
  ], 2, 'ja');
  assert.equal(ja.text, '「こんにちは」とChatGPTです。');
  assert.deepEqual(ja.words, [
    { token: 'こんにちは」', start: 0.6, end: 0.9 },
    { token: 'と', start: 0.95, end: 1 },
    { token: 'ChatGPT', start: 1.05, end: 1.25 },
    { token: 'です。', start: 1.3, end: 1.5 },
  ]);
});

test('a sentence boundary in Chinese or Japanese keeps the next word and its subtitle on their own clock', () => {
  /* Whisper-small's actual pieces for 好，OpenAI。ChatGPT。 with 200 ms per underlying token. */
  const { text, words } = timedWords([
    { text: '好，', timestamp: [0, 0.8] },
    { text: 'Open', timestamp: [0.8, 1] },
    { text: 'AI。', timestamp: [1, 1.4] },
    { text: 'Chat', timestamp: [1.4, 1.6] },
    { text: 'G', timestamp: [1.6, 1.8] },
    { text: 'P', timestamp: [1.8, 2] },
    { text: 'T。', timestamp: [2, 2.4] },
  ], 2.4, 'zh');
  assert.deepEqual(words.map((w) => w.token), ['好，', 'OpenAI。', 'ChatGPT。']);
  const lines = spokenLines(text, words.map(({ token, start, end }) => ({ token, startSec: start, endSec: end })), 2400);
  assert.deepEqual(lines.map((l) => [l.text, l.startMs, l.endMs]), [['好，OpenAI。', 0, 1400], ['ChatGPT。', 1400, 2400]]);

  const ja = timedWords(['はい。', 'OK', '。', 'NG！', '20', '26。', '20', '27。'].map((text, i) =>
    ({ text, timestamp: [i, i + 1] })), 8, 'ja');
  assert.deepEqual(ja.words.map((w) => [w.token, w.start]), [
    ['はい。', 0], ['OK。', 1], ['NG！', 3], ['2026。', 4], ['2027。', 6],
  ]);
});

test('Latin and numeric pieces join across internal punctuation, never across a list separator or a space', () => {
  const parts = ['我', '用', 'Open', 'AI、', 'G', 'P', 'T', '-', '4', 'o', '，', 'v', '1.', '2', ' 12:', '30', ' ', '20', '26'];
  const { words } = timedWords(parts.map((text, i) => ({ text, timestamp: [i, i + 1] })), parts.length, 'zh');
  assert.deepEqual(words.map((w) => [w.token, w.start, w.end]), [
    ['我', 0, 1], ['用', 1, 2], ['OpenAI、', 2, 4], ['GPT-4o，', 4, 10], ['v1.2', 11, 14], ['12:30', 14, 16], ['2026', 17, 19],
  ]);
});

test('languages split at spaces keep the first word’s leading punctuation', () => {
  for (const token of ['-5', '$100', '.NET', '#AI', '“Hello”']) {
    const { text, words } = timedWords([{ text: ' ' + token, timestamp: [0.2, 1] }], 1, 'en');
    assert.equal(text, token);
    assert.deepEqual(words, [{ token, start: 0.2, end: 1 }]);
  }
});

test('the tokenizer is told Chinese or Japanese while words are timed, keeps a language it was given, and is restored after', async () => {
  const seen = [];
  const tokenizer = Object.create({
    combineTokensIntoWords(tokens, language, ...rest) {
      seen.push([tokens, language, rest]);
      return [tokens, tokens, tokens.map((_, i) => [i])];
    },
  });
  const run = (language, given = null) => withLanguage(tokenizer, language, async () => tokenizer.combineTokensIntoWords([1, 2], given, 'opening', 'closing'));
  await run('zh');
  await run('ja');
  await run('en');
  await run('zh', 'japanese');
  assert.deepEqual(seen, [
    [[1, 2], 'chinese', ['opening', 'closing']],
    [[1, 2], 'japanese', ['opening', 'closing']],
    [[1, 2], null, ['opening', 'closing']],
    [[1, 2], 'japanese', ['opening', 'closing']],
  ]);
  assert.equal(Object.hasOwn(tokenizer, 'combineTokensIntoWords'), false);
  await assert.rejects(withLanguage(tokenizer, 'zh', async () => { throw new Error('stop'); }), /stop/);
  assert.equal(Object.hasOwn(tokenizer, 'combineTokensIntoWords'), false);
  assert.equal(await withLanguage({}, 'zh', async () => 'ok'), 'ok');
});

test('the runtime is told its folder as a path its threads read, and on Windows as a file: address on one thread', async () => {
  const { folderAddress, threads } = await import('./local-asr.mjs');
  assert.equal(folderAddress('/home/me/models/ort.mjs', 'linux'), '/home/me/models/');
  if (process.platform === 'win32') {
    const url = new URL(folderAddress('C:\\Users\\me\\models\\ort.mjs'));
    assert.equal(url.protocol, 'file:');
    assert.ok(url.pathname.endsWith('/models/'));
    assert.equal(threads(), 1);
  } else assert.ok(threads() >= 1);
});
