import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { exampleSeconds, listExamples, listFeatured, listNews, readExamples, readFeatured, readNews, readTutorials } from '../../../packages/openfilm/studio/server/examples.mjs';
import { hostedAddress } from '../../../packages/openfilm/studio/server/fetch-hosted.mjs';

/** a film shared in the Community, as its index lists one */
const hosted = (/** @type {string} */ name) => ({ kind: 'example', name, owner: 'openfilm', via: 'openfilm', title: name, duration: 60, hosted: { manifest: 'b'.repeat(64) } });
/** a home whose Studio read the Community's index before, listing these films */
function homeThatRead(/** @type {string[]} */ films) {
  const home = mkdtempSync(join(tmpdir(), 'of-examples-home-'));
  mkdirSync(join(home, 'cache'));
  writeFileSync(join(home, 'cache', 'examples-index.json'), JSON.stringify({ version: 1, skills: [], examples: films.map(hosted) }));
  return home;
}

test('an index\'s examples: the films shared from OpenFilm, each with its address at OpenFilm\'s service, its poster, what it holds and where it plays; one listed from a repository is none', () => {
  const manifest = 'c'.repeat(64);
  const playback = { master: 'https://assets.openfilm.dev/films/mira/rain-night/v2/master.m3u8', preview: 'https://assets.openfilm.dev/films/mira/rain-night/v2/preview.mp4' };
  const examples = readExamples({
    examples: [
      { name: 'rain-night', owner: 'mira', via: 'openfilm', title: ' Rain night ', description: 'Rain on a window.', duration: '1:29', category: 'music', categories: ['lyric', 'dance', 'lyric', 7, 'not a word'], styles: ['anime'],
        hosted: { parts: ['edit', 'canvas'], files: 12, bytes: 3456, manifest }, playback },
      /* listed from a repository, as the Community's index listed films before it was OpenFilm's own; the older shape */
      { name: 'one-prompt', owner: 'openfilm', repo: 'https://github.com/openfilm/examples', path: 'one-prompt', commit: 'a'.repeat(40), title: 'One Prompt', poster: 'look.jpg' },
      { folder: 'one-prompt', title: 'One Prompt', poster: 'one-prompt/look.png' },
      /* not well formed */
      { ...hosted('no-title'), title: ' ' },
      { ...hosted('no-digest'), hosted: {} },
      { ...hosted('bad-owner'), owner: 'Mira' },
      hosted('Bad Name'),
    ],
  });
  assert.deepEqual(examples, [{
    id: 'mira.rain-night', title: 'Rain night', description: 'Rain on a window.', poster: `${hostedAddress('mira', 'rain-night')}/poster`,
    video: playback.preview, duration: 89, url: hostedAddress('mira', 'rain-night', manifest), category: 'music', categories: ['lyric', 'dance'], styles: ['anime'], segments: [], owner: 'mira', shared: true,
    contents: { parts: ['edit', 'canvas'], files: 12, bytes: 3456 }, playback, remixable: false,
  }]);
  assert.deepEqual(readExamples(null), []);
  assert.deepEqual(readExamples({ examples: 'no' }), []);
});

test('a film\'s chapters, when it was first listed, its tags and languages, as the index says them; what is not well formed is left out', () => {
  const chapters = [{ title: 'Rain', from: 0, to: 20 }, { title: 'The street', from: 20, to: 89 }];
  const [film] = readExamples({ examples: [{ ...hosted('rain-night'), segments: chapters, at: '2026-11-29T06:35:00.000Z', tags: ['rain', ' night ', 'rain', 3], language: 'zh-CN', spoken: 'none' }] });
  assert.deepEqual([film?.segments, film?.at, film?.tags, film?.language, film?.spoken], [chapters, '2026-11-29T06:35:00.000Z', ['rain', 'night'], 'zh-CN', 'none']);
  /* chapters out of order or one alone are none; a date, a language or what is spoken that is not one is not said */
  const [odd] = readExamples({ examples: [{ ...hosted('odd'), segments: [{ title: 'B', from: 20, to: 30 }, { title: 'A', from: 0, to: 20 }], at: 'yesterday', language: 'English', spoken: 'loud' }] });
  assert.deepEqual([odd?.segments, odd?.at, odd?.language, odd?.spoken], [[], undefined, undefined, undefined]);
  assert.deepEqual(readExamples({ examples: [{ ...hosted('alone'), segments: [{ title: 'All', from: 0, to: 60 }] }] })[0]?.segments, []);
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
  writeFileSync(file, JSON.stringify({ examples: [hosted('one')], news: [{ id: 'n', title: { en: 'N' }, from: '2026-01-01' }] }));
  assert.equal((await listExamples({ source: file }))[0].id, 'openfilm.one');
  assert.deepEqual((await listNews({ source: file, today: '2026-11-17' })).map((n) => n.id), ['n']);
});

test('featured: the shelves a maintainer picked, each thing by its kind and the id OpenFilm knows it by', () => {
  const featured = readFeatured({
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
      /* posts pinned over the others: a post by its owner and name, once, and nothing else */
      pins: ['tutorial:mira/beat-cuts', 'tutorial:mira/beat-cuts', 'example:openfilm/one-prompt', 'tutorial:Mira/x', 'tutorial:aki/first-cut', 3],
    },
  });
  assert.deepEqual(featured, {
    shelves: [
      { id: 'start-here', title: { en: 'Start here', 'zh-CN': '从这里开始' }, text: { en: 'Films to open as your own.' }, items: [
        /* an example by its id here: its account and its name */
        { kind: 'example', id: 'openfilm.one-prompt' }, { kind: 'example', id: 'mira.rain-night' }, { kind: 'skill', id: 'openfilm/replicate' },
        { kind: 'pack', id: 'mira/dot-loops' }, { kind: 'asset', id: 'media/dot-sunset' },
      ] },
      { id: 'plain', title: { en: 'Plain' }, text: {}, items: [{ kind: 'skill', id: 'someone/board' }] },
    ],
    makers: ['mira', 'some-one'],
    pins: ['mira/beat-cuts', 'aki/first-cut'],
  });
  /* an index without shelves, or none at all: no shelves */
  assert.deepEqual(readFeatured({ examples: [] }), { shelves: [], makers: [], pins: [] });
  assert.deepEqual(readFeatured({ featured: { shelves: 'all' } }), { shelves: [], makers: [], pins: [] });
  assert.deepEqual(readFeatured(null), { shelves: [], makers: [], pins: [] });
  /* more than a page holds is cut: 8 shelves, 12 things each */
  const many = readFeatured({ featured: { shelves: Array.from({ length: 10 }, (_, i) => ({ id: `s${i}`, title: { en: 'S' }, items: Array.from({ length: 14 }, (_, n) => `skill:a/b${n}`) })) } });
  assert.deepEqual([many.shelves.length, many.shelves[0].items.length], [8, 12]);
});

test('the index read once gives the shelves too; one that cannot be read gives none', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'of-featured-'));
  const file = join(dir, 'index.json');
  writeFileSync(file, JSON.stringify({ examples: [hosted('one')], featured: { shelves: [{ id: 'picks', title: { en: 'Picks' }, items: ['example:openfilm/one'] }], makers: ['openfilm'] } }));
  assert.deepEqual(await listFeatured({ source: file }), { shelves: [{ id: 'picks', title: { en: 'Picks' }, text: {}, items: [{ kind: 'example', id: 'openfilm.one' }] }], makers: ['openfilm'], pins: [] });
  assert.deepEqual(await listFeatured({ source: join(dir, 'missing.json') }), { shelves: [], makers: [], pins: [] });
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
  writeFileSync(file, JSON.stringify({ examples: [hosted('one-prompt')] }));
  assert.equal((await listExamples({ source: file }))[0].id, 'openfilm.one-prompt');
  assert.deepEqual(await listExamples({ source: `${file}.missing` }), []);
  const offline = /** @type {typeof fetch} */ (async () => { throw new Error('offline'); });
  assert.deepEqual(await listExamples({ source: 'https://example.test/a.json', fetchImpl: offline }), []);
  const notFound = /** @type {typeof fetch} */ (async () => new Response('', { status: 404 }));
  assert.deepEqual(await listExamples({ source: 'https://example.test/b.json', fetchImpl: notFound }), []);
});

test('an example\'s folder: fetched from OpenFilm\'s service into the cache and kept a day; one not listed is none', async () => {
  const { exampleFolder } = await import('../../../packages/openfilm/studio/server/examples.mjs');
  const root = mkdtempSync(join(tmpdir(), 'of-example-'));
  const index = 'https://index.test/examples.json';
  const fetchImpl = /** @type {any} */ (async () => ({ ok: true, json: async () => ({ examples: [hosted('intro')] }) }));
  await listExamples({ source: index, fetchImpl });
  let fetched = 0;
  const fromService = async (/** @type {string} */ url, /** @type {string} */ into) => {
    fetched++;
    assert.equal(url, hostedAddress('openfilm', 'intro', 'b'.repeat(64)));
    const d = join(into, 'intro');
    mkdirSync(d);
    writeFileSync(join(d, 'film.html'), 'x');
    return d;
  };
  const home = join(root, 'home');
  const dir = await exampleFolder('openfilm.intro', { home, source: index, fetchFolder: fromService });
  assert.equal(dir, join(home, 'cache', 'examples', 'openfilm.intro'));
  assert.ok(existsSync(join(dir, 'film.html')));
  await exampleFolder('openfilm.intro', { home, source: index, fetchFolder: fromService });
  assert.equal(fetched, 1, 'kept');
  await exampleFolder('openfilm.intro', { home, source: index, fetchFolder: fromService, now: () => Date.now() + 2 * 24 * 3600 * 1000 });
  assert.equal(fetched, 2, 'a day on: fetched again');
  await assert.rejects(exampleFolder('../intro', { home, source: index, fetchFolder: fromService }), /no such example/);
  await assert.rejects(exampleFolder('openfilm.other', { home, source: index, fetchFolder: fromService }), /no such example/);
  assert.equal(fetched, 2);
});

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
  const { EXAMPLES_INDEX, listExamples, listNews, refreshIndex } = await import('../../../packages/openfilm/studio/server/examples.mjs?empty');
  const home = homeThatRead(['one-prompt']);
  const fetchImpl = /** @type {typeof fetch} */ (async () => new Response(JSON.stringify({ version: 1, skills: [], news: [{ id: 'hi', title: { en: 'Hi' }, from: '2026-01-01' }] })));
  assert.deepEqual((await listExamples({ source: EXAMPLES_INDEX, fetchImpl, home })).map((e) => e.id), ['openfilm.one-prompt']);
  await new Promise((done) => setTimeout(done, 20));
  assert.deepEqual((await listExamples({ source: EXAMPLES_INDEX, fetchImpl, home })).map((e) => e.id), ['openfilm.one-prompt'], 'still there after the service answered');
  assert.deepEqual((await listNews({ source: EXAMPLES_INDEX, fetchImpl, home, today: '2026-11-28' })).map((n) => n.id), ['hi']);
  assert.ok((await refreshIndex({ source: EXAMPLES_INDEX, fetchImpl, home })).retryAfterMs > 0, 'news only does not confirm a film revision');
});

test('a share gone live is in the next list at once: forgetting the index read here waits for OpenFilm\'s service, not the copy on disk', async () => {
  const { EXAMPLES_INDEX, listTutorials, forgetIndex } = await import('../../../packages/openfilm/studio/server/examples.mjs?forget');
  const home = homeThatRead(['one-prompt']);
  /** @type {object[]} */
  let tutorials = [];
  let reads = 0;
  const fetchImpl = /** @type {typeof fetch} */ (async () => { reads += 1; return new Response(JSON.stringify({ version: 1, skills: [], examples: [hosted('one-prompt')], tutorials })); });
  assert.deepEqual(await listTutorials({ source: EXAMPLES_INDEX, fetchImpl, home }), []);
  await new Promise((done) => setTimeout(done, 20));
  /* an article published: what was read stays for its two minutes */
  tutorials = [{ kind: 'tutorial', owner: 'openfilm', name: 'openfilm-overview', title: '全面认识 OpenFilm', language: 'zh-CN' }];
  assert.deepEqual(await listTutorials({ source: EXAMPLES_INDEX, fetchImpl, home }), []);
  const before = reads;
  /* the share ended here: the next list asks the service and waits for it, though a copy is on disk */
  forgetIndex();
  assert.deepEqual((await listTutorials({ source: EXAMPLES_INDEX, fetchImpl, home })).map((t) => t.name), ['openfilm-overview']);
  assert.equal(reads, before + 1);
  /* and the lists after it are kept again, the copy on disk now the new one */
  assert.deepEqual((await listTutorials({ source: EXAMPLES_INDEX, fetchImpl, home })).map((t) => t.name), ['openfilm-overview']);
  assert.equal(reads, before + 1);
  assert.equal(JSON.parse(readFileSync(join(home, 'cache', 'examples-index.json'), 'utf8')).tutorials.length, 1);
});

test('the articles an index lists: those well formed, their words, sort, languages, licence, length and film', () => {
  const raw = { tutorials: [
    { kind: 'tutorial', owner: 'mika', name: 'beat-cuts', title: 'Cutting on the beat', description: 'How to cut on the beat.', language: 'en', languages: ['en', 'ja'], type: 'lessons', cover: true, coverDrawn: true, tags: ['editing', 3], license: 'CC-BY-4.0', version: 2, length: 1200, pictures: 3, film: 'example:mika/rain-night', at: '2026-11-28T12:00:00.000Z' },
    { kind: 'tutorial', owner: 'aki', name: 'first-cut', title: 'A first cut', language: 'ja', type: 'diary' },
    { kind: 'tutorial', owner: 'Not A Name', name: 'x', title: 'Bad owner' },
    { kind: 'example', owner: 'mika', name: 'other', title: 'Not a tutorial' },
  ] };
  assert.deepEqual(readTutorials(raw), [
    { owner: 'mika', name: 'beat-cuts', title: 'Cutting on the beat', description: 'How to cut on the beat.', language: 'en', languages: ['en', 'ja'], type: 'lessons', cover: true, coverDrawn: true, tags: ['editing'], license: 'CC-BY-4.0', version: 2, length: 1200, pictures: 3, film: 'example:mika/rain-night', at: '2026-11-28T12:00:00.000Z' },
    /* one shared before articles had sorts and languages: a tutorial, in its one language, of words only (no cover) */
    { owner: 'aki', name: 'first-cut', title: 'A first cut', description: '', language: 'ja', languages: ['ja'], type: 'tutorial', cover: false, tags: [], license: 'CC0-1.0', version: 1, length: 0, pictures: 0 },
  ]);
  assert.deepEqual(readTutorials({}), []);
});

test('a post just published here is in the list at once, until the Community\'s index lists that version', async () => {
  const { EXAMPLES_INDEX, addPostHere, listTutorials } = await import('../../../packages/openfilm/studio/server/examples.mjs?added');
  const home = homeThatRead(['one-prompt']);
  const post = (/** @type {string} */ name, /** @type {number} */ version) => ({ kind: 'tutorial', owner: 'mira', name, title: `${name} v${version}`, language: 'en', type: 'discussion', version });
  let listed = [post('older', 1)];
  const fetchImpl = /** @type {typeof fetch} */ (async () => Response.json({ version: 1, skills: [], examples: [hosted('one-prompt')], tutorials: listed }));
  const shown = async () => (await listTutorials({ source: EXAMPLES_INDEX, fetchImpl, home })).map((t) => t.title);
  await shown();
  await new Promise((done) => setTimeout(done, 20));
  addPostHere({ owner: 'mira', name: 'fresh', title: 'fresh v1', description: '', language: 'en', languages: ['en'], type: 'discussion', tags: [], license: 'CC0-1.0', version: 1, length: 5, pictures: 0, cover: false });
  assert.deepEqual(await shown(), ['fresh v1', 'older v1'], 'first, before the index has it');
  /* the index lists it now (with the service's own words): that one, once */
  listed = [post('fresh', 1), post('older', 1)];
  const { forgetIndex } = await import('../../../packages/openfilm/studio/server/examples.mjs?added');
  forgetIndex();
  assert.deepEqual(await shown(), ['fresh v1', 'older v1']);
  /* a new version published here stands in for the one listed, until the index lists it */
  addPostHere({ owner: 'mira', name: 'older', title: 'older v2', description: '', language: 'en', languages: ['en'], type: 'discussion', tags: [], license: 'CC0-1.0', version: 2, length: 5, pictures: 0, cover: false });
  assert.deepEqual(await shown(), ['fresh v1', 'older v2']);
});
