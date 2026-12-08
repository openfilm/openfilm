import { test } from 'node:test';
import assert from 'node:assert/strict';
import { captionsLeftOut, createExports } from './exports.mjs';
import { filmHtml, readFilmFile } from '../lib/film-doc.mjs';

const film = filmHtml({ stage: { w: 640, h: 360 }, tracks: [
  { clips: [], captions: { src: 'captions/en.vtt', srclang: 'en' } },
  { clips: [{ id: 'c0', src: 'assets/clip.mp4', at: 0 }] },
  { clips: [], hidden: true, captions: { src: 'captions/draft.vtt' } },
] });

test('a video without its captions in the picture renders the film with its caption tracks hidden, nothing else changed', () => {
  const out = captionsLeftOut(film);
  const { doc } = readFilmFile(out);
  assert.deepEqual(doc.tracks.map((t) => Boolean(t.hidden)), [true, false, true]);
  /* the rest of the file as it was: only the caption track's section says it is hidden now */
  const before = film.split('\n'), after = out.split('\n');
  assert.equal(after.length, before.length);
  assert.deepEqual(after.filter((line, i) => line !== before[i]), ['<section hidden>']);
  /* one with no caption track shown is rendered as it is */
  assert.equal(captionsLeftOut(out), out);
  const plain = filmHtml({ stage: { w: 640, h: 360 }, tracks: [{ clips: [{ id: 'c0', src: 'assets/clip.mp4', at: 0 }] }] });
  assert.equal(captionsLeftOut(plain), plain);
  assert.equal(captionsLeftOut('not a film'), 'not a film');
});

test('captions: false is asked of a whole film\'s video, as true or false', () => {
  const exports = createExports();
  const project = { id: 'p', name: 'p', path: '/nowhere/p' };
  assert.throws(() => exports.start(project, { kind: 'video', captions: 'no' }), /captions: true, or false/);
  assert.throws(() => exports.start(project, { kind: 'video', captions: false, clip: 'c0' }), /captions: for the whole film/);
});
