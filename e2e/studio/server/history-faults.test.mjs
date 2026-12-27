// The version history when something goes wrong: a computer without power, a program killed half way, two OpenFilms at
// once, a full disk, a folder that cannot be written to. No version is lost by any of it, nothing half done stays, and
// what cannot be done is said for what it is.
import { test, before, afterEach, mock } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import fsp from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';
import { hostname, tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import './own-temp.mjs';
import { addLinkedPlaces } from '../../../packages/openfilm/src/media-links.mjs';
import { GitStore } from '../../../packages/openfilm/studio/server/git-store.mjs';
import { checkoutVersion, deleteVersions, discardChanges, keepAside, log, nameVersion, recoverVersions, restoreFiles, saveVersion, status, versionChanges } from '../../../packages/openfilm/studio/server/history.mjs';
import { lockPath } from '../../../packages/openfilm/studio/server/history-lock.mjs';
import { historyDir } from '../../../packages/openfilm/studio/server/history-open.mjs';
import { disk } from '../../../packages/openfilm/studio/server/history-store.mjs';
import { tidyHistory } from '../../../packages/openfilm/studio/server/history-tidy.mjs';
import { deleteProject, openProject, renameProject } from '../../../packages/openfilm/studio/server/projects.mjs';

const MODULE = new URL('../../../packages/openfilm/studio/server/history.mjs', import.meta.url).href;
const own = { ...disk };
let trash;
before(() => {
  trash = mkdtempSync(join(tmpdir(), 'of-faults-trash-'));
  process.env.OPENFILM_TRASH_DIR = trash;
  process.env.OPENFILM_HOME = mkdtempSync(join(tmpdir(), 'of-faults-home-'));
  process.env.OPENFILM_LIBRARY = mkdtempSync(join(tmpdir(), 'of-faults-library-'));
});
afterEach(() => { Object.assign(disk, own); mock.restoreAll(); });

const film = (...srcs) => `<!doctype html>\n<html>\n<head>\n<meta charset="utf-8">\n<meta name="viewport" content="width=1920, height=1080">\n</head>\n<body>\n<section>\n${srcs.map((src, i) => `  <video src="${src}" at="${i * 3}"></video>`).join('\n')}\n</section>\n</body>\n</html>\n`;
function project(...srcs) {
  const root = mkdtempSync(join(tmpdir(), 'of-faults-'));
  mkdirSync(join(root, '.openfilm'));
  mkdirSync(join(root, 'assets'));
  writeFileSync(join(root, 'film.html'), film(...srcs));
  writeFileSync(join(root, 'title.html'), 't1');
  return root;
}
const title = (root, text) => { if (text != null) writeFileSync(join(root, 'title.html'), text); return readFileSync(join(root, 'title.html'), 'utf8'); };
const at = (root, ...parts) => join(historyDir(root), ...parts);
const loose = (root, oid) => at(root, 'objects', oid.slice(0, 2), oid.slice(2));
/** A file as a computer without power leaves it: there, and empty. */
const emptied = (path) => { chmodSync(path, 0o644); writeFileSync(path, ''); };
const names = async (root) => (await log(root, { limit: 500 })).versions.map((v) => v.name || v.kind);
/** Half-written files anywhere in the history. */
const strays = (root) => ['', 'media', 'refs/heads', 'objects/pack'].flatMap((d) => (existsSync(at(root, d)) ? readdirSync(at(root, d)) : [])).filter((n) => /\.tmp$|\.lock$|^tmp_|openfilm-(index|tmp|probe)/.test(n));
const git = (root, ...args) => { const r = spawnSync('git', ['--git-dir', historyDir(root), ...args], { encoding: 'utf8' }); return r.error ? null : `${r.stdout}${r.stderr}`.trim(); };
const whole = (root) => { const said = git(root, 'fsck', '--full', '--no-dangling'); if (said != null) assert.deepEqual(said.split('\n').filter((l) => /error|missing|broken|fatal|bad/i.test(l)), []); };
/** Another program at work in the project: `code` with the history's functions, and `root`. */
function program(root, code) {
  const child = spawn(process.execPath, ['--input-type=module', '-e', `import * as H from ${JSON.stringify(MODULE)}; import { writeFileSync } from 'node:fs'; import { join } from 'node:path'; const root = ${JSON.stringify(root)};\n${code}\nprocess.exit(0);`], { stdio: ['ignore', 'pipe', 'pipe'] });
  let said = '', wrong = '';
  child.stdout.on('data', (d) => { said += d; });
  child.stderr.on('data', (d) => { wrong += d; });
  const ended = new Promise((done) => child.on('close', () => done(said.trim())));
  const starts = new Promise((done) => { child.stdout.once('data', done); child.on('close', done); });
  return { child, ended, starts, wrong: () => wrong };
}

test('files a computer without power left empty: every version is still there, and the next is saved', async () => {
  const damage = {
    'the branch': (root) => emptied(at(root, 'refs', 'heads', 'main')),
    HEAD: (root) => emptied(at(root, 'HEAD')),
    config: (root) => emptied(at(root, 'config')),
    'the list of the deleted': (root) => writeFileSync(at(root, 'deleted-versions.json'), ''),
    'the names given': (root) => writeFileSync(at(root, 'version-names.json'), ''),
    'the record of media': (root) => writeFileSync(at(root, 'media.json'), ''),
    'when it was tidied': (root) => writeFileSync(at(root, 'tidy.json'), ''),
    'the format it has': (root) => writeFileSync(at(root, 'openfilm.json'), ''),
  };
  await Promise.all(Object.entries(damage).map(async ([what, damaged]) => {
    const root = project();
    const first = await saveVersion(root, { message: 'one' });
    title(root, 't2');
    await saveVersion(root, { message: 'two' });
    damaged(root);
    assert.deepEqual(await names(root), ['two', 'one'], what);
    assert.equal((await status(root)).changes, null, what);
    title(root, 't3');
    await saveVersion(root, { message: 'three' });
    await checkoutVersion(root, first);
    assert.deepEqual([title(root), await names(root)], ['t1', ['three', 'two', 'one']], what);
    whole(root);
  }));
});

test('the newest version lost with the power: the ones before it are there, what the folder holds is a change again, and is kept', async () => {
  const root = project();
  await saveVersion(root, { message: 'one' });
  title(root, 't2');
  const lost = await saveVersion(root, { message: 'two' });
  emptied(loose(root, lost));
  assert.deepEqual(await names(root), ['one']);
  const now = await status(root);
  assert.deepEqual([now.branch, now.changes.files], ['main', [{ path: 'title.html', change: 'modified' }]]);
  await saveVersion(root, { message: 'two again' });
  assert.deepEqual([title(root), await names(root)], ['t2', ['two again', 'one']]);
});

test('locks a crash left: git\'s own, and ours', async () => {
  await Promise.all(['refs/heads/main.lock', 'HEAD.lock', 'packed-refs.lock', 'config.lock', 'index.lock'].map(async (lock) => {
    const root = project();
    await saveVersion(root, { message: 'one' });
    writeFileSync(at(root, ...lock.split('/')), '');
    title(root, 't2');
    await saveVersion(root, { message: 'two' });
    assert.deepEqual(await names(root), ['two', 'one'], lock);
  }));
  const root = project();
  await saveVersion(root, { message: 'one' });
  /* of a program that is no more */
  const gone = spawnSync(process.execPath, ['-e', '']);
  mkdirSync(join(lockPath(root), '..'), { recursive: true });
  writeFileSync(lockPath(root), JSON.stringify({ pid: gone.pid, host: hostname(), token: 'x' }));
  title(root, 't2');
  await saveVersion(root, { message: 'two' });
  assert.equal(existsSync(lockPath(root)), false);
});

test('killed again and again while saving: nothing half written counts, and the next save has everything', async () => {
  const root = project(...Array.from({ length: 4 }, (_, i) => `assets/${i}.mp4`));
  const takes = Array.from({ length: 4 }, () => randomBytes(12 << 20));
  takes.forEach((bytes, i) => writeFileSync(join(root, 'assets', `${i}.mp4`), bytes));
  for (let n = 0; n < 6; n++) {
    const p = program(root, `console.log('go'); await H.saveVersion(root, { message: 'killed' });`);
    await p.starts;
    await new Promise((done) => setTimeout(done, 15 + n * 25));
    p.child.kill('SIGKILL');
    await p.ended;
  }
  const saved = (await log(root)).versions[0]?.commit ?? await saveVersion(root, { message: 'after' });
  assert.equal((await status(root)).changes, null);
  for (let i = 0; i < 4; i++) rmSync(join(root, 'assets', `${i}.mp4`));
  title(root, 'gone');
  const done = await checkoutVersion(root, saved);
  assert.deepEqual([done.missing, done.failed], [[], []]);
  takes.forEach((bytes, i) => assert.ok(readFileSync(join(root, 'assets', `${i}.mp4`)).equals(bytes)));
  whole(root);
});

test('killed while going back: it is done to the end the next time the project is opened, and what was there is a version', async () => {
  const count = 400;
  const root = project();
  for (let i = 0; i < count; i++) writeFileSync(join(root, `n${i}.json`), `{"was":${i}}`);
  const first = await saveVersion(root, { message: 'one' });
  for (let i = 0; i < count; i++) writeFileSync(join(root, `n${i}.json`), `{"is":${i}}`);
  for (let i = 0; i < 50; i++) writeFileSync(join(root, `new${i}.json`), '{}');
  await saveVersion(root, { message: 'two' });
  title(root, 'not saved');
  const p = program(root, `await H.status(root); console.log('go'); await H.checkoutVersion(root, ${JSON.stringify(first)});`);
  await p.starts;
  /* as soon as the first file is as it was */
  for (let i = 0; i < 2000 && existsSync(join(root, 'new0.json')); i++) await new Promise((done) => setTimeout(done, 1));
  p.child.kill('SIGKILL');
  await p.ended;
  const half = existsSync(at(root, 'restoring.json'));
  const now = await status(root);
  assert.deepEqual([now.head, now.changes], [first, null], `stopped half way: ${half}`);
  assert.deepEqual([title(root), readdirSync(root).filter((n) => n.startsWith('new')).length], ['t1', 0]);
  for (let i = 0; i < count; i++) assert.equal(readFileSync(join(root, `n${i}.json`), 'utf8'), `{"was":${i}}`);
  assert.equal(existsSync(at(root, 'restoring.json')), false);
  const kept = (await log(root)).versions.find((v) => v.kind === 'before-restore');
  await checkoutVersion(root, kept.commit);
  assert.equal(title(root), 'not saved');
});

test('one half done is finished only for files nobody touched since; one that never can be is left after three tries', async () => {
  const root = project();
  writeFileSync(join(root, 'other.js'), 'o1');
  const first = await saveVersion(root, { message: 'one' });
  title(root, 't2');
  writeFileSync(join(root, 'other.js'), 'o2');
  writeFileSync(join(root, 'added.js'), 'a');
  const second = await saveVersion(root, { message: 'two' });
  /* stopped before the first file; then the person wrote to one of them in another program */
  writeFileSync(at(root, 'restoring.json'), JSON.stringify({ v: 1, from: [second], to: first, head: { commit: first }, tries: 0 }));
  writeFileSync(join(root, 'other.js'), 'the person\'s, since');
  const now = await status(root);
  assert.deepEqual([now.head, title(root), readFileSync(join(root, 'other.js'), 'utf8'), existsSync(join(root, 'added.js'))], [first, 't1', 'the person\'s, since', false]);
  assert.deepEqual(now.changes.files, [{ path: 'other.js', change: 'modified' }]);
  writeFileSync(at(root, 'restoring.json'), JSON.stringify({ v: 1, from: [first], to: second, head: null, tries: 3 }));
  assert.equal((await status(root)).head, first);
  assert.deepEqual([title(root), existsSync(at(root, 'restoring.json'))], ['t1', false]);
  /* and what it says is not taken at its word */
  for (const text of ['', '{}', JSON.stringify({ v: 1, from: [], to: 'nothing', tries: 0, aside: { '../../x': 'y' } })]) {
    writeFileSync(at(root, 'restoring.json'), text);
    assert.deepEqual([(await status(root)).head, title(root)], [first, 't1'], text);
  }
});

test('two OpenFilms at work in one project: every version of both is there, none is refused', async () => {
  const root = project();
  await saveVersion(root, { message: 'zero' });
  const code = `let refused = 0; for (let i = 0; i < 10; i++) { writeFileSync(join(root, 'n' + process.pid + '.md'), String(i)); try { await H.saveVersion(root, { message: process.pid + ' ' + i }); } catch (e) { if (e.code !== 'nothing') { refused++; console.error(e); } } await H.log(root); } console.log('refused', refused);`;
  const both = [program(root, code), program(root, code)];
  for (const p of both) assert.match(await p.ended, /refused 0$/, p.wrong());
  const { versions } = await log(root, { limit: 100 });
  assert.ok(versions.length >= 11 && versions.length <= 21);
  for (const v of versions.slice(0, -1)) assert.equal(v.parents.length, 1);
  assert.equal((await status(root)).changes, null, 'the last has all both wrote');
  whole(root);
});

test('everything of it works on a computer with no git', async () => {
  const root = project();
  const p = spawnSync(process.execPath, ['--input-type=module', '-e', `import * as H from ${JSON.stringify(MODULE)}; import { writeFileSync, readFileSync } from 'node:fs'; import { join } from 'node:path'; const root = ${JSON.stringify(root)};
    const one = await H.saveVersion(root, { message: 'one' }); writeFileSync(join(root, 'title.html'), 't2'); await H.saveVersion(root, {}); await H.nameVersion(root, one, '第一版');
    await H.checkoutVersion(root, one); await H.keepAside(root, { 'a.html': 'x' }, 'm'); console.log(JSON.stringify([(await H.log(root)).versions.map((v) => v.name || v.kind), readFileSync(join(root, 'title.html'), 'utf8')]));`], { encoding: 'utf8', env: { ...process.env, PATH: '/nonexistent' } });
  assert.deepEqual(JSON.parse(p.stdout), [['saved', '第一版'], 't1'], p.stderr);
  whole(root);
});

test('a disk that fills up while a version is saved: said as such, nothing half written is left, and nothing of the folder changed', async () => {
  const root = project('assets/a.mp4');
  writeFileSync(join(root, 'assets', 'a.mp4'), randomBytes(200_000));
  await saveVersion(root, { message: 'one' });
  title(root, 't2');
  const full = () => { throw Object.assign(new Error('ENOSPC: no space left on device, write'), { code: 'ENOSPC' }); };
  for (const what of ['writeMany', 'writeLoose']) {
    const stop = mock.method(GitStore.prototype, what, async () => full());
    await assert.rejects(saveVersion(root, { message: 'two' }), { code: 'room', status: 507 }, what);
    stop.mock.restore();
  }
  assert.deepEqual(strays(root), []);
  assert.equal(title(root), 't2');
});

test('going back on a full disk: refused with the changes safe where they are; with `discard`, done, and they are in the trash', async () => {
  const root = project();
  const first = await saveVersion(root, { message: 'one' });
  title(root, 't2');
  await saveVersion(root, { message: 'two' });
  title(root, 'an hour of work');
  const stop = mock.method(GitStore.prototype, 'writeMany', async () => { throw Object.assign(new Error('ENOSPC'), { code: 'ENOSPC' }); });
  await assert.rejects(checkoutVersion(root, first), (e) => e.code === 'room' && e.status === 507 && e.extra.keeping === true);
  assert.equal(title(root), 'an hour of work');
  const done = await checkoutVersion(root, first, { discard: true });
  stop.mock.restore();
  assert.deepEqual([done.before, done.failed, title(root)], [null, [], 't1']);
  assert.ok(readdirSync(trash).some((n) => n.startsWith('title') && readFileSync(join(trash, n), 'utf8') === 'an hour of work'));
});

test('a folder that cannot be written to: the versions are listed and compared, and saving says why not', { skip: (process.platform === 'win32' || process.getuid?.() === 0) && 'by the rights of a folder' }, async () => {
  const root = project();
  const first = await saveVersion(root, { message: 'one' });
  title(root, 't2');
  const dirs = [root, join(root, '.openfilm'), join(root, '.openfilm', 'cache'), historyDir(root), at(root, 'objects'), at(root, 'refs'), at(root, 'refs', 'heads')];
  for (const dir of dirs) chmodSync(dir, 0o555);
  try {
    assert.deepEqual(await names(root), ['one']);
    assert.equal((await status(root)).changes.count, 1);
    assert.equal((await versionChanges(root, first)).files.length, 2);
    for (const act of [() => saveVersion(root, { message: 'two' }), () => nameVersion(root, first, 'x'), () => checkoutVersion(root, first)]) await assert.rejects(act(), { code: 'read-only', status: 403 });
  } finally { for (const dir of dirs) chmodSync(dir, 0o755); }
  await saveVersion(root, { message: 'two' });
  assert.deepEqual(await names(root), ['two', 'one']);
});

test('a project moved, copied, or opened under another name goes on with its versions; the copy\'s are its own', async () => {
  const root = project();
  const first = await saveVersion(root, { message: 'one' });
  const moved = `${root}-moved "to" a\u00a0place`;
  if (process.platform === 'win32') return;
  renameSync(root, moved);
  writeFileSync(join(moved, 'title.html'), 't2');
  await saveVersion(moved, { message: 'two' });
  const copy = `${root}-copy`;
  cpSync(moved, copy, { recursive: true });
  writeFileSync(join(copy, 'title.html'), 't3');
  await saveVersion(copy, { message: 'three' });
  await checkoutVersion(moved, first);
  assert.deepEqual([await names(moved), title(moved), await names(copy), title(copy)], [['two', 'one'], 't1', ['three', 'two', 'one'], 't3']);
  const said = git(moved, 'status', '--porcelain');
  if (said != null) assert.equal(said.includes('fatal'), false, said);
});

test('a history a later OpenFilm made is not touched', async () => {
  const root = project();
  await saveVersion(root, { message: 'one' });
  writeFileSync(at(root, 'openfilm.json'), '{"format":9}\n');
  const files = () => readdirSync(historyDir(root), { recursive: true }).map(String).sort().map((n) => [n, statSync(at(root, n)).mtimeMs]);
  const was = files();
  title(root, 't2');
  for (const act of [() => status(root), () => log(root), () => saveVersion(root, { message: 'x' })]) await assert.rejects(act(), { code: 'newer', status: 409 });
  assert.deepEqual(files(), was);
});

test('a project whose folder is gone is said to be, and no folder is made for it', async () => {
  const root = project();
  rmSync(root, { recursive: true });
  for (const act of [() => status(root), () => log(root), () => saveVersion(root, {})]) await assert.rejects(act(), { status: 404 });
  assert.equal(existsSync(root), false);
});

test('footage being written while a version is saved: kept whole as it was at one moment, or said to be written to', async () => {
  const root = project('assets/a.mp4');
  const file = join(root, 'assets', 'a.mp4');
  writeFileSync(file, randomBytes(3 << 20));
  let still = true;
  const writing = (async () => { while (still) { writeFileSync(file, randomBytes(3 << 20)); await new Promise((done) => setTimeout(done, 3)); } })();
  const saved = await saveVersion(root, { message: 'one' }).catch((e) => { assert.equal(e.code, 'changed'); assert.equal(e.extra.path, 'assets/a.mp4'); return null; });
  still = false;
  await writing;
  if (saved) {
    title(root, 'x');
    assert.deepEqual((await checkoutVersion(root, saved)).missing, []);
    assert.equal(statSync(file).size, 3 << 20);
  }
  assert.ok(await saveVersion(root, { message: 'two' }).catch((e) => e.code === 'nothing'));
  assert.deepEqual(strays(root), []);
});

test('a version named later, and one file of it put back, whatever else the folder holds', async () => {
  const root = project();
  writeFileSync(join(root, 'music.js'), 'm1');
  const first = await saveVersion(root, {});
  title(root, 't2');
  writeFileSync(join(root, 'music.js'), 'm2');
  const second = await saveVersion(root, { message: 'two' });
  assert.deepEqual(await nameVersion(root, first, '  客户   确认版 '), { commit: first, name: '客户 确认版' });
  await nameVersion(root, second, '');
  assert.deepEqual((await log(root)).versions.map((v) => [v.name, v.kind]), [['', 'named'], ['客户 确认版', 'saved']]);
  await assert.rejects(nameVersion(root, 'f'.repeat(40), 'x'), { code: 'none' });

  writeFileSync(join(root, 'music.js'), 'm3, not saved');
  const done = await restoreFiles(root, first, ['music.js']);
  assert.deepEqual([done.written, readFileSync(join(root, 'music.js'), 'utf8'), title(root)], [['music.js'], 'm1', 't2']);
  const now = await status(root);
  assert.deepEqual([now.head, now.changes.files], [second, [{ path: 'music.js', change: 'modified' }]], 'the version checked out stays');
  /* what it held is a version, which has it */
  assert.equal((await log(root)).versions.find((v) => v.commit === done.before).kind, 'before-restore');
  assert.equal((await restoreFiles(root, done.before, ['music.js'])).before != null, true);
  assert.equal(readFileSync(join(root, 'music.js'), 'utf8'), 'm3, not saved');
  /* one a version deleted: as it was before that */
  rmSync(join(root, 'music.js'));
  const without = await saveVersion(root, { message: 'without' });
  await restoreFiles(root, without, ['music.js']);
  assert.equal(readFileSync(join(root, 'music.js'), 'utf8'), 'm2');
  await assert.rejects(restoreFiles(root, first, ['no-such.js']), { code: 'not-in-version' });
  for (const bad of [[], ['../x'], ['.openfilm/id'], 'music.js', [1]]) await assert.rejects(restoreFiles(root, first, bad), { status: 400 });
});

test('a file put back is taken back exactly: as it was, or gone when it was not there', async () => {
  const root = project();
  writeFileSync(join(root, 'music.js'), 'm1');
  const first = await saveVersion(root, {});
  rmSync(join(root, 'music.js'));
  const without = await saveVersion(root, { message: 'without' });
  mkdirSync(join(root, 'notes'));
  writeFileSync(join(root, 'notes', 'idea.md'), 'not saved');
  /* it was not there, and nothing unsaved was in its way: no version is made of it, the one checked out has none */
  const back = await restoreFiles(root, first, ['music.js']);
  assert.deepEqual([back.before, readFileSync(join(root, 'music.js'), 'utf8')], [null, 'm1']);
  await restoreFiles(root, without, ['music.js'], { exact: true });
  assert.equal(existsSync(join(root, 'music.js')), false);
  assert.equal(readFileSync(join(root, 'notes', 'idea.md'), 'utf8'), 'not saved', 'every other file stays');
  /* a new one no version had: kept as one before it goes, its folder with it */
  const gone = await restoreFiles(root, without, ['notes/idea.md'], { exact: true });
  assert.equal(existsSync(join(root, 'notes')), false);
  assert.deepEqual((await versionChanges(root, gone.before)).files.find((f) => f.path === 'notes/idea.md'), { path: 'notes/idea.md', change: 'added' });
  await restoreFiles(root, gone.before, ['notes/idea.md'], { exact: true });
  assert.equal(readFileSync(join(root, 'notes', 'idea.md'), 'utf8'), 'not saved');
  whole(root);
});

test('the versions are listed newest first, none before one made from it, each saying what it changed', async () => {
  const root = project('assets/a.mp4');
  writeFileSync(join(root, 'assets', 'a.mp4'), 'a');
  const first = await saveVersion(root, { message: 'one' });
  title(root, 't2');
  await saveVersion(root, { message: 'two' });
  await checkoutVersion(root, first);
  title(root, 't3');
  await saveVersion(root, { message: 'three' });
  const { versions, more } = await log(root);
  assert.deepEqual([versions.map((v) => v.name), more], [['three', 'two', 'one'], false]);
  assert.deepEqual(versions.map((v) => v.parents), [[first], [first], []]);
  assert.deepEqual(versions.map((v) => v.told.files), [1, 1, 3]);
  assert.deepEqual(await log(root, { limit: 2 }).then((l) => [l.versions.length, l.more]), [2, true]);
  const { files, summary } = await versionChanges(root, versions[0].commit);
  assert.deepEqual(files, [{ path: 'title.html', change: 'modified' }]);
  assert.equal(typeof summary, 'object');
  await deleteVersions(root, [first]);
  assert.deepEqual((await log(root)).versions.map((v) => v.parents), [[], []]);
  assert.equal((await versionChanges(root, versions[0].commit)).files.length, 3, 'against nothing: the one before it is deleted');
  await recoverVersions(root, [first]);
  assert.deepEqual((await log(root)).versions.map((v) => v.parents), [[first], [first], []]);
  await discardChanges(root);
  await keepAside(root, { 'a.html': 'x' }, 'aside');
  assert.equal((await log(root)).versions.length, 3, 'what is kept aside is none');
});

/** Every file of git's in the history. */
const objects = (root) => new Set(readdirSync(at(root, 'objects'), { recursive: true }));
/** The project at `from` on another computer, in a folder a cloud keeps in step: of git's files only `had` have come yet. → it, and what brings the rest. */
function arriving(from, had) {
  const root = mkdtempSync(join(tmpdir(), 'of-faults-here-'));
  cpSync(from, root, { recursive: true });
  for (const name of objects(root)) if (!had.has(name) && statSync(at(root, 'objects', name), { throwIfNoEntry: false })?.isFile()) rmSync(at(root, 'objects', name), { force: true });
  return { root, come: () => cpSync(at(from, 'objects'), at(root, 'objects'), { recursive: true, force: false }) };
}
const media = (root) => readdirSync(at(root, 'media')).length;
const later = (days) => ({ force: true, now: Date.now() + days * 86_400_000 });

test('versions whose files are still on their way here (a folder kept in step by a cloud): looked at meanwhile, tidied, saved to: all are there once they have come', async () => {
  const from = project('assets/a.mp4');
  writeFileSync(join(from, 'assets', 'a.mp4'), randomBytes(5_000));
  await saveVersion(from, { message: 'one' });
  const had = objects(from);
  writeFileSync(join(from, 'assets', 'a.mp4'), randomBytes(5_000));
  const two = await saveVersion(from, { message: 'two' });
  title(from, 't3');
  await saveVersion(from, { message: 'three' });
  /* the newest are on their way: what is here is listed, and nothing is thrown away, however long it takes */
  const some = arriving(from, had);
  assert.deepEqual(await names(some.root), ['one']);
  for (const days of [1, 20]) await tidyHistory(some.root, later(days));
  assert.equal(media(some.root), 2);
  some.come();
  assert.deepEqual(await names(some.root), ['three', 'two', 'one']);
  assert.equal(git(some.root, 'log', '--format=%s', 'main') ?? 'three\ntwo\none', 'three\ntwo\none', 'on the branch again');
  /* none of it here yet, and the person saves: theirs goes on, and the others are beside it when they come */
  const none = arriving(from, new Set());
  assert.deepEqual(await names(none.root), []);
  title(none.root, 't4');
  await saveVersion(none.root, { message: 'four' });
  await tidyHistory(none.root, later(20));
  none.come();
  assert.deepEqual((await names(none.root)).sort(), ['four', 'one', 'three', 'two']);
  assert.equal(media(none.root), 2);
  assert.deepEqual((await checkoutVersion(none.root, two)).missing, []);
  whole(none.root);
  /* what never comes is no longer waited for after a month, and what is here goes on */
  const never = arriving(from, had);
  assert.deepEqual(await names(never.root), ['one']);
  assert.ok(existsSync(at(never.root, 'lost-versions.json')));
  await tidyHistory(never.root, later(31));
  assert.deepEqual([existsSync(at(never.root, 'lost-versions.json')), await names(never.root), media(never.root)], [false, ['one'], 1]);
});

test('two computers that keep one folder in step both saved: the versions of the one whose branch file did not stay are in the list again', async () => {
  const root = project();
  const first = await saveVersion(root, { message: 'one' });
  title(root, 'here');
  await saveVersion(root, { message: 'here' });
  /* the other computer had only the first, and its branch file is the one that stayed */
  const other = `${root}-other`;
  cpSync(root, other, { recursive: true });
  writeFileSync(at(other, 'refs', 'heads', 'main'), `${first}\n`);
  title(other, 'there');
  await saveVersion(other, { message: 'there' });
  title(other, 'there too');
  await saveVersion(other, { message: 'there too' });
  cpSync(at(other, 'objects'), at(root, 'objects'), { recursive: true, force: false });
  cpSync(at(other, 'refs', 'heads', 'main'), at(root, 'refs', 'heads', 'main'));
  assert.deepEqual(await names(root), ['there too', 'there', 'one']);
  await tidyHistory(root, { force: true });
  assert.deepEqual((await names(root)).sort(), ['here', 'one', 'there', 'there too']);
  await tidyHistory(root, later(40));
  assert.deepEqual((await names(root)).sort(), ['here', 'one', 'there', 'there too']);
  whole(root);
});

test('a history that lost its settings, or what says its format, is read as what it is', async () => {
  const root = project();
  const first = await saveVersion(root, { message: 'one' });
  title(root, 't2');
  const second = await saveVersion(root, { message: 'two' });
  await deleteVersions(root, [first]);
  /* its format: the versions keep their ids, their names, and those deleted */
  rmSync(at(root, 'openfilm.json'));
  assert.deepEqual([(await status(root)).head, await names(root), (await log(root, { deleted: true })).versions.map((v) => v.commit)], [second, ['two'], [first]]);
  await saveVersion(root, { message: 'two again' }).catch(() => {});
  assert.ok(existsSync(at(root, 'openfilm.json')));
  /* its settings: git's other kinds of id, and of branch file, are known by what is there */
  const kinds = { 'ids of another length': ['--object-format=sha256'], 'branches in a table': ['--ref-format=reftable'] };
  for (const [what, kind] of Object.entries(kinds)) {
    const folder = project();
    mkdirSync(historyDir(folder), { recursive: true });
    const env = { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1', GIT_AUTHOR_NAME: 'a', GIT_AUTHOR_EMAIL: 'a@a', GIT_COMMITTER_NAME: 'a', GIT_COMMITTER_EMAIL: 'a@a' };
    const run = (...args) => spawnSync('git', ['--git-dir', historyDir(folder), '--work-tree', folder, ...args], { encoding: 'utf8', env });
    if (run('init', '-q', '-b', 'main', ...kind).status !== 0) continue;
    run('add', '-f', 'film.html', 'title.html');
    run('commit', '-q', '-m', 'by git');
    writeFileSync(at(folder, 'openfilm.json'), '{"format":3}\n');
    emptied(at(folder, 'config'));
    assert.deepEqual(await names(folder), ['by git'], what);
    title(folder, 't2');
    await saveVersion(folder, { message: 'ours' });
    assert.deepEqual(await names(folder), ['ours', 'by git'], what);
    whole(folder);
  }
});

test('a history brought up to date is never left between its two names: the new one takes its place, or the old is back', async () => {
  for (const whole of [true, false]) {
    const root = project();
    await saveVersion(root, { message: 'one' });
    const next = join(root, '.openfilm', 'history-next');
    if (whole) cpSync(historyDir(root), next, { recursive: true });
    renameSync(historyDir(root), `${historyDir(root)}-before-cleanup-1700000000000`);
    assert.deepEqual(await names(root), ['one'], whole ? 'the new one' : 'the old one');
    title(root, 't2');
    await saveVersion(root, { message: 'two' });
    assert.deepEqual([await names(root), readdirSync(join(root, '.openfilm')).filter((n) => /^history/.test(n))], [['two', 'one'], ['history']]);
  }
});

test('killed while going back: the plugins\' own files both versions have stay', async () => {
  const root = project();
  const state = ['settings.json', 'markers.json'].map((n) => join(root, '.openfilm', n));
  for (const path of state) writeFileSync(path, '{"v":1}\n');
  const first = await saveVersion(root, { message: 'one' });
  title(root, 't2');
  const second = await saveVersion(root, { message: 'two' });
  writeFileSync(at(root, 'restoring.json'), JSON.stringify({ v: 1, from: [second], to: first, head: { commit: first }, tries: 0 }));
  const now = await status(root);
  assert.deepEqual([now.head, now.changes, title(root), state.map((path) => existsSync(path))], [first, null, 't1', [true, true]]);
});

test('no room to go back: said before a file is touched, and nothing is done about it later', async () => {
  Object.assign(disk, { clone: async () => { throw new Error('ENOTSUP'); }, clones: async () => false });
  const root = project('assets/a.mp4');
  writeFileSync(join(root, 'assets', 'a.mp4'), Buffer.alloc(70 << 20, 7));
  const first = await saveVersion(root, { message: 'one' });
  rmSync(join(root, 'assets', 'a.mp4'));
  writeFileSync(join(root, 'film.html'), film());
  title(root, 't2');
  const second = await saveVersion(root, { message: 'two' });
  disk.free = async () => 300e6;
  for (const discard of [false, true]) await assert.rejects(checkoutVersion(root, first, { discard }), (e) => e.code === 'room' && e.extra.needs >= 70 << 20 && !e.extra.keeping);
  await assert.rejects(restoreFiles(root, first, ['assets/a.mp4']), { code: 'room' });
  assert.deepEqual([title(root), readdirSync(join(root, 'assets')), existsSync(at(root, 'restoring.json'))], ['t2', [], false]);
  disk.free = async () => 10e9;
  title(root, 'worked on since');
  assert.deepEqual([(await status(root)).head, title(root)], [second, 'worked on since']);
  assert.deepEqual((await checkoutVersion(root, first)).missing, []);
});

test('a disk that fills up half way: the folder is as it was, whole', async () => {
  Object.assign(disk, { clone: async () => { throw new Error('ENOTSUP'); }, clones: async () => false });
  const root = project('assets/a.mp4', 'assets/b.mp4', 'assets/c.mp4');
  for (const name of ['a', 'b', 'c']) writeFileSync(join(root, 'assets', `${name}.mp4`), randomBytes(5_000));
  writeFileSync(join(root, 'gone.js'), 'only in one');
  const first = await saveVersion(root, { message: 'one' });
  /* the third is not in the film any more, and still in the folder */
  writeFileSync(join(root, 'film.html'), film('assets/a.mp4', 'assets/b.mp4'));
  for (const name of ['a', 'b']) writeFileSync(join(root, 'assets', `${name}.mp4`), randomBytes(6_000));
  rmSync(join(root, 'gone.js'));
  writeFileSync(join(root, 'new.js'), 'only in two');
  await saveVersion(root, { message: 'two' });
  title(root, 'not saved');
  const folder = () => Object.fromEntries(['film.html', 'title.html', 'gone.js', 'new.js', 'assets/a.mp4', 'assets/b.mp4', 'assets/c.mp4'].map((n) => [n, existsSync(join(root, n)) ? readFileSync(join(root, n), 'base64') : null]));
  const was = folder();
  /* the second of its takes finds no room; what puts the folder right again does */
  let copies = 0;
  const copy = fsp.copyFile;
  mock.method(fsp, 'copyFile', async (...args) => {
    if (String(args[1]).includes('.mp4') && ++copies === 2) throw Object.assign(new Error('ENOSPC: no space left on device, copyfile'), { code: 'ENOSPC' });
    return copy(...args);
  });
  syncBuiltinESMExports();
  try { await assert.rejects(checkoutVersion(root, first), { code: 'room' }); }
  finally { mock.restoreAll(); syncBuiltinESMExports(); }
  assert.ok(copies >= 2);
  assert.deepEqual([folder(), existsSync(at(root, 'restoring.json'))], [was, false]);
  assert.equal((await status(root)).changes.count, 1);
  const done = await checkoutVersion(root, first);
  assert.deepEqual([done.missing, done.failed, readFileSync(join(root, 'gone.js'), 'utf8'), existsSync(join(root, 'new.js'))], [[], [], 'only in one', false]);
});

test('a project renamed or deleted while a version is being saved: the version is whole first, and nothing is left where it was', async () => {
  for (const what of ['renamed', 'deleted']) {
    const at = join(process.env.OPENFILM_LIBRARY, `Film ${what}`);
    renameSync(project('assets/a.mp4'), at);
    writeFileSync(join(at, 'assets', 'a.mp4'), randomBytes(4_000));
    const { id, path: root } = await openProject(at);
    await saveVersion(root, { message: 'one' });
    title(root, 't2');
    writeFileSync(join(root, 'assets', 'a.mp4'), randomBytes(2 << 20));
    /* asked for while the take is being kept, and a version named after that */
    let asked = null;
    Object.assign(disk, { clone: async (...args) => {
      asked ??= what === 'renamed' ? renameProject(id, 'Another name') : deleteProject(id);
      await new Promise((done) => setTimeout(done, 100));
      assert.ok(existsSync(root), 'it waits for the version');
      return own.clone(...args);
    }, clones: async () => true });
    const saved = await saveVersion(root, { message: 'two' });
    const after = nameVersion(root, saved, 'late').then(() => 'named', (e) => e.code);
    const moved = await asked;
    Object.assign(disk, own);
    assert.ok(saved && moved !== null);
    assert.deepEqual([await after, existsSync(root)], ['none', false], what);
    if (what === 'deleted') continue;
    assert.deepEqual([await names(moved.path), (await status(moved.path)).changes], [['two', 'one'], null]);
    whole(moved.path);
    /* its name before can be given again */
    assert.equal((await renameProject(id, `Film ${what}`)).path, root);
  }
});

test('a project another program moves while a version is being saved: nothing is made where it was, and it goes on at once where it is', async () => {
  const root = project('assets/a.mp4'), to = `${root}-moved`;
  writeFileSync(join(root, 'assets', 'a.mp4'), randomBytes(4_000));
  await saveVersion(root, { message: 'one' });
  title(root, 't2');
  writeFileSync(join(root, 'assets', 'a.mp4'), randomBytes(2 << 20));
  Object.assign(disk, { clone: async (...args) => { if (existsSync(root)) renameSync(root, to); return own.clone(...args); }, clones: async () => true });
  await assert.rejects(saveVersion(root, { message: 'two' }), { code: 'none' });
  Object.assign(disk, own);
  assert.equal(existsSync(root), false);
  /* the lock that went along with it is this program's own, that it does not hold any more */
  assert.ok(existsSync(lockPath(to)));
  const from = Date.now();
  await saveVersion(to, { message: 'two' });
  assert.ok(Date.now() - from < 10_000);
  assert.deepEqual([await names(to), (await status(to)).changes, existsSync(lockPath(to))], [['two', 'one'], null, false]);
  whole(to);
});

/** A disk with no second names and no clones, as exFAT is, whose big files the history has none of. */
const asExfat = () => Object.assign(disk, { big: 1 << 20, link: async () => { throw Object.assign(new Error('EPERM'), { code: 'EPERM' }); }, clone: async () => { throw Object.assign(new Error('ENOTSUP'), { code: 'ENOTSUP' }); }, clones: async () => false });

test('a file renamed only by the case of its letters, going back and on: it is there each time, under its name then', async (t) => {
  asExfat();
  const root = project('assets/clip.mp4');
  const bytes = randomBytes(2 << 20);
  writeFileSync(join(root, 'assets', 'clip.mp4'), bytes);
  if (!existsSync(join(root, 'assets', 'CLIP.mp4'))) return t.skip('a disk that tells the case of letters apart');
  const one = await saveVersion(root, { message: 'one' });
  renameSync(join(root, 'assets', 'clip.mp4'), join(root, 'assets', 'Clip.mp4'));
  renameSync(join(root, 'title.html'), join(root, 'Title.html'));
  writeFileSync(join(root, 'Title.html'), 't2');
  writeFileSync(join(root, 'film.html'), film('assets/Clip.mp4'));
  const two = await saveVersion(root, { message: 'two' });
  for (const [to, clip, page, says] of [[one, 'clip.mp4', 'title.html', 't1'], [two, 'Clip.mp4', 'Title.html', 't2']]) {
    const done = await checkoutVersion(root, to);
    assert.deepEqual([done.before, done.missing, done.failed], [null, [], []]);
    assert.deepEqual(readdirSync(join(root, 'assets')), [clip]);
    assert.ok(readFileSync(join(root, 'assets', clip)).equals(bytes));
    assert.ok(readdirSync(root).includes(page));
    assert.equal(title(root), says);
    assert.equal((await status(root)).changes?.count ?? 0, 0);
  }
});

test('one file put back under the name it had: what the folder holds under the other is kept first', async (t) => {
  const root = project();
  if (!existsSync(join(root, 'TITLE.html'))) return t.skip('a disk that tells the case of letters apart');
  await saveVersion(root, { message: 'one' });
  renameSync(join(root, 'title.html'), join(root, 'Title.html'));
  title(root, 't2');
  const two = await saveVersion(root, { message: 'two' });
  title(root, 'not saved');
  const { before } = await restoreFiles(root, two, ['title.html']);
  assert.deepEqual([Boolean(before), title(root)], [true, 't1']);
  await restoreFiles(root, before, ['title.html'], { exact: true });
  assert.equal(title(root), 'not saved');
});

test('footage kept on another disk, its link renamed by the case of its letters: going back needs no room for it', async (t) => {
  asExfat();
  const root = project('assets/Day/shot.mp4'), nas = mkdtempSync(join(tmpdir(), 'of-faults-nas-'));
  if (!existsSync(join(root, 'ASSETS'))) return t.skip('a disk that tells the case of letters apart');
  const shot = join(nas, 'shot.mp4');
  writeFileSync(shot, randomBytes(2 << 20));
  addLinkedPlaces([nas]);
  const { ino } = statSync(shot, { bigint: true });
  Object.assign(disk, { apart: (st) => st.ino === ino });
  symlinkSync(nas, join(root, 'assets', 'Day'), 'junction');
  const one = await saveVersion(root, { message: 'one' });
  renameSync(join(root, 'assets', 'Day'), join(root, 'assets', 'day'));
  writeFileSync(join(root, 'film.html'), film('assets/day/shot.mp4'));
  await saveVersion(root, { message: 'two' });
  let asked = 0;
  disk.free = async () => { asked += 1; return 1 << 20; };
  const done = await checkoutVersion(root, one);
  assert.deepEqual([done.missing, done.failed, existsSync(shot)], [[], [], true], `asked for room ${asked} times`);
});

test('a disk that fills up half way, with a clip renamed only by the case of its letters: it has its name again', async (t) => {
  asExfat();
  const root = project('assets/clip.mp4', 'assets/other.mp4');
  const bytes = randomBytes(2 << 20), others = randomBytes(6_000);
  writeFileSync(join(root, 'assets', 'clip.mp4'), bytes);
  if (!existsSync(join(root, 'assets', 'CLIP.mp4'))) return t.skip('a disk that tells the case of letters apart');
  writeFileSync(join(root, 'assets', 'other.mp4'), randomBytes(5_000));
  const one = await saveVersion(root, { message: 'one' });
  renameSync(join(root, 'assets', 'clip.mp4'), join(root, 'assets', 'Clip.mp4'));
  writeFileSync(join(root, 'assets', 'other.mp4'), others);
  writeFileSync(join(root, 'film.html'), film('assets/Clip.mp4', 'assets/other.mp4'));
  await saveVersion(root, { message: 'two' });
  let copies = 0;
  const copy = fsp.copyFile;
  mock.method(fsp, 'copyFile', async (...args) => {
    if (String(args[1]).includes('other.mp4') && ++copies === 1) throw Object.assign(new Error('ENOSPC: no space left on device, copyfile'), { code: 'ENOSPC' });
    return copy(...args);
  });
  syncBuiltinESMExports();
  try { await assert.rejects(checkoutVersion(root, one), { code: 'room' }); }
  finally { mock.restoreAll(); syncBuiltinESMExports(); }
  assert.deepEqual(readdirSync(join(root, 'assets')).sort(), ['Clip.mp4', 'other.mp4']);
  assert.ok(readFileSync(join(root, 'assets', 'Clip.mp4')).equals(bytes) && readFileSync(join(root, 'assets', 'other.mp4')).equals(others));
  assert.equal((await status(root)).changes, null);
});

test('a busy second rename cannot send the only copy to the trash or strand the first copy', async () => {
  asExfat();
  const root = project('assets/a.mp4', 'assets/b.mp4');
  const assets = join(root, 'assets');
  const names = ['a.mp4', 'b.mp4'];
  const bytes = names.map(() => randomBytes(2 << 20));
  for (const [i, name] of names.entries()) writeFileSync(join(assets, name), bytes[i]);
  const one = await saveVersion(root, { message: 'one' });
  const current = existsSync(join(assets, 'A.mp4')) ? ['A.mp4', 'B.mp4'] : ['new-a.mp4', 'new-b.mp4'];
  for (const [i, name] of names.entries()) renameSync(join(assets, name), join(assets, current[i]));
  writeFileSync(join(root, 'film.html'), film(...current.map(name => 'assets/' + name)));
  const two = await saveVersion(root, { message: 'two' });
  const wasInTrash = readdirSync(trash).sort();
  const rename = fsp.rename;
  let first;
  mock.method(fsp, 'rename', async (from, to) => {
    if (current.some(name => from === join(assets, name)) && String(to).endsWith('.tmp')) {
      first ??= from;
      if (first !== from) throw Object.assign(new Error('file held'), { code: 'EBUSY' });
    }
    return rename(from, to);
  });
  syncBuiltinESMExports();
  try { await assert.rejects(checkoutVersion(root, one), { code: 'EBUSY' }); }
  finally { mock.restoreAll(); syncBuiltinESMExports(); }
  assert.deepEqual(readdirSync(assets).sort(), current);
  for (const [i, name] of current.entries()) assert.ok(readFileSync(join(assets, name)).equals(bytes[i]));
  assert.deepEqual(readdirSync(trash).sort(), wasInTrash);
  assert.equal((await status(root)).head, two);
  assert.deepEqual((await checkoutVersion(root, one)).missing, []);
  assert.deepEqual(readdirSync(assets).sort(), names);
});

test('a case-only rename with composed and decomposed accents keeps the original media', async (t) => {
  asExfat();
  const earlier = 'cafe\u0301.mp4', later = 'CAFÉ.mp4';
  const root = project('assets/' + earlier);
  const assets = join(root, 'assets');
  const bytes = randomBytes(2 << 20);
  writeFileSync(join(assets, earlier), bytes);
  if (!existsSync(join(assets, later))) return t.skip('a disk that distinguishes the two names');
  const one = await saveVersion(root, { message: 'one' });
  renameSync(join(assets, earlier), join(assets, later));
  writeFileSync(join(root, 'film.html'), film('assets/' + later));
  await saveVersion(root, { message: 'two' });
  const { missing, failed } = await checkoutVersion(root, one);
  assert.deepEqual([missing, failed], [[], []]);
  assert.deepEqual(readdirSync(assets).map(name => name.normalize('NFC')), [earlier.normalize('NFC')]);
  assert.ok(readFileSync(join(assets, earlier)).equals(bytes));
});
