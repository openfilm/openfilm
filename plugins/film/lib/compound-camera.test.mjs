import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { filmHtml, readFilmFile } from './film-doc.mjs';
import { cameraTimeline } from './compound-camera.mjs';

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'of-camera-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, 'part'));
  const stage = { w: 320, h: 240 };
  const video = { id: 'footage', src: '../a.mp4', time: [0, 8], box: { x: -40, y: 10, w: 400, h: 200 } };
  const top = { id: 'photo', src: '../b.png', time: [0, 8], box: { x: 0, y: 0, w: 320, h: 12 } };
  const put = (clip = video, photo = top) => writeFileSync(join(root, 'part/film.html'),
    filmHtml({ stage, tracks: [{ clips: [photo] }, { clips: [clip] }] }));
  put();
  const shot = { src: 'part/film.html', box: { x: 0, y: 0, ...stage } };
  const first = { ...shot, id: 'one', time: [0, 1] };
  const second = { ...shot, id: 'two', at: 1, time: [1, 3], box: { x: -10, y: -20, w: 640, h: 480 } };
  const movie = (change = {}) => filmHtml({ stage, tracks: [{ clips: [first, { ...second, ...change }] }] });
  return { root, put, video, movie };
}

test('camera cuts keep the edit clock, clipped edges and placement and reread changed media', t => {
  const { root, put, video, movie } = fixture(t);
  const parse = () => readFilmFile(cameraTimeline(root, movie()).timeline).doc.tracks.at(-1).clips;
  const clips = parse();
  assert.deepEqual(clips.map(c => [c.src, c.at ?? 0, c.time]), [['a.mp4', 0, [0, 1]], ['a.mp4', 1, [1, 3]]]);
  assert.deepEqual(clips[1].box, { x: -90, y: 0, w: 800, h: 400 });
  assert.match(clips[1].style, /inset\(0px 80px 0px 80px\)/);
  put({ ...video, src: '../changed.mp4' });
  assert.equal(parse()[0].src, 'changed.mp4');
});

test('unsupported group effects, sound, clocks and layered timelines keep the original player', t => {
  const { root, put, video, movie } = fixture(t);
  for (const change of [{ style: 'opacity: .5' }, { time: [2, 3] }, { volume: 0 }, { at: 1.1 }, { speed: 2 }]) {
    assert.equal(cameraTimeline(root, movie(change)), null);
  }
  assert.equal(cameraTimeline(root, movie().replace('</head>', '<style>video { opacity: .5 }</style></head>')), null);
  for (const change of [{ time: [0, 2] }, { volume: .5 }, { style: 'filter: blur(1px)' }, { src: 'nested/film.html' }]) {
    put({ ...video, ...change });
    assert.equal(cameraTimeline(root, movie()), null);
  }
});
