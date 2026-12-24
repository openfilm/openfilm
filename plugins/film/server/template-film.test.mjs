import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { readFilmFile } from '../lib/film-doc.mjs';
import { TALL, WIDE, beginTemplateFilm, filled, isPlace, shapeOf, templateFilm } from './template-film.mjs';

/** A template of three places, its words over them. */
const template = {
  clips: [
    { track: 0, at: 0, clip: { src: 'saved/t/slot.html', time: [0, 4], overrides: [{ at: '.hint', text: 'Picture 1' }, { fade: [0.5, 0] }] } },
    { track: 0, at: 4, clip: { src: 'saved/t/example-2.jpg', time: [0, 3] } },
    { track: 0, at: 7, clip: { src: 'saved/t/example-3.webp', time: [0, 3] } },
    { track: 1, at: 1, clip: { src: 'saved/t/title.html', time: [0, 8], size: { w: 1000, h: 200 }, attrs: { 'data-place': '{"x":0.5,"y":0.8,"fit":0.2}', 'data-props': '[]' } } },
  ],
};
const photo = (name, width = 1600, height = 1200) => ({ path: `assets/${name}.jpg`, still: true, facts: { width, height } });
const video = (name, duration, width = 1080, height = 1920) => ({ path: `assets/${name}.mp4`, still: false, facts: { duration, width, height } });
const place = (length) => ({ track: 0, at: 10, clip: { src: 'saved/t/slot.html', time: [0, length] } });
const srcs = (film, track = 0) => film.tracks[track].clips.map((c) => c.src);

test('a template\'s places are its slots and the example pictures in them', () => {
  for (const src of ['saved/t/slot.html', 'saved/t/example-12.png', 'slot.html']) assert.equal(isPlace(src), true, src);
  for (const src of ['saved/t/title.html', 'saved/t/example.jpg', 'saved/t/my-slot.html', undefined]) assert.equal(isPlace(src), false, String(src));
});

test('the film is upright when most of the pictures are, wide when there is none to go by, and as asked for whatever they are', () => {
  assert.equal(shapeOf([]), WIDE);
  assert.equal(shapeOf([photo('a', 1080, 1920), photo('b', 1080, 1920), photo('c')]), TALL);
  assert.equal(shapeOf([photo('a', 1080, 1920), photo('b')]), WIDE, 'half of each');
  assert.equal(shapeOf([photo('a', 900, 900)]), WIDE);
  assert.equal(shapeOf([{ path: 'a.jpg', still: true, facts: {} }]), WIDE, 'nothing known of it');
  assert.equal(shapeOf([photo('a')], 'tall'), TALL);
  assert.equal(shapeOf([photo('a', 1080, 1920)], 'wide'), WIDE);
  assert.equal(shapeOf([photo('a', 1080, 1920)], null), TALL, 'none asked for');
});

test('the pictures go into the places in the order they play, round again when there are fewer; the words stay', () => {
  const film = templateFilm(template, [photo('a'), photo('b')]);
  assert.deepEqual(film.stage, { w: 1920, h: 1080 });
  assert.deepEqual(srcs(film), ['assets/a.jpg', 'assets/b.jpg', 'assets/a.jpg']);
  assert.deepEqual(film.tracks[0].clips.map((c) => [c.at, c.time]), [[0, [0, 4]], [4, [0, 3]], [7, [0, 3]]], 'where and as long as the places were');
  assert.deepEqual(film.tracks[0].clips[0].overrides, [{ fade: [0.5, 0] }], 'the place\'s fade stays; what it said of its page\'s layers is the page\'s');
  const words = film.tracks[1].clips[0];
  assert.equal(words.src, 'saved/t/title.html');
  assert.deepEqual(words.box, { x: 420, y: 756, w: 1080, h: 216 });
  assert.deepEqual(words.attrs, { 'data-props': '[]' });
  const ids = film.tracks.flatMap((t) => t.clips.map((c) => c.id));
  assert.equal(new Set(ids).size, ids.length, 'every clip its own id, one picture shown twice too');
});

test('upright pictures make an upright film, its words laid out for it', () => {
  const film = templateFilm(template, [photo('a', 1080, 1920)]);
  assert.deepEqual(film.stage, { w: 1080, h: 1920 });
  const { box } = film.tracks[1].clips[0];
  assert.equal(box.w, Math.round(1080 * 0.92), 'no wider than the picture');
  assert.equal(box.x, Math.round(540 - box.w / 2));
});

test('with none of the person\'s the template\'s own examples stay', () => {
  assert.deepEqual(srcs(templateFilm(template, [])), ['saved/t/slot.html', 'saved/t/example-2.jpg', 'saved/t/example-3.webp']);
});

test('a video fills its place: as it is, or whole, once or more, a little slower or faster', () => {
  const once = { turn: 0, turns: 1, silent: false };
  assert.deepEqual(filled(place(4), video('long', 20), once).map((c) => [c.at, c.clip]), [[10, { src: 'assets/long.mp4', time: [0, 4] }]]);
  assert.deepEqual(filled(place(4), video('near', 3), once).map((c) => c.clip), [{ src: 'assets/near.mp4', speed: 0.75, time: [0, 3] }]);
  assert.deepEqual(filled(place(5), video('short', 2), once).map((c) => [c.at, c.clip.speed, c.clip.time]), [[10, 0.8, [0, 2]], [12.5, 0.8, [0, 2]]]);
  assert.deepEqual(filled(place(2.6), video('short', 1.4), once).map((c) => [c.at, c.clip.speed]), [[10, 1.076], [11.3, 1.076]], 'twice, nearly as it is, not once at half its speed');
  /* the place's fades are its first and last moments' */
  const fading = { track: 0, at: 0, clip: { src: 'saved/t/slot.html', time: [0, 6], overrides: [{ fade: [0.5, 1] }] } };
  assert.deepEqual(filled(fading, video('short', 2), once).map((c) => c.clip.overrides), [[{ fade: [0.5, 0] }], undefined, [{ fade: [0, 1] }]]);
  /* never past the place's end, nor over the next time it plays */
  for (const [length, has] of [[3, 1.4], [2.7, 0.8], [0.9, 0.31], [3.333, 3.3], [7.77, 1.234]]) {
    const clips = filled(place(length), video('odd', has), once);
    clips.forEach((c, i) => {
      const end = c.at + c.clip.time[1] / c.clip.speed, next = clips[i + 1]?.at ?? 10 + length;
      assert.ok(end <= next + 0.0006 && next - end < 0.005, `${length} s of a ${has} s video: ${end} to ${next}`);
      assert.ok(c.clip.speed >= 0.62 && c.clip.speed <= 1.25 && c.clip.time[1] <= has);
    });
  }
  /* shown in more than one place: further into itself each time */
  assert.deepEqual([0, 1, 2].map((turn) => filled(place(4), video('long', 20), { turn, turns: 3, silent: false })[0].clip.time), [[0, 4], [8, 12], [16, 20]]);
});

test('its music plays under it to its end and fades out, and the videos in the places are silent then', () => {
  const film = templateFilm(template, [video('a', 30)], { path: 'assets/song.mp3', duration: 60 });
  assert.equal(film.tracks.length, 3);
  const { id, ...song } = film.tracks[2].clips[0];
  assert.ok(id);
  assert.deepEqual(song, { src: 'assets/song.mp3', at: 0, time: [0, 10], overrides: [{ fade: [0, 1.5] }] });
  assert.ok(film.tracks[0].clips.every((c) => c.volume === 0));
  assert.deepEqual(templateFilm(template, [], { path: 'assets/jingle.mp3', duration: 3 }).tracks[2].clips[0].time, [0, 3], 'a song shorter than the film plays once');
  assert.ok(templateFilm(template, [video('a', 30)]).tracks[0].clips.every((c) => c.volume === undefined), 'no music: heard');
});

test('the film is written where there is none, of the files that can be shown, and never over one', async () => {
  const root = mkdtempSync(join(tmpdir(), 'of-template-film-'));
  const known = { 'assets/a.jpg': { width: 1080, height: 1920 }, 'assets/b.mp4': { duration: 12, width: 1080, height: 1920 }, 'assets/song.mp3': { duration: 40 } };
  const asked = { ...template, files: ['assets/a.jpg', 'assets/notes.pdf', 'assets/b.mp4', 'assets/broken.mp4'], music: 'assets/song.mp3' };
  const facts = async (path) => { if (path === 'assets/broken.mp4') throw new Error('not a video'); return known[path] ?? null; };
  const told = await beginTemplateFilm(root, asked, { facts });
  assert.match(told[0], /film\.html was just made from it/, 'what an agent is told of it');
  assert.equal(told.some((line) => /had no place/.test(line)), false);
  const file = join(root, 'film.html');
  const { value } = readFilmFile(readFileSync(file, 'utf8'));
  assert.deepEqual(value.stage, { w: 1080, h: 1920 });
  assert.deepEqual(srcs(value), ['assets/a.jpg', 'assets/b.mp4', 'assets/a.jpg']);
  const written = readFileSync(file, 'utf8');
  assert.equal(await beginTemplateFilm(root, { ...asked, files: [] }, { facts }), null);
  assert.equal(readFileSync(file, 'utf8'), written);
  /* an empty one (a project whose film was never made) is none */
  writeFileSync(file, '\n');
  const five = ['assets/a.jpg', 'assets/a.jpg', 'assets/a.jpg', 'assets/a.jpg', 'assets/b.mp4'];
  const more = await beginTemplateFilm(root, { ...asked, files: five, shape: 'wide' }, { facts });
  assert.ok(more.some((line) => /^2 of their files had no place/.test(line)), 'and how many of the pictures it had no place for');
  assert.deepEqual(readFilmFile(readFileSync(file, 'utf8')).value.stage, { w: 1920, h: 1080 }, 'wide when asked for, upright as they are');
});
