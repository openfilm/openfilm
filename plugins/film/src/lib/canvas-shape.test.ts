import { test } from 'node:test';
import assert from 'node:assert/strict';
import { canvasOfFilm, canvasPicked } from './canvas-shape.ts';

const phone = { w: 1080, h: 1920 }, photo = { w: 3000, h: 4000 };
const film = (...srcs: string[]) => ({ stage: { w: 1920, h: 1080 }, tracks: [{ clips: srcs.map((src) => ({ src })) }] });

test('a film nothing is seen in yet takes the shape of its first picture, its short side kept', () => {
  assert.deepEqual(canvasOfFilm('one', null, phone), phone, 'there is no film.html yet');
  assert.deepEqual(canvasOfFilm('one', film(), photo), { w: 1080, h: 1440 });
  assert.deepEqual(canvasOfFilm('one', film('assets/song.mp3'), phone), phone, 'a song has no shape');
  assert.equal(canvasOfFilm('one', film(), { w: 3840, h: 2160 }), null, 'it has that shape');
  assert.equal(canvasOfFilm('one', film('assets/a.jpg'), phone), null, 'the first picture is there');
  assert.equal(canvasOfFilm('one', film('saved/openfilm/text-text/text.html'), phone), null, 'so are words');
  assert.equal(canvasOfFilm('one', { ...film(), stage: { w: 1080, h: 1080 } }, phone), null, 'a square was asked for');
});

test('a shape picked for the canvas stays', () => {
  canvasPicked.set('two', { shape: '16:9' });
  assert.equal(canvasOfFilm('two', film(), phone), null);
  canvasPicked.set('two', { shape: 'original' });
  assert.deepEqual(canvasOfFilm('two', film(), phone), phone);
  canvasPicked.delete('two');
});
