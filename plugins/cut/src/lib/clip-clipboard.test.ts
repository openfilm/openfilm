import { test } from 'node:test';
import assert from 'node:assert/strict';
import { audioRepairOf } from '@openfilm/film/page';
import { clipMoved } from './clip-clipboard.ts';

test('pasting to a second timeline keeps the repaired sound and the inspector settings on its original stream', () => {
  const src = 'assets/footage/take.mov';
  const audioRepair = { src: 'assets/repairs/take.wav', source: src, stream: 2 };
  const clip = { id: 'take', src, sound: true as const, stream: 2, overrides: [{ audioRepair, audio: { denoise: 0.15 }, voiceClean: 0.4 }] };
  const moved = clipMoved(clip, '', 'timelines/review');
  assert.equal(moved.src, '../../' + src);
  assert.deepEqual(audioRepairOf(moved), { src: '../../assets/repairs/take.wav', source: moved.src, stream: 2 });
  assert.deepEqual(clipMoved(moved, 'timelines/review', ''), clip);
  assert.equal(audioRepairOf(clip)?.src, 'assets/repairs/take.wav');
});
