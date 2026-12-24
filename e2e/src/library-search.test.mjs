import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { builtInRoot, refreshCommunity, resolveLibraryId } from '../../packages/openfilm/studio/server/library.mjs';
import { LIBRARY_VERBS, findInLibrary, languageOf, libraryGet, libraryVerbs, searchLibrary } from '../../packages/openfilm/src/library-search.mjs';
import { embedder, manifest } from '../../packages/openfilm/src/library-semantic.mjs';
import { myMediaGet } from '../../packages/openfilm/studio/server/media-library-get.mjs';

/* OpenFilm's service searching the library by meaning, as `POST /v1/library/search` does (the model and the things'
   vectors): here, when this checkout's library has the model (published with the library, not in git); else no
   service, and words alone */
/* the Services settings of the tests' own (Library search on, as it is by default) */
process.env.OPENFILM_HOME = mkdtempSync(join(tmpdir(), 'library-search-home-'));
const model = manifest();
const semantic = Boolean(model?.files.every((f) => existsSync(join(builtInRoot(), f.path))));
const vectors = JSON.parse(readFileSync(join(builtInRoot(), 'vectors.json'), 'utf8'));
const values = new Int8Array(readFileSync(join(builtInRoot(), 'vectors.i8')).buffer.slice(0));
const service = createServer((req, res) => {
  let body = '';
  req.on('data', (c) => { body += c; });
  req.on('end', async () => {
    const { text, cat, limit } = JSON.parse(body);
    const q = await (await embedder())(`query: ${text}`);
    const found = [];
    vectors.ids.forEach((/** @type {string} */ id, /** @type {number} */ i) => {
      if (vectors.cats[i] !== cat) return;
      let dot = 0;
      for (let k = 0; k < vectors.dims; k++) dot += values[i * vectors.dims + k] * q[k];
      found.push([id, dot * vectors.scales[i]]);
    });
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ found: found.sort((x, y) => y[1] - x[1]).slice(0, limit) }));
  });
});
/* the library's things: a Community of the tests' own (fake-community.mjs), read before the first search */
const { serveCommunity, published, officialPacks, useFakeCommunity } = await import('../../packages/openfilm/studio/fake-community.mjs');
const community = await serveCommunity({ pub: published(officialPacks()) });
const restoreCommunity = useFakeCommunity(community.url);
await refreshCommunity();
after(async () => { restoreCommunity(); await community.close(); });
const place = (/** @type {string} */ cid) => /** @type {string} */ (resolveLibraryId(cid));

if (semantic) {
  /* loaded before the first search, as the service loads it when it starts */
  await embedder();
  await new Promise((done) => service.listen(0, '127.0.0.1', () => done(undefined)));
  process.env.OPENFILM_API_URL = `http://127.0.0.1:${/** @type {import('node:net').AddressInfo} */ (service.address()).port}`;
  after(() => service.close());
} else process.env.OPENFILM_API_URL = 'http://127.0.0.1:9';

test('calm piano for a morning scene: calm piano music for a morning', () => {
  const found = findInLibrary('music', 'calm piano for a morning scene', { limit: 5 });
  assert.equal(found[0].item.cid, 'music/calm-piano');
  for (const { item } of found) assert.equal(item.cat, 'music');
  assert.ok(found[0].tags.includes('piano') && found[0].tags.includes('morning'));
});

test('a transition asked for by its name comes first, then the others like it', () => {
  const found = findInLibrary('transition', 'glitch');
  assert.equal(found[0].item.cid, 'transition/glitch');
  assert.ok(found.every((f) => f.item.cat === 'transition'));
});

test('asked in another language, found by its tags and names there', () => {
  assert.equal(findInLibrary('sound', '雨声')[0].item.cid, 'sound/rain');
  assert.equal(findInLibrary('filter', '暖色 复古')[0].item.cid, 'filter/warm-film');
  assert.equal(languageOf('雨声'), 'zh-CN');
  assert.equal(languageOf('ピアノ'), 'ja');
  assert.equal(languageOf('피아노'), 'ko');
  assert.equal(languageOf('piano'), 'en');
});

test('how lively, how fast and how long: energy, tempo and length count', () => {
  assert.equal(findInLibrary('music', 'soft calm', { limit: 1 })[0].item.cid, 'music/calm-piano');
  assert.equal(findInLibrary('music', 'intense pop', { limit: 1 })[0].item.cid, 'music/upbeat-pop');
  assert.equal(findInLibrary('music', 'music 120 bpm', { limit: 1 })[0].item.cid, 'music/upbeat-pop');
  assert.equal(findInLibrary('music', 'pop', { duration: 80, limit: 5 })[0].item.cid, 'music/upbeat-pop');
  const all = findInLibrary(null, 'glitch', { limit: 12 });
  assert.ok(all.some((f) => f.item.cat === 'transition'), 'every kind without one');
});

test('nothing that fits is nothing found, and said so', async () => {
  assert.deepEqual(findInLibrary('music', 'qwzxv'), []);
  const said = await libraryGet('music-search', { prompt: 'qwzxv' });
  assert.equal(said.code, 0);
  /* a vector is near something whatever is asked: then the nearest are given as such */
  if (semantic) assert.match(said.lines[0], /^No words of “qwzxv” are in OpenFilm's library; the \d+ nearest in meaning, which may not fit:$/);
  else {
    assert.match(said.lines[0], /^Nothing in OpenFilm's library for “qwzxv”: make one with `openfilm media get music`\.$/);
    assert.match((await libraryGet('sticker', { prompt: 'qwzxv' })).lines[0], /write it yourself/);
  }
});

test('with OpenFilm\'s service, what is named stays first', { skip: !semantic && 'the model is not in this library' }, async () => {
  assert.equal((await searchLibrary('transition', 'glitch')).found[0].item.cid, 'transition/glitch');
  assert.equal((await searchLibrary('sound', '雨声')).found[0].item.cid, 'sound/rain');
});

test('the library is part of `openfilm get`: music and sounds beside what makes them, and stickers; the rest is the person\'s to pick in Studio', () => {
  assert.deepEqual(Object.keys(LIBRARY_VERBS), ['music-search', 'sfx-search', 'sticker']);
  for (const v of libraryVerbs()) {
    assert.match(v.help, /^Free and offline/);
    assert.ok(v.options.prompt && v.options.take && v.options.limit);
  }
  assert.equal(LIBRARY_VERBS['music-search'].makes, 'music');
  assert.equal(LIBRARY_VERBS['sfx-search'].makes, 'sfx');
  assert.deepEqual(libraryVerbs('sticker').map((v) => v.verb), ['sticker']);
  assert.deepEqual(libraryVerbs('image'), []);
});

test('a search prints each match\'s name in the Community to take, what it is like and where to see it', async () => {
  const { code, lines } = await libraryGet('sticker', { prompt: 'heart', limit: '1' });
  const text = lines.join('\n');
  assert.equal(code, 0);
  assert.match(text, /^1 in OpenFilm's library for “heart”, the best first/);
  assert.match(text, /^ {4}sticker\/heart$/m);
  assert.match(text, /^ {4}(see it: .*preview\.mp4|no preview)$/m);
  assert.match(text, /`openfilm media get sticker --take <id>`/);
  assert.equal((await libraryGet('sticker', { prompt: 'heart', n: '1' })).lines.filter((l) => /^ {4}sticker\//.test(l)).length, 1, '--n is --limit');
  const music = (await libraryGet('music-search', { prompt: 'calm piano', sec: '50' })).lines.join('\n');
  assert.match(music, /^ {4}has: calm, piano$/m, 'what of the prompt each has');
  assert.match(music, /None fits well enough, or the film needs its own\? Make one with `openfilm media get music`, made to the prompt \(it costs\)\./);
  const zh = (await libraryGet('sfx-search', { prompt: '雨声' })).lines.join('\n');
  assert.match(zh, /雨声 \(Rain\)/);
  for (const [flags, said] of [[{}, /what to look for, please: `openfilm media get music-search --prompt "/], [{ prompt: 'calm', limit: '0' }, /--limit is a whole number/],
    [{ prompt: 'calm', sec: 'long' }, /--sec is seconds/], [{ prompt: 'calm', via: 'x' }, /there is no --via/], [{ prompt: true }, /--prompt takes a value/]]) {
    const wrong = await libraryGet('music-search', /** @type {any} */ (flags));
    assert.equal(wrong.code, 2);
    assert.match(wrong.lines[0], said);
  }
});

test('--take copies a thing into the project, by its name in the Community, and says what to write in film.html', async () => {
  const root = mkdtempSync(join(tmpdir(), 'of-take-'));
  writeFileSync(join(root, 'film.html'), '<!doctype html><html><body></body></html>');
  mkdirSync(join(root, 'scenes'));
  const before = process.cwd();
  process.chdir(join(root, 'scenes'));
  try {
    const page = await libraryGet('sticker', { take: 'sticker/heart' });
    assert.equal(page.code, 0, page.lines.join('\n'));
    const told = page.lines.join('\n');
    const src = /<iframe src="(saved\/openfilm\/[^"#]+\/heart\.html)#t=0,HOW LONG IT STAYS" at="WHEN"/.exec(told)?.[1];
    assert.ok(src && existsSync(join(root, src)), told);
    assert.match(told, / size="346x346" style="left: 787px; top: 367px; width: 346px; height: 346px" data-openfilm-loop=""/, 'in the middle, as large as one put in by hand, going round');
    assert.equal((await libraryGet('sticker', { take: `openfilm/${place('sticker/heart')}` })).code, 0, 'by its place too');
    const sound = (await libraryGet('sfx-search', { take: 'sound/whoosh' })).lines.join('\n');
    const file = /<audio src="(assets\/[^"]+\.m4a)"><\/audio>/.exec(sound)?.[1];
    assert.ok(file && existsSync(join(root, file)), sound);
    /* once the project has it, a search says so */
    writeFileSync(join(root, 'film.html'), `<!doctype html><html><body><section><audio src="${file}"></audio></section></body></html>`);
    const again = (await libraryGet('sfx-search', { prompt: 'whoosh' })).lines.join('\n');
    assert.match(again, /^ {4}sound\/whoosh\n(?: {4}.*\n)*? {4}in this project already$/m);
    assert.equal((await libraryGet('sticker', { take: 'openfilm/nope' })).code, 2);
    assert.equal((await libraryGet('music-search', { take: 'sticker/heart' })).code, 2, 'a thing of its own kind');
    assert.equal((await libraryGet('sticker', { take: 'transition/glitch' })).code, 2, 'a transition is the person\'s to pick in Studio');
    process.chdir(tmpdir());
    assert.equal((await libraryGet('sfx-search', { take: 'sound/whoosh' })).code, 2, 'not in a project');
  } finally {
    process.chdir(before);
  }
});

test('what the person points at in the Library is taken by its place there, whatever its kind, and said how a film uses it', async () => {
  const root = mkdtempSync(join(tmpdir(), 'of-point-'));
  writeFileSync(join(root, 'film.html'), '<!doctype html><html><body></body></html>');
  const taken = async (/** @type {string} */ cid) => {
    const { code, lines } = await myMediaGet({ take: `library:${place(cid)}` }, root);
    assert.equal(code, 0, lines.join('\n'));
    return lines.join('\n');
  };
  const there = (/** @type {string} */ told, /** @type {RegExp} */ src) => assert.ok(existsSync(join(root, src.exec(told)?.[1] ?? 'nothing')), told);
  const filter = await taken('filter/warm-film');
  assert.match(filter, /^"Warm film", from OpenFilm's library, is in the project\.\nA filter is one page over the whole film/);
  assert.match(filter, /style="backdrop-filter: url\(/);
  there(filter, /src="(saved\/openfilm\/[^"#]+\/layer\.html)#/);
  there(await taken('effect/snow'), /src="(saved\/openfilm\/[^"#]+\/snow\.html)#/);
  there(await taken('transition/glitch'), /src="(saved\/openfilm\/[^"#]+\/glitch\.html)#t=0,0\.8" at="THE CUT/);
  there(await taken('music/calm-piano'), /<audio src="(assets\/[^"]+\.mp3)">/);
  /* a style of words is worn by the library's line of them */
  const neon = await taken('text/style-neon');
  there(neon, /src="(saved\/openfilm\/text-text\/text\.html)#/);
  assert.match(neon, /overrides='\[\{"at":":root","style":\{"--color":"#0ff"\}\},\{"at":"\.t","text":"THE WORDS"\}\]'/);
  /* what the shots do themselves: nothing lands */
  assert.match(await taken('transition/dissolve'), /^"Cross dissolve", from OpenFilm's library\.\nBoth shots are seen for 0\.5 s/);
  assert.match(await taken('transition/move-push-left'), /animation: motion-cut-in-push-left 0\.6s/);
  const gone = await myMediaGet({ take: 'library:community/v1/filter/nope' }, root);
  assert.deepEqual([gone.code, gone.lines.length], [1, 1]);
  assert.match(gone.lines[0], /OpenFilm's library has no community\/v1\/filter\/nope now/);
});
