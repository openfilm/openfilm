import test from 'node:test';
import assert from 'node:assert/strict';
import { wordsBeside } from './library-beside.ts';

const files = [
  { path: 'saved/Cafe/talk.m4a', kind: 'audio' }, { path: 'saved/Cafe/talk.vtt', kind: 'other' }, { path: 'saved/Cafe/talk.zh-CN.vtt', kind: 'other' },
  { path: 'saved/Cafe/pour.mov', kind: 'video' }, { path: 'saved/Cafe/pour.m4a', kind: 'audio' }, { path: 'saved/Cafe/pour.vtt', kind: 'other' },
  { path: 'saved/Cafe/talk.jpg', kind: 'image' }, { path: 'saved/Cafe/talk.srt', kind: 'other' },
  { path: 'saved/captions.vtt', kind: 'other' }, { path: 'saved/talk.vtt', kind: 'other' },
];

test('the words said in a recording lie beside it, under its name; captions on their own are a document', () => {
  assert.deepEqual([...wordsBeside(files)], [
    ['saved/Cafe/talk.m4a', ['saved/Cafe/talk.vtt', 'saved/Cafe/talk.zh-CN.vtt']],
    ['saved/Cafe/pour.mov', ['saved/Cafe/pour.vtt']], ['saved/Cafe/pour.m4a', ['saved/Cafe/pour.vtt']],
  ]);
});
