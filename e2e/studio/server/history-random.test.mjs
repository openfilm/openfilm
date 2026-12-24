// What a person may do with versions, in any order, against a plain record of what each of them must hold (history.mjs).
// After every step the folder, what is said to have changed and the versions listed are as the record has them; at the end
// every version is whole and git finds nothing wrong. A failure names its seed and the steps before it:
// OPENFILM_RANDOM_SEED=<n> OPENFILM_RANDOM_STEPS=<n> walks that way again, or another.
import { test, before, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, rmdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import './own-temp.mjs';
import { checkoutVersion, copyVersion, deleteVersions, discardChanges, log, nameVersion, recoverVersions, restoreFiles, saveVersion, status } from '../../../packages/openfilm/studio/server/history.mjs';
import { disk } from '../../../packages/openfilm/studio/server/history-store.mjs';
import { emptyDeleted, tidyHistory } from '../../../packages/openfilm/studio/server/history-tidy.mjs';

const DAY = 86_400_000;
const own = { ...disk };
let home;
before(() => {
  home = mkdtempSync(join(tmpdir(), 'of-random-'));
  for (const name of ['HOME', 'LIBRARY', 'SAVED', 'TRASH_DIR']) { process.env[`OPENFILM_${name}`] = join(home, name.toLowerCase()); mkdirSync(process.env[`OPENFILM_${name}`]); }
});
afterEach(() => { Object.assign(disk, own); });

const TEXTS = ['notes.md', 'story/一 场.md', 'pages/a.html', 'pages/b.html', 'pages/deep/c.html', 'data/x.json', 'styles.css', 'Notes 2.md', 'pages/é.html', 'a.b', 'a-b', 'a/b.md', '-dash.md', 'name with  two spaces.txt', 'data/empty.txt'];
const MEDIA = ['assets/m0.mp4', 'assets/m1.mp4', 'assets/m2.mp4', 'assets/p0.png', 'assets/p1.png', 'assets/深/m3.mp4'];
const isMedia = (path) => /\.(mp4|png)$/.test(path);
const film = (srcs, n) => Buffer.from(`<!doctype html>\n<html>\n<head>\n<meta charset="utf-8">\n<meta name="viewport" content="width=1920, height=1080">\n</head>\n<body data-n="${n}">\n<section>\n${srcs.map((src, i) => { const tag = src.endsWith('.png') ? 'img' : 'video'; return `  <${tag} src="${src}" at="${i * 3}"></${tag}>`; }).join('\n')}\n</section>\n</body>\n</html>\n`);
/** the media a film names */
const used = (html) => new Set([...String(html ?? '').matchAll(/src="([^"]+)"/g)].map((m) => m[1]));
/** a disk may write é as e and an accent */
const plain = (path) => path.normalize('NFC');
const wrongIn = (got, want) => [...new Set([...got.keys(), ...want.keys()])].filter((p) => !(got.get(p) && want.get(p)?.equals(got.get(p))));

/** One walk of `steps` steps. @param {number} seed @param {number} steps */
async function walk(seed, steps) {
  let state = (seed * 2654435761) >>> 0 || 1;
  const chance = () => { state ^= state << 13; state >>>= 0; state ^= state >>> 17; state ^= state << 5; state >>>= 0; return state / 2 ** 32; };
  const int = (n) => Math.floor(chance() * n);
  const pick = (list) => list[int(list.length)];
  const bytes = (n) => { const out = Buffer.allocUnsafe(n); for (let i = 0; i < n; i++) out[i] = 32 + ((state = (Math.imul(state, 1103515245) + 12345) >>> 0) >>> 24) % 90; return out; };

  const root = mkdtempSync(join(home, `walk-${seed}-`));
  mkdirSync(join(root, '.openfilm'));
  /* the record: the folder (path → bytes), the versions, the one in use, the footage going back put in the folder */
  let folder = new Map(), head = null, brought = new Map();
  /** @type {Map<string, { files: Map<string, Buffer>, kind: string, name: string, deleted?: boolean, gone?: boolean }>} */
  const versions = new Map();
  const said = [];
  const say = (...what) => said.push(what.join(' '));

  const put = (path, data) => {
    const at = join(root, path);
    mkdirSync(dirname(at), { recursive: true });
    /* a new file under the name, as programs that save safely write it */
    writeFileSync(`${at}.part`, data);
    renameSync(`${at}.part`, at);
    folder.set(path, data);
  };
  const take = (path) => {
    rmSync(join(root, path));
    folder.delete(path);
    for (let dir = dirname(path); dir !== '.'; dir = dirname(dir)) { try { rmdirSync(join(root, dir)); } catch { return; } }
  };
  const onDisk = (dir = root, under = '', out = new Map()) => {
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      if (!under && e.name === '.openfilm') continue;
      if (e.isDirectory()) onDisk(join(dir, e.name), `${under}${e.name}/`, out);
      else out.set(plain(under + e.name), readFileSync(join(dir, e.name)));
    }
    return out;
  };

  /* what the versions hold, as the record has it */
  const alive = (deleted = false) => [...versions].filter(([, v]) => !v.gone && Boolean(v.deleted) === deleted).map(([id]) => id);
  const filesOf = (id) => versions.get(id)?.files ?? new Map();
  /** what a version made now holds: all but the media the film does not use */
  const keeps = () => { const names = used(folder.get('film.html')); return new Map([...folder].filter(([p]) => !isMedia(p) || names.has(p))); };
  /** what differs from the version in use; media the film no longer uses, that the folder has as that version does, is no change by itself */
  const changes = () => {
    const kept = keeps(), was = filesOf(head);
    let beside = 0;
    const list = [...new Set([...kept.keys(), ...was.keys()])].flatMap((p) => {
      const a = was.get(p), b = kept.get(p);
      if (a && !b && folder.get(p)?.equals(a)) beside += 1;
      return !a ? [`added ${p}`] : !b ? [`deleted ${p}`] : a.equals(b) ? [] : [`modified ${p}`];
    }).sort();
    return list.length === beside ? [] : list;
  };
  const changed = () => !head || changes().length > 0;
  const isPut = (p) => folder.has(p) && Boolean(brought.get(p)?.equals(folder.get(p)));
  /** what the film does not use and going back to `target` loses: another take of a name it has, footage going back had put there */
  const inTheWay = (target, whole = true) => {
    const kept = keeps();
    const taken = [...target].filter(([p, d]) => folder.has(p) && !kept.has(p) && !folder.get(p).equals(d)).map(([p]) => p);
    const lying = whole ? [...brought.keys()].filter((p) => isPut(p) && !kept.has(p) && !target.has(p)) : [];
    return new Map([...taken, ...lying].map((p) => [p, folder.get(p)]));
  };
  const newInTheWay = (way) => [...way].filter(([p, d]) => !filesOf(head).get(p)?.equals(d)).map(([p]) => p);
  /** the folder once `target` is put back in it: the person's footage stays, but a take that gets its name in the version again */
  const after = (target, wasKept) => {
    const next = new Map(folder), noted = new Map(), ownNames = [];
    const writes = [...target].filter(([p, d]) => !folder.get(p)?.equals(d));
    const lying = [...brought.keys()].filter((p) => isPut(p) && !wasKept.has(p) && !target.has(p)).map((p) => [p, folder.get(p)]);
    for (const [p, d] of [...wasKept, ...lying]) {
      if (target.has(p)) { if (brought.get(p)?.equals(target.get(p))) noted.set(p, target.get(p)); continue; }
      if (isMedia(p) && !isPut(p) && !writes.some(([q, x]) => isMedia(q) && x.equals(d))) continue;
      next.delete(p);
      if (isMedia(p) && !isPut(p)) ownNames.push(d);
    }
    for (const [p, d] of writes) {
      next.set(p, d);
      if (!isMedia(p)) continue;
      if (folder.has(p) ? !isPut(p) : ownNames.some((x) => x.equals(d))) noted.delete(p); else noted.set(p, d);
    }
    return { next, noted };
  };
  const note = (id, kind, name = '', way = new Map()) => {
    const files = new Map([...keeps(), ...way]), known = versions.get(id);
    if (!known) { versions.set(id, { files, kind, name }); return; }
    /* the same, made of the same within a second, is the same version */
    assert.ok(!wrongIn(known.files, files).length && known.kind === kind && !known.deleted && !known.gone, `${id} twice, and not the same`);
  };
  const fine = (done) => assert.deepEqual([done.missing, done.failed, done.kept], [[], [], []], 'all of it was put back');

  /** Go back to `id`: what was not saved is a version first. */
  const goBack = async (id, options) => {
    const target = filesOf(id), { next, noted } = after(target, keeps());
    const way = inTheWay(target), dirty = changed() || newInTheWay(way).length > 0;
    const done = await checkoutVersion(root, id, options);
    fine(done);
    assert.equal(Boolean(done.before), dirty, 'what was not saved is a version, and only then');
    if (done.before) note(done.before, 'before-restore', '', way);
    folder = next; brought = noted; head = id;
    return done.before;
  };
  /** The person works: one to four files. */
  const work = (i) => {
    for (let n = 1 + int(4); n > 0; n--) {
      const roll = chance(), others = [...folder.keys()].filter((p) => p !== 'film.html');
      if (roll < 0.45) {
        const p = pick(TEXTS);
        if (p.startsWith('a/') && folder.has('a')) continue;
        put(p, p.endsWith('empty.txt') ? Buffer.alloc(0) : bytes(1 + int(chance() < 0.1 ? 90_000 : 900)));
        say(i, 'write', p);
      } else if (roll < 0.58) {
        if (others.length) { const p = pick(others); take(p); say(i, 'remove', p); }
      } else if (roll < 0.72) {
        const p = pick(MEDIA);
        put(p, bytes(200 + int(chance() < 0.5 ? 2_000 : 200_000)));
        say(i, 'media', p, folder.get(p).length);
      } else if (roll < 0.92) {
        const some = others.filter(isMedia).filter(() => chance() < 0.6);
        put('film.html', film(some, i));
        say(i, 'the film uses', some.join(' '));
      } else {
        const from = others.filter((p) => !isMedia(p)), to = pick(TEXTS);
        if (from.length && !folder.has(to)) { const p = pick(from), data = folder.get(p); take(p); put(to, data); say(i, 'rename', p, to); }
      }
    }
  };
  const step = async (i) => {
    const roll = chance();
    if (roll < 0.36) return work(i);
    if (roll < 0.52) {
      const name = chance() < 0.5 ? `v${i}` : '';
      say(i, 'save', name);
      if (!changed()) return assert.rejects(saveVersion(root, { message: name }), { code: 'nothing' });
      const id = await saveVersion(root, { message: name });
      note(id, name ? 'named' : 'saved', name);
      head = id;
    } else if (roll < 0.56) {
      say(i, 'saved on its own');
      const id = await saveVersion(root, { kind: pick(['auto', 'agent']) });
      if (id) { note(id, 'auto'); head = id; }
    } else if (roll < 0.72 && head) {
      const id = pick(alive()), was = new Map(folder), from = head;
      say(i, 'back to', id.slice(0, 7));
      const kept = await goBack(id, { discard: chance() < 0.2 });
      if (chance() < 0.4) {
        await check();
        say(i, 'and there again', (kept ?? from).slice(0, 7));
        await goBack(kept ?? from);
        assert.deepEqual(wrongIn(folder, was), [], 'there and back: the folder is as it was');
      }
    } else if (roll < 0.77 && head) {
      say(i, 'discard');
      const target = filesOf(head), { next, noted } = after(target, keeps()), way = inTheWay(target), dirty = changed() || newInTheWay(way).length > 0;
      const done = await discardChanges(root);
      fine(done);
      assert.equal(Boolean(done.before), dirty);
      if (done.before) note(done.before, 'before-restore', '', way);
      folder = next; brought = noted;
    } else if (roll < 0.85 && head) {
      const id = pick(alive()), files = filesOf(id), exact = chance() < 0.5;
      const names = [...new Set([...files.keys(), ...(exact ? keeps().keys() : [])])].filter(() => chance() < 0.3);
      if (!names.length) return;
      say(i, 'files of', id.slice(0, 7), exact ? 'exactly' : '', names.join(' '));
      const way = inTheWay(new Map(names.filter((p) => files.has(p)).map((p) => [p, files.get(p)])), false);
      const differ = new Set([...changes().map((c) => c.slice(c.indexOf(' ') + 1)).filter((p) => !way.has(p)), ...newInTheWay(way)]);
      const dirty = names.some((p) => differ.has(p));
      const done = await restoreFiles(root, id, names, { exact });
      fine(done);
      assert.equal(Boolean(done.before), dirty, 'kept first when no version has it');
      if (done.before) note(done.before, 'before-restore', '', way);
      for (const p of names) if (files.has(p)) folder.set(p, files.get(p)); else folder.delete(p);
    } else if (roll < 0.89 && head) {
      const some = alive().filter((id) => id !== head && chance() < 0.25);
      say(i, 'delete', some.map((id) => id.slice(0, 7)).join(' '));
      if (some.length) await deleteVersions(root, some);
      for (const id of some) versions.get(id).deleted = true;
    } else if (roll < 0.92) {
      const some = alive(true).filter(() => chance() < 0.6);
      say(i, 'recover', some.map((id) => id.slice(0, 7)).join(' '));
      if (some.length) await recoverVersions(root, some);
      for (const id of some) versions.get(id).deleted = false;
    } else if (roll < 0.95 && head) {
      const id = pick(alive());
      say(i, 'name', id.slice(0, 7));
      await nameVersion(root, id, `named ${i}`);
      versions.get(id).name = `named ${i}`;
    } else if (roll < 0.98) {
      const later = chance() < 0.35;
      say(i, 'tidy', later ? '40 days later' : '');
      /* the thirty days count from the first tidy there was */
      await tidyHistory(root, { force: true });
      if (later) { await tidyHistory(root, { force: true, now: Date.now() + 40 * DAY }); await tidied(); }
    } else if (alive(true).length) {
      const some = alive(true).filter((id) => id !== head);
      say(i, 'empty the deleted');
      assert.equal((await emptyDeleted(root)).versions, some.length);
      for (const id of some) versions.get(id).gone = true;
    }
  };
  /** Forty days on: the deleted are gone, and of those made on their own only the last of a day is left, or the only copy of a take. */
  const tidied = async () => {
    for (const v of versions.values()) if (v.deleted) v.gone = true;
    if (head) Object.assign(versions.get(head), { gone: false, deleted: false });
    const left = new Set((await log(root, { limit: 5_000 })).versions.map((v) => v.commit));
    const went = [...versions].filter(([id, v]) => !v.gone && !left.has(id));
    for (const [id, v] of went) { assert.ok(['auto', 'before-restore'].includes(v.kind) && !v.name && id !== head, `${id} (${v.kind}) went`); v.gone = true; }
    const there = [...folder.values(), ...[...versions.values()].filter((v) => !v.gone).flatMap((v) => [...v.files.values()])];
    for (const [id, v] of went) if (v.kind === 'before-restore') for (const [p, d] of v.files) if (isMedia(p)) assert.ok(there.some((x) => x.equals(d)), `${p} of ${id} went with it, and is nowhere else`);
  };
  const check = async () => {
    assert.deepEqual(wrongIn(onDisk(), new Map([...folder].map(([p, d]) => [plain(p), d]))), [], 'the folder');
    const now = await status(root);
    assert.equal(now.head, head, 'the version in use');
    assert.deepEqual((now.changes?.files ?? []).map((f) => `${f.change} ${f.path}`).sort(), changes(), 'what changed');
    if (!head) return;
    const { versions: listed } = await log(root, { limit: 5_000 });
    assert.deepEqual(listed.map((v) => v.commit).sort(), alive().sort(), 'the versions listed');
    const place = new Map(listed.map((v, n) => [v.commit, n]));
    for (const v of listed) {
      assert.equal(v.name, versions.get(v.commit).name, 'its name');
      for (const p of v.parents) assert.ok(place.get(p) > place.get(v.commit), 'after the one it was made from');
    }
    assert.deepEqual((await log(root, { limit: 5_000, deleted: true })).versions.map((v) => v.commit).sort(), alive(true).filter((id) => id !== head).sort(), 'the deleted ones');
  };

  put('film.html', film([], 0));
  try {
    for (let i = 1; i <= steps; i++) { await step(i); await check(); }
    for (const id of alive()) {
      const into = mkdtempSync(join(home, 'whole-'));
      fine({ kept: [], ...await copyVersion(root, id, into) });
      assert.deepEqual(wrongIn(onDisk(into), new Map([...filesOf(id)].map(([p, d]) => [plain(p), d]))), [], `version ${id} (${versions.get(id).kind}) is whole`);
      rmSync(into, { recursive: true, force: true });
    }
    const gitDir = join(root, '.openfilm', 'history'), media = join(gitDir, 'media');
    const git = spawnSync('git', ['--git-dir', gitDir, 'fsck', '--full', '--strict', '--no-dangling'], { encoding: 'utf8' });
    if (!git.error) assert.equal(`${git.stdout}${git.stderr}`.trim(), '', 'git finds nothing wrong');
    for (const name of existsSync(media) ? readdirSync(media) : []) assert.equal(createHash('sha256').update(readFileSync(join(media, name))).digest('hex'), name, 'the store holds what its names say, and nothing half done');
    rmSync(root, { recursive: true, force: true });
    return versions.size;
  } catch (e) {
    e.message = `seed ${seed}, ${said.length ? `after:\n  ${said.slice(-9).join('\n  ')}\n` : ''}${e.message}`;
    throw e;
  }
}

const seeds = process.env.OPENFILM_RANDOM_SEED ? [Number(process.env.OPENFILM_RANDOM_SEED)] : null;
const STEPS = Number(process.env.OPENFILM_RANDOM_STEPS) || 60;

test('versions used in any order hold what they must: on a disk that makes clones', async () => {
  for (const seed of seeds ?? [11]) assert.ok(await walk(seed, STEPS) > 3);
});

test('versions used in any order hold what they must: on a disk that makes none, big footage kept as a second name', async () => {
  Object.assign(disk, { big: 60_000, clones: async () => false, clone: async () => { throw Object.assign(new Error('ENOTSUP'), { code: 'ENOTSUP' }); } });
  for (const seed of seeds ?? [12]) assert.ok(await walk(seed, STEPS) > 3);
});
