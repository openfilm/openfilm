import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readExamples, readFeatured } from './examples.mjs';

test('the Studio reads all six independent homepage selections and preserves the old pins', () => {
  const homeItems = {
    posts: ['tutorial:mira/editing', 'tutorial:mira/lighting'], films: ['example:mira/night'],
    plugins: ['skill:mira/editor'], skills: ['skill:mira/cut'], assets: ['asset:sound/rain', 'pack:mira/loops'], creators: ['mira'],
  };
  const featured = readFeatured({ featured: { homeItems, pins: ['tutorial:mira/old'] } });
  assert.deepEqual(featured.homeItems, homeItems);
  assert.deepEqual(featured.pins, ['mira/old']);
  assert.equal(readFeatured({ featured: { homeItems: { skills: ['example:mira/night'] } } }).homeItems, undefined);
});

test('an older selection reaches the homepage without changing the films available to the banner', () => {
  const examples = Array.from({ length: 53 }, (_, i) => ({
    owner: 'mira', name: `film-${i}`, title: `Film ${i}`, via: 'openfilm', hosted: { manifest: 'a'.repeat(64) },
  }));
  const ordinary = readExamples({ examples });
  const films = readExamples({ examples, featured: { homeItems: { films: ['example:mira/film-51'] } } });
  assert.deepEqual(films.filter((film) => !film.homeOnly), ordinary);
  assert.deepEqual(films.filter((film) => film.homeOnly).map((film) => film.id), ['mira.film-51']);
});
