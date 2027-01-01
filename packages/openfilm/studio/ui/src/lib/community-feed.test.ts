import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { byIds, byOwner, drawPeople, filmsLeft, forgetFeed, heardTotals, moreFilms, pastHead, withExtra } from './community-feed.ts';
import type { Example } from './project-sources.ts';
import type { CommunityTutorial } from './community-tutorials.ts';

const film = (n: number) => ({ id: `mika.f${n}`, title: `F ${n}`, owner: 'mika' }) as unknown as Example;
const post = (owner: string, name: string) => ({ owner, name, title: name }) as unknown as CommunityTutorial;

/** Studio answering pages: each asked kept, each answered by `answer`. */
function studio(answer: (q: URLSearchParams) => { items: unknown[]; next: string | null; total: number }) {
  const asked: URLSearchParams[] = [];
  globalThis.fetch = (async (url: string) => {
    const q = new URL(url, 'http://studio.test').searchParams;
    asked.push(q);
    return Response.json(answer(q));
  }) as typeof fetch;
  return asked;
}

beforeEach(() => forgetFeed());

test('film and post indexes can finish in either order and have different page sizes', async () => {
  const asked = studio(() => ({ items: [], next: null, total: 5 }));
  heardTotals('posts', { posts: 4, head: 2 });
  heardTotals('films', undefined);
  assert.equal(pastHead('posts'), true);
  heardTotals('films', { films: 5, head: 3 });
  heardTotals('posts', { posts: 4, head: 2 });
  await moreFilms();
  assert.equal(asked[0]?.get('cursor'), '3');
  heardTotals('posts', undefined);
  assert.equal(pastHead('films'), true);
  assert.equal(pastHead('posts'), false);
});

test('while the index carries them all nothing is read; past its head, the next films are, the newest on from the head', async () => {
  const asked = studio((q) => {
    const from = Number(q.get('cursor'));
    return { items: [film(from), film(from + 1)], next: from >= 102 ? null : String(from + 2), total: 104 };
  });
  heardTotals('films', undefined);
  assert.equal(pastHead('films'), false);
  await moreFilms();
  assert.equal(asked.length, 0);
  heardTotals('films', { films: 104, head: 100 });
  assert.deepEqual([pastHead('films'), pastHead('posts'), filmsLeft()], [true, false, true]);
  await moreFilms();
  await moreFilms();
  assert.deepEqual(asked.map((q) => [q.get('kind'), q.get('sort'), q.get('cursor'), q.get('limit')]), [['films', 'new', '100', '30'], ['films', 'new', '102', '30']]);
  assert.equal(filmsLeft(), false, 'the last page said so');
  await moreFilms();
  assert.equal(asked.length, 2);
  /* every list has them after its own, those it has already not twice */
  assert.deepEqual(withExtra('films', [film(101), film(1)]).map((f) => f.id), ['mika.f101', 'mika.f1', 'mika.f100', 'mika.f102', 'mika.f103']);
});

test('a maker\'s page asked before the totals are known reads theirs once they are; what a search found is read once, by id', async () => {
  const asked = studio((q) => (q.get('ids')
    ? { items: q.get('ids')!.split(',').map((id) => post(id.split(':')[1]!.split('/')[0]!, id.split('/')[1]!)), next: null, total: 0 }
    : { items: [post('sam', `p${q.get('cursor')}`)], next: q.get('cursor') === '0' ? '1' : null, total: 2 }));
  void byOwner('posts', 'sam');
  assert.equal(asked.length, 0, 'not known yet whether there are more');
  heardTotals('posts', { posts: 150, head: 100 });
  await new Promise((r) => setTimeout(r, 10));
  assert.deepEqual(asked.map((q) => [q.get('owner'), q.get('cursor')]), [['sam', '0'], ['sam', '1']]);
  await byOwner('posts', 'SAM');
  assert.equal(asked.length, 2, 'once a maker');
  assert.deepEqual(withExtra('posts', []).map((p) => `${p.owner}/${p.name}`), ['sam/p0', 'sam/p1']);
  await byIds('posts', ['tutorial:kim/a', 'kim/b', 'example:x/y']);
  await byIds('posts', ['tutorial:kim/a']);
  assert.deepEqual(asked.slice(2).map((q) => q.get('ids')), ['tutorial:kim/a,tutorial:kim/b']);
  assert.equal(asked[2]!.get('limit'), null);
});

test('a page Studio could not read is asked again the next time', async () => {
  let fail = true;
  globalThis.fetch = (async () => (fail ? Response.json({ error: 'offline' }, { status: 502 }) : Response.json({ items: [film(100)], next: null, total: 101 }))) as typeof fetch;
  heardTotals('films', { films: 101, head: 100 });
  await moreFilms();
  assert.equal(filmsLeft(), true);
  fail = false;
  await moreFilms();
  assert.deepEqual([filmsLeft(), withExtra('films', []).length], [false, 1]);
});

test('换一批 draws three others at random, the better liked oftener, never those shown while there are enough', () => {
  const pool = ['a', 'b', 'c', 'd', 'e', 'f', 'g'].map((key, i) => ({ key, points: i === 0 ? 400 : 0 }));
  let seed = 7;
  const random = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
  const shown = new Set(['b', 'c', 'd']);
  for (let i = 0; i < 50; i++) {
    const three = drawPeople(pool, shown, 3, random);
    assert.equal(three.length, 3);
    assert.equal(new Set(three.map((p) => p.key)).size, 3);
    assert.ok(three.every((p) => !shown.has(p.key)));
  }
  /* the best liked comes up in most draws among the many */
  const wide = Array.from({ length: 30 }, (_, i) => ({ key: `p${i}`, points: i === 0 ? 400 : 0 }));
  const hits = Array.from({ length: 200 }, () => drawPeople(wide, new Set(), 3, random)).filter((t) => t.some((p) => p.key === 'p0')).length;
  assert.ok(hits > 100, `the best liked drawn ${hits} times in 200`);
  /* too few others: those shown fill it */
  assert.deepEqual(drawPeople(pool.slice(0, 4), new Set(['a', 'b', 'c']), 3, random).map((p) => p.key)[0], 'd');
});
