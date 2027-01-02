import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, linkSync, mkdirSync, mkdtempSync, readdirSync, realpathSync, rmSync, symlinkSync, truncateSync, utimesSync, writeFileSync } from 'node:fs';
import { copyFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { deleteVersions, log, recoverVersions, saveVersion } from '../../../packages/openfilm/studio/server/history.mjs';
import { disk } from '../../../packages/openfilm/studio/server/history-store.mjs';
import { tidyHistory } from '../../../packages/openfilm/studio/server/history-tidy.mjs';
import { createProject } from '../../../packages/openfilm/studio/server/projects.mjs';
import { AUTO, CACHE_BUDGET_GB, appParts, assetParts, autoClean, cacheBudget, checkRoom, clearAppCache, clearProjectCache, keepWithin, projectUsage, roomFor, roomShort, skillParts, storage, storageHint, sweepProjectCopies } from '../../../packages/openfilm/studio/server/storage.mjs';
import { bringKept, bringMaterials } from '../../../packages/openfilm/studio/server/assets-move.mjs';
import { savedRoot } from '../../../packages/openfilm/src/locations.mjs';
import { filmHtml } from '../../../plugins/film/lib/film-doc.mjs';

const KEYS = ['OPENFILM_HOME', 'OPENFILM_SHARED_HOME', 'OPENFILM_LIBRARY', 'OPENFILM_SAVED'];
let before;
beforeEach(() => {
  before = Object.fromEntries(KEYS.map((k) => [k, process.env[k]]));
  const base = realpathSync(mkdtempSync(join(tmpdir(), 'of-storage-')));
  process.env.OPENFILM_HOME = join(base, 'home');
  delete process.env.OPENFILM_SHARED_HOME;
  process.env.OPENFILM_LIBRARY = join(base, 'Projects');
  /* the library where it is by default, beside the projects: the test's own, whatever the shell says */
  process.env.OPENFILM_SAVED = join(base, 'Saved');
});
afterEach(() => {
  for (const k of KEYS) { if (before[k] === undefined) delete process.env[k]; else process.env[k] = before[k]; }
});

const put = (root, rel, bytes) => { mkdirSync(join(root, rel, '..'), { recursive: true }); writeFileSync(join(root, rel), Buffer.alloc(bytes)); };
/** Dated an hour ago: nothing in it looks like work under way. */
const old = (root, ...rels) => { const then = new Date(Date.now() - 3600_000); for (const rel of rels) utimesSync(join(root, rel), then, then); };
/** A project with media, a link to media kept elsewhere, versions, a conversation, and a cache of every kind. */
async function project(name) {
  const { path: root, id } = await createProject(name);
  /* a film in it (a new project has none yet: src/project-folder.mjs) */
  writeFileSync(join(root, 'film.html'), '{"stage":{"w":1920,"h":1080},"tracks":[]}');
  const before = (await projectUsage(root)).total;
  put(root, 'assets/a.mp4', 1000);
  const nas = realpathSync(mkdtempSync(join(tmpdir(), 'of-storage-nas-')));
  writeFileSync(join(nas, 'big.mov'), Buffer.alloc(50_000));
  symlinkSync(join(nas, 'big.mov'), join(root, 'assets', 'big.mov'));
  put(root, '.openfilm/history/objects/x', 300);
  put(root, '.openfilm/chat/one.jsonl', 40);
  put(root, '.openfilm/logs/turn.jsonl', 60);
  put(root, '.openfilm/cache/frames/a/1.jpg', 100);
  put(root, '.openfilm/cache/proxies/a.mp4', 200);
  put(root, '.openfilm/cache/seek/a/copy.mp4', 400);
  put(root, '.openfilm/cache/render/r1/part-0.mp4', 800);
  put(root, '.openfilm/cache/look/sheet.jpg', 50);
  put(root, '.openfilm/cache/turn-files/t1/film.html', 70);
  put(root, '.openfilm/cache/film-poster.jpg', 30);
  old(root, '.openfilm/cache/render', '.openfilm/cache/render/r1', '.openfilm/cache/seek', '.openfilm/cache/seek/a', '.openfilm/cache/look');
  return { root, id, before };
}

test('what a project takes: its media, its cache and what of it can be cleared, its versions, its conversations; a link is not followed', async () => {
  const { root, before } = await project('Usage');
  const usage = await projectUsage(root);
  assert.deepEqual({ media: usage.media < 1200 && usage.media >= 1000, cache: usage.cache, clearable: usage.clearable, history: usage.history, talk: usage.talk },
    { media: true, cache: 1650, clearable: 1550, history: 300, talk: 100 });
  /* the 50,000 bytes kept elsewhere are not the project's */
  assert.ok(usage.total - before < 4000);
});

test('a file with a hole in it takes what is written of it: a copy of some parts of a long video, as big as the video, takes next to nothing', {
  skip: process.platform === 'win32' && 'a file on Windows has no hole unless it is told to',
}, async () => {
  const { root } = await project('Holes');
  const was = (await projectUsage(root)).cache;
  put(root, '.openfilm/cache/seek/0123456789ab-p0123abcd-srgb.mp4', 1000);
  truncateSync(join(root, '.openfilm/cache/seek/0123456789ab-p0123abcd-srgb.mp4'), 64 * 2 ** 20);
  const grew = (await projectUsage(root)).cache - was;
  assert.ok(grew >= 1000 && grew < 2 ** 20, `${grew} bytes`);
});

test('what a conversation keeps to undo its turns is links to the media: counted once, as media, until only they hold it', async () => {
  const { path: root } = await createProject('Links');
  const was = await projectUsage(root);
  put(root, 'assets/rec.mkv', 100_000);
  for (let turn = 1; turn <= 8; turn++) {
    mkdirSync(join(root, `.openfilm/cache/turn-files/${turn}/assets`), { recursive: true });
    linkSync(join(root, 'assets/rec.mkv'), join(root, `.openfilm/cache/turn-files/${turn}/assets/rec.mkv`));
  }
  const usage = await projectUsage(root);
  assert.deepEqual([usage.media - was.media, usage.cache - was.cache, usage.total - was.total], [100_000, 0, 100_000]);
  /* a turn removed it: its room is the cache's now, once */
  rmSync(join(root, 'assets/rec.mkv'));
  const removed = await projectUsage(root);
  assert.deepEqual([removed.media - was.media, removed.cache - was.cache, removed.total - was.total], [0, 100_000, 100_000]);
});

test('clearing gives back what can be made again, and leaves the work, the versions and what a conversation keeps to undo a turn', async () => {
  const { root } = await project('Clear');
  assert.equal(await clearProjectCache(root), 1550);
  for (const kept of ['assets/a.mp4', 'assets/big.mov', '.openfilm/history/objects/x', '.openfilm/chat/one.jsonl', '.openfilm/logs/turn.jsonl', '.openfilm/cache/turn-files/t1/film.html', '.openfilm/cache/film-poster.jpg', 'film.html']) {
    assert.equal(existsSync(join(root, kept)), true, kept);
  }
  for (const gone of ['.openfilm/cache/frames', '.openfilm/cache/proxies', '.openfilm/cache/seek', '.openfilm/cache/render', '.openfilm/cache/look']) assert.equal(existsSync(join(root, gone)), false, gone);
  assert.equal((await projectUsage(root)).clearable, 0);
  assert.equal(await clearProjectCache(root), 0);
});

test('while an export or an agent is at work, or a render wrote a moment ago, what a render reads back is left', async () => {
  const { root } = await project('Busy');
  put(root, '.openfilm/cache/heic/photo.png', 600);
  assert.equal(await clearProjectCache(root, { busy: true }), 300);
  assert.equal(existsSync(join(root, '.openfilm/cache/heic/photo.png')), true);
  assert.equal(existsSync(join(root, '.openfilm/cache/render/r1/part-0.mp4')), true);
  assert.equal(existsSync(join(root, '.openfilm/cache/seek/a/copy.mp4')), true);
  assert.equal(existsSync(join(root, '.openfilm/cache/look/sheet.jpg')), true);
  assert.equal(existsSync(join(root, '.openfilm/cache/frames')), false);

  /* a render started from a terminal: Studio knows of it only by what it writes */
  const { root: other } = await project('Rendering');
  put(other, '.openfilm/cache/render/r2/part-0.mp4', 10);
  assert.equal(await clearProjectCache(other), 300);
  assert.equal(existsSync(join(other, '.openfilm/cache/render/r1/part-0.mp4')), true);
  /* an hour later it is not under way any more */
  assert.equal(await clearProjectCache(other, { now: Date.now() + 3600_000 }), 1260);
});

test('every listed project with what it takes, the biggest first, and the sums', async () => {
  const small = await project('Small');
  const big = await project('Big');
  put(big.root, 'assets/more.mp4', 9000);
  const all = await storage();
  assert.deepEqual(all.projects.map((p) => [p.id, p.name, p.clearable]), [[big.id, 'Big', 1550], [small.id, 'Small', 1550]]);
  assert.equal(all.clearable, 3100);
  assert.equal(all.total, all.projects[0].total + all.projects[1].total);
});

test('the exports folder is not counted: it is the person\'s own (the Desktop), with everything else they keep there (#539)', async () => {
  const desktop = realpathSync(mkdtempSync(join(tmpdir(), 'of-storage-desktop-')));
  const kept = process.env.OPENFILM_EXPORTS;
  process.env.OPENFILM_EXPORTS = desktop;
  try {
    put(desktop, 'holiday.mov', 50_000);
    put(desktop, 'film.mp4', 2000);
    const all = await storage({ fresh: true });
    assert.deepEqual(Object.keys(all.places).sort(), ['app', 'saved', 'skills']);
    assert.ok(!Object.values(all.places).some((bytes) => bytes >= 50_000), 'nothing on the Desktop is OpenFilm\'s');
  } finally {
    if (kept === undefined) delete process.env.OPENFILM_EXPORTS; else process.env.OPENFILM_EXPORTS = kept;
    rmSync(desktop, { recursive: true, force: true });
  }
});

test('the copies of footage no one used for a month are swept in every listed project, open or not; the rest of its cache is left', async () => {
  const DAY = 864e5;
  /** A copy by its name in a project's cache, last used `days` ago. */
  const copy = (root, rel, bytes, days) => {
    put(root, rel, bytes);
    put(root, `${rel}.used`, 0);
    utimesSync(join(root, `${rel}.used`), new Date(Date.now() - days * DAY), new Date(Date.now() - days * DAY));
  };
  const old = await project('Old');
  copy(old.root, '.openfilm/cache/seek/0123456789ab.mp4', 5000, 60);
  copy(old.root, '.openfilm/cache/seek/0123456789ab-fine.mp4', 7000, 3);
  copy(old.root, '.openfilm/cache/proxies/0123456789abcdef0123.mp4', 3000, 60);
  const fresh = await project('Fresh');
  copy(fresh.root, '.openfilm/cache/seek/0123456789ab.mp4', 5000, 1);
  /* a project whose folder is gone (its disk is not plugged in) is passed over */
  const gone = await project('Gone');
  rmSync(gone.root, { recursive: true, force: true });

  assert.equal(await sweepProjectCopies({ force: true }), 8000);
  assert.equal(existsSync(join(old.root, '.openfilm/cache/seek/0123456789ab.mp4')), false);
  assert.equal(existsSync(join(old.root, '.openfilm/cache/seek/0123456789ab.mp4.used')), false);
  assert.equal(existsSync(join(old.root, '.openfilm/cache/proxies/0123456789abcdef0123.mp4')), false);
  for (const kept of ['.openfilm/cache/seek/0123456789ab-fine.mp4', '.openfilm/cache/seek/a/copy.mp4', '.openfilm/cache/proxies/a.mp4', '.openfilm/cache/frames/a/1.jpg', '.openfilm/cache/render/r1/part-0.mp4', 'assets/a.mp4']) {
    assert.equal(existsSync(join(old.root, kept)), true, kept);
  }
  assert.equal(existsSync(join(fresh.root, '.openfilm/cache/seek/0123456789ab.mp4')), true);
  assert.equal(await sweepProjectCopies({ force: true }), 0);
});

test('what OpenFilm keeps for itself, in parts that add up to it; its cache of examples and pictures is cleared, the rest left', async () => {
  const home = process.env.OPENFILM_HOME;
  put(home, 'recycle/0f0f0f0f-0000-4000-8000-000000000000/item.json', 10);
  put(home, 'library/models/m.bin', 5000);
  put(home, 'library/voices/v.m4a', 700);
  put(home, 'cache/examples/one/film.html', 900);
  put(home, 'cache/vision/1/model.onnx', 3000);
  put(home, 'logs/studio.log', 30);
  put(home, 'prefs.json', 5);
  const app = (await storage({ fresh: true })).places.app;
  const parts = await appParts();
  const of = (key) => parts.find((p) => p.key === key);
  assert.deepEqual(parts.map((p) => p.key), ['library', 'cache', 'logs', 'recycle', 'other']);
  assert.equal(of('library').bytes, 5700);
  assert.deepEqual(of('library').items, [{ name: 'models', bytes: 5000 }, { name: 'voices', bytes: 700 }]);
  assert.equal(of('cache').bytes, 3900);
  assert.equal(of('cache').clearable, 900);
  assert.equal(parts.reduce((n, p) => n + p.bytes, 0), app);
  assert.equal(await clearAppCache(), 900);
  assert.equal(existsSync(join(home, 'cache/examples')), false);
  assert.equal(existsSync(join(home, 'cache/vision/1/model.onnx')), true);
  assert.equal(existsSync(join(home, 'library/models/m.bin')), true);
});

test('Assets are what is in them, before it is all in their folder and after: each file library, what one made, what came from the Community, subjects, brands and boards; not the cache', async () => {
  const home = process.env.OPENFILM_HOME;
  const lib = process.env.OPENFILM_SAVED;
  const space = '0f0f0f0f-0000-4000-8000-000000000000';
  put(lib, 'Harbour/boats.jpg', 4000);
  put(lib, '.openfilm-library.json', 100);
  put(lib, '.openfilm/cache/waves/a.json', 700);
  put(lib, `Space-${space}/logo.png`, 9000);
  put(lib, 'OpenFilm Packs/Titles/one.html', 2000);
  writeFileSync(join(lib, '.openfilm-spaces.json'), JSON.stringify({ version: 1, active: 'default', spaces: [{ id: 'default', name: '' }, { id: space, name: 'Client A' }] }));
  const index = readdirSync(lib).includes('.openfilm-spaces.json') ? JSON.stringify({ version: 1, active: 'default', spaces: [{ id: 'default', name: '' }, { id: space, name: 'Client A' }] }).length : 0;
  put(home, 'canvas-characters/mia/files/1.jpg', 3000);
  put(home, 'canvas-characters/.aside/old/files/1.jpg', 50);
  put(home, 'brands/ours/files/mark.png', 500);
  put(home, 'library-boards/sea/board.json', 60);
  put(home, 'library/community/v1/music/sea-v1-aa/sea.mp3', 1000);
  put(home, 'library/community/v1/catalog.json', 20);
  put(home, 'library/models/m.bin', 30);
  put(home, 'prefs.json', 5);
  const added = async (/** @type {(name: string, was: string) => string} */ at) => {
    const { places, savedCache } = await storage({ fresh: true });
    const parts = await assetParts();
    assert.deepEqual(parts.map((p) => [p.key, p.name, p.bytes, p.path]), [
      ['files', 'Client A', 9000, join(lib, `Space-${space}`)],
      ['files', '', 4100 + index, lib],
      ['subjects', undefined, 3050, at('OpenFilm Subjects', 'canvas-characters')],
      ['materials', undefined, 2000, join(lib, 'OpenFilm Packs')],
      ['fetched', undefined, 1000, at('OpenFilm Materials', 'library/community/v1')],
      ['brands', undefined, 500, at('OpenFilm Brands', 'brands')],
      ['boards', undefined, 60, at('OpenFilm Boards', 'library-boards')],
    ]);
    assert.equal(parts.reduce((n, p) => n + p.bytes, 0), places.saved);
    assert.equal(savedCache.cache, 700);
    /* and none of it is counted once more as OpenFilm's own, whose parts still add up to it */
    assert.equal(places.app, 55);
    assert.equal((await appParts()).reduce((n, p) => n + p.bytes, 0), 55);
  };
  await added((_, was) => join(home, was));
  await bringKept();
  await bringMaterials();
  await added((name) => join(lib, name));
  /* a kind whose last one was deleted is not said, though it has a way back */
  rmSync(join(lib, 'OpenFilm Subjects/mia'), { recursive: true });
  assert.ok(!(await assetParts()).some((p) => p.key === 'subjects'));
});

test('what an older OpenFilm fetched and nothing reads any more goes with the cache, only when it is cleared', async () => {
  const home = process.env.OPENFILM_HOME;
  put(home, 'library/stickers/emoji/a.webp', 300);
  put(home, 'library/audio/music/a.mp3', 200);
  put(home, 'library/models/m.bin', 30);
  const parts = await appParts();
  assert.deepEqual(parts.map((p) => [p.key, p.bytes, p.clearable]), [['cache', 500, 500], ['library', 30, undefined], ['other', 0, undefined]]);
  assert.deepEqual(parts[1].items, [{ name: 'models', bytes: 30 }]);
  await autoClean({ force: true, now: Date.now() + 365 * 864e5 });
  assert.equal(existsSync(join(home, 'library/audio/music/a.mp3')), true);
  assert.equal(await clearAppCache(), 500);
  assert.deepEqual(readdirSync(join(home, 'library')), ['models']);
});

test('the person\'s skills are those they have: what was left of one half added is cache, cleared with it, unless it is being added now', async () => {
  const mine = process.env.OPENFILM_SKILLS = join(process.env.OPENFILM_HOME, '..', 'Skills');
  try {
    const skill = '---\nname: cut-silence\ndescription: Cuts the silences out.\n---\nCut them.\n';
    put(mine, 'cut-silence/notes.bin', 1000);
    writeFileSync(join(mine, 'cut-silence', 'SKILL.md'), skill);
    put(mine, '.adding-abc123/half/big.bin', 6000);
    const bytes = 1000 + skill.length;
    assert.deepEqual(await skillParts(), [{ name: 'cut-silence', bytes, path: join(mine, 'cut-silence') }]);
    const { places } = await storage({ fresh: true });
    assert.deepEqual([places.skills, places.app], [bytes, 6000]);
    const [cache] = await appParts();
    assert.deepEqual([cache.key, cache.bytes, cache.clearable], ['cache', 6000, 6000]);
    assert.equal(await clearAppCache(), 0, 'written a moment ago: it is being added');
    old(mine, '.adding-abc123/half', '.adding-abc123');
    assert.equal(await clearAppCache(), 6000);
    assert.deepEqual(readdirSync(mine), ['cut-silence']);
  } finally { delete process.env.OPENFILM_SKILLS; }
});

test('cleaning by itself: old renders of the preview, old recycle bin projects and old example copies go; the work and fresh cache stay; off, nothing', async () => {
  const home = process.env.OPENFILM_HOME;
  const { path: root } = await createProject('Kept');
  writeFileSync(join(root, 'film.html'), '{"stage":{"w":1920,"h":1080},"tracks":[]}');
  put(root, 'assets/a.mp4', 1000);
  put(root, '.openfilm/cache/preview/old.mp4', 4000);
  put(root, '.openfilm/cache/preview/new.mp4', 2000);
  put(root, '.openfilm/cache/frames/a/1.jpg', 100);
  put(root, '.openfilm/cache/turn-files/t/x', 50);
  put(home, 'cache/examples/one/film.html', 900);
  put(home, 'cache/film-previews/old.mp4', 600);
  put(home, 'cache/film-previews/new.mp4', 800);
  const bin = join(home, 'recycle', '0f0f0f0f-0000-4000-8000-000000000000');
  put(bin, 'Gone/film.html', 300);
  writeFileSync(join(bin, 'item.json'), JSON.stringify({ from: '/somewhere/Gone', at: new Date(Date.now() - (AUTO.binDays + 1) * 864e5).toISOString(), kind: 'project' }));
  const longAgo = new Date(Date.now() - (AUTO.appCacheDays + 1) * 864e5);
  for (const rel of ['.openfilm/cache/preview/old.mp4', '.openfilm/cache/frames/a/1.jpg', '.openfilm/cache/turn-files/t/x', 'assets/a.mp4']) utimesSync(join(root, rel), longAgo, longAgo);
  utimesSync(join(home, 'cache/examples/one/film.html'), longAgo, longAgo);
  utimesSync(join(home, 'cache/film-previews/old.mp4'), longAgo, longAgo);

  writeFileSync(join(home, 'prefs.json'), JSON.stringify({ autoClean: false }));
  assert.equal(await autoClean(), 0);
  assert.equal(existsSync(join(root, '.openfilm/cache/preview/old.mp4')), true);

  writeFileSync(join(home, 'prefs.json'), '{}');
  assert.equal(await autoClean(), 4000 + 100 + 900 + 300 + 600);
  assert.equal(existsSync(join(home, 'cache/film-previews/old.mp4')), false);
  assert.equal(existsSync(join(home, 'cache/film-previews/new.mp4')), true);
  assert.equal(existsSync(join(root, '.openfilm/cache/preview/old.mp4')), false);
  assert.equal(existsSync(join(root, '.openfilm/cache/preview/new.mp4')), true);
  assert.equal(existsSync(join(root, '.openfilm/cache/frames/a')), false);
  assert.equal(existsSync(join(root, '.openfilm/cache/turn-files/t/x')), true);
  assert.equal(existsSync(join(root, 'assets/a.mp4')), true);
  assert.equal(existsSync(bin), false);
  assert.equal(existsSync(join(home, 'cache/examples/one')), false);
});

/** A film that uses these files: a version holds the footage its film uses. */
const uses = (...files) => filmHtml({ stage: { w: 1920, h: 1080 }, tracks: [{ clips: files.map((src, i) => ({ id: `c${i}`, src, time: [0, 1], at: i })) }] });

test('cleaning by itself lets the versions deleted long enough ago go, with the media only they had; off, they stay', async () => {
  const { path: root } = await createProject('Versions kept');
  writeFileSync(join(root, 'film.html'), uses('assets/old.mp4'));
  put(root, 'assets/old.mp4', 30_000);
  const first = await saveVersion(root, { message: 'with it' });
  rmSync(join(root, 'assets', 'old.mp4'));
  writeFileSync(join(root, 'film.html'), uses());
  await saveVersion(root, { message: 'without it' });
  await deleteVersions(root, [first]);
  const media = () => readdirSync(join(root, '.openfilm', 'history', 'media'));
  const later = Date.now() + (AUTO.versionDays + 1) * 864e5;
  assert.equal(media().length, 1);
  /* the rule's days are counted from when it came to the project: now */
  await tidyHistory(root, { force: true });
  const prefs = join(process.env.OPENFILM_HOME, 'prefs.json');
  mkdirSync(process.env.OPENFILM_HOME, { recursive: true });
  writeFileSync(prefs, JSON.stringify({ autoClean: false }));
  assert.equal(await autoClean({ now: later }), 0);
  assert.equal(media().length, 1);
  writeFileSync(prefs, '{}');
  /* not in a project an agent is at work in */
  await autoClean({ now: later, busy: () => true });
  assert.equal(media().length, 1);
  assert.ok(await autoClean({ now: later }) >= 30_000);
  assert.deepEqual(media(), []);
  await assert.rejects(recoverVersions(root, [first]), { code: 'none' });
  assert.deepEqual((await log(root)).versions.map((v) => v.name), ['without it']);
});

test('footage a version shares with the project takes no room twice: a clone, or the same file under a second name', async () => {
  const own = { ...disk };
  try {
    for (const how of ['clone', 'link']) {
      const { path: root } = await createProject(`Shared, ${how}`);
      writeFileSync(join(root, 'film.html'), uses('assets/take.mp4'));
      put(root, 'assets/take.mp4', 5_000_000);
      /* one written this very moment is known for sure only later */
      aged(root, 'assets/take.mp4', 1);
      const no = async () => { throw new Error('ENOTSUP'); };
      Object.assign(disk, how === 'clone' ? { clone: (from, to) => copyFile(from, to), clones: async () => true } : { clone: no, clones: async () => false, big: 1_000_000 });
      await saveVersion(root, { message: 'One' });
      const usage = await projectUsage(root);
      assert.ok(usage.media >= 5_000_000 && usage.history < 1_000_000 && usage.total < 7_000_000, `${how}: ${JSON.stringify(usage)}`);
      /* its own footage gone, the version's takes the room */
      rmSync(join(root, 'assets', 'take.mp4'));
      const after = await projectUsage(root);
      assert.ok(after.media < 1_000_000 && after.history >= 5_000_000, `${how}: ${JSON.stringify(after)}`);
    }
  } finally { Object.assign(disk, own); }
});

/** Dated `days` ago (a fraction: hours). */
const aged = (root, rel, days) => { const then = new Date(Date.now() - days * 864e5); utimesSync(join(root, rel), then, then); };
const roomy = async () => ({ free: 1e15, keep: 0 });

test('the cache is kept under its budget: what was used least lately goes first, a copy by its note of use; what was used lately, the work, an undo and what a busy project reads back stay', async () => {
  const { path: root } = await createProject('Budget');
  writeFileSync(join(root, 'film.html'), '{"stage":{"w":1920,"h":1080},"tracks":[]}');
  put(root, 'assets/a.mp4', 9000);
  put(root, '.openfilm/cache/preview/a.mp4', 1000);
  put(root, '.openfilm/cache/proxies/b.mp4', 1500);
  put(root, '.openfilm/cache/seek/copy.mp4', 2000);
  put(root, '.openfilm/cache/seek/copy.mp4.used', 0);
  put(root, '.openfilm/cache/frames/f.jpg', 500);
  put(root, '.openfilm/cache/turn-files/t/x', 50);
  aged(root, 'assets/a.mp4', 90);
  aged(root, '.openfilm/cache/preview/a.mp4', 10);
  aged(root, '.openfilm/cache/proxies/b.mp4', 5);
  /* made long ago, played yesterday */
  aged(root, '.openfilm/cache/seek/copy.mp4', 20);
  aged(root, '.openfilm/cache/seek/copy.mp4.used', 1);
  aged(root, '.openfilm/cache/turn-files/t/x', 90);
  /* a project an export is at work in: its copy, however old, is what its render reads */
  const { path: busy } = await createProject('Exporting');
  writeFileSync(join(busy, 'film.html'), '{"stage":{"w":1920,"h":1080},"tracks":[]}');
  put(busy, '.openfilm/cache/seek/old.mp4', 700);
  aged(busy, '.openfilm/cache/seek/old.mp4', 40);

  /* 5,700 bytes of it; kept to 3,700: the preview's render of ten days ago goes, then the proxy of five */
  assert.equal(await keepWithin({ budget: 3700, roomOf: roomy, busy: (path) => path === busy }), 2500);
  for (const gone of ['.openfilm/cache/preview/a.mp4', '.openfilm/cache/proxies/b.mp4']) assert.equal(existsSync(join(root, gone)), false, gone);
  for (const kept of ['.openfilm/cache/seek/copy.mp4', '.openfilm/cache/seek/copy.mp4.used', '.openfilm/cache/frames/f.jpg', '.openfilm/cache/turn-files/t/x', 'assets/a.mp4']) {
    assert.equal(existsSync(join(root, kept)), true, kept);
  }
  assert.equal(existsSync(join(busy, '.openfilm/cache/seek/old.mp4')), true);
  /* under it: nothing more goes */
  assert.equal(await keepWithin({ budget: 3700, roomOf: roomy, busy: (path) => path === busy }), 0);
  /* a budget of nothing: all but what was used in the last hours and what the busy project reads, the copy with its note */
  assert.equal(await keepWithin({ budget: 0, roomOf: roomy, busy: (path) => path === busy }), 2000);
  assert.equal(existsSync(join(root, '.openfilm/cache/seek/copy.mp4.used')), false);
  assert.equal(existsSync(join(root, '.openfilm/cache/frames/f.jpg')), true);
  assert.equal(existsSync(join(busy, '.openfilm/cache/seek/old.mp4')), true);
  /* the export over, its copy goes too */
  assert.equal(await keepWithin({ budget: 0, roomOf: roomy }), 700);
});

test('a disk short of room gets it back from the caches on it, what was used least lately first, never what is in use', async () => {
  const { path: root } = await createProject('Short');
  writeFileSync(join(root, 'film.html'), '{"stage":{"w":1920,"h":1080},"tracks":[]}');
  put(root, '.openfilm/cache/preview/older.mp4', 2000);
  put(root, '.openfilm/cache/preview/old.mp4', 1000);
  put(root, '.openfilm/cache/frames/new.jpg', 300);
  aged(root, '.openfilm/cache/preview/older.mp4', 6);
  aged(root, '.openfilm/cache/preview/old.mp4', 3);
  let free = 500;
  const roomOf = async () => ({ free, keep: 2500 });
  assert.equal(await roomShort({ roomOf }), true);
  /* short by 2,000: the oldest render is enough */
  assert.equal(await keepWithin({ budget: Infinity, roomOf }), 2000);
  assert.equal(existsSync(join(root, '.openfilm/cache/preview/old.mp4')), true);
  /* far shorter: all but the picture made a moment ago */
  free = 0;
  const shorter = async () => ({ free, keep: 1e12 });
  assert.equal(await keepWithin({ budget: Infinity, roomOf: shorter }), 1000);
  assert.equal(existsSync(join(root, '.openfilm/cache/frames/new.jpg')), true);
  assert.equal(await roomShort({ roomOf: roomy }), false);
  /* a disk keeps a twentieth of itself free, 5 GB at least and 20 GB at most */
  assert.deepEqual([roomFor(64e9), roomFor(256e9), roomFor(2e12)], [5e9, 12.8e9, 20e9]);
});

test('between two cleans: the caches are brought under their budget while a project is open, and with none only for a disk short of room; one look at a time, none once turned off', async () => {
  const home = process.env.OPENFILM_HOME;
  const { path: root } = await createProject('Open');
  writeFileSync(join(root, 'film.html'), '{"stage":{"w":1920,"h":1080},"tracks":[]}');
  mkdirSync(home, { recursive: true });
  /* a budget of 1,000 bytes */
  const prefs = (more = {}) => writeFileSync(join(home, 'prefs.json'), JSON.stringify({ cacheBudget: 1e-6, ...more }));
  prefs();
  const fill = () => { put(root, '.openfilm/cache/preview/old.mp4', 2000); aged(root, '.openfilm/cache/preview/old.mp4', 1); };
  fill();
  assert.equal(await checkRoom({ roomOf: roomy }), 0, 'nothing open, and room on the disk');
  assert.equal(await checkRoom({ roomOf: async () => ({ free: 0, keep: 10 }) }), 2000, 'nothing open, the disk short');
  fill();
  prefs({ autoClean: false });
  assert.equal(await checkRoom({ working: true, roomOf: roomy }), 0, 'turned off');
  prefs();
  const first = checkRoom({ working: true, roomOf: roomy });
  assert.equal(checkRoom({ working: true, roomOf: roomy }), first, 'asked again meanwhile: the same look');
  assert.equal(await first, 2000);
  /* used a moment ago, it stays, over the budget or not */
  put(root, '.openfilm/cache/preview/new.mp4', 2000);
  assert.equal(await checkRoom({ working: true, roomOf: roomy }), 0);
  assert.equal(existsSync(join(root, '.openfilm/cache/preview/new.mp4')), true);
});

test('the sidebar hears how much of the caches can be cleared, the budget, and the disk short of room; clearing reaches what was kept for good before', async () => {
  const home = process.env.OPENFILM_HOME;
  const { path: root } = await createProject('Hint');
  writeFileSync(join(root, 'film.html'), '{"stage":{"w":1920,"h":1080},"tracks":[]}');
  put(root, '.openfilm/cache/seek/copy.mp4', 3000);
  put(root, '.openfilm/cache/draft-media/k/manifest.json', 40);
  put(root, '.openfilm/cache/strips/s.2.jpg', 200);
  put(root, '.openfilm/cache/pagefacts/p.json', 60);
  put(root, '.openfilm/cache/heic/photo.png', 700);
  put(root, '.openfilm/cache/turn-files/t/x', 50);
  put(home, 'cache/examples/one/film.html', 900);
  const hint = await storageHint({ fresh: true, roomOf: async () => ({ free: 1000, keep: 5000 }) });
  assert.deepEqual(hint, { clearable: 4000 + 900, budget: CACHE_BUDGET_GB * 1e9, auto: true, low: { free: 1000, keep: 5000, clearable: 4000 } });
  assert.equal((await storageHint({ fresh: true, roomOf: roomy })).low, null);
  /* the person's own budget, and cleaning by itself turned off */
  writeFileSync(join(home, 'prefs.json'), JSON.stringify({ cacheBudget: 2, autoClean: false }));
  assert.equal(cacheBudget(), 2e9);
  assert.deepEqual(await storageHint({ fresh: true, roomOf: roomy }), { clearable: 4900, budget: 2e9, auto: false, low: null });
  assert.equal(await clearProjectCache(root), 4000);
  for (const gone of ['draft-media', 'strips', 'pagefacts', 'heic']) assert.equal(existsSync(join(root, '.openfilm/cache', gone)), false, gone);
  assert.equal(existsSync(join(root, '.openfilm/cache/turn-files/t/x')), true);
});

test("the library keeps a cache as a project does: counted apart from the person's media, cleared with every project's, cleaned by itself and kept under the budget", async () => {
  const saved = savedRoot();
  assert.equal(saved, join(dirname(process.env.OPENFILM_LIBRARY), 'Saved'), 'the test\'s own library, beside its projects');
  const home = process.env.OPENFILM_HOME;
  put(saved, 'My files/photo.HEIC', 500);
  put(saved, '.openfilm/cache/heic/photo.png', 2000);
  put(saved, '.openfilm/cache/posters/photo.p.png', 100);
  put(saved, '.openfilm/cache/frames/old.jpg', 40);
  aged(saved, '.openfilm/cache/frames/old.jpg', AUTO.cacheDays + 1);
  /* a disk is looked at for room with the library on it, though no project is */
  assert.equal(await roomShort({ roomOf: async (path) => ({ free: 0, keep: path === saved ? 1 : 0 }) }), true);
  const { root } = await project('Beside it');

  /* Settings: the library's cache is the cache's, apart from its media */
  const all = await storage({ fresh: true });
  assert.deepEqual(all.savedCache, { cache: 2140, clearable: 2140 });
  assert.equal(all.places.saved, 500);
  assert.equal(all.clearable, 1550 + 2140);
  /* the sidebar counts it */
  assert.equal((await storageHint({ fresh: true, roomOf: roomy })).clearable, 1550 + 2140);

  /* by itself: what was not used for AUTO.cacheDays, then the least lately used past the budget */
  writeFileSync(join(home, 'prefs.json'), '{}');
  assert.equal(await autoClean(), 40);
  assert.equal(existsSync(join(saved, '.openfilm/cache/frames/old.jpg')), false);
  aged(saved, '.openfilm/cache/heic/photo.png', 1);
  assert.equal(await keepWithin({ budget: 1550 + 100, roomOf: roomy }), 2000);
  assert.equal(existsSync(join(saved, '.openfilm/cache/heic/photo.png')), false);

  /* cleared with every project's, never the person's media */
  put(saved, '.openfilm/cache/heic/photo.png', 2000);
  assert.equal(await clearProjectCache(saved), 2100);
  assert.equal(existsSync(join(saved, 'My files/photo.HEIC')), true);
  assert.equal(existsSync(join(root, 'assets/a.mp4')), true);
});
