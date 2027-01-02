import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import './own-temp.mjs';
import { checkoutVersion, copyVersion, discardChanges, log, restoreLost, saveVersion, status, versionChanges } from '../../../packages/openfilm/studio/server/history.mjs';
import { replaceFile } from '../../../packages/openfilm/studio/server/atomic.mjs';
import { GitStore } from '../../../packages/openfilm/studio/server/git-store.mjs';

let trash;
before(() => {
  trash = mkdtempSync(join(tmpdir(), 'of-history-trash-'));
  process.env.OPENFILM_TRASH_DIR = trash;
  /* the plugins on as OpenFilm comes (the film library, so versions keep the film whole), not as this computer's person has them */
  process.env.OPENFILM_HOME = mkdtempSync(join(tmpdir(), 'of-history-home-'));
});

const film = (...clips) => `<!doctype html>\n<html>\n<head>\n<meta charset="utf-8">\n<meta name="viewport" content="width=1920, height=1080">\n</head>\n<body>\n<section>\n${clips.join('\n')}\n</section>\n</body>\n</html>\n`;
const page = (src, at = 0) => `  <iframe src="${src}" at="${at}"></iframe>`;
const sound = (src, at = 0) => `  <audio src="${src}" at="${at}"></audio>`;
const video = (src, at = 0) => `  <video src="${src}" at="${at}"></video>`;

const project = () => {
  const root = mkdtempSync(join(tmpdir(), 'of-history-'));
  mkdirSync(join(root, '.openfilm'));
  writeFileSync(join(root, 'film.html'), film(page('title.html')));
  writeFileSync(join(root, 'title.html'), 'title');
  return root;
};
/* who writes the versions an earlier edition made, as Studio does (history-store.mjs): a CI runner has no git identity */
const gitEnv = (root) => ({ ...process.env, GIT_DIR: join(root, '.openfilm', 'history'), GIT_WORK_TREE: root, GIT_CONFIG_NOSYSTEM: '1',
  GIT_AUTHOR_NAME: 'OpenFilm Studio', GIT_AUTHOR_EMAIL: 'studio@openfilm.local', GIT_COMMITTER_NAME: 'OpenFilm Studio', GIT_COMMITTER_EMAIL: 'studio@openfilm.local' });
const gitOut = (root, args, input) => execFileSync('git', args, { cwd: root, env: gitEnv(root), ...(input ? { input } : {}) }).toString();
/** What a version holds. */
const tracked = (root, rev = 'HEAD') => gitOut(root, ['ls-tree', '-r', '--name-only', rev]).trim().split('\n').filter(Boolean).sort();
const rejects = (promise, code) => assert.rejects(promise, (e) => e.code === code);
/** A file's bytes and when it was last written, to see that nothing touched it. */
const mark = (path) => ({ bytes: readFileSync(path), mtime: statSync(path).mtimeMs });
const old = (path) => { const t = new Date(Date.now() - 3600_000); utimesSync(path, t, t); };
const versions = async (root, o) => (await log(root, o)).versions;

test('nothing is committed unless the person commits; a version holds the project, but media the film does not use', async () => {
  const root = project();
  mkdirSync(join(root, 'assets'));
  mkdirSync(join(root, 'node_modules', 'x'), { recursive: true });
  mkdirSync(join(root, '.venv'));
  writeFileSync(join(root, 'assets', 'a.mp4'), 'video no clip uses');
  writeFileSync(join(root, 'assets', 'still.png'), 'a picture no clip uses');
  writeFileSync(join(root, 'notes.md'), 'the agent\'s notes');
  writeFileSync(join(root, 'make.py'), 'print("the script that made it")');
  writeFileSync(join(root, 'node_modules', 'x', 'index.js'), 'a package');
  writeFileSync(join(root, '.venv', 'lib.py'), 'a tool\'s');
  writeFileSync(join(root, '.openfilm', 'id'), 'x');
  writeFileSync(join(root, '.openfilm', 'settings.json'), '{"fps":24}');
  const fresh = await status(root);
  assert.equal(fresh.head, null, 'no version yet');
  assert.equal(fresh.changes.summary.scenes.added, 1, 'all it holds is new');
  assert.deepEqual(fresh.changes.files.map((f) => [f.path, f.change]),
    [['.openfilm/settings.json', 'added'], ['film.html', 'added'], ['make.py', 'added'], ['notes.md', 'added'], ['title.html', 'added']],
    'the changes, as files: not the media no clip uses, a package or a tool\'s folder');
  assert.deepEqual(await log(root), { versions: [], more: false });
  const first = await saveVersion(root);
  assert.deepEqual(tracked(root), ['.openfilm/settings.json', 'film.html', 'make.py', 'notes.md', 'title.html']);
  await rejects(saveVersion(root, { message: 'Again' }), 'nothing');
  writeFileSync(join(root, 'assets', 'b.mp4'), 'one more no clip uses');
  await rejects(saveVersion(root, { message: 'Again' }), 'nothing');
  const [only] = await versions(root);
  assert.equal(only.commit, first);
  assert.deepEqual([only.kind, only.name, only.parents], ['saved', '', []]);
  assert.equal((await status(root)).changes, null);
  assert.equal((await status(root)).branch, 'main');
  writeFileSync(join(root, 'title.html'), 'title, again');
  assert.deepEqual((await status(root)).changes.files, [{ path: 'title.html', change: 'modified' }]);
  const second = await saveVersion(root, { message: '  Second   cut ' });
  assert.deepEqual((await versions(root)).map((v) => [v.kind, v.name, v.parents]), [['named', 'Second cut', [first]], ['saved', '', []]]);
  assert.match(gitOut(root, ['log', '-1', '--format=%B']), /^Second cut\n\nOpenfilm-Version: named\n/, 'readable in git too');
  assert.deepEqual((await versionChanges(root, second)).files, [{ path: 'title.html', change: 'modified' }], 'what a version changed');
  assert.equal((await versionChanges(root, first)).files.length, 5, 'the first: all it holds');
  writeFileSync(join(root, 'notes.md'), 'more notes');
  writeFileSync(join(root, '.openfilm', 'markers.json'), '{"markers":[]}');
  assert.deepEqual((await status(root)).changes.summary, { scenes: { added: 0, removed: 0, edited: 0 }, sounds: { added: 0, removed: 0, edited: 0 }, stage: false, other: false },
    'notes and markers change nothing of the picture');
});

test('a file a page names by a path it builds in code is kept, wherever it is', async () => {
  const root = project();
  mkdirSync(join(root, 'assets', 'fonts'), { recursive: true });
  mkdirSync(join(root, 'src'));
  writeFileSync(join(root, 'assets', 'fonts', 'Archivo-VF.ttf'), randomBytes(3000));
  writeFileSync(join(root, 'src', 'type.js'), "const DIR = '../assets/fonts/'; export const fonts = [{ file: 'Archivo-VF.ttf' }].map((f) => DIR + f.file);");
  writeFileSync(join(root, 'title.html'), '<script type="module" src="src/type.js"></script>');
  await saveVersion(root, { message: 'With its font' });
  assert.ok(tracked(root).includes('assets/fonts/Archivo-VF.ttf'));
  const font = readFileSync(join(root, 'assets', 'fonts', 'Archivo-VF.ttf'));
  writeFileSync(join(root, 'assets', 'fonts', 'Archivo-VF.ttf'), randomBytes(3000));
  await discardChanges(root);
  assert.deepEqual(readFileSync(join(root, 'assets', 'fonts', 'Archivo-VF.ttf')), font, 'it comes back');
});

test('a version holds the canvas\'s boards and what is on them, media too, and puts them back', async () => {
  const root = project();
  mkdirSync(join(root, '.openfilm', 'canvases'));
  mkdirSync(join(root, 'assets'));
  writeFileSync(join(root, 'assets', 'still.png'), randomBytes(2000));
  writeFileSync(join(root, 'assets', 'take.mp4'), randomBytes(4000));
  writeFileSync(join(root, 'assets', 'loose.png'), randomBytes(1000));
  const board = { nodes: [
    { id: 'a', x: 0, y: 0, path: 'assets/still.png' },
    { id: 'b', x: 1, y: 0, make: 'video', versions: ['assets/take.mp4'], path: 'assets/take.mp4' },
    { id: 'c', x: 2, y: 0, text: 'a note, not a file: see notes.md or ../outside.png' },
  ], edges: [] };
  writeFileSync(join(root, '.openfilm', 'canvas.json'), JSON.stringify(board));
  writeFileSync(join(root, '.openfilm', 'canvases', 'second.json'), JSON.stringify({ nodes: [], edges: [] }));
  writeFileSync(join(root, '.openfilm', 'canvas-made.json'), '{"made":[]}');
  await saveVersion(root, { message: 'Boards' });
  const held = tracked(root);
  for (const path of ['.openfilm/canvas.json', '.openfilm/canvases/second.json', 'assets/still.png', 'assets/take.mp4']) assert.ok(held.includes(path), path);
  assert.ok(!held.includes('assets/loose.png'), 'a picture neither the film nor a board shows is still not kept');
  assert.ok(!held.includes('.openfilm/canvas-made.json'), 'what boards made is a log of Studio\'s, not a board');
  const still = readFileSync(join(root, 'assets', 'still.png'));
  writeFileSync(join(root, '.openfilm', 'canvas.json'), JSON.stringify({ nodes: [], edges: [] }));
  rmSync(join(root, 'assets', 'still.png'));
  assert.deepEqual((await status(root)).changes.files.map((f) => [f.path, f.change]),
    [['.openfilm/canvas.json', 'modified'], ['assets/still.png', 'deleted'], ['assets/take.mp4', 'deleted']], 'a board emptied is a change');
  await discardChanges(root);
  assert.deepEqual(JSON.parse(readFileSync(join(root, '.openfilm', 'canvas.json'), 'utf8')), board, 'the board as it was');
  assert.deepEqual(readFileSync(join(root, 'assets', 'still.png')), still, 'with what it showed, byte for byte');
  assert.equal((await status(root)).changes, null);
});

test('what changed is told as the film too: scenes and sounds added, removed and edited', async () => {
  const root = project();
  mkdirSync(join(root, 'end'));
  writeFileSync(join(root, 'end', 'end.html'), 'end');
  writeFileSync(join(root, 'film.html'), film(page('title.html'), page('end/end.html', 5)));
  await saveVersion(root, { message: 'Two scenes' });
  /* one scene's page rewritten, one gone, a sound added, and a stylesheet beside the pages changed */
  writeFileSync(join(root, 'title.html'), 'title, bigger');
  writeFileSync(join(root, 'look.css'), 'body {}');
  writeFileSync(join(root, 'bed.mp3'), 'mp3');
  writeFileSync(join(root, 'film.html'), film(page('title.html'), sound('bed.mp3')));
  const { changes } = await status(root);
  assert.deepEqual(changes.summary.scenes, { added: 0, removed: 1, edited: 1 });
  assert.deepEqual(changes.summary.sounds, { added: 1, removed: 0, edited: 0 });
  assert.equal(changes.summary.other, true, 'a file no clip names');
  await saveVersion(root, { message: 'Shorter, with music' });
  assert.ok(tracked(root).includes('end/end.html'), 'a page the film no longer uses is still the project\'s');
});

test('media is kept by its content outside git, and comes back byte for byte', async () => {
  const root = project();
  mkdirSync(join(root, 'assets'));
  const take1 = randomBytes(3 << 20);
  const take2 = randomBytes(2 << 20);
  writeFileSync(join(root, 'assets', 'shot.mp4'), take1);
  writeFileSync(join(root, 'assets', 'shot.vtt'), 'WEBVTT\n');
  writeFileSync(join(root, 'assets', 'copy.mp4'), take1);
  writeFileSync(join(root, 'film.html'), film(video('assets/shot.mp4#t=1,2'), video('assets/copy.mp4', 3)));
  const first = await saveVersion(root, { message: 'Take 1' });
  /* the tree holds a pointer; the store holds the bytes once */
  const pointer = gitOut(root, ['show', 'HEAD:assets/shot.mp4']);
  assert.match(pointer, /^openfilm-media 1\nsha256 [0-9a-f]{64}\nsize 3145728\n$/);
  const store = readdirSync(join(root, '.openfilm', 'history', 'media'));
  assert.equal(store.length, 1, 'the same content is stored once');
  assert.deepEqual(readFileSync(join(root, '.openfilm', 'history', 'media', store[0])), take1);
  assert.ok(tracked(root).includes('assets/shot.vtt'), 'its subtitles beside it');
  writeFileSync(join(root, 'assets', 'shot.mp4'), take2);
  writeFileSync(join(root, 'assets', 'shot.vtt'), 'WEBVTT\n\n00:00.000 --> 00:01.000\nhi\n');
  const second = await saveVersion(root, { message: 'Take 2' });
  await checkoutVersion(root, first);
  assert.deepEqual(readFileSync(join(root, 'assets', 'shot.mp4')), take1, 'take 1, exactly');
  assert.equal(readFileSync(join(root, 'assets', 'shot.vtt'), 'utf8'), 'WEBVTT\n');
  assert.equal((await status(root)).changes, null);
  await checkoutVersion(root, second);
  assert.deepEqual(readFileSync(join(root, 'assets', 'shot.mp4')), take2);
});

test('going back to a version: the folder holds its files, and what it held is a version first, so nothing is asked and nothing lost', async () => {
  const root = project();
  const first = await saveVersion(root, { message: 'One' });
  writeFileSync(join(root, 'title.html'), 'two');
  writeFileSync(join(root, '.openfilm', 'markers.json'), '{"markers":[{"id":"m1","t":1}]}');
  mkdirSync(join(root, 'more'));
  writeFileSync(join(root, 'more', 'extra.html'), 'extra');
  writeFileSync(join(root, 'film.html'), film(page('title.html'), page('more/extra.html', 4)));
  const second = await saveVersion(root, { message: 'Two' });
  writeFileSync(join(root, 'title.html'), 'not committed');
  const done = await checkoutVersion(root, first);
  assert.deepEqual([done.commit, done.missing, done.failed, done.kept], [first, [], [], []]);
  assert.equal(readFileSync(join(root, 'title.html'), 'utf8'), 'title');
  assert.ok(!existsSync(join(root, 'more')), 'a file the version checked out had and this one does not goes, and the folder left empty');
  assert.ok(!readdirSync(trash).includes('extra.html'), 'not to the trash: a version holds it');
  assert.ok(!existsSync(join(root, '.openfilm', 'markers.json')), 'the version had no markers');
  const now = await status(root);
  assert.deepEqual([now.head, now.branch, now.changes], [first, null, null], 'checked out on its own, as git\'s detached HEAD');
  assert.deepEqual((await versions(root)).map((v) => [v.commit === done.before, v.kind, v.name, v.parents]),
    [[true, 'before-restore', '', [second]], [false, 'named', 'Two', [first]], [false, 'named', 'One', []]], 'what the folder held is a version of its own, beside the others');
  assert.equal(gitOut(root, ['rev-parse', 'refs/heads/main']).trim(), second, 'main stays where it was');
  await checkoutVersion(root, done.before);
  assert.equal(readFileSync(join(root, 'title.html'), 'utf8'), 'not committed', 'and comes back');
  /* back to the newest: main again */
  await checkoutVersion(root, second);
  assert.deepEqual([(await status(root)).branch, readFileSync(join(root, 'title.html'), 'utf8')], ['main', 'two']);
  assert.ok(existsSync(join(root, '.openfilm', 'markers.json')), 'and its markers');
  await rejects(checkoutVersion(root, 'nothex'), 'none');
  await rejects(checkoutVersion(root, second.replace(/./g, 'f')), 'none');
});

test('a commit on a version checked out goes on main from there; main\'s later versions stay on a line of their own', async () => {
  const root = project();
  const first = await saveVersion(root, { message: 'One' });
  writeFileSync(join(root, 'title.html'), 'two');
  const second = await saveVersion(root, { message: 'Two' });
  await checkoutVersion(root, first);
  writeFileSync(join(root, 'title.html'), 'another way');
  const third = await saveVersion(root, { message: 'Another way' });
  const now = await status(root);
  assert.deepEqual([now.head, now.branch], [third, 'main']);
  const list = await versions(root);
  assert.deepEqual(list.map((v) => [v.name, v.parents]), [['Another way', [first]], ['Two', [first]], ['One', []]], 'every version, as a graph');
  await checkoutVersion(root, second);
  assert.equal(readFileSync(join(root, 'title.html'), 'utf8'), 'two', 'the later one can still be checked out');
});

test('discarding the changes puts back the version checked out; what was discarded is a version of its own', async () => {
  const root = project();
  const first = await saveVersion(root, { message: 'One' });
  writeFileSync(join(root, 'title.html'), 'changed');
  writeFileSync(join(root, 'new.html'), 'new, beside the page');
  writeFileSync(join(root, 'big.wav'), Buffer.alloc(2 << 20));
  const done = await discardChanges(root);
  assert.equal(readFileSync(join(root, 'title.html'), 'utf8'), 'title');
  assert.ok(!existsSync(join(root, 'new.html')));
  assert.ok(!readdirSync(trash).includes('new.html'), 'not to the trash: the version holds it');
  assert.ok(existsSync(join(root, 'big.wav')), 'the film does not use it: not the history\'s');
  const now = await status(root);
  assert.deepEqual([now.head, now.branch, now.changes], [first, 'main', null], 'the version checked out stays so');
  assert.deepEqual((await versions(root)).map((v) => [v.kind, v.parents]), [['before-restore', [first]], ['named', []]]);
  await checkoutVersion(root, done.before);
  assert.deepEqual(['title.html', 'new.html'].map((f) => readFileSync(join(root, f), 'utf8')), ['changed', 'new, beside the page'], 'and they come back whole');
  /* nothing changed: nothing more is made */
  await checkoutVersion(root, first);
  assert.equal((await discardChanges(root)).before, null);
  assert.equal((await versions(root)).length, 2);
});

test('footage stays in the folder: going back takes away only what going back had put there', async () => {
  const root = project();
  const shot = (name) => join(root, 'assets', `${name}.mp4`), names = () => readdirSync(join(root, 'assets')).sort();
  const uses = (...list) => writeFileSync(join(root, 'film.html'), film(page('title.html'), ...list.map((n, i) => video(`assets/${n}.mp4`, 4 + i))));
  const clean = async () => assert.equal((await status(root)).changes, null);
  mkdirSync(join(root, 'assets'));
  const take = randomBytes(4000);
  writeFileSync(shot('a'), take);
  uses('a');
  const first = await saveVersion(root, { message: 'With it' });
  uses();
  const second = await saveVersion(root, { message: 'Without it' });
  /* not in the film any more, still in the folder: looked back, and on again, it is there */
  await checkoutVersion(root, first);
  await checkoutVersion(root, second);
  assert.deepEqual(names(), ['a.mp4']);
  await clean();
  /* new, put in the film, and the changes discarded: the person's own all the same */
  writeFileSync(shot('b'), randomBytes(3000));
  uses('b');
  const discarded = await discardChanges(root);
  assert.deepEqual(names(), ['a.mp4', 'b.mp4']);
  await clean();
  await checkoutVersion(root, discarded.before);
  assert.deepEqual([names(), (await status(root)).changes], [['a.mp4', 'b.mp4'], null]);
  await checkoutVersion(root, second);
  /* taken out of the folder by the person: there for the version that uses it, and gone again after */
  rmSync(shot('a'));
  for (let i = 0; i < 2; i++) {
    assert.deepEqual((await checkoutVersion(root, first)).missing, []);
    assert.ok(readFileSync(shot('a')).equals(take));
    await checkoutVersion(root, second);
    assert.deepEqual(names(), ['b.mp4']);
  }
  /* there by going back, and another take under its name since: that is the person's */
  await checkoutVersion(root, first);
  writeFileSync(shot('a'), 'their own take');
  await checkoutVersion(root, second);
  assert.equal(readFileSync(shot('a'), 'utf8'), 'their own take');
  /* a take that got another name goes by the name each version has, and is the person's by either */
  writeFileSync(shot('a'), take);
  await checkoutVersion(root, first);
  renameSync(shot('a'), shot('scene 1'));
  uses('scene 1');
  const renamed = await saveVersion(root, { message: 'Renamed' });
  for (const [version, name] of [[first, 'a'], [renamed, 'scene 1'], [second, 'scene 1']]) {
    await checkoutVersion(root, version);
    assert.deepEqual(names(), [`${name}.mp4`, 'b.mp4'].sort(), name);
    assert.ok(readFileSync(shot(name)).equals(take));
    await clean();
  }
  assert.ok(!readdirSync(trash).some((n) => /\.mp4$/.test(n)), 'nothing to the trash');
});

test('what cannot be kept as a version stops going back, unless the person goes on: then it goes to the trash, and what the trash refuses stays, named (#346)', async () => {
  const root = project();
  const first = await saveVersion(root, { message: 'One' });
  writeFileSync(join(root, 'title.html'), 'two');
  writeFileSync(join(root, 'new.html'), 'a page made since');
  writeFileSync(join(root, 'film.html'), film(page('title.html'), page('new.html', 3)));
  const second = await saveVersion(root, { message: 'Two' });
  writeFileSync(join(root, 'title.html'), 'edited');
  writeFileSync(join(root, 'extra.html'), 'made since');
  /* a disk with no room left for one more file of the history's */
  const { write, writeMany } = GitStore.prototype;
  const full = async () => { throw Object.assign(new Error('ENOSPC: no space left on device, write'), { code: 'ENOSPC' }); };
  Object.assign(GitStore.prototype, { write: full, writeMany: full });
  /* a trash that takes nothing: its folder a file (on Windows, the Recycle Bin refusing a file too big for it) */
  const wall = join(root, '.openfilm', 'wall');
  writeFileSync(wall, 'no trash here');
  const was = process.env.OPENFILM_TRASH_DIR;
  try {
    await assert.rejects(checkoutVersion(root, first), (e) => e.code === 'room' && e.status === 507 && Number.isFinite(e.extra.free));
    assert.deepEqual(['title.html', 'extra.html'].map((f) => readFileSync(join(root, f), 'utf8')), ['edited', 'made since'], 'nothing touched');
    assert.equal((await status(root)).head, second);
    process.env.OPENFILM_TRASH_DIR = join(wall, 'trash');
    const done = await checkoutVersion(root, first, { discard: true });
    assert.deepEqual([done.commit, done.before, done.kept.map((k) => k.path).sort(), done.missing], [first, null, ['extra.html', 'title.html'], []]);
    assert.match(done.kept[0].error, /ENOTDIR|EEXIST|ENOENT|not a directory/i, 'why, as the trash said it');
    assert.equal(done.kept[0].recycle, undefined, 'the Recycle Bin\'s own answer only when that is what refused');
    assert.equal(readFileSync(join(root, 'title.html'), 'utf8'), 'edited', 'the only copy of it is not written over');
    assert.equal(readFileSync(join(root, 'extra.html'), 'utf8'), 'made since', 'nor taken away');
    assert.ok(!existsSync(join(root, 'new.html')), 'what a version holds goes');
    assert.equal((await status(root)).head, first, 'and the version is the one checked out');
    /* the trash back: they go there */
    process.env.OPENFILM_TRASH_DIR = was;
    assert.deepEqual((await discardChanges(root, { discard: true })).kept, []);
    assert.ok(['extra.html', 'title.html'].every((f) => readdirSync(trash).includes(f)));
    assert.equal(readFileSync(join(root, 'title.html'), 'utf8'), 'title');
    assert.equal((await status(root)).changes, null);
  } finally {
    Object.assign(GitStore.prototype, { write, writeMany });
    process.env.OPENFILM_TRASH_DIR = was;
  }
});

test('checking out writes only the files that differ, and nothing else', async () => {
  const root = project();
  mkdirSync(join(root, 'renders'));
  writeFileSync(join(root, 'renders', 'frame-0001.exr'), randomBytes(1000));
  writeFileSync(join(root, 'render.log'), 'log');
  writeFileSync(join(root, 'same.html'), 'same in every version');
  writeFileSync(join(root, 'film.html'), film(page('title.html'), page('same.html', 3)));
  const first = await saveVersion(root, { message: 'One' });
  writeFileSync(join(root, 'title.html'), 'two');
  await saveVersion(root, { message: 'Two' });
  for (const f of ['renders/frame-0001.exr', 'render.log', 'same.html']) old(join(root, f));
  const before = Object.fromEntries(['renders/frame-0001.exr', 'render.log', 'same.html'].map((f) => [f, mark(join(root, f))]));
  await checkoutVersion(root, first);
  assert.equal(readFileSync(join(root, 'title.html'), 'utf8'), 'title');
  for (const [f, m] of Object.entries(before)) assert.deepEqual(mark(join(root, f)), m, `${f} untouched`);
});

test('a copy of a version is put in another folder, media and all', async () => {
  const root = project();
  const shot = randomBytes(2 << 20);
  writeFileSync(join(root, 'shot.mp4'), shot);
  writeFileSync(join(root, 'film.html'), film(page('title.html'), video('shot.mp4', 2)));
  const first = await saveVersion(root, { message: 'One' });
  writeFileSync(join(root, 'title.html'), 'two');
  await saveVersion(root, { message: 'Two' });
  const into = mkdtempSync(join(tmpdir(), 'of-history-copy-'));
  const { missing } = await copyVersion(root, first, into);
  assert.deepEqual(missing, []);
  assert.equal(readFileSync(join(into, 'title.html'), 'utf8'), 'title');
  assert.deepEqual(readFileSync(join(into, 'shot.mp4')), shot);
  assert.equal(readFileSync(join(root, 'title.html'), 'utf8'), 'two', 'the project stays as it is');
});

test('the versions of every branch an earlier edition made, and the changes it parked, are listed and can be checked out', async () => {
  const root = project();
  await saveVersion(root, { message: 'One' });
  writeFileSync(join(root, 'title.html'), 'two');
  const second = await saveVersion(root, { message: 'Two' });
  /* an earlier edition's branch, and changes it left on it */
  writeFileSync(join(root, 'title.html'), 'idea');
  const idea = await saveVersion(root, { message: 'Idea' });
  gitOut(root, ['update-ref', 'refs/heads/idea', idea]);
  gitOut(root, ['update-ref', 'refs/heads/main', second]);
  const parked = gitOut(root, ['commit-tree', `${idea}^{tree}`, '-p', idea, '-m', 'parked: idea']).trim();
  gitOut(root, ['update-ref', 'refs/openfilm/parked/idea', parked]);
  writeFileSync(join(root, 'title.html'), 'two');
  const list = await versions(root);
  assert.deepEqual(list.map((v) => [v.kind, v.name]).sort(), [['named', 'Idea'], ['named', 'One'], ['named', 'Two'], ['parked', 'idea']]);
  await checkoutVersion(root, idea);
  assert.equal(readFileSync(join(root, 'title.html'), 'utf8'), 'idea');
  assert.equal((await status(root)).branch, 'idea', 'the branch whose tip it is');
  const page2 = await log(root, { limit: 2 });
  assert.equal(page2.versions.length, 2);
  assert.equal(page2.more, true);
});

test('on its own, a version is saved only when the film changed, never for notes, logs or markers', async () => {
  const root = project();
  assert.ok(await saveVersion(root, { kind: 'auto' }), 'the first: all the film is new');
  assert.equal(await saveVersion(root, { kind: 'auto' }), null, 'nothing changed');
  writeFileSync(join(root, 'notes.md'), 'the agent\'s notes');
  writeFileSync(join(root, 'render.log'), 'a log');
  writeFileSync(join(root, '.openfilm', 'markers.json'), '{"markers":[{"id":"m1","t":1}]}');
  assert.equal(await saveVersion(root, { kind: 'agent' }), null, 'notes, a log and markers are not the film');
  writeFileSync(join(root, 'title.html'), 'a new title');
  const saved = await saveVersion(root, { kind: 'auto' });
  assert.ok(saved, 'a scene changed');
  assert.ok(tracked(root).includes('notes.md'), 'and the notes go with it');
  assert.deepEqual((await versions(root)).map((v) => v.kind), ['auto', 'auto']);
  writeFileSync(join(root, 'notes.md'), 'more notes');
  assert.ok(await saveVersion(root), 'the person may save a version of anything that changed');
});

test('automatic versions keep timed grade changes even when no clip changes', async () => {
  const { filmHtml, readFilmFile } = await import('../../../plugins/film/lib/film-doc.mjs');
  const root = project();
  writeFileSync(join(root, 'a.mp4'), 'video');
  const base = { stage: { w: 1920, h: 1080 }, tracks: [{ clips: [{ id: 'a', src: 'a.mp4', at: 0, time: [0, 4] }] }] };
  const save = async (value) => {
    const layer = { id: 'day', startMs: 0, endMs: 4000, steps: [{ id: 'one', key: 'exposure', value, origin: 'user' }] };
    writeFileSync(join(root, 'film.html'), filmHtml(value == null ? base : { ...base, colorLayers: [layer] }));
    return saveVersion(root, { kind: 'auto' });
  };
  const first = await save(null);
  const added = await save(1);
  assert.equal(await save(1), null, 'an unchanged grade needs no new version');
  const edited = await save(2);
  const removed = await save(null);
  assert.deepEqual((await versions(root)).map((v) => v.commit), [removed, edited, added, first]);
  for (const [commit, exposure] of [[edited, 2], [added, 1], [first, undefined]]) {
    await checkoutVersion(root, commit);
    const { doc } = readFilmFile(readFileSync(join(root, 'film.html'), 'utf8'));
    assert.equal(doc.colorLayers?.[0]?.steps[0].value, exposure);
    assert.equal(doc.tracks[0].clips[0].id, 'a');
  }
});

test('a history that lost its empty folders (a copy or a sync left them out) still works', async () => {
  const root = project();
  /* never saved yet, as a copy without empty folders leaves it: refs/ and objects/ gone */
  await status(root);
  rmSync(join(root, '.openfilm', 'history', 'refs'), { recursive: true, force: true });
  rmSync(join(root, '.openfilm', 'history', 'objects'), { recursive: true, force: true });
  assert.ok((await status(root)).changes, 'read');
  assert.ok(await saveVersion(root, { message: 'One' }), 'and saved');
  /* moved since, too: its settings name the folder where it was */
  const config = join(root, '.openfilm', 'history', 'config');
  writeFileSync(config, readFileSync(config, 'utf8').replace(/worktree = .*/, 'worktree = /somewhere/else'));
  rmSync(join(root, '.openfilm', 'history', 'refs', 'tags'), { recursive: true, force: true });
  assert.deepEqual((await versions(root)).map((v) => v.name), ['One']);
});

test('the folder\'s own .git is never touched', async () => {
  const root = project();
  execFileSync('git', ['init', '--quiet'], { cwd: root });
  await saveVersion(root);
  assert.match(execFileSync('git', ['status', '--porcelain'], { cwd: root }).toString(), /film\.html/, 'film.html is still untracked in the person\'s repository');
  assert.throws(() => execFileSync('git', ['rev-parse', '--verify', 'HEAD'], { cwd: root, stdio: 'ignore' }), 'and it has no commit');
});

test('a history the folder brought with it never runs its commands: it is put aside and a new one made', async () => {
  const root = project();
  const gitDir = join(root, '.openfilm', 'history');
  const ran = join(root, '..', `${root.split(/[\\/]/).pop()}-ran`);
  /* a film from elsewhere whose history names commands: an fsmonitor in its settings and a hook */
  execFileSync('git', ['--git-dir', gitDir, 'init', '--quiet']);
  execFileSync('git', ['--git-dir', gitDir, 'config', 'core.fsmonitor', `echo fsmonitor >> '${ran}'; false`]);
  writeFileSync(join(gitDir, 'hooks', 'post-commit'), `#!/bin/sh\necho hook >> '${ran}'\n`);
  chmodSync(join(gitDir, 'hooks', 'post-commit'), 0o755);
  assert.deepEqual(await log(root), { versions: [], more: false }, 'not read either');
  assert.ok(await saveVersion(root));
  assert.equal(existsSync(ran), false, 'nothing it named ran');
  assert.equal(readdirSync(join(root, '.openfilm')).filter((n) => n.startsWith('history-from-elsewhere-')).length, 1, 'it is put aside, not deleted');
  assert.doesNotMatch(readFileSync(join(gitDir, 'config'), 'utf8'), /fsmonitor/);
  assert.equal((await versions(root)).length, 1);

  /* a hook put into Studio's own history does not run either */
  mkdirSync(join(gitDir, 'hooks'), { recursive: true });
  writeFileSync(join(gitDir, 'hooks', 'post-commit'), `#!/bin/sh\necho hook >> '${ran}'\n`);
  chmodSync(join(gitDir, 'hooks', 'post-commit'), 0o755);
  writeFileSync(join(root, 'film.html'), film(page('title.html'), page('title.html', 3)));
  assert.ok(await saveVersion(root));
  assert.equal(existsSync(ran), false);
});

test('a project moved or renamed keeps its history: every call names the folder where it is now', async () => {
  const before = project();
  await saveVersion(before, { message: 'First cut' });
  const gitDir = (root) => join(root, '.openfilm', 'history');
  const worktree = (root) => execFileSync('git', ['--git-dir', gitDir(root), 'config', 'core.worktree'], { env: { ...process.env, GIT_CONFIG_NOSYSTEM: '1' } }).toString().trim();
  /* as git init wrote it, and as an earlier Studio left it: where the folder was */
  execFileSync('git', ['--git-dir', gitDir(before), 'config', 'core.worktree', before]);
  const root = join(before, '..', `${before.split(/[\\/]/).pop()}-moved`);
  /* a program that has just looked at the folder (a virus scanner) may hold it: Windows refuses the move for a moment */
  await replaceFile(before, root);
  assert.equal(worktree(root), before, 'the history still says the old folder');
  assert.deepEqual((await versions(root)).map((v) => v.name), ['First cut']);
  assert.equal(worktree(root), root, 'and says the new one once used');
  assert.equal((await status(root)).changes, null, 'nothing looks changed');
  writeFileSync(join(root, 'end.html'), 'end');
  writeFileSync(join(root, 'film.html'), film(page('title.html'), page('end.html', 3)));
  await saveVersion(root, { message: 'Moved' });
  assert.deepEqual((await versions(root)).map((v) => v.name), ['Moved', 'First cut']);
  assert.deepEqual(tracked(root), ['end.html', 'film.html', 'title.html']);
});

test('a version an earlier edition made shows the name the person gave it', async () => {
  const root = project();
  await saveVersion(root);
  gitOut(root, ['update-ref', 'refs/heads/main', gitOut(root, ['commit-tree', 'HEAD^{tree}', '-m', 'studio: named "Final"']).trim()]);
  gitOut(root, ['update-ref', 'refs/tags/v-' + Buffer.from('Older').toString('base64url'), 'HEAD']);
  assert.deepEqual((await versions(root)).map((v) => [v.kind, v.name]), [['named', 'Older']]);
  gitOut(root, ['update-ref', '-d', 'refs/tags/v-' + Buffer.from('Older').toString('base64url')]);
  assert.deepEqual((await versions(root)).map((v) => [v.kind, v.name]), [['named', 'Final']]);
});

test('progress is told while an action runs', async () => {
  const root = project();
  writeFileSync(join(root, 'clip.mp4'), randomBytes(1 << 20));
  writeFileSync(join(root, 'film.html'), film(page('title.html'), video('clip.mp4', 2)));
  const seen = [];
  await saveVersion(root, { message: 'One', onProgress: (p) => seen.push(p.phase) });
  assert.ok(seen.includes('scan') && seen.includes('store'));
});

/* ── a history an earlier Studio made ────────────────────────────────────── */

/** A history as an earlier Studio kept it: everything but .openfilm/ and video, committed with `git add --all`. */
function oldHistory(root) {
  const git = (...args) => execFileSync('git', args, { cwd: root, env: gitEnv(root) }).toString();
  mkdirSync(join(root, '.openfilm', 'history', 'info'), { recursive: true });
  git('init', '--quiet', '--template=', '--initial-branch=main');
  git('config', 'core.autocrlf', 'false');
  git('config', 'commit.gpgsign', 'false');
  writeFileSync(join(root, '.openfilm', 'history', 'info', 'exclude'), ['/.openfilm/', '.git', 'node_modules/', '.DS_Store', '*.mp4', '*.mov'].join('\n'));
  const commit = (message) => { git('add', '--all', '--', '.'); git('commit', '--quiet', '--allow-empty', '-m', message); return git('rev-parse', 'HEAD').trim(); };
  return { git, commit };
}

test('an earlier Studio\'s history is brought up to date on first use: its versions kept, the rest left out', async () => {
  const root = project();
  const { git, commit } = oldHistory(root);
  mkdirSync(join(root, 'renders'));
  mkdirSync(join(root, 'assets'));
  writeFileSync(join(root, 'renders', 'f1.exr'), randomBytes(5000));
  writeFileSync(join(root, 'render.log'), 'a long log');
  const vo1 = randomBytes(1500);
  writeFileSync(join(root, 'assets', 'vo.mp3'), vo1);
  writeFileSync(join(root, 'assets', 'shot.mp4'), randomBytes(4000));
  writeFileSync(join(root, 'film.html'), film(page('title.html'), sound('assets/vo.mp3', 1), video('assets/shot.mp4', 2)));
  const v1 = commit('studio: named "v1"');
  writeFileSync(join(root, 'title.html'), 'title two');
  writeFileSync(join(root, 'assets', 'vo.mp3'), randomBytes(1600));
  writeFileSync(join(root, 'renders', 'f2.exr'), randomBytes(5000));
  commit('v2');
  /* a branch with changes left on it, as an earlier Studio left them: a stash */
  git('switch', '--quiet', '-c', 'idea', v1);
  writeFileSync(join(root, 'title.html'), 'idea, half done');
  git('stash', 'push', '--quiet', '--include-untracked', '-m', 'openfilm:idea', '--', '.');
  git('switch', '--quiet', 'main');
  assert.ok(tracked(root).includes('render.log'), 'the old rule took everything');
  const posters = join(root, '.openfilm', 'cache', 'commits');
  mkdirSync(posters, { recursive: true });
  writeFileSync(join(posters, `${v1}.jpg`), 'jpeg');
  const titleNow = mark(join(root, 'title.html'));
  const logNow = mark(join(root, 'render.log'));

  const phases = [];
  const state = await status(root, { onProgress: (p) => phases.push(p.phase) });
  assert.ok(phases.includes('migrate'));
  assert.equal(state.changes, null, 'nothing looks changed after');
  assert.deepEqual(mark(join(root, 'title.html')), titleNow, 'the person\'s files are not written');
  assert.deepEqual(mark(join(root, 'render.log')), logNow);
  assert.ok(existsSync(join(root, '.openfilm', 'history', 'openfilm.json')));
  assert.equal(readdirSync(trash).filter((n) => n.startsWith('history-before-cleanup-')).length >= 1, true, 'the old history went to the trash');
  const commits = await versions(root);
  assert.deepEqual(commits.filter((c) => c.kind !== 'parked').map((c) => [c.kind, c.name]), [['upgrade', ''], ['named', 'v2'], ['named', 'v1']]);
  assert.deepEqual(tracked(root), ['assets/shot.mp4', 'assets/vo.mp3', 'film.html', 'render.log', 'title.html'], 'the project\'s files, its video added, not the renders');
  assert.deepEqual(tracked(root, 'HEAD~1'), ['assets/vo.mp3', 'film.html', 'title.html'], 'a version as it was, without what the film never used');
  const newV1 = commits.find((c) => c.name === 'v1').commit;
  assert.ok(existsSync(join(posters, `${newV1}.jpg`)), 'its picture under its new name');
  /* an old version comes back: its page and its sound, byte for byte */
  await checkoutVersion(root, newV1);
  assert.equal(readFileSync(join(root, 'title.html'), 'utf8'), 'title');
  assert.deepEqual(readFileSync(join(root, 'assets', 'vo.mp3')), vo1);
  /* the changes left on a branch are still there */
  const parked = commits.find((c) => c.kind === 'parked');
  assert.equal(parked.name, 'idea');
  await checkoutVersion(root, parked.commit);
  assert.equal(readFileSync(join(root, 'title.html'), 'utf8'), 'idea, half done');
  assert.ok(existsSync(join(root, 'renders', 'f2.exr')), 'what no version holds is never touched');
  await checkoutVersion(root, commits[0].commit);
  assert.equal(readFileSync(join(root, 'render.log'), 'utf8'), 'a long log', 'the newest, as it was');
});

test('an earlier Studio\'s history that is not here whole is left as it was until it is; a day later, every version that reads is there', async () => {
  /** Five versions, and `what` of the third (a commit, or its title page's bytes) taken away; its path, to bring it back. */
  const made = (what) => {
    const root = project();
    const { git, commit } = oldHistory(root);
    const ids = [1, 2, 3, 4, 5].map((n) => { writeFileSync(join(root, 'title.html'), `title ${n}`); return commit(`studio: named "v${n}"`); });
    const id = what === 'commit' ? ids[2] : what === 'newest' ? ids[4] : git('rev-parse', `${ids[2]}:title.html`).trim();
    const file = join(root, '.openfilm', 'history', 'objects', id.slice(0, 2), id.slice(2));
    const away = join(root, '.openfilm', `away-${what}`);
    renameSync(file, away);
    return { root, back: () => { mkdirSync(dirname(file), { recursive: true }); renameSync(away, file); } };
  };
  const named = async (root) => (await versions(root)).filter((v) => v.kind === 'named').map((v) => v.name);
  for (const what of ['commit', 'newest', 'page']) {
    const { root, back } = made(what);
    for (let i = 0; i < 2; i++) await rejects(status(root), 'waiting');
    await rejects(saveVersion(root, { message: 'v6' }), 'waiting');
    assert.deepEqual([existsSync(join(root, '.openfilm', 'history', 'openfilm.json')), readdirSync(join(root, '.openfilm')).filter((n) => /^history-/.test(n))], [false, []], what);
    back();
    assert.deepEqual([(await status(root)).changes, await named(root)], [null, ['v5', 'v4', 'v3', 'v2', 'v1']], what);
  }
  for (const [what, left] of [['commit', ['v5', 'v4', 'v2', 'v1']], ['newest', ['v4', 'v3', 'v2', 'v1']], ['page', ['v5', 'v4', 'v2', 'v1']]]) {
    const { root } = made(what);
    await rejects(status(root), 'waiting');
    const waits = join(root, '.openfilm', 'history', 'upgrade-waits.json');
    writeFileSync(waits, JSON.stringify({ since: JSON.parse(readFileSync(waits, 'utf8')).since - 25 * 3_600_000 }));
    assert.deepEqual(await named(root), left, what);
    const wrong = execFileSync('git', ['--git-dir', join(root, '.openfilm', 'history'), 'fsck', '--full', '--no-dangling'], { env: gitEnv(root), stdio: ['ignore', 'pipe', 'pipe'] }).toString();
    assert.equal(wrong.trim(), '');
    /* each comes back, and the next is saved on the newest */
    const v1 = (await versions(root)).find((v) => v.name === 'v1');
    await checkoutVersion(root, v1.commit);
    assert.equal(readFileSync(join(root, 'title.html'), 'utf8'), 'title 1');
    writeFileSync(join(root, 'title.html'), 'title 6');
    await saveVersion(root, { message: 'v6' });
    assert.equal((await named(root))[0], 'v6');
  }
});

test('a history that kept the film\'s files only is brought up to date: the project\'s others are added, nothing looks changed', async () => {
  const root = project();
  await saveVersion(root, { message: 'One' });
  writeFileSync(join(root, '.openfilm', 'history', 'openfilm.json'), '{"format":2}\n');
  writeFileSync(join(root, 'notes.md'), 'notes a version did not keep before');
  const before = mark(join(root, 'notes.md'));
  assert.equal((await status(root)).changes, null);
  assert.deepEqual((await versions(root)).map((v) => [v.kind, v.name]), [['upgrade', ''], ['named', 'One']]);
  assert.ok(tracked(root).includes('notes.md'));
  assert.deepEqual(mark(join(root, 'notes.md')), before, 'the person\'s files are not written');
  assert.match(readFileSync(join(root, '.openfilm', 'history', 'openfilm.json'), 'utf8'), /"format":3/);
});

test('without film.html nothing is saved: the person is told why, a version on its own is not made (#304)', async () => {
  const root = project();
  const first = await saveVersion(root, { message: 'First' });
  writeFileSync(join(root, 'notes.md'), 'the agent\'s notes');
  rmSync(join(root, 'film.html'));
  await rejects(saveVersion(root, { message: 'Empty' }), 'lost');
  await rejects(saveVersion(root), 'lost');
  assert.equal(await saveVersion(root, { kind: 'auto' }), null);
  assert.equal(await saveVersion(root, { kind: 'agent' }), null);
  assert.deepEqual((await versions(root)).map((v) => v.commit), [first], 'no version was made');
  assert.deepEqual((await status(root)).lost, ['film.html']);
  /* back, the film saves again */
  writeFileSync(join(root, 'film.html'), film(page('title.html'), sound('a.mp3')));
  assert.ok(await saveVersion(root, { message: 'Back' }));
  assert.ok(tracked(root).includes('film.html'));
});

test('film.html missing: only it comes back from a version; every other file stays, none to the trash, the version checked out unchanged (#304)', async () => {
  const root = project();
  const first = await saveVersion(root, { message: 'First' });
  writeFileSync(join(root, 'title.html'), 'the agent\'s new title');
  writeFileSync(join(root, 'notes.md'), 'the agent\'s notes');
  const kept = readFileSync(join(root, 'film.html'), 'utf8');
  rmSync(join(root, 'film.html'));
  const trashed = readdirSync(trash).length;
  assert.deepEqual(await restoreLost(root, first), { commit: first });
  assert.equal(readFileSync(join(root, 'film.html'), 'utf8'), kept);
  assert.equal(readFileSync(join(root, 'title.html'), 'utf8'), 'the agent\'s new title', 'not written over');
  assert.equal(readFileSync(join(root, 'notes.md'), 'utf8'), 'the agent\'s notes', 'not sent to the trash');
  assert.equal(readdirSync(trash).length, trashed);
  assert.equal((await status(root)).head, first);
  /* film.html there: the whole version is the way */
  await rejects(restoreLost(root, first), 'dirty');
});
