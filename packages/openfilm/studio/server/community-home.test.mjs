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

test('the entire feed head is available, with the first ten valid placements in the published order', () => {
  const examples = Array.from({ length: 101 }, (_, i) => ({
    owner: 'mira', name: `film-${i}`, title: `Film ${i}`, via: 'openfilm', hosted: { manifest: 'a'.repeat(64) },
  }));
  const films = examples.slice(-11).reverse().map(f => `example:mira/${f.name}`);
  const index = { examples, featured: { homeItems: { films } }, more: { head: 100, examples: 120 } };
  assert.deepEqual(readExamples(index).map(f => f.id), examples.map(f => 'mira.' + f.name));
  assert.deepEqual(readFeatured(index).homeItems?.films, films.slice(0, 10));
});
