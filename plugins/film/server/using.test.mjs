import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { BUILT_IN, libraryBox } from 'openfilm/studio';
import { filmHtml, readFilmFile } from '../lib/film-doc.mjs';
import { gradeFilter } from '../lib/look-filter.mjs';
import { boxOf, using } from './using.mjs';

/** A project whose film has this picture. */
function project(w = 1920, h = 1080) {
  const root = mkdtempSync(join(tmpdir(), 'of-using-'));
  writeFileSync(join(root, 'film.html'), filmHtml({ stage: { w, h }, tracks: [{ clips: [{ id: 'a', src: 'assets/a.jpg', time: [0, 6] }] }] }));
  return root;
}
const FILLED = [[/THE FILM&#39;S LENGTH|THE FILM'S LENGTH|THE SHOT'S LENGTH|HOW LONG IT STAYS/g, '6'], [/WHERE THE SHOT STARTS|WHEN/g, '1'], [/THE CUT − [\d.]+/g, '2']];
/** The clips it says to write, read as film.html reads them once an agent has put its times in. */
function written(lines) {
  const tags = lines.flatMap((line) => line.match(/<(iframe|img|video|audio)\b.*(?:<\/\1>|>)/)?.[0].replace(/ {3}\(a bed.*/, '') ?? [])
    .map((tag) => FILLED.reduce((all, [word, is]) => all.replace(word, is), tag));
  const { value, problems } = readFilmFile(`<!doctype html><html><head><meta name="viewport" content="width=1920, height=1080"></head><body>${tags.map((tag) => `<section>${tag}</section>`).join('')}</body></html>`);
  assert.deepEqual(problems, []);
  return value.tracks.flatMap((track) => track.clips);
}
const page = (src, more = {}) => ({ clip: { src: `saved/openfilm/${src}`, time: [0, 3], ...more } });

test('its place on the picture is Studio\'s own', () => {
  for (const stage of [{ w: 1920, h: 1080 }, { w: 1080, h: 1920 }, { w: 1280, h: 720 }]) {
    for (const item of [{ w: 256, h: 256, fit: 0.3 }, { w: 1346, h: 230, fit: 0.213 }, { w: 1600, h: 200, fit: 0.4 }, { w: 700, h: 160, fit: 0.15, low: true }, { w: 400, h: 400 }, {}]) {
      assert.deepEqual(boxOf(item, stage), libraryBox(item, stage), JSON.stringify([item, stage]));
    }
  }
  assert.equal(BUILT_IN, 'openfilm');
});

test('a thing nothing more is known of: what landed, and where it goes', async () => {
  assert.deepEqual(await using('/nowhere', { path: 'assets/rain.m4a' }), ['In film.html, on a sound track: <audio src="assets/rain.m4a"></audio>']);
  assert.match((await using('/nowhere', { path: 'assets/calm.mp3' }, { music: true })).join('\n'), /<audio src="assets\/calm\.mp3"><\/audio> {3}\(a bed under a voice: volume="0\.3"\)$/);
  assert.match((await using('/nowhere', page('sticker-heart/heart.html'))).join('\n'), /on a track above what it goes over:\n {2}<iframe src="saved\/openfilm\/sticker-heart\/heart\.html#t=0,3"><\/iframe>/);
  assert.deepEqual(await using('/nowhere', null), []);
});

test('a filter lies over the whole film with its grade, one to a film', async () => {
  const grade = { sat: 1.1, all: [0, 0.5, 1] };
  const lines = await using(project(), page('filter-warm/layer.html'), { item: { id: 'filter/warm', cat: 'filter', kind: 'look', grade } });
  assert.match(lines.join('\n'), /over the whole film, above its pictures and under its words/);
  assert.match(lines.join('\n'), /#t=0,THE FILM'S LENGTH"/);
  assert.match(lines.at(-1), /^A film has one/);
  const [clip] = written(lines);
  assert.equal(clip.style, `backdrop-filter: ${gradeFilter('filter/warm', grade)}`);
});

test('an effect goes round over one shot, a sticker where it is put, each marked as Studio marks it', async () => {
  const [effect] = written(await using(project(), page('effect-snow/snow.html'), { item: { id: 'effect/snow', cat: 'effect', kind: 'page' } }));
  assert.deepEqual([effect.at, effect.time, effect.attrs], [1, [0, 6], { 'data-openfilm-loop': '' }]);
  const heart = { id: 'sticker/heart', cat: 'sticker', kind: 'page', w: 400, h: 400 };
  const [sticker] = written(await using(project(1080, 1920), page('sticker-heart/heart.html'), { item: heart }));
  assert.deepEqual([sticker.box, sticker.size, sticker.attrs], [libraryBox(heart, { w: 1080, h: 1920 }), { w: 576, h: 576 }, { 'data-openfilm-loop': '' }]);
});

test('a title says its lines in the film, never in its page', async () => {
  const props = JSON.stringify([{ name: 'Title', type: 'text', at: '.t' }, { name: 'Line', type: 'text', at: 'p', n: 2 }, { name: 'Color', type: 'var', var: '--color' }]);
  const item = { id: 'text/title', cat: 'text', kind: 'page', w: 1000, h: 250, fit: 0.2, durationMs: 3000 };
  const [two] = written(await using(project(), page('text-title/title.html', { attrs: { 'data-props': props } }), { item }));
  assert.deepEqual(two.overrides, [{ at: '.t', text: 'LINE 1' }, { at: 'p', n: 2, text: 'LINE 2' }]);
  assert.deepEqual([two.time, two.box], [[0, 3], libraryBox(item, { w: 1920, h: 1080 })]);
  const plain = await using(project(), page('text-title/title.html'), { item });
  assert.equal(written(plain)[0].overrides, undefined);
  assert.match(plain.join('\n'), /\{"at":"CSS SELECTOR","text":"…"\} for each line/);
});

test('what goes low on the picture stays clear of the film\'s captions', async () => {
  const item = { id: 'text/lower', cat: 'text', kind: 'page', w: 422, h: 226, fit: 0.209, low: true, durationMs: 3000 };
  const plain = project();
  const [low] = written(await using(plain, page('text-lower/lower.html'), { item }));
  assert.deepEqual(low.box, libraryBox(item, { w: 1920, h: 1080 }));
  writeFileSync(join(plain, 'film.html'), filmHtml({ stage: { w: 1920, h: 1080 }, tracks: [{ clips: [], captions: { src: 'captions/en.vtt', kind: 'captions', srclang: 'en', label: 'Captions' } }, { clips: [{ id: 'a', src: 'assets/a.jpg', time: [0, 6] }] }] }));
  const [raised] = written(await using(plain, page('text-lower/lower.html'), { item }));
  assert.equal(raised.box.y + raised.box.h, Math.round(1080 * 0.83));
  assert.deepEqual({ ...raised.box, y: 0 }, { ...low.box, y: 0 });
});

test('a look for words is worn by a line of them, or by the film\'s captions', async () => {
  const vars = { '--color': '#0ff', '--weight': '900' };
  const line = await using(project(), page('text-text/text.html'), { item: { id: 'text/style-neon', cat: 'text', kind: 'textstyle', vars } });
  assert.deepEqual(written(line)[0].overrides, [{ at: ':root', style: vars }, { at: '.t', text: 'THE WORDS' }]);
  assert.match(line.at(-1), /--color: #0ff; --weight: 900$/);
  const captions = await using(project(), null, { item: { id: 'text/style-subtitle', cat: 'text', kind: 'textstyle', tags: ['subtitle'], vars } });
  assert.match(captions.join('\n'), /::cue \{ --color: #0ff; --weight: 900 \}/);
  assert.deepEqual(written(captions), []);
});

test('a crossing: a page over the cut, a fade, or what the two shots do themselves', async () => {
  const cut = { cat: 'transition', place: 'cut' };
  const over = await using(project(), page('transition-wipe/wipe.html'), { item: { id: 'transition/wipe', kind: 'page', durationMs: 800, ...cut } });
  assert.match(over.join('\n'), /#t=0,0\.8" at="THE CUT − 0\.4"/);
  const dissolve = (await using(project(), null, { item: { id: 'transition/dissolve', kind: 'fade', fade: 'dissolve', ...cut } })).join('\n');
  assert.match(dissolve, /the outgoing shot runs 0\.5 s longer\n.*its first 0\.5 s on the track above, at the cut, with overrides='\[\{"fade":\[0\.5,0\]\}\]'/);
  const root = project();
  const white = (await using(root, null, { item: { id: 'transition/dip-white', kind: 'fade', fade: 'dip-white', ...cut } })).join('\n');
  assert.match(white, /\{"fade":\[0,0\.25\]\}.*\{"fade":\[0\.25,0\]\}/);
  assert.match(white, /<iframe src="transitions\/white\.html#t=0,0\.5" at="THE CUT − 0\.25">/);
  assert.ok(existsSync(join(root, 'transitions/white.html')), 'the white page is there to be shown');
  const black = project();
  assert.doesNotMatch((await using(black, null, { item: { id: 'transition/dip-black', kind: 'fade', fade: 'dip-black', ...cut } })).join('\n'), /iframe/);
  assert.equal(existsSync(join(black, 'transitions')), false);
  const move = (name, slot) => ({ name, body: slot === 'in' ? 'from { translate: 100vw 0 }' : 'to { translate: -100vw 0 }', secs: 0.6, ease: 'ease-out' });
  const motion = { in: move('push-in', 'in'), out: move('push-out', 'out') };
  const lap = (await using(project(), null, { item: { id: 'transition/push', kind: 'motion', lap: true, motion, ...cut } })).join('\n');
  assert.match(lap, /the outgoing shot runs 0\.6 s longer, with style="animation: push-out 0\.6s ease-out calc\(var\(--clip-length\) - 0\.6s\) forwards"/);
  assert.match(lap, /@keyframes push-in \{ from \{ translate: 100vw 0 \} \}\n {2}@keyframes push-out/);
  const turn = (await using(project(), null, { item: { id: 'transition/turn', kind: 'motion', motion, ...cut } })).join('\n');
  assert.match(turn, /the cut stays where it is/);
  assert.match(turn, /the incoming shot: style="animation: push-in 0\.6s ease-out backwards"/);
});

test('a template is a film of its own in the project, one clip of the film, its music with it', async () => {
  const root = project(1080, 1920);
  const clips = [
    { track: 0, at: 0, clip: { src: 'saved/openfilm/t/title.html', time: [0, 2] } },
    { track: 1, at: 0, clip: { src: 'saved/openfilm/t/slot.html', time: [0, 2] } }, { track: 1, at: 2, clip: { src: 'saved/openfilm/t/example-2.jpg', time: [0, 2] } },
  ];
  const item = { id: `community/v1/template/travel-vlog-v1-${'a1'.repeat(32)}`, cat: 'template', kind: 'group', durationMs: 4000 };
  const lines = await using(root, { clips }, { item, tune: { path: 'assets/calm.mp3', duration: 60 } });
  assert.match(lines.join('\n'), /parts\/travel-vlog\/film\.html, with 2 places for pictures and its music/);
  assert.deepEqual(written(lines)[0].src, 'parts/travel-vlog/film.html');
  assert.deepEqual(written(lines)[0].time, [0, 4]);
  const own = readFilmFile(readFileSync(join(root, 'parts/travel-vlog/film.html'), 'utf8')).value;
  assert.deepEqual(own.stage, { w: 1080, h: 1920 }, 'in the picture it goes in');
  assert.deepEqual(own.tracks.map((track) => track.clips.map((clip) => clip.src)), [
    ['../../saved/openfilm/t/title.html'], ['../../saved/openfilm/t/slot.html', '../../saved/openfilm/t/example-2.jpg'], ['../../assets/calm.mp3'],
  ]);
  assert.match((await using(root, { clips }, { item })).join('\n'), /parts\/travel-vlog-2\/film\.html, with 2 places for pictures\. /, 'taken twice: a film each');
});

test('a photo, a video, and music from the film\'s start to its end', async () => {
  const [photo] = written(await using(project(), { path: 'assets/bridge.jpg' }, { item: { id: 'media/bridge', cat: 'media', kind: 'file', media: 'image' } }));
  assert.deepEqual([photo.src, photo.time], ['assets/bridge.jpg', [0, 4]]);
  const [video] = written(await using(project(), { path: 'assets/sky.mp4' }, { item: { id: 'media/sky', cat: 'media', kind: 'file', media: 'video', durationMs: 20020 } }));
  assert.deepEqual([video.src, video.time], ['assets/sky.mp4', [0, 20.02]]);
  const music = (await using(project(), { path: 'assets/calm.mp3' }, { music: true, item: { id: 'music/calm', cat: 'music', kind: 'sound' } })).join('\n');
  assert.match(music, /^In film\.html, on a sound track: <audio src="assets\/calm\.mp3"><\/audio>/);
  assert.match(music, /In place of the music the film has, unless both are asked for/);
});
