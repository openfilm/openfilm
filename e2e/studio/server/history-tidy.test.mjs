// How long versions are kept, and what is given back (history-tidy.mjs): nothing the person can still see or recover is
// ever touched, and what can no longer be had leaves no room taken.
import { test, before, afterEach, mock } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { chmodSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, statSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import './own-temp.mjs';
import { setSharedPref } from '../../../packages/openfilm/src/locations.mjs';
import { checkoutVersion, deleteVersions, discardChanges, log, nameVersion, recoverVersions, saveVersion, status } from '../../../packages/openfilm/studio/server/history.mjs';
import { historyDir } from '../../../packages/openfilm/studio/server/history-open.mjs';
import { MediaStore, disk, openRepo } from '../../../packages/openfilm/studio/server/history-store.mjs';
import { emptyDeleted, historySize, shareCopies, tidyHistory } from '../../../packages/openfilm/studio/server/history-tidy.mjs';

const own = { ...disk };
const DAY = 86_400_000;
before(() => {
  process.env.OPENFILM_TRASH_DIR = mkdtempSync(join(tmpdir(), 'of-tidy-trash-'));
  process.env.OPENFILM_HOME = mkdtempSync(join(tmpdir(), 'of-tidy-home-'));
  process.env.OPENFILM_LIBRARY = mkdtempSync(join(tmpdir(), 'of-tidy-library-'));
});
afterEach(() => { Object.assign(disk, own); mock.timers.reset(); });

/** A disk that makes no clones: what a stored file takes is then to be seen. */
const noClones = (big = Infinity) => Object.assign(disk, { clone: async () => { throw Object.assign(new Error('ENOTSUP'), { code: 'ENOTSUP' }); }, clones: async () => false, big });
const film = (...srcs) => `<!doctype html>\n<html>\n<head>\n<meta charset="utf-8">\n<meta name="viewport" content="width=1920, height=1080">\n</head>\n<body>\n<section>\n${srcs.map((src, i) => `  <video src="${src}" at="${i * 3}"></video>`).join('\n')}\n</section>\n</body>\n</html>\n`;
function project() {
  const root = mkdtempSync(join(tmpdir(), 'of-tidy-'));
  mkdirSync(join(root, '.openfilm'));
  mkdirSync(join(root, 'assets'));
  writeFileSync(join(root, 'film.html'), film());
  return root;
}
/** A version whose footage no other has. */
async function take(root, name, options = { message: name }) {
  for (const old of readdirSync(join(root, 'assets'))) rmSync(join(root, 'assets', old));
  const bytes = randomBytes(300_000);
  writeFileSync(join(root, 'assets', `${name}.mp4`), bytes);
  writeFileSync(join(root, 'film.html'), film(`assets/${name}.mp4`));
  return { commit: await saveVersion(root, options), bytes };
}
const stored = (root) => { try { return readdirSync(join(historyDir(root), 'media')); } catch { return []; } };
const names = async (root, o) => (await log(root, { limit: 500, ...o })).versions.map((v) => v.name || v.kind);
/** What git itself says of the history. */
const fsck = (root) => { const r = spawnSync('git', ['--git-dir', historyDir(root), 'fsck', '--full', '--no-dangling'], { encoding: 'utf8' }); return r.error ? '' : `${r.stdout}${r.stderr}`.split('\n').filter((l) => /error|missing|broken|fatal|bad/i.test(l)).join('\n'); };
/* the days of a test begin tomorrow: what is written to the disk has the real clock's dates */
const TODAY = new Date();
const day = (n, hour = 10) => new Date(TODAY.getFullYear(), TODAY.getMonth(), TODAY.getDate() + n, hour);
const at = (n, hour) => mock.timers.enable({ apis: ['Date'], now: day(n, hour) });
const on = (n, hour) => mock.timers.setTime(day(n, hour).getTime());

test('a version deleted can be recovered for thirty days; then its footage goes, and nothing else does', async () => {
  noClones();
  at(1);
  const root = project();
  const a = await take(root, 'a'), b = await take(root, 'b'), c = await take(root, 'c');
  assert.equal(await tidyHistory(root), 0);
  await deleteVersions(root, [b.commit]);
  on(30);
  assert.equal(await tidyHistory(root), 0);
  assert.deepEqual([stored(root).length, (await log(root, { deleted: true })).versions.map((v) => [v.name, v.deletedAt])], [3, [['b', day(1).getTime()]]]);
  assert.deepEqual((await historySize(root)).until, { [b.commit]: day(1).getTime() + 30 * DAY });
  /* recovered on the last day, and deleted again: thirty days from then */
  await recoverVersions(root, [b.commit]);
  await deleteVersions(root, [b.commit]);
  on(50);
  assert.equal(await tidyHistory(root), 0);
  on(61);
  assert.ok(await tidyHistory(root) >= 300_000);
  assert.deepEqual([stored(root).length, (await log(root, { deleted: true, includeDeletedCount: true })).deletedCount, await names(root)], [2, 0, ['c', 'a']]);
  await assert.rejects(recoverVersions(root, [b.commit]), { code: 'none' });
  await assert.rejects(checkoutVersion(root, b.commit), { code: 'none' });
  /* and the others are whole: the one made from it too */
  assert.deepEqual((await checkoutVersion(root, a.commit)).missing, []);
  assert.ok(readFileSync(join(root, 'assets', 'a.mp4')).equals(a.bytes));
  assert.deepEqual((await checkoutVersion(root, c.commit)).missing, []);
  assert.ok(readFileSync(join(root, 'assets', 'c.mp4')).equals(c.bytes));
  assert.equal(fsck(root), '');
});

test('one deleted before there was such a rule has its thirty days from the day the rule came', async () => {
  noClones();
  at(1);
  const root = project();
  await take(root, 'a');
  const b = await take(root, 'b');
  await take(root, 'c');
  await deleteVersions(root, [b.commit]);
  /* half a year in the last Studio, which kept them for ever */
  on(180);
  assert.equal((await historySize(root)).until[b.commit], day(180).getTime() + 30 * DAY);
  assert.equal(await tidyHistory(root), 0);
  on(209);
  assert.equal(await tidyHistory(root), 0);
  assert.equal((await log(root, { deleted: true })).versions.length, 1);
  on(211);
  assert.ok(await tidyHistory(root) > 0);
  assert.equal((await log(root, { deleted: true })).versions.length, 0);
});

test('of the versions made on their own, all are kept for thirty days, and after that the last of each day; none the person saved or named goes', async () => {
  at(1, 9);
  const root = project();
  await take(root, 'start');
  /** @type {Record<string, string>} */
  const auto = {};
  for (const [n, hours] of [[2, [9, 12, 18]], [3, [10, 11]], [50, [9, 10, 11]]]) {
    for (const hour of hours) { on(n, hour); auto[`${n} ${hour}`] = (await take(root, `x${n}-${hour}`, { kind: hour === 10 ? 'agent' : 'auto' })).commit; }
  }
  on(50, 12);
  await nameVersion(root, auto['2 12'], '客户看过');
  await take(root, 'mine', {});
  const shown = async () => (await log(root, { limit: 500 })).versions.map((v) => Object.keys(auto).find((k) => auto[k] === v.commit) ?? (v.name || v.kind));
  assert.equal((await shown()).length, 10);
  await tidyHistory(root);
  assert.deepEqual(await shown(), ['saved', '50 11', '50 10', '50 9', '3 11', '2 18', '2 12', 'start']);
  assert.equal((await log(root, { deleted: true, includeDeletedCount: true })).deletedCount, 0, 'they are not among the deleted: there is nothing to recover');
  /* each that is left comes back whole */
  for (const key of ['2 12', '3 11', '2 18']) assert.deepEqual((await checkoutVersion(root, auto[key])).missing, [], key);
  assert.equal(fsck(root), '');
});

test('what was kept before going back stays past its day while it has the only copy of a take', async () => {
  at(1, 9);
  const root = project();
  const one = await take(root, 'shot');
  /* another take under the same name, saved in no version: going back writes over it */
  const over = async (hour, bytes) => {
    on(2, hour);
    writeFileSync(join(root, 'assets', 'shot.mp4'), bytes);
    return (await checkoutVersion(root, one.commit)).before;
  };
  const first = randomBytes(300_000), second = randomBytes(300_000);
  const [a, b, c] = [await over(9, first), await over(10, second), await over(11, randomBytes(300_000))];
  /* the second is in a version of the person's too */
  on(2, 12);
  writeFileSync(join(root, 'assets', 'shot.mp4'), second);
  await saveVersion(root, { message: 'the second take' });
  on(50);
  await tidyHistory(root);
  const left = (await log(root, { limit: 500 })).versions.map((v) => v.commit);
  assert.deepEqual([left.includes(a), left.includes(b), left.includes(c)], [true, false, true], 'the first is nowhere else, the second is, the third is the last of its day');
  assert.deepEqual((await checkoutVersion(root, a)).missing, []);
  assert.ok(readFileSync(join(root, 'assets', 'shot.mp4')).equals(first));
  assert.equal(fsck(root), '');
});

test('the version checked out is never let go, made on its own and old as it may be', async () => {
  at(1, 9);
  const root = project();
  const one = await take(root, 'one', { kind: 'auto' });
  on(1, 10);
  await take(root, 'two', { kind: 'auto' });
  await checkoutVersion(root, one.commit);
  on(90);
  await tidyHistory(root);
  assert.deepEqual((await log(root)).versions.length, 2);
  assert.equal((await status(root)).head, one.commit);
  assert.deepEqual((await discardChanges(root)).missing, []);
});

test('with automatic cleaning off, no version goes by itself, and none is said to; the person can still let go of the deleted ones', async () => {
  noClones();
  at(1);
  const root = project();
  await take(root, 'a');
  const b = await take(root, 'b', { kind: 'auto' });
  await take(root, 'c', { kind: 'auto' });
  await take(root, 'd');
  await deleteVersions(root, [b.commit]);
  setSharedPref('autoClean', false);
  try {
    on(270);
    assert.equal(await tidyHistory(root), 0);
    const size = await historySize(root);
    assert.deepEqual([size.keepDays, size.until, stored(root).length, await names(root)], [null, {}, 4, ['d', 'auto', 'a']]);
    assert.ok(size.deleted >= 300_000 && size.bytes >= size.deleted + 900_000);
    const gone = await emptyDeleted(root);
    assert.equal(gone.versions, 1);
    assert.ok(gone.bytes >= 300_000);
    assert.deepEqual([stored(root).length, (await historySize(root)).deleted, await names(root)], [3, 0, ['d', 'auto', 'a']]);
  } finally { setSharedPref('autoClean', undefined); }
});

test('once a day, unless told to; a clock set back does not stop it', async () => {
  at(1);
  const root = project();
  assert.equal(await tidyHistory(root), null, 'none there: none made');
  assert.equal(existsSync(historyDir(root)), false);
  await take(root, 'a');
  assert.equal(await tidyHistory(root), 0);
  on(2, 9);
  assert.equal(await tidyHistory(root), null);
  assert.equal(await tidyHistory(root, { force: true }), 0);
  on(3, 10);
  assert.equal(await tidyHistory(root), 0);
  on(-2000);
  assert.equal(await tidyHistory(root), 0);
});

test('a history an earlier Studio made is left as it is until its project is opened', async () => {
  const root = project();
  await take(root, 'a');
  writeFileSync(join(historyDir(root), 'openfilm.json'), '{"format":2}\n');
  assert.equal(await tidyHistory(root, { force: true }), null);
  assert.match(readFileSync(join(historyDir(root), 'openfilm.json'), 'utf8'), /2/);
});

test('footage two versions have goes with the last of them; what an unfinished save left goes, but not at once', async () => {
  noClones();
  at(1);
  const root = project();
  const a = await take(root, 'a');
  writeFileSync(join(root, 'notes.md'), 'x');
  const again = await saveVersion(root, { message: 'again' });
  await take(root, 'b');
  await deleteVersions(root, [a.commit]);
  await emptyDeleted(root);
  assert.equal(stored(root).length, 2, 'the other still has it');
  await deleteVersions(root, [again]);
  await emptyDeleted(root);
  assert.equal(stored(root).length, 1);
  mock.timers.reset();
  const stray = join(historyDir(root), 'media', 'f'.repeat(64));
  writeFileSync(stray, 'from a save that was stopped');
  for (const days of [0, 6]) {
    await tidyHistory(root, { force: true, now: Date.now() + days * DAY });
    assert.ok(existsSync(stray), 'it may be of a save still under way, or of a version another computer has yet to bring');
  }
  await emptyDeleted(root);
  assert.ok(existsSync(stray));
  await tidyHistory(root, { force: true, now: Date.now() + 8 * DAY });
  assert.equal(existsSync(stray), false);
});

test('footage another program has open is taken away the next time, and does not stop the rest', async () => {
  noClones();
  const root = project();
  const a = await take(root, 'a'), b = await take(root, 'b');
  await take(root, 'c');
  await deleteVersions(root, [a.commit, b.commit]);
  const held = createHash('sha256').update(a.bytes).digest('hex');
  const drop = MediaStore.prototype.drop;
  const stop = mock.method(MediaStore.prototype, 'drop', function (sha) { if (sha === held) throw Object.assign(new Error('EBUSY'), { code: 'EBUSY' }); return drop.call(this, sha); });
  assert.equal((await emptyDeleted(root)).versions, 2);
  assert.deepEqual([stored(root).length, stored(root).includes(held)], [2, true]);
  assert.ok(await tidyHistory(root) != null);
  stop.mock.restore();
  await tidyHistory(root, { force: true });
  assert.deepEqual([stored(root).length, stored(root).includes(held), await names(root)], [1, false, ['c']]);
});

test('when something of the history does not read, no footage is taken away', async () => {
  noClones();
  const root = project();
  const a = await take(root, 'a'), b = await take(root, 'b');
  await take(root, 'c');
  await deleteVersions(root, [b.commit]);
  const { store } = openRepo(root, historyDir(root));
  const { tree } = await store.commit(a.commit);
  const path = store.loosePath(tree);
  chmodSync(path, 0o644);
  writeFileSync(path, 'x');
  /* another program, that never read it whole */
  const fresh = spawnSync(process.execPath, ['--input-type=module', '-e', `import { emptyDeleted } from ${JSON.stringify(new URL('../../../packages/openfilm/studio/server/history-tidy.mjs', import.meta.url).href)}; console.log(JSON.stringify(await emptyDeleted(${JSON.stringify(root)})));`], { encoding: 'utf8' });
  assert.deepEqual(JSON.parse(fresh.stdout), { versions: 1, bytes: 0 }, fresh.stderr);
  assert.equal(stored(root).length, 3);
});

test('what of the version checked out is damaged on the disk is kept again from the folder', async () => {
  const root = project();
  const { commit, bytes } = await take(root, 'a');
  writeFileSync(join(root, 'title.html'), 'a title');
  const now = await saveVersion(root, { message: 'title' });
  const { store } = openRepo(root, historyDir(root));
  const files = await store.files((await store.commit(now)).tree);
  for (const path of ['title.html', 'assets/a.mp4']) { const at = store.loosePath(files.get(path).oid); chmodSync(at, 0o644); writeFileSync(at, ''); }
  const media = join(historyDir(root), 'media', stored(root)[0]);
  chmodSync(media, 0o644);
  writeFileSync(media, bytes.subarray(0, 1000));
  await store.close();
  await tidyHistory(root, { force: true });
  rmSync(join(root, 'title.html'));
  rmSync(join(root, 'assets', 'a.mp4'));
  const done = await discardChanges(root);
  assert.deepEqual([done.missing, done.failed], [[], []]);
  assert.ok(readFileSync(join(root, 'assets', 'a.mp4')).equals(bytes));
  assert.equal(readFileSync(join(root, 'title.html'), 'utf8'), 'a title');
  assert.deepEqual((await checkoutVersion(root, commit)).missing, []);
  assert.equal(fsck(root), '');
});

test('a version lost on the disk does not take those before it', async () => {
  const root = project();
  const all = [];
  for (const name of ['a', 'b', 'c', 'd']) all.push((await take(root, name)).commit);
  const { store } = openRepo(root, historyDir(root));
  rmSync(store.loosePath(all[1]), { force: true });
  const child = spawnSync(process.execPath, ['--input-type=module', '-e', `import { log, checkoutVersion } from ${JSON.stringify(new URL('../../../packages/openfilm/studio/server/history.mjs', import.meta.url).href)}; const root = ${JSON.stringify(root)}; const { versions } = await log(root); const back = await checkoutVersion(root, ${JSON.stringify(all[0])}); console.log(JSON.stringify([versions.map((v) => v.name), back.missing]));`], { encoding: 'utf8' });
  assert.deepEqual(JSON.parse(child.stdout), [['d', 'c', 'a'], []], child.stderr);
});

test('many small files of git\'s go in one, and what nothing reaches goes after two weeks; git reads all of it as before', async () => {
  const root = project();
  await saveVersion(root, { message: 'none' });
  const { store } = openRepo(root, historyDir(root));
  /* each a file of its own, as an earlier Studio's git made them */
  const texts = Array.from({ length: 1600 }, (_, i) => `{"n":${i}}`);
  texts.forEach((text, i) => writeFileSync(join(root, `n${i}.json`), text));
  const few = Array.from({ length: 80 }, (_, i) => texts.slice(i * 20, i * 20 + 20).map((text) => ({ type: 'blob', data: Buffer.from(text) })));
  await Promise.all([0, 1, 2, 3].map(async (n) => { for (let i = n; i < few.length; i += 4) await store.writeMany(few[i]); }));
  const first = await saveVersion(root, { message: 'one' });
  writeFileSync(join(root, 'n1.json'), '{"n":"changed"}');
  const second = await saveVersion(root, { message: 'two' });
  const lost = await store.write('blob', Buffer.from('nothing names this'));
  assert.ok((await store.looseObjects()).size > 1600);
  await tidyHistory(root, { force: true });
  assert.ok((await store.looseObjects()).size < 5);
  assert.equal(readdirSync(join(historyDir(root), 'objects', 'pack')).filter((n) => n.endsWith('.pack')).length, 1);
  assert.ok(existsSync(store.loosePath(lost)), 'it may be what an action is about to name');
  utimesSync(store.loosePath(lost), new Date(Date.now() - 20 * DAY), new Date(Date.now() - 20 * DAY));
  await tidyHistory(root, { force: true });
  assert.equal(existsSync(store.loosePath(lost)), false);
  assert.equal(fsck(root), '');
  await checkoutVersion(root, first);
  assert.equal(readFileSync(join(root, 'n1.json'), 'utf8'), '{"n":1}');
  assert.deepEqual([await names(root), (await status(root)).changes], [['two', 'one', 'none'], null]);
  await checkoutVersion(root, second);
  assert.equal(readFileSync(join(root, 'n1.json'), 'utf8'), '{"n":"changed"}');
});

test('footage an earlier Studio copied whole becomes the project\'s own file under a second name, where both are the same', async () => {
  noClones();
  const root = project();
  const a = randomBytes(300_000), b = randomBytes(300_000);
  writeFileSync(join(root, 'assets', 'a.mp4'), a);
  writeFileSync(join(root, 'assets', 'b.mp4'), b);
  writeFileSync(join(root, 'film.html'), film('assets/a.mp4', 'assets/b.mp4'));
  const commit = await saveVersion(root, { message: 'one' });
  const links = () => stored(root).map((n) => statSync(join(historyDir(root), 'media', n)).nlink).sort();
  assert.deepEqual(links(), [1, 1]);
  /* b is another take now: the only copy of the first is the store's */
  writeFileSync(join(root, 'assets', 'b.new'), randomBytes(300_000));
  renameSync(join(root, 'assets', 'b.new'), join(root, 'assets', 'b.mp4'));
  disk.big = 200_000;
  const given = await shareCopies(root);
  assert.ok(given >= 300_000 && given < 400_000, String(given));
  assert.deepEqual(links(), [1, 2]);
  assert.equal(await shareCopies(root), 0);
  assert.deepEqual((await checkoutVersion(root, commit)).missing, []);
  assert.ok(readFileSync(join(root, 'assets', 'a.mp4')).equals(a) && readFileSync(join(root, 'assets', 'b.mp4')).equals(b));
  /* by a link in the project: a second name of the file it leads to, never of the link */
  if (process.platform !== 'win32') {
    disk.big = Infinity;
    const linked = project(), elsewhere = join(mkdtempSync(join(tmpdir(), 'of-tidy-elsewhere-')), 'a.mp4');
    writeFileSync(elsewhere, a);
    symlinkSync(elsewhere, join(linked, 'assets', 'a.mp4'));
    writeFileSync(join(linked, 'film.html'), film('assets/a.mp4'));
    await saveVersion(linked, { message: 'one' });
    disk.big = 200_000;
    assert.ok(await shareCopies(linked) >= 300_000);
    const kept = join(historyDir(linked), 'media', stored(linked)[0]);
    assert.ok(lstatSync(kept).isFile() && readFileSync(kept).equals(a));
  }
  /* the room is said so too: of what is stored, only the other take, which going back kept, is the versions' alone */
  const { bytes } = await historySize(root);
  assert.ok(bytes >= 300_000 && bytes < 500_000, String(bytes));
});
