// A clip's speed curve in film.html: read, written back, its clock and what is played and heard by it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { clipLevels, clipSpan, clipTag, filmHtml, filmSecondOf, readFilmFile, sourceAt, speedAt } from './film-doc.mjs';
import { curveAverage } from './speed-curve.mjs';

const near = (a, b, by = 1e-6, why = '') => assert.ok(Math.abs(a - b) <= by, `${why} ${a} for ${b}`);
const CURVE = [[2, 1], [3, 4], [5, 0.5], [6, 0.5]];
const speed = Number(curveAverage(CURVE, 2, 6).toFixed(4));
const clip = { id: 'a', src: 'a.mp4', at: 1, time: [2, 6], speed, speedCurve: CURVE };
const film = (attrs, tag = 'video') => `<!doctype html><section><${tag} id="a" src="a.${tag === 'audio' ? 'wav' : tag === 'img' ? 'png' : 'mp4'}#t=2,6" at="1" ${attrs}></${tag}></section>`;

test('a speed curve is read from film.html and written back as it was', () => {
  const text = filmHtml({ stage: { w: 320, h: 180 }, tracks: [{ clips: [clip] }] });
  assert.match(text, /speed-curve="2 1, 3 4, 5 0\.5, 6 0\.5"/);
  const { value, problems } = readFilmFile(text);
  assert.deepEqual(problems, []);
  assert.deepEqual(value.tracks[0].clips[0].speedCurve, CURVE);
  assert.equal(value.tracks[0].clips[0].speed, speed);
  assert.equal(filmHtml(value, text), text);
  assert.match(clipTag(clip), / speed="[\d.]+" speed-curve="2 1, /);
  assert.deepEqual(readFilmFile(film('speed-curve="2 1, 6 3"', 'audio')).problems, []);
});

test('a curve that is none is refused with what one is, and so is one on a still or a page', () => {
  assert.match(readFilmFile(film('speed-curve="fast"')).problems.join('\n'), /speed-curve is points of a second of the file and the speed there/);
  assert.match(readFilmFile(film('speed-curve="2 1, 2 3"')).problems.join('\n'), /goes forward in the file/);
  assert.match(readFilmFile(film('speed-curve="2 1, 6 500"')).problems.join('\n'), /has speeds from/);
  assert.match(readFilmFile(film('speed-curve="2 1, 6 3"', 'img')).problems.join('\n'), /a still has no speed/);
  assert.match(readFilmFile('<!doctype html><section><iframe src="p.html#t=0,4" speed-curve="0 1, 4 3"></iframe></section>').problems.join('\n'), /a speed curve is for footage/);
});

test('a clip with a curve lasts what its speed says, and shows each second of its file when the curve does', () => {
  const span = clipSpan(clip, 10);
  near(span.length, 4 / speed);
  near(sourceAt(span, 0, clip), 2); near(sourceAt(span, span.length, clip), 6, 1e-3);
  /* fast at first, slow at the end */
  assert.ok(sourceAt(span, span.length / 2, clip) > 4.2);
  assert.ok(speedAt(span, 0.6) > 2 && speedAt(span, span.length - 0.1) < 0.7);
  for (let t = 0; t <= span.length; t += span.length / 40) near(filmSecondOf(span, sourceAt(span, t, clip)), t, 1e-6);
  /* backwards, the same from the other end */
  const back = { ...clip, reverse: true };
  for (let t = 0.1; t < span.length; t += span.length / 40) near(sourceAt(span, t, back), sourceAt(span, span.length - t, clip), 3e-3);
  near(speedAt(span, 0.1, true), speedAt(span, span.length - 0.1));
  near(filmSecondOf(span, 3, true), span.length - filmSecondOf(span, 3));
});

test('a volume point stays on its second of the file along the curve', () => {
  const span = clipSpan(clip, 10);
  const levels = clipLevels({ overrides: [{ volume: [[2, 1], [3, 0.5], [6, 1]] }] }, span);
  if (levels) { near(levels[1][0], filmSecondOf(span, 3), 1e-5); near(levels[2][0], span.length, 1e-5); }
  const row = readFilmFile(film(`speed="${speed}" speed-curve="2 1, 3 4, 5 0.5, 6 0.5"`)).value.tracks[0].clips[0];
  assert.deepEqual(clipSpan(row, 10).clock.length, 4);
});
