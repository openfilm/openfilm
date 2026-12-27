import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chmodSync, linkSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { changes, handoffDigest, snapshot, turnBefore } from './file-changes.mjs';
import { readFileChanges } from '../chat/src/lib/file-changes.ts';

const project = () => mkdtempSync(join(tmpdir(), 'openfilm-file-changes-'));

test('nothing written: no changes', async () => {
  const dir = project();
  try {
    writeFileSync(join(dir, 'film.html'), '<div>\n</div>\n');
    const before = await snapshot(dir);
    assert.deepEqual(await changes(dir, before), { files: [], cut: false });
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('text-only projects are rechecked before allowing a handoff replay', async () => {
  const dir = project();
  try {
    const film = join(dir, 'film.html');
    writeFileSync(film, 'before');
    const taken = await snapshot(dir);
    assert.ok(await handoffDigest(dir, taken));
    writeFileSync(film, 'after!');
    assert.equal(await handoffDigest(dir, taken), null);
    writeFileSync(film, 'before');
    writeFileSync(join(dir, 'notes.md'), 'new');
    assert.equal(await handoffDigest(dir, taken), null);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('handoff evidence is incomplete if an earlier file changes while checking later media', async () => {
  const dir = project();
  try {
    const first = join(dir, 'a.mp4');
    writeFileSync(first, 'before');
    utimesSync(first, 1_700_000_000, 1_700_000_000);
    writeFileSync(join(dir, 'b.mp4'), 'second');
    const taken = await snapshot(dir);
    const entries = [...taken.files];
    // Interleave the write between the two reads, without a timer or a large fixture.
    taken.files[Symbol.iterator] = function* () {
      yield entries[0];
      const replacement = join(dir, 'replacement');
      writeFileSync(replacement, 'after!');
      utimesSync(replacement, 1_700_000_000, 1_700_000_000);
      renameSync(replacement, first);
      yield entries[1];
    };
    assert.equal(await handoffDigest(dir, taken), null);
    assert.deepEqual(await changes(dir, { ...taken, files: new Map(entries) }), { files: [], cut: false });
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('a concurrent snapshot link is harmless only if the media still match', async () => {
  const dir = project();
  try {
    const first = join(dir, 'a.mp4');
    const write = text => { writeFileSync(first, text); utimesSync(first, 1_700_000_000, 1_700_000_000); };
    write('before');
    writeFileSync(join(dir, 'b.mp4'), 'second');
    const taken = await snapshot(dir);
    const expected = await handoffDigest(dir, taken);
    assert.ok(expected);
    const entries = [...taken.files];
    for (const change of [false, true]) {
      taken.files[Symbol.iterator] = function* () {
        yield entries[0];
        linkSync(first, join(dir, `.hold-${change}`));
        if (change) write('after!');
        yield entries[1];
      };
      assert.equal(await handoffDigest(dir, taken), change ? null : expected);
    }
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('an incomplete snapshot on either side cannot certify an unchanged project', {
  skip: process.platform === 'win32' || process.getuid?.() === 0,
}, async () => {
  const dir = project();
  const shots = join(dir, 'shots');
  const file = join(shots, 'cut.html');
  mkdirSync(shots);
  try {
    // An empty directory keeps the file list identical even when just one scan fails.
    const readable = await snapshot(dir);
    const expected = await handoffDigest(dir, readable);
    assert.ok(expected);
    chmodSync(shots, 0o300);
    const blocked = await snapshot(dir);
    const after = await changes(dir, readable, expected);
    chmodSync(shots, 0o700);
    const before = await changes(dir, blocked, expected);
    for (const result of [before, after]) assert.notEqual(result.projectUnchanged, true);
    assert.equal(await handoffDigest(dir, blocked), null);
    const unknown = await changes(dir, { files: readable.files });
    writeFileSync(file, 'original');
    chmodSync(shots, 0o400); // can list names but not stat their files
    const noStat = await snapshot(dir);
    chmodSync(shots, 0o700);
    chmodSync(file, 0o200); // can stat the file but not read its text
    const noText = await snapshot(dir);
    assert.equal(unknown.cut, true);
    chmodSync(file, 0o600);
    for (const incomplete of [blocked, noStat, noText]) {
      assert.ok(incomplete.unreadable.size);
      assert.equal(await handoffDigest(dir, incomplete), null);
      assert.deepEqual((await changes(dir, incomplete)).files, [], 'do not mistake an unreadable path for an addition');
    }
  } finally {
    chmodSync(shots, 0o700);
    rmSync(dir, { recursive: true, force: true });
  }
});

test('a text file added, changed and removed: each with its lines, in path order', async () => {
  const dir = project();
  try {
    writeFileSync(join(dir, 'film.html'), 'a\nb\nc\n');
    writeFileSync(join(dir, 'old.md'), 'one\ntwo\n');
    const before = await snapshot(dir);
    writeFileSync(join(dir, 'film.html'), 'a\nB\nc\nd\n');
    mkdirSync(join(dir, 'pages'));
    writeFileSync(join(dir, 'pages', 'title.html'), '<h1>Hi</h1>\n');
    rmSync(join(dir, 'old.md'));
    const { files } = await changes(dir, before);
    assert.deepEqual(files.map((f) => [f.path, f.change, f.added, f.removed]), [
      ['film.html', 'changed', 2, 1],
      ['old.md', 'removed', 0, 2],
      ['pages/title.html', 'added', 1, 0],
    ]);
    assert.deepEqual(files[0].hunks[0].lines, [' a', '-b', '+B', ' c', '+d']);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('a file that is not text says it changed, with no lines; a text file touched but the same is no change', async () => {
  const dir = project();
  try {
    writeFileSync(join(dir, 'voice.mp3'), Buffer.from([1, 2, 3]));
    writeFileSync(join(dir, 'film.html'), 'same\n');
    const before = await snapshot(dir);
    writeFileSync(join(dir, 'voice.mp3'), Buffer.from([1, 2, 3, 4]));
    writeFileSync(join(dir, 'music.mp3'), Buffer.from([9]));
    writeFileSync(join(dir, 'film.html'), 'same\n');
    utimesSync(join(dir, 'film.html'), new Date(), new Date(Date.now() + 5000));
    const { files } = await changes(dir, before);
    assert.deepEqual(files, [{ path: 'music.mp3', change: 'added' }, { path: 'voice.mp3', change: 'changed' }]);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('Studio\'s own folder, hidden folders and node_modules are not read', async () => {
  const dir = project();
  try {
    const before = await snapshot(dir);
    for (const folder of ['.openfilm', '.git', 'node_modules']) {
      mkdirSync(join(dir, folder));
      writeFileSync(join(dir, folder, 'x.json'), '{}\n');
    }
    assert.deepEqual((await changes(dir, before)).files, []);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('a long change keeps only its first lines, and says so', async () => {
  const dir = project();
  try {
    const before = await snapshot(dir);
    writeFileSync(join(dir, 'long.txt'), Array.from({ length: 1000 }, (_, i) => `line ${i}`).join('\n'));
    const [file] = (await changes(dir, before)).files;
    assert.equal(file.added, 1000);
    assert.equal(file.cut, true);
    assert.equal(file.hunks.reduce((n, h) => n + h.lines.length, 0), 400);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('a saved turn\'s file changes are read back only as changes', () => {
  assert.equal(readFileChanges(undefined), null);
  assert.equal(readFileChanges([]), null);
  assert.deepEqual(readFileChanges([{ path: 'a.html', change: 'added' }, { path: 'b', change: 'odd' }, null]), [{ path: 'a.html', change: 'added' }]);
});


test('canvas snapshots do not read linked board documents or a linked tools folder', { skip: process.platform === 'win32' }, async () => {
  const dir = project();
  const elsewhere = project();
  try {
    writeFileSync(join(elsewhere, 'canvas.json'), 'private');
    symlinkSync(elsewhere, join(dir, '.openfilm'), 'dir');
    const linked = await snapshot(dir, { kept: true });
    assert.equal(linked.cut, true);
    assert.equal(linked.files.size, 0);
    rmSync(join(dir, '.openfilm'));
    mkdirSync(join(dir, '.openfilm'));
    symlinkSync(join(elsewhere, 'canvas.json'), join(dir, '.openfilm', 'canvas.json'));
    const board = await snapshot(dir, { kept: true });
    assert.equal(board.cut, true);
    assert.equal(board.files.size, 0);
  } finally { rmSync(dir, { recursive: true, force: true }); rmSync(elsewhere, { recursive: true, force: true }); }
});

test('a rewrite of the same length at the same time is still a change to undo', async () => {
  const dir = project();
  try {
    const file = join(dir, 'title.html');
    writeFileSync(file, '<h1>A</h1>');
    const when = new Date('2026-01-01T00:00:00Z');
    utimesSync(file, when, when);
    const before = await snapshot(dir);
    writeFileSync(file, '<h1>B</h1>');
    utimesSync(file, when, when);
    const found = await changes(dir, before);
    assert.ok(found.files.some((f) => f.path === 'title.html' && f.change === 'changed'));
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('how the files a turn changed were as it began, for Studio to keep: texts written into the hold, links named', async () => {
  const dir = project();
  try {
    writeFileSync(join(dir, 'title.html'), '<h1>A</h1>');
    writeFileSync(join(dir, 'shot.mp4'), 'footage');
    const hold = join(dir, '.openfilm', 'cache', 'turn-files', 't1');
    const before = await snapshot(dir, { hold });
    writeFileSync(join(dir, 'title.html'), '<h1>B</h1>');
    rmSync(join(dir, 'shot.mp4'));
    writeFileSync(join(dir, 'end.html'), 'end');
    const found = await changes(dir, before);
    const said = await turnBefore(before, hold, found.files);
    const shot = before.files.get('shot.mp4');
    assert.deepEqual(said, [
      { path: 'end.html', before: null },
      { path: 'shot.mp4', before: { kind: 'held', size: shot.size, mtimeMs: shot.mtimeMs } },
      { path: 'title.html', before: { kind: 'text' } },
    ]);
    assert.equal(readFileSync(join(hold, 'title.html'), 'utf8'), '<h1>A</h1>', 'the text as it was, where Studio reads it');
    assert.equal(readFileSync(join(hold, 'shot.mp4'), 'utf8'), 'footage', 'the link outlives the delete');
    assert.deepEqual(await turnBefore(before, null, found.files.filter((f) => f.path === 'title.html')), [{ path: 'title.html', before: { kind: 'lost' } }], 'no hold: nothing to read it from');
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
