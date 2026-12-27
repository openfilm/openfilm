import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { builtInRoot, libraryFavorites, libraryFile, libraryIndex, libraryVoices, refreshCommunity, resolveLibraryId, setLibraryFavorites, voiceKey } from './library.mjs';
import { takeSaved } from './saved.mjs';

const index = /** @type {{ groups: Record<string, { id: string }[]>, items: any[] }} */ (libraryIndex());
const LANGS = ['en', 'zh-CN', 'ja', 'ko', 'es'];

test('the library of OpenFilm itself is what the editor is made of: the line of words, and an animation\'s "none" for each moment', () => {
  assert.deepEqual(index.items.map((i) => i.id), ['text/text', 'text/motions/in-none', 'text/motions/loop-none', 'text/motions/out-none']);
  for (const item of index.items) for (const lang of LANGS) assert.ok(item.name?.[lang], `${item.id} has no ${lang} name`);
  /* the line of words, its page and typefaces there */
  const about = JSON.parse(readFileSync(join(builtInRoot(), 'text/text/saved.json'), 'utf8'));
  assert.ok(existsSync(join(builtInRoot(), 'text/text/files', about.clip.src)));
  assert.ok(libraryFile('text/text/files/fonts/SmileySans.woff2') && libraryFile('text/text/files/fonts/ZCOOLKuaiLe.ttf'));
  /* each "none" says its moment, as an animation of a pack does */
  assert.deepEqual(index.items.filter((i) => i.kind === 'textmotion').map((i) => i.slot), ['in', 'loop', 'out']);
  /* no pack of its own: the packs are the Community's */
  assert.deepEqual(/** @type {any} */ (index).packs, []);
});

test('only files inside the library are given out', () => {
  assert.ok(libraryFile('index.json'));
  assert.equal(libraryFile('../package.json'), null);
  assert.equal(libraryFile('effects'), null);
  assert.equal(libraryFile(''), null);
  assert.equal(libraryFile(null), null);
});

/** The Community's things here, read from a Community of the test's own (fake-community.mjs). */
async function community() {
  const { serveCommunity, published, officialPacks, useFakeCommunity } = await import('../fake-community.mjs');
  const served = await serveCommunity({ pub: published(officialPacks()) });
  const restore = useFakeCommunity(served.url);
  await refreshCommunity();
  return { place: (/** @type {string} */ cid) => /** @type {string} */ (resolveLibraryId(cid)), close: async () => { restore(); await served.close(); } };
}

test('a page of the library is taken into a project as a copy under saved/openfilm/, a sound into assets/', async () => {
  const root = mkdtempSync(join(tmpdir(), 'of-library-project-'));
  const { place, close } = await community();
  try {
    const taken = await takeSaved(root, `openfilm/${place('effect/snow')}`);
    assert.ok('clip' in taken);
    assert.match(taken.clip.src, /^saved\/openfilm\/[\w.-]+\/snow\.html$/);
    assert.ok(existsSync(join(root, taken.clip.src)));
    const sound = /** @type {{ path: string }} */ (await takeSaved(root, `openfilm/${place('sound/whoosh')}`));
    assert.match(sound.path, /^assets\/[^/]+\.m4a$/);
    assert.equal(readFileSync(join(root, sound.path), 'utf8'), 'sound whoosh');
    await assert.rejects(() => takeSaved(root, 'openfilm/../package.json'));
  } finally { await close(); }
});

test('a project\'s copy of the line of words follows the library\'s; another thing\'s copy is kept as it is', async () => {
  const root = mkdtempSync(join(tmpdir(), 'of-library-text-'));
  await takeSaved(root, 'openfilm/text/text');
  const page = join(root, 'saved/openfilm/text-text/text.html');
  const now = readFileSync(page, 'utf8');
  writeFileSync(page, 'an older text page');
  await takeSaved(root, 'openfilm/text/text');
  assert.equal(readFileSync(page, 'utf8'), now, 'written again as the library has it');
  const { place, close } = await community();
  try {
    const snow = join(root, /** @type {{ clip: { src: string } }} */ (await takeSaved(root, `openfilm/${place('effect/snow')}`)).clip.src);
    writeFileSync(snow, 'changed here');
    await takeSaved(root, `openfilm/${place('effect/snow')}`);
    assert.equal(readFileSync(snow, 'utf8'), 'changed here', 'kept');
  } finally { await close(); }
});

test('the starred things are kept in the shared prefs, those of the library only, each once', () => {
  const before = process.env.OPENFILM_SHARED_HOME;
  process.env.OPENFILM_SHARED_HOME = mkdtempSync(join(tmpdir(), 'of-library-home-'));
  try {
    assert.deepEqual(libraryFavorites(), []);
    assert.deepEqual(setLibraryFavorites(['text/text', 'nope/none', 'text/text', 7, 'text/motions/in-none']), ['text/text', 'text/motions/in-none']);
    assert.deepEqual(libraryFavorites(), ['text/text', 'text/motions/in-none']);
    assert.deepEqual(setLibraryFavorites('all'), []);
  } finally {
    if (before === undefined) delete process.env.OPENFILM_SHARED_HOME; else process.env.OPENFILM_SHARED_HOME = before;
  }
});

test('installed and discoverable skills can both be starred and unstarred in shared preferences', () => {
  const home = mkdtempSync(join(tmpdir(), 'of-skill-stars-'));
  const was = process.env.OPENFILM_SHARED_HOME;
  process.env.OPENFILM_SHARED_HOME = home;
  try {
    const installed = 'skill:openfilm/film';
    const discover = 'skill:community/preview';
    assert.deepEqual(setLibraryFavorites([installed, discover, discover, 'skill:../preview']), [installed, discover]);
    assert.deepEqual(libraryFavorites(), [installed, discover]);
    assert.deepEqual(setLibraryFavorites([discover]), [discover]);
    assert.deepEqual(libraryFavorites(), [discover]);
    assert.deepEqual(setLibraryFavorites([]), []);
    assert.deepEqual(libraryFavorites(), []);
  } finally {
    if (was === undefined) delete process.env.OPENFILM_SHARED_HOME; else process.env.OPENFILM_SHARED_HOME = was;
    rmSync(home, { recursive: true, force: true });
  }
});

test('skill favorites survive saving and reading without a catalog or the project that owns them', () => {
  const before = process.env.OPENFILM_SHARED_HOME;
  const home = mkdtempSync(join(tmpdir(), 'of-skill-favorites-'));
  process.env.OPENFILM_SHARED_HOME = home;
  try {
    const ids = ['skill:river/remake', 'skill:openfilm/remake', 'skill:local/my-style', 'skill:project/my-style', 'text/text'];
    const invalid = ['skill:remake', 'skill:../remake', 'skill:river/remake/extra', 'skill:River/remake', 'skill:/remake', `skill:river/${'a'.repeat(65)}`, 'nope/none', null, 7];
    assert.deepEqual(setLibraryFavorites([...ids, ids[0], ...invalid]), ids);
    assert.deepEqual(libraryFavorites(), ids);
    assert.deepEqual(JSON.parse(readFileSync(join(home, 'prefs.json'), 'utf8')).libraryFavorites, ids);
    // Older or edited preferences pass the same validation on read.
    writeFileSync(join(home, 'prefs.json'), JSON.stringify({ libraryFavorites: [...ids, ids[0], ...invalid] }));
    assert.deepEqual(libraryFavorites(), ids);
    assert.deepEqual(setLibraryFavorites(ids.slice(1)), ids.slice(1));
    assert.deepEqual(libraryFavorites(), ids.slice(1), 'removing one owner leaves the other skill of the same name');
  } finally {
    if (before === undefined) delete process.env.OPENFILM_SHARED_HOME; else process.env.OPENFILM_SHARED_HOME = before;
    rmSync(home, { recursive: true, force: true });
  }
});

test('the voices are the voice-over services\' own, each once, said as `openfilm get tts` takes them; a star can be on one', async () => {
  const { providers, voices } = /** @type {{ providers: any[], voices: any[] }} */ (libraryVoices());
  assert.deepEqual(providers.map((p) => p.id), ['elevenlabs', 'inworld', 'cartesia', 'doubao']);
  assert.ok(providers.every((p) => p.models.length && p.models.every((/** @type {any} */ m) => m.id && m.name)));
  const seen = new Set();
  for (const v of voices) {
    const key = voiceKey(v);
    assert.ok(!seen.has(key), `${key} twice`);
    seen.add(key);
    assert.ok(providers.some((p) => p.id === v.provider), `${key}: no such service`);
    assert.ok(v.id && v.name, `${key}: an id and a name`);
    assert.ok([null, 'm', 'f', 'n'].includes(v.gender) && [null, 'young', 'middle', 'old'].includes(v.age), `${key}: gender, age`);
    assert.ok(Array.isArray(v.tags));
    assert.equal(typeof v.featured, 'boolean', `${key}: featured or not`);
    assert.ok(v.uses === null || v.uses >= 0, `${key}: uses`);
    if (v.sample) assert.match(v.sample, new RegExp(`^voices/${v.provider}/[\\w.-]+\\.${v.provider === 'doubao' ? '(mp3|wav|m4a)' : 'm4a'}$`));
  }
  for (const p of providers) assert.ok(voices.some((v) => v.provider === p.id), `${p.id} has voices`);
  /* ElevenLabs: its own voices and its library's featured ones, picked, first */
  const eleven = voices.filter((v) => v.provider === 'elevenlabs');
  assert.ok(eleven.length > 300 && eleven.filter((v) => v.featured).length >= 50);
  assert.ok(eleven.findIndex((v) => !v.featured) > eleven.findLastIndex((v) => v.featured));
  const home = mkdtempSync(join(tmpdir(), 'of-voices-'));
  const was = process.env.OPENFILM_SHARED_HOME;
  process.env.OPENFILM_SHARED_HOME = home;
  try {
    assert.deepEqual(setLibraryFavorites([voiceKey(voices[0]), 'voice:nobody/none']), [voiceKey(voices[0])]);
    assert.deepEqual(libraryFavorites(), [voiceKey(voices[0])]);
    /* a connector and a voice of one's own, which no list of the library has */
    const tools = ['connector:pexels', 'connector:mira/notes', 'own-voice:0f3c-1'];
    assert.deepEqual(setLibraryFavorites([...tools, 'connector:../x/y', 'own-voice:a b']), tools);
  } finally {
    if (was === undefined) delete process.env.OPENFILM_SHARED_HOME; else process.env.OPENFILM_SHARED_HOME = was;
  }
});
