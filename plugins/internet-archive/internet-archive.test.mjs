import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import archive from './internet-archive.mjs';

/** A fake Archive (its search, its records and its files) on 127.0.0.1: `films` are its records by id, `found` what a search finds; `seen` keeps the requests. */
let server, base;
let films = {}, found = [];
const seen = [], names = [];

before(async () => {
  server = createServer((req, res) => {
    const url = new URL(req.url, 'http://x');
    seen.push(url);
    names.push(req.headers['user-agent']);
    const send = (status, body, type = 'application/json') => res.writeHead(status, { 'content-type': type }).end(type === 'application/json' ? JSON.stringify(body) : body);
    if (url.pathname === '/advancedsearch.php') return send(200, { response: { docs: found.map((identifier) => ({ identifier })) } });
    const id = decodeURIComponent(url.pathname.match(/^\/metadata\/(.+)$/)?.[1] ?? '');
    if (id) return films[id] ? send(200, films[id]) : send(500, {});
    return send(200, 'mp4', 'video/mp4');
  });
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  base = `http://127.0.0.1:${server.address().port}`;
  process.env.OPENFILM_INTERNET_ARCHIVE_URL = base;
});
after(() => server.close());
beforeEach(() => { seen.length = 0; });

const ctx = () => ({ key: '', root: '/project', signal: new AbortController().signal, say: () => {}, read: async () => new Uint8Array() });
const PD = 'http://creativecommons.org/licenses/publicdomain/';
const file = (name, format, mb, width, height, length = '600.13') => ({ name, format, size: String(mb * 1e6), width: String(width), height: String(height), length });
const downloads = () => seen.filter((u) => u.pathname.startsWith('/download/')).map((u) => u.pathname.slice(10));

test('old films: only those their collection marks public domain, each its best file a page plays', async () => {
  found = ['claimed', 'Date With', 'heavy', 'broken', 'reel'];
  films = {
    'Date With': { metadata: { title: 'Date With Your Family, A', date: '1950', creator: 'Simmel-Meservey', collection: ['prelinger', 'fav-somebody'], licenseurl: PD },
      files: [file('d_edit.mp4', 'HiRes MPEG4', 125, 320, 240), file('d_512kb.mp4', '512Kb MPEG4', 42, 320, 240), file('my film.mp4', 'h.264', 62, 640, 480),
        /* made wrong: taller than wide */
        file('d.ia.mp4', 'h.264 IA', 53, 368, 480), file('d.mpeg', 'MPEG2', 256, 640, 480)] },
    claimed: { metadata: { title: 'Theirs', collection: 'prelinger', licenseurl: PD, rights: 'Copyright MCMLI by Somebody' }, files: [file('c.mp4', 'h.264', 10, 640, 480)] },
    /* only a small copy can be had: after the rest */
    heavy: { metadata: { title: 'Long', date: 'ca. 1968', collection: ['FedFlix'], creator: ['National Archives', 'NASA'], licenseurl: PD }, files: [file('l.mp4', 'h.264', 400, 640, 480), file('l_512kb.mp4', '512Kb MPEG4', 120, 320, 240)] },
    reel: { metadata: { title: 'Atom Test Nears, 1946/06/13', date: '1946', collection: ['universal_newsreels'], licenseurl: PD }, files: [file('r.mp4', 'h.264', 15, 640, 480, '162.14')] },
  };
  const result = await archive.run('video-search', { out: 'dinner', prompt: 'Family (dinner) AND breakfast', n: 3 }, ctx());
  const query = seen[0].searchParams.get('q');
  assert.equal(query, '(family dinner and breakfast) AND mediatype:movies AND collection:(prelinger OR universal_newsreels OR FedFlix) AND licenseurl:*publicdomain*');
  assert.deepEqual(downloads(), ['Date%20With/my%20film.mp4', 'reel/r.mp4', 'heavy/l_512kb.mp4']);
  assert.deepEqual(result.receipt.clips.map((c) => [c.src, c.dur, c.w, c.h, c.credit, c.page]), [
    ['assets/video/dinner.mp4', 600.13, 640, 480, '“Date With Your Family, A” (1950) by Simmel-Meservey, public domain, Prelinger Archives, Internet Archive', 'https://archive.org/details/Date%20With'],
    ['assets/video/dinner_2.mp4', 162.14, 640, 480, '“Atom Test Nears, 1946/06/13” (1946), public domain, Universal Newsreels, Internet Archive', 'https://archive.org/details/reel'],
    ['assets/video/dinner_3.mp4', 600.13, 320, 240, '“Long” (1968) by National Archives, public domain, FedFlix, Internet Archive', 'https://archive.org/details/heavy'],
  ]);
  assert.equal(result.receipt.clips[0].license, 'https://creativecommons.org/licenses/publicdomain/');
  assert.match(result.receipt.notes[0], /whole old films, not single shots/);
  /* the search, the records and the films, all asked for by name */
  assert.deepEqual([...new Set(names)].map((n) => /^OpenFilm\/\d+\.\d+\.\d+\S* \(https:\/\/openfilm\.dev;/.test(n)), [true]);
  await result.cleanup();
});

test('nothing found says what the search wants; a shape no old film has is said at once', async () => {
  found = [];
  await assert.rejects(archive.run('video-search', { out: 'x', prompt: 'a robot in a neon city' }, ctx()), /Internet Archive found no old film for "a robot in a neon city"\. It looks for every word/);
  seen.length = 0;
  await assert.rejects(archive.run('video-search', { out: 'x', prompt: 'street', orientation: 'portrait' }, ctx()), /all landscape/);
  assert.equal(seen.length, 0);
});

test('looked at first: whole films by their pictures; then one got by its name', async () => {
  found = ['reel'];
  films = { reel: { metadata: { title: 'Atom Test Nears', date: '1946', collection: ['universal_newsreels'], licenseurl: PD }, files: [file('r.mp4', 'h.264', 15, 640, 480, '162.14')] } };
  const { finds } = await archive.look('video-search', { prompt: 'news', page: 1, n: 24, language: 'en' }, ctx());
  assert.deepEqual(finds.map((f) => [f.pick, f.thumb]), [['reel', `${base}/services/img/reel`]]);
  assert.deepEqual(downloads(), []);
  const result = await archive.run('video-search', { out: 'news', prompt: 'news', n: 1, pick: 'reel' }, ctx());
  assert.deepEqual(downloads(), ['reel/r.mp4']);
  await result.cleanup();
});
