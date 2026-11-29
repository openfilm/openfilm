import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { exampleSeconds, listExamples, listFeatured, listNews, readExamples, readFeatured, readNews, readTutorials } from '../../../packages/openfilm/studio/server/examples.mjs';

test('an index\'s examples: each with the address that fetches its folder, its poster from the repository', () => {
  const examples = readExamples({
    repo: 'https://github.com/openfilm/examples',
    examples: [
      { folder: 'one-prompt', title: 'One Prompt', description: 'Every frame is code.', poster: 'one-prompt/look.png', duration: '1:29',
        video: 'one-prompt/preview.mp4', category: 'music', segments: [{ title: 'S1-Open', from: 0, to: '0:12' }, { title: 'bad', from: 5, to: 2 }, { from: 1, to: 2 }] },
      { folder: '../escape', title: 'No' },
      { folder: 'untitled' },
      { folder: 'abs', title: 'Abs', poster: 'https://example.com/p.png', duration: 12 },
    ],
  });
  assert.deepEqual(examples, [
    {
      id: 'one-prompt', title: 'One Prompt', description: 'Every frame is code.', duration: 89,
      poster: 'https://raw.githubusercontent.com/openfilm/examples/main/one-prompt/look.png',
      video: 'https://raw.githubusercontent.com/openfilm/examples/main/one-prompt/preview.mp4',
      url: 'https://github.com/openfilm/examples/tree/main/one-prompt',
      category: 'music', segments: [{ title: 'S1-Open', from: 0, to: 12 }], owner: 'openfilm',
    },
    { id: 'abs', title: 'Abs', description: '', duration: 12, poster: 'https://example.com/p.png', video: null, url: 'https://github.com/openfilm/examples/tree/main/abs', category: null, segments: [], owner: 'openfilm' },
  ]);
  /* another repository: named by the index, or the one it is read from */
  assert.equal(readExamples({ repo: 'https://github.com/a/b', branch: 'dev', examples: [{ folder: 'x', title: 'X' }] })[0].url, 'https://github.com/a/b/tree/dev/x');
  assert.equal(readExamples({ examples: [{ folder: 'x', title: 'X' }] }, 'https://raw.githubusercontent.com/c/d/trunk/examples.json')[0].url, 'https://github.com/c/d/tree/trunk/x');
  assert.deepEqual(readExamples(null), []);
  assert.deepEqual(readExamples({ examples: 'no' }), []);
});

test('the Community\'s listings: each in its publisher\'s repository, its posters at the commit listed, its folder from main', () => {
  const commit = 'a'.repeat(40);
  const [one, ...rest] = readExamples({
    examples: [
      { name: 'city-walk', owner: 'ana', repo: 'https://github.com/ana/films', path: 'walks/city', commit, title: 'City walk', poster: 'look.jpg', duration: '0:42', category: 'vlog' },
      { name: 'no-commit', owner: 'ana', repo: 'https://github.com/ana/films', path: 'x', commit: 'main', title: 'No' },
      { name: 'elsewhere', owner: 'ana', repo: 'https://gitlab.com/ana/films', path: 'x', commit, title: 'No' },
      { name: 'escape', owner: 'ana', repo: 'https://github.com/ana/films', path: '../x', commit, title: 'No' },
    ],
  }, 'https://index.test/index.json');
  assert.equal(rest.length, 0, 'not well formed: left out');
  assert.deepEqual(one, {
    id: 'city-walk', title: 'City walk', description: '', duration: 42, category: 'vlog', segments: [], owner: 'ana', video: null,
    poster: `https://raw.githubusercontent.com/ana/films/${commit}/walks/city/look.jpg`,
    url: 'https://github.com/ana/films/tree/main/walks/city',
  });
});

test('a listing without a path: the top of its own repository', () => {
  const commit = 'b'.repeat(40);
  const [one] = readExamples({ examples: [{ name: 'dot-lab', repo: 'https://github.com/ana/dot-lab', commit, title: 'Dot Lab', poster: 'look.jpg' }] }, 'https://index.test/index.json');
  assert.equal(one.url, 'https://github.com/ana/dot-lab/tree/main');
  assert.equal(one.poster, `https://raw.githubusercontent.com/ana/dot-lab/${commit}/look.jpg`);
});

test('news: those of today, newest first, English always there; a link is https or a line of the Community, a picture https', () => {
  const news = readNews({
    news: [
      { id: 'old', title: { en: 'Old' }, from: '2026-10-01', until: '2026-10-31' },
      { id: 'later', title: { en: 'Later' }, from: '2026-12-01' },
      { id: 'a', title: { en: 'A', 'zh-CN': '甲' }, text: { en: 'Line' }, from: '2026-11-01', link: 'openfilm://community/examples', image: 'https://openfilm.dev/library/community/v1/blobs/a.jpg' },
      { id: 'c', title: { en: 'C' }, from: '2026-11-02', image: 'news/c.jpg' },
      { id: 'b', title: { en: 'B' }, from: '2026-11-10', until: '2026-11-30', link: 'javascript:alert(1)' },
      { id: 'no-english', title: { 'zh-CN': '无' }, from: '2026-11-01' },
    ],
  }, '2026-11-17');
  assert.deepEqual(news.map((n) => n.id), ['b', 'c', 'a']);
  assert.equal(news[1].image, null, 'a path in a repository is no picture');
  assert.equal(news[0].link, null, 'only https or openfilm://community/<line>');
  assert.deepEqual(news[2], {
    id: 'a', title: { en: 'A', 'zh-CN': '甲' }, text: { en: 'Line' }, from: '2026-11-01', until: null, link: 'openfilm://community/examples',
    image: 'https://openfilm.dev/library/community/v1/blobs/a.jpg',
  });
  assert.deepEqual(readNews(null), []);
});

test('the index read once gives both the examples and the news', async () => {
  const file = join(mkdtempSync(join(tmpdir(), 'of-news-')), 'index.json');
  writeFileSync(file, JSON.stringify({ examples: [{ folder: 'one', title: 'One' }], news: [{ id: 'n', title: { en: 'N' }, from: '2026-01-01' }] }));
  assert.equal((await listExamples({ source: file }))[0].id, 'one');
  assert.deepEqual((await listNews({ source: file, today: '2026-11-17' })).map((n) => n.id), ['n']);
});

test('featured: the shelves a maintainer picked, each thing by its kind and the id OpenFilm knows it by', () => {
  const sha = 'a'.repeat(64);
  const featured = readFeatured({
    examples: [
      { name: 'one-prompt', owner: 'openfilm', repo: 'https://github.com/openfilm/examples', path: 'one-prompt', commit: 'b'.repeat(40), title: 'One Prompt' },
      { name: 'rain-night', owner: 'mira', via: 'openfilm', title: 'Rain', hosted: { manifest: sha } },
    ],
    featured: {
      shelves: [
        { id: 'start-here', title: { en: 'Start here', 'zh-CN': '从这里开始', 'not a language': 'no' }, text: { en: 'Films to open as your own.' },
          items: ['example:openfilm/one-prompt', 'example:mira/rain-night', 'skill:openfilm/replicate', 'pack:mira/dot-loops', 'asset:media/dot-sunset',
            'skill:openfilm/replicate', 'plugin:openfilm/canvas', 'skill:../x', 7] },
        { id: 'no-title', title: { 'zh-CN': '没有英文' }, items: ['skill:openfilm/replicate'] },
        { id: 'Bad Id', title: { en: 'Bad' }, items: ['skill:openfilm/replicate'] },
        { id: 'nothing', title: { en: 'Nothing' }, items: ['nope'] },
        { id: 'start-here', title: { en: 'Twice' }, items: ['skill:openfilm/replicate'] },
        { id: 'plain', title: { en: 'Plain' }, items: ['skill:someone/board'] },
      ],
      makers: ['mira', 'Mira', 'mira', '../x', 'some-one', 4],
    },
  });
  assert.deepEqual(featured, {
    shelves: [
      { id: 'start-here', title: { en: 'Start here', 'zh-CN': '从这里开始' }, text: { en: 'Films to open as your own.' }, items: [
        /* an example by its id here: its name, or its account and its name when it was shared from OpenFilm */
        { kind: 'example', id: 'one-prompt' }, { kind: 'example', id: 'mira.rain-night' }, { kind: 'skill', id: 'openfilm/replicate' },
        { kind: 'pack', id: 'mira/dot-loops' }, { kind: 'asset', id: 'media/dot-sunset' },
      ] },
      { id: 'plain', title: { en: 'Plain' }, text: {}, items: [{ kind: 'skill', id: 'someone/board' }] },
    ],
    makers: ['mira', 'some-one'],
  });
  /* an index without shelves (one from before them, the copy OpenFilm came with), or none at all: no shelves */
  assert.deepEqual(readFeatured({ examples: [] }), { shelves: [], makers: [] });
  assert.deepEqual(readFeatured({ featured: { shelves: 'all' } }), { shelves: [], makers: [] });
  assert.deepEqual(readFeatured(null), { shelves: [], makers: [] });
  /* more than a page holds is cut: 8 shelves, 12 things each */
  const many = readFeatured({ featured: { shelves: Array.from({ length: 10 }, (_, i) => ({ id: `s${i}`, title: { en: 'S' }, items: Array.from({ length: 14 }, (_, n) => `skill:a/b${n}`) })) } });
  assert.deepEqual([many.shelves.length, many.shelves[0].items.length], [8, 12]);
});

test('the index read once gives the shelves too; one that cannot be read gives none', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'of-featured-'));
  const file = join(dir, 'index.json');
  writeFileSync(file, JSON.stringify({ examples: [{ folder: 'one', title: 'One' }], featured: { shelves: [{ id: 'picks', title: { en: 'Picks' }, items: ['example:openfilm/one'] }], makers: ['openfilm'] } }));
  assert.deepEqual(await listFeatured({ source: file }), { shelves: [{ id: 'picks', title: { en: 'Picks' }, text: {}, items: [{ kind: 'example', id: 'one' }] }], makers: ['openfilm'] });
  assert.deepEqual(await listFeatured({ source: join(dir, 'missing.json') }), { shelves: [], makers: [] });
});

test('a duration is seconds or m:ss', () => {
  assert.equal(exampleSeconds('1:29'), 89);
  assert.equal(exampleSeconds('1:02:03'), 3723);
  assert.equal(exampleSeconds(42), 42);
  assert.equal(exampleSeconds('soon'), null);
  assert.equal(exampleSeconds(-1), null);
});

test('the index from a file on this computer, or from an address; one that cannot be read is no examples', async () => {
  const file = join(mkdtempSync(join(tmpdir(), 'of-examples-')), 'examples.json');
  writeFileSync(file, JSON.stringify({ examples: [{ folder: 'one-prompt', title: 'One Prompt' }] }));
  assert.equal((await listExamples({ source: file }))[0].id, 'one-prompt');
  assert.deepEqual(await listExamples({ source: `${file}.missing` }), []);
  const offline = /** @type {typeof fetch} */ (async () => { throw new Error('offline'); });
  assert.deepEqual(await listExamples({ source: 'https://example.test/a.json', fetchImpl: offline }), []);
  const notFound = /** @type {typeof fetch} */ (async () => new Response('', { status: 404 }));
  assert.deepEqual(await listExamples({ source: 'https://example.test/b.json', fetchImpl: notFound }), []);
});

test('an example\'s folder: beside a local index, or fetched into the cache and kept a day', async () => {
  const { mkdtempSync, mkdirSync, writeFileSync, existsSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const { exampleFolder } = await import('../../../packages/openfilm/studio/server/examples.mjs');
  const root = mkdtempSync(join(tmpdir(), 'of-example-'));
  mkdirSync(join(root, 'intro'));
  writeFileSync(join(root, 'intro', 'film.html'), '<!doctype html>');
  writeFileSync(join(root, 'examples.json'), JSON.stringify({ examples: [{ folder: 'intro', title: 'Intro' }] }));
  const fetchFolder = async () => { throw new Error('not fetched'); };
  assert.equal(await exampleFolder('intro', { home: root, source: join(root, 'examples.json'), fetchFolder }), join(root, 'intro'));
  await assert.rejects(exampleFolder('../intro', { home: root, source: join(root, 'examples.json'), fetchFolder }), /no such example/);
  /* from a repository: fetched once, then the copy kept */
  let fetched = 0;
  const index = 'https://index.test/examples.json';
  const fetchImpl = async () => ({ ok: true, json: async () => ({ repo: 'https://github.com/a/b', examples: [{ folder: 'intro', title: 'Intro' }] }) });
  await listExamples({ source: index, fetchImpl });
  const fromRepo = async (url, into) => { fetched++; assert.equal(url, 'https://github.com/a/b/tree/main/intro'); const d = join(into, 'intro'); mkdirSync(d); writeFileSync(join(d, 'film.html'), 'x'); return d; };
  const home = join(root, 'home');
  const dir = await exampleFolder('intro', { home, source: index, fetchFolder: fromRepo });
  assert.equal(dir, join(home, 'cache', 'examples', 'intro'));
  assert.ok(existsSync(join(dir, 'film.html')));
  await exampleFolder('intro', { home, source: index, fetchFolder: fromRepo });
  assert.equal(fetched, 1, 'kept');
  await exampleFolder('intro', { home, source: index, fetchFolder: fromRepo, now: () => Date.now() + 2 * 24 * 3600 * 1000 });
  assert.equal(fetched, 2, 'a day on: fetched again');
});

/** a film shared in the Community, as its index lists one */
const hosted = (/** @type {string} */ name) => ({ kind: 'example', name, owner: 'openfilm', via: 'openfilm', title: name, duration: 60, hosted: { manifest: 'b'.repeat(64) } });
/** a home whose Studio read the Community's index before, listing these films */
function homeThatRead(/** @type {string[]} */ films) {
  const home = mkdtempSync(join(tmpdir(), 'of-examples-home-'));
  mkdirSync(join(home, 'cache'));
  writeFileSync(join(home, 'cache', 'examples-index.json'), JSON.stringify({ version: 1, skills: [], examples: films.map(hosted) }));
  return home;
}

test('the Community\'s index read last shows at once, while OpenFilm\'s service is asked; what it says then is kept for the next start', async () => {
  /* a module of its own: no other test's read in its cache */
  const { EXAMPLES_INDEX, listExamples } = await import('../../../packages/openfilm/studio/server/examples.mjs?kept');
  const home = homeThatRead(['one-prompt']);
  let answer = (/** @type {Response} */ _) => {};
  const asked = /** @type {string[]} */ ([]);
  const slow = /** @type {typeof fetch} */ ((url) => { asked.push(String(url)); return new Promise((done) => { answer = done; }); });
  /* the service does not answer yet: the films read last */
  const first = await listExamples({ source: EXAMPLES_INDEX, fetchImpl: slow, home });
  assert.deepEqual(first.map((e) => e.id), ['openfilm.one-prompt']);
  assert.deepEqual(asked, ['https://openfilm.dev/v1/community/index'], 'its service, and nothing else');
  /* it answers with a newer index: kept, and in Studio's home for the next start */
  answer(Response.json({ version: 1, skills: [], examples: [hosted('fresh-one')] }));
  await new Promise((done) => setTimeout(done, 20));
  const second = await listExamples({ source: EXAMPLES_INDEX, fetchImpl: slow, home });
  assert.deepEqual(second.map((e) => e.id), ['openfilm.fresh-one']);
  assert.equal(second[0].poster, 'https://openfilm.dev/v1/community/films/openfilm/fresh-one/poster');
  assert.deepEqual(JSON.parse(readFileSync(join(home, 'cache', 'examples-index.json'), 'utf8')).examples.map((/** @type {any} */ e) => e.name), ['fresh-one']);
});

test('a new person sees no films until the service answers: OpenFilm comes with no copy of them', async () => {
  const { EXAMPLES_INDEX, listExamples } = await import('../../../packages/openfilm/studio/server/examples.mjs?new');
  const home = mkdtempSync(join(tmpdir(), 'of-examples-new-'));
  const offline = /** @type {typeof fetch} */ (async () => { throw new Error('offline'); });
  assert.deepEqual(await listExamples({ source: EXAMPLES_INDEX, fetchImpl: offline, home }), []);
  assert.equal(existsSync(join(home, 'cache', 'examples-index.json')), false);
});

test('the Community\'s index with no films yet (or unreadable): the films shown so far stay, its news is read', async () => {
  const { EXAMPLES_INDEX, listExamples, listNews } = await import('../../../packages/openfilm/studio/server/examples.mjs?empty');
  const home = homeThatRead(['one-prompt']);
  const fetchImpl = /** @type {typeof fetch} */ (async () => new Response(JSON.stringify({ version: 1, skills: [], news: [{ id: 'hi', title: { en: 'Hi' }, from: '2026-01-01' }] })));
  assert.deepEqual((await listExamples({ source: EXAMPLES_INDEX, fetchImpl, home })).map((e) => e.id), ['openfilm.one-prompt']);
  await new Promise((done) => setTimeout(done, 20));
  assert.deepEqual((await listExamples({ source: EXAMPLES_INDEX, fetchImpl, home })).map((e) => e.id), ['openfilm.one-prompt'], 'still there after the service answered');
  assert.deepEqual((await listNews({ source: EXAMPLES_INDEX, fetchImpl, home, today: '2026-11-28' })).map((n) => n.id), ['hi']);
});

test('the articles an index lists: those well formed, their words, sort, languages, licence, length and film', () => {
  const raw = { tutorials: [
    { kind: 'tutorial', owner: 'mika', name: 'beat-cuts', title: 'Cutting on the beat', description: 'How to cut on the beat.', language: 'en', languages: ['en', 'ja'], type: 'lessons', tags: ['editing', 3], license: 'CC-BY-4.0', version: 2, length: 1200, pictures: 3, film: 'example:mika/rain-night', at: '2026-11-28T12:00:00.000Z' },
    { kind: 'tutorial', owner: 'aki', name: 'first-cut', title: 'A first cut', language: 'ja', type: 'diary' },
    { kind: 'tutorial', owner: 'Not A Name', name: 'x', title: 'Bad owner' },
    { kind: 'example', owner: 'mika', name: 'other', title: 'Not a tutorial' },
  ] };
  assert.deepEqual(readTutorials(raw), [
    { owner: 'mika', name: 'beat-cuts', title: 'Cutting on the beat', description: 'How to cut on the beat.', language: 'en', languages: ['en', 'ja'], type: 'lessons', tags: ['editing'], license: 'CC-BY-4.0', version: 2, length: 1200, pictures: 3, film: 'example:mika/rain-night', at: '2026-11-28T12:00:00.000Z' },
    /* one shared before articles had sorts and languages: a tutorial, in its one language */
    { owner: 'aki', name: 'first-cut', title: 'A first cut', description: '', language: 'ja', languages: ['ja'], type: 'tutorial', tags: [], license: 'CC0-1.0', version: 1, length: 0, pictures: 0 },
  ]);
  assert.deepEqual(readTutorials({}), []);
});
