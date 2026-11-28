import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createProject } from '../../../packages/openfilm/studio/server/projects.mjs';
import { clearProjectCache, projectUsage, storage, sweepProjectCopies } from '../../../packages/openfilm/studio/server/storage.mjs';

const KEYS = ['OPENFILM_HOME', 'OPENFILM_SHARED_HOME', 'OPENFILM_LIBRARY'];
let before;
beforeEach(() => {
  before = Object.fromEntries(KEYS.map((k) => [k, process.env[k]]));
  const base = realpathSync(mkdtempSync(join(tmpdir(), 'of-storage-')));
  process.env.OPENFILM_HOME = join(base, 'home');
  delete process.env.OPENFILM_SHARED_HOME;
  process.env.OPENFILM_LIBRARY = join(base, 'Projects');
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
  assert.equal(await clearProjectCache(root, { busy: true }), 300);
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
