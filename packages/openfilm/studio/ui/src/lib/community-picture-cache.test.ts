import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

test('startup skips old posters and cover placeholders, then restores the checked lists on restart', async t => {
  const home = 'openfilm.community.home', posts = 'openfilm.community.posts';
  const post = { owner: 'mika', name: 'notes', version: 7 };
  const old = { color: '#008700' };
  const data = new Map([
    [home, JSON.stringify({ catalog: 'kept', examples: [{ picture: '/api/community/films/mika/or/poster?v=a', look: old }] })],
    [posts, JSON.stringify([{ ...post, look: old }])],
  ]);
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => data.set(key, value),
  } });
  t.after(() => { if (previous) Object.defineProperty(globalThis, 'localStorage', previous); else Reflect.deleteProperty(globalThis, 'localStorage'); });

  async function startup(suffix: string) {
    const films = await import('./project-sources.ts' + suffix);
    const articles = await import('./community-tutorials.ts' + suffix);
    let listed;
    renderToStaticMarkup(createElement(function Reader() { listed = articles.useTutorialIndex().articles; return null; }));
    assert.equal(films.seenCatalog(), 'kept');
    return { films, articles, listed };
  }
  const first = await startup('');
  assert.equal(first.films.seenExamples(), null);
  assert.deepEqual(first.listed, [post]);
  assert.equal(first.articles.tutorialsApi.cover(post), '/api/community/tutorials/mika/notes/cover?v=7&rev=2');
  const coverSha256 = 'c'.repeat(64);
  assert.equal(first.articles.tutorialsApi.cover({ ...post, coverSha256 }), `/api/community/tutorials/mika/notes/cover?v=${coverSha256}&rev=2`);
  assert.equal(first.articles.tutorialsApi.cover({ owner: 'mika', name: 'notes' }), '/api/community/tutorials/mika/notes/cover?rev=2');

  const examples = [{ picture: '/api/community/films/mika/or/poster?v=b' }];
  const tutorials = [{ ...post, look: { color: '#123456' } }];
  t.mock.method(globalThis, 'fetch', async () => Response.json({ examples, tutorials }));
  Object.defineProperty(globalThis, 'window', { configurable: true, value: { setTimeout: (save: () => void) => setImmediate(save) } });
  try {
    await first.films.sourcesApi.examples();
    first.articles.refreshArticles();
    await new Promise(setImmediate);
  } finally { Reflect.deleteProperty(globalThis, 'window'); }
  assert.equal('examples' in JSON.parse(data.get(home)!), false);
  const next = await startup('?restart');
  assert.deepEqual(next.films.seenExamples(), examples);
  assert.deepEqual(next.listed, tutorials);
});
