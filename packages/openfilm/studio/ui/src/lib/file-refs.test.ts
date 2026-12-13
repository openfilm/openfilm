import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileRef, frameUrl } from './file-refs.ts';

test("a file's reference says what it is, its length and size when known", () => {
  assert.deepEqual(fileRef({ path: 'assets/a.mp4', name: 'a.mp4', dir: '', size: 9, kind: 'video', mtimeMs: 1, durationMs: 4200, w: 1920, h: 1080 }, '/poster'), {
    kind: 'file', path: 'assets/a.mp4', fileKind: 'video', duration: 4.2, w: 1920, h: 1080, image: { src: '/poster' },
  });
  assert.deepEqual(fileRef({ path: 'scenes/a.html', name: 'a', dir: '', size: 9, kind: 'mg', mtimeMs: 1 }), { kind: 'file', path: 'scenes/a.html', fileKind: 'page' });
});

test('a stretch of a file: its seconds, to the millisecond; none when it is empty', () => {
  const video = { path: 'assets/a.mp4', name: 'a.mp4', dir: '', size: 9, kind: 'video' as const, mtimeMs: 1, durationMs: 9000 };
  assert.deepEqual(fileRef(video, undefined, undefined, { start: 1.23456, end: 4.5 }), { kind: 'file', path: 'assets/a.mp4', fileKind: 'video', duration: 9, start: 1.235, end: 4.5 });
  assert.deepEqual(fileRef(video, undefined, undefined, { start: 4, end: 4 }), { kind: 'file', path: 'assets/a.mp4', fileKind: 'video', duration: 9 });
  assert.match(frameUrl('p 1', 'assets/a b.mp4', 1234.6), /^\/api\/projects\/p%201\/media\?what=frame&path=assets%2Fa%20b\.mp4&ms=1235&w=640$/);
});

test('a file a service made says how; one found on the web, or with nothing known, does not', () => {
  const picture = { path: 'assets/image/fox.png', name: 'fox.png', dir: 'image', size: 9, kind: 'image' as const, mtimeMs: 1 };
  assert.deepEqual(fileRef(picture, undefined, { words: 'a fox in snow', by: 'fal.ai', model: 'flux-2' }),
    { kind: 'file', path: 'assets/image/fox.png', fileKind: 'image', made: { prompt: 'a fox in snow', by: 'fal.ai', model: 'flux-2' } });
  assert.deepEqual(fileRef(picture, undefined, { words: 'foxes', by: 'Pexels', found: true }), { kind: 'file', path: 'assets/image/fox.png', fileKind: 'image' });
  assert.deepEqual(fileRef(picture, undefined, { words: '', by: '' }), { kind: 'file', path: 'assets/image/fox.png', fileKind: 'image' });
});

const line = {
  startMs: 12400, durMs: 2700, text: 'the quick brown fox',
  words: [
    { text: 'the', startMs: 12400, durMs: 200 }, { text: 'quick', startMs: 12700, durMs: 400 },
    { text: 'brown', startMs: 13200, durMs: 500 }, { text: 'fox', startMs: 13900, durMs: 1200 },
  ],
};
