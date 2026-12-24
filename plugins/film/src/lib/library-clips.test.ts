import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { LibraryItem } from 'openfilm/studio';
import { cutTrack, cutsOf, filterNamed, isFilterLayer, isLibraryClip, isLibraryEffect, isLibrarySticker, isLibraryTitle, isTextClip, lookOf, onCut, placedGroup, withLook, withRootVars } from './library-clips.ts';
import { gradeFilter } from './grade.ts';
import { filmLibraryPath, filmSrcIsLibrary } from './film.ts';

const look: LibraryItem = { id: 'filters/bw', cat: 'filter', group: 'mono', name: { en: 'Black and white' }, kind: 'look', filter: 'grayscale(1)' };

test('a transition page put down near a cut has its middle on the cut; far from one it stays', () => {
  /* its start snapped to the cut at 5 s: moved back by half its length */
  assert.equal(onCut(5, 800, [5, 10]), 4.6);
  /* its middle near the cut */
  assert.equal(onCut(9.5, 800, [5, 10]), 9.6);
  assert.equal(onCut(7, 800, [5, 10]), 7);
  assert.equal(onCut(0.1, 800, [0.2]), 0);
});

test('a look goes on before the clip\'s own adjustments, in place of the last look, and is read back with its strength', () => {
  const bw = gradeFilter('filters/bw', { sat: 0 });
  const on = withLook('object-fit: cover; filter: blur(2px)', bw);
  assert.equal(on, `object-fit: cover; filter: ${bw} blur(2px)`);
  assert.equal(withLook(on!, null), 'object-fit: cover; filter: blur(2px)');
  assert.equal(withLook(`filter: ${bw}`, null), null);
  assert.deepEqual(lookOf(`object-fit: cover; filter: ${gradeFilter('filters/bw', { sat: 0 }, 0.4)}`, [look]), { item: look, amount: 0.4 });
  assert.equal(lookOf('filter: blur(1px)', [look]), null);
});

test('a transition page goes on the track dropped on when it has room, else on a new one above it', () => {
  const tracks = [{ docIndex: 0, blocks: [] }, { docIndex: 1, blocks: [{ clipId: 'a', startMs: 0, endMs: 5000 }, { clipId: 'b', startMs: 5000, endMs: 9000 }] }];
  assert.deepEqual(cutsOf(tracks), [0, 5, 9]);
  assert.equal(cutTrack(tracks, 0, 4.6, 800), 0);
  assert.deepEqual(cutTrack(tracks, 1, 4.6, 800), { insert: 1 });
  assert.deepEqual(cutTrack(tracks, { insert: 2 }, 4.6, 800), { insert: 2 });
  assert.deepEqual(cutTrack(tracks, undefined, 4.6, 800), { insert: 0 });
});

test('a text style or motion is the text component\'s variables, set in its clip\'s :root entry beside the rest', () => {
  assert.ok(isTextClip('saved/openfilm/text-text/text.html'));
  assert.ok(!isTextClip('saved/openfilm/text-title-bold/title-bold.html'));
  assert.deepEqual(withRootVars(undefined, { '--color': 'red' }), [{ at: ':root', style: { '--color': 'red' } }]);
  assert.deepEqual(
    withRootVars([{ fade: [0.2, 0] }, { at: ':root', style: { '--clip-length': '3s', '--color': 'blue' } }, { at: '.t', text: 'Hi' }], { '--color': 'red', '--in': 'pop' }),
    [{ fade: [0.2, 0] }, { at: ':root', style: { '--clip-length': '3s', '--color': 'red', '--in': 'pop' } }, { at: '.t', text: 'Hi' }],
  );
});

test('a template\'s clip with a place of its own is laid out for the picture, wide or tall, and the place goes', () => {
  const clips = [
    { track: 0, at: 0, clip: { src: 'title.html', size: { w: 1200, h: 300 }, attrs: { 'data-place': '{"x":0.5,"y":0.8,"fit":0.2}' } } },
    { track: 1, at: 0, clip: { src: 'slot.html', style: 'object-fit: cover' } },
  ];
  const wide = placedGroup(clips, { w: 1920, h: 1080 });
  assert.deepEqual(wide[0]!.clip, { src: 'title.html', size: { w: 864, h: 216 }, box: { x: 528, y: 756, w: 864, h: 216 } });
  assert.equal(wide[1], clips[1]);
  /* tall: no wider than the picture */
  const tall = placedGroup(clips, { w: 1080, h: 1920 });
  assert.deepEqual(tall[0]!.clip.box, { x: 43, y: 1412, w: 994, h: 249 });
});

test('a filter on a track of its own is its layer page under the filter\'s name; an effect its own page', () => {
  assert.equal(isFilterLayer('saved/openfilm/filters-warm-film/layer.html#t=0,3'), true);
  assert.equal(isFilterLayer('saved/openfilm/community-v1-filter-warm-film-v1-15d862f2/layer.html#t=0,3'), true);
  assert.equal(isFilterLayer('saved/openfilm/filters-warm-film/other.html'), false);
  assert.equal(isFilterLayer('saved/openfilm/effects-grain/grain.html'), false);
  assert.equal(isLibraryEffect('saved/openfilm/effects-grain/grain.html#t=0,4'), true);
  assert.equal(isLibraryEffect('saved/openfilm/community-v1-effect-confetti-v1-0a1b/confetti.html'), true);
});

test('a sticker of the Community\'s is a sticker, as OpenFilm\'s own were; a text template or an effect is not', () => {
  assert.equal(isLibrarySticker('saved/openfilm/community-v1-sticker-emoji-red-heart-v1-15d862f2/emoji.html#t=1.5,2.5'), true);
  assert.equal(isLibrarySticker('saved/openfilm/stickers-arrow/arrow.html'), true);
  assert.equal(isLibrarySticker('saved/openfilm/community-v1-text-lower-block-v1-c5a7665d/lower-block.html'), false);
  assert.equal(isLibrarySticker('saved/openfilm/community-v1-effect-confetti-v1-0a1b/confetti.html'), false);
  assert.equal(isLibrarySticker('stickers/heart.png'), false);
});

test('a thing of the library is known wherever it came in from: kept and put in again, or named by a compound clip', () => {
  const kept = 'saved/OpenFilm-Packs/mine/Morning/saved/openfilm/community-v1-text-title-bold-v1-0a1b/title-bold.html#t=0,3';
  assert.equal(filmLibraryPath(kept), 'saved/openfilm/community-v1-text-title-bold-v1-0a1b/title-bold.html');
  assert.equal(filmLibraryPath('../../saved/openfilm/stickers-arrow/arrow.html'), 'saved/openfilm/stickers-arrow/arrow.html');
  assert.equal(filmLibraryPath('saved/OpenFilm-Packs/mine/Morning/title.html'), null);
  assert.equal(filmLibraryPath('assets/unsaved/openfilm/a.html'), null);
  assert.equal(filmLibraryPath(undefined), null);
  assert.ok(filmSrcIsLibrary(kept) && isLibraryClip(kept) && isLibraryTitle(kept));
  assert.equal(isLibraryTitle('saved/openfilm/text-text/text.html'), true);
  assert.equal(isLibraryTitle('saved/openfilm/community-v1-sticker-heart-v1-0a1b/heart.html'), false);
  assert.equal(isLibrarySticker('saved/OpenFilm-Packs/mine/x/saved/openfilm/community-v1-sticker-heart-v1-0a1b/heart.html'), true);
  assert.equal(isLibraryEffect('../../saved/openfilm/effects-grain/grain.html'), true);
  assert.equal(isFilterLayer('saved/OpenFilm-Packs/mine/x/saved/openfilm/filters-warm-film/layer.html'), true);
});

test('a filter in a film is found in the library by its place there, its name, and once the library has a later version', () => {
  const rev = 'e0cc43b94f8ace2a8f28d455cb4e3f346af1b5d2ef31fd87f913bb34cd534945';
  const warm = { id: `community/v1/filter/warm-film-v2-${rev}`, cid: 'filter/warm-film', grade: {} };
  const older = { id: `community/v1/filter/warm-film-v1-${rev}`, cid: 'filter/warm-film', grade: {} };
  const items = [{ id: 'community/v1/effect/warm-film-v1-0a1b2c3d', cid: 'effect/warm-film' }, warm, older];
  assert.equal(filterNamed(older.id, items), older, 'the very one');
  assert.equal(filterNamed(`community/v1/filter/warm-film-v3-${rev}`, items), warm, 'another version of it');
  assert.equal(filterNamed('filter/warm-film', items), warm, 'its name in the Community');
  assert.equal(filterNamed('filters/warm-film', items), warm, 'OpenFilm\'s own of before');
  assert.equal(filterNamed(`community-v1-filter-warm-film-v1-${rev}`, items), warm, 'a file of the film named after its place');
  assert.equal(filterNamed('filter/warm', items), null);
});
