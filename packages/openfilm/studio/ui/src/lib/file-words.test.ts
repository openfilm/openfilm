import assert from 'node:assert/strict';
import { test } from 'node:test';
import { isWords, lettersOf } from './file-words.ts';

const utf8 = (words: string) => new TextEncoder().encode(words);

test('a text file is read in the letters it was written in', () => {
  assert.equal(lettersOf(utf8('采访提纲\n1. 开场')), '采访提纲\n1. 开场');
  assert.equal(lettersOf(Uint8Array.of(0xef, 0xbb, 0xbf, 0x61)), 'a', 'its mark is not a letter');
  assert.equal(lettersOf(Uint8Array.of(0xff, 0xfe, 0x2d, 0x4e)), '中');
  assert.equal(lettersOf(Uint8Array.of(0xfe, 0xff, 0x4e, 0x2d)), '中');
  assert.equal(lettersOf(Uint8Array.of(0xd6, 0xd0, 0xce, 0xc4)), '中文', 'a Windows text file');
  assert.equal(lettersOf(new Uint8Array()), '');
});

test('UTF-8 with a byte spoiled loses that letter, not all of them', () => {
  const words = utf8('你好，世界\n第二句字幕');
  assert.equal(lettersOf(words.subarray(0, words.length - 1)), '你好，世界\n第二句字\uFFFD');
  assert.equal(lettersOf(Uint8Array.of(...utf8('你好'), 0xff, ...utf8('世界'))), '你好\uFFFD世界');
  /* 你好，世界 and a longer line, as a Chinese Windows writes them */
  assert.equal(lettersOf(Uint8Array.from(Buffer.from('c4e3bac3a3accac0bde7', 'hex'))), '你好，世界');
  assert.equal(lettersOf(Uint8Array.from(Buffer.from('b5dab6febee4d7d6c4bbd4dad5e2c0ef', 'hex'))), '第二句字幕在这里');
});

test('cut in the middle of a letter it is still what it is', () => {
  const words = utf8('开场白');
  for (const less of [1, 2]) assert.equal(lettersOf(words.subarray(0, words.length - less), true), '开场');
});

test('which files have words to read', () => {
  for (const name of ['提纲.md', '台词.TXT', '字幕.srt', 'list.csv']) assert.ok(isWords(name), name);
  for (const name of ['合同.pdf', '脚本.docx', 'a.mp4', 'md']) assert.ok(!isWords(name), name);
});
