import { test } from 'node:test';
import assert from 'node:assert/strict';
import { assetNamed, featuredFirst, homeFirst, homeHero, makersShown, orderedHomeSections, shelfThings, shelvesShown, thingKey, type Featured, type FeaturedShelf } from './community-featured.ts';

const HEX = 'a'.repeat(64);

test('the homepage uses the published order and keeps sections older indexes do not name', () => {
  const defaults = ['hero', 'posts', 'films', 'plugins'];
  assert.deepEqual(orderedHomeSections(defaults), defaults);
  assert.deepEqual(orderedHomeSections(defaults, ['films', 'future', 'hero', 'films']), ['films', 'hero', 'posts', 'plugins']);
});

test('direct home selections take precedence and only existing recommendations fill the remaining places', () => {
  const fallback = [{ id: 'a' }, { id: 'b' }, { id: 'c' }];
  const extra = [{ id: 'selected' }, { id: 'unselected' }];
  const key = (item: { id: string }) => item.id;
  assert.deepEqual(homeFirst(fallback, key, ['c', 'missing', 'selected', 'c'], extra).map(key), ['c', 'selected', 'a', 'b']);
  assert.deepEqual(homeFirst(fallback, key, [], extra), fallback);
});

test('one banner turn per content tab, in navigation order, with previews from that tab only', () => {
  const rows = {
    assets: ['pack:mira/loops', 'asset:media/clouds'], plugins: ['skill:mira/editor'], skills: ['skill:mira/cut'],
    posts: ['tutorial:mira/editing', 'tutorial:mira/light'], films: ['night', 'dawn', 'rain', 'lake', 'sun', 'snow'],
    creators: ['mira'], benchmark: ['model'],
  };
  assert.deepEqual(homeHero(rows), [
    { section: 'films', lead: 'night', preview: ['dawn', 'rain', 'lake', 'sun'] },
    { section: 'posts', lead: 'tutorial:mira/editing', preview: ['tutorial:mira/light'] },
    { section: 'plugins', lead: 'skill:mira/editor', preview: [] },
    { section: 'skills', lead: 'skill:mira/cut', preview: [] },
    { section: 'assets', lead: 'pack:mira/loops', preview: ['asset:media/clouds'] },
  ]);
});

test('banner preferences select works within a tab without replacing other tabs', () => {
  const ids = ['skill:mira/cut', 'example:mira/dawn', 'example:mira/night', 'example:mira/gone'];
  const row = (...keys: string[]) => homeFirst(keys, id => id, ids);
  const slides = homeHero({
    films: row('example:mira/night', 'example:mira/dawn'), posts: [],
    plugins: row('skill:mira/editor'), skills: row('skill:mira/sound', 'skill:mira/cut'), assets: [],
  });
  assert.deepEqual(slides.map(s => s.lead), ['example:mira/dawn', 'skill:mira/editor', 'skill:mira/cut']);
  assert.deepEqual(slides[0].preview, ['example:mira/night']);
});

test('an empty category takes no turns, even when another category has many picks', () => {
  const empty = { films: [], posts: [], plugins: [], skills: [], assets: [] };
  assert.deepEqual(homeHero(empty), []);
  assert.deepEqual(homeHero({ ...empty, posts: ['one', 'two', 'three'] }), [
    { section: 'posts', lead: 'one', preview: ['two', 'three'] },
  ]);
});

const HERE = {
  skills: [{ uid: 'openfilm/replicate' }, { uid: 'someone/board' }],
  examples: [{ id: 'one-prompt' }, { id: 'mira.rain-night' }],
  packs: [{ id: 'mira/dot-loops' }, { id: 'mira/media-dot-sunset' }],
  assets: [{ id: `community/v1/media/dot-sunset-v2-${HEX}/community-media-dot-sunset.mp4` }, { id: `community/v1/effect/snow-v1-${HEX}` }, { id: `community/v1/media/dot-v2-v1-${HEX}/x.mp4` }],
};
const shelf = (id: string, ...items: string[]): FeaturedShelf => ({
  id, title: { en: id }, text: {}, items: items.map((x) => ({ kind: x.slice(0, x.indexOf(':')) as FeaturedShelf['items'][number]['kind'], id: x.slice(x.indexOf(':') + 1) })),
});

test('a shelf shows its things in its order, each found among what OpenFilm has read', () => {
  const things = shelfThings(shelf('picks', 'example:mira.rain-night', 'skill:openfilm/replicate', 'pack:mira/dot-loops', 'asset:media/dot-sunset', 'example:one-prompt'), HERE);
  assert.deepEqual(things.map((x) => x.key), ['example:mira.rain-night', 'skill:openfilm/replicate', 'pack:mira/dot-loops', 'asset:media/dot-sunset', 'example:one-prompt']);
  assert.deepEqual(things.map((x) => (x.kind === 'skill' ? x.skill.uid : x.kind === 'example' ? x.example.id : x.kind === 'pack' ? x.pack.id : x.asset.id)), [
    'mira.rain-night', 'openfilm/replicate', 'mira/dot-loops', HERE.assets[0]!.id, 'one-prompt',
  ]);
  assert.equal(thingKey({ kind: 'pack', id: 'mira/dot-loops' }), 'pack:mira/dot-loops');
});

test('what a shelf names and is not there is left out: taken back, not read yet, or a kind of its own', () => {
  const things = shelfThings(shelf('picks', 'example:gone', 'skill:someone/later', 'skill:openfilm/replicate', 'pack:mira/old', 'asset:media/old', 'example:openfilm/replicate'), HERE);
  assert.deepEqual(things.map((x) => x.key), ['skill:openfilm/replicate']);
  /* a shelf left with nothing is not shown, and the others keep their order */
  const featured: Featured = { shelves: [shelf('gone', 'example:gone'), shelf('b', 'example:one-prompt'), shelf('a', 'skill:someone/board')], makers: [] };
  assert.deepEqual(shelvesShown(featured, HERE).map((x) => [x.shelf.id, x.things.length]), [['b', 1], ['a', 1]]);
  assert.deepEqual(shelvesShown(null, HERE), []);
  /* nothing read yet: nothing to show, and no shelf */
  assert.deepEqual(shelvesShown(featured, { skills: [], examples: [], packs: [], assets: [] }), []);
});

test('a thing of the library is found by its name in the Community, whatever its version', () => {
  assert.equal(assetNamed(HERE.assets, 'media/dot-sunset'), HERE.assets[0]);
  assert.equal(assetNamed(HERE.assets, 'effect/snow'), HERE.assets[1]);
  /* a name that begins another's is not it */
  assert.equal(assetNamed(HERE.assets, 'media/dot'), undefined);
  assert.equal(assetNamed(HERE.assets, 'media/dot-v2'), HERE.assets[2]);
  assert.equal(assetNamed(HERE.assets, 'effect/sno'), undefined);
  assert.equal(assetNamed([{ id: 'effects/snow' }], 'effects/snow'), undefined);
});

test('the makers put forward, each with how many things of theirs are here', () => {
  const featured: Featured = { shelves: [], makers: ['mira', 'someone', 'quiet'] };
  assert.deepEqual(makersShown(featured, ['mira', 'openfilm', 'mira', 'someone', 'mira']), [{ name: 'mira', count: 3 }, { name: 'someone', count: 1 }, { name: 'quiet', count: 0 }]);
  assert.deepEqual(makersShown(null, ['mira']), []);
});

test('the shelves name things first in their order, a thing on two shelves where it first is; the rest keep theirs', () => {
  const films = [{ id: 'openfilm.one-prompt' }, { id: 'openfilm.openfilm-intro' }, { id: 'msqq.garden' }, { id: 'pic.011' }, { id: 'recreation.intelligence-age' }];
  const shown = [
    { things: [{ key: 'example:recreation.intelligence-age' }, { key: 'example:openfilm.one-prompt' }, { key: 'example:pic.011' }, { key: 'example:openfilm.openfilm-intro' }] },
    { things: [{ key: 'example:pic.011' }, { key: 'skill:openfilm/replicate' }] },
  ];
  assert.deepEqual(featuredFirst(films, (f) => `example:${f.id}`, shown).map((f) => f.id),
    ['recreation.intelligence-age', 'openfilm.one-prompt', 'pic.011', 'openfilm.openfilm-intro', 'msqq.garden']);
  /* no shelves: as they were */
  assert.deepEqual(featuredFirst(films, (f) => `example:${f.id}`, []), films);
});
