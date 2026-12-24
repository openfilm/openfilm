import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, promises as fs, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { join, sep } from 'node:path';
import { test } from 'node:test';
import { sweepCopies } from '../../src/cache-sweep.mjs';
import { libraryFacts } from './library-facts.mjs';
import { changeMediaReferences, mediaReference } from '../../src/media-links.mjs';
import { frame, keyTimes, soundsOfVideoFiles, stripKeys } from './derived.mjs';
import { listFiles } from './files.mjs';
import { simpleKeyTimes } from './media-facts.mjs';
import { readRecord } from './media-index.mjs';
import { listLibrary } from './saved.mjs';

function project(t) {
  const root = mkdtempSync(join(tmpdir(), 'studio-scale-'));
  const keys = ['OPENFILM_HOME', 'OPENFILM_SHARED_HOME', 'OPENFILM_SAVED'];
  const before = Object.fromEntries(keys.map(key => [key, process.env[key]]));
  process.env.OPENFILM_HOME = process.env.OPENFILM_SHARED_HOME = join(root, '.studio');
  process.env.OPENFILM_SAVED = join(root, 'assets');
  mkdirSync(join(root, 'assets'));
  t.after(() => {
    t.mock.restoreAll();
    syncBuiltinESMExports();
    for (const key of keys) {
      if (before[key] === undefined) delete process.env[key]; else process.env[key] = before[key];
    }
    rmSync(root, { recursive: true, force: true, maxRetries: 5 });
  });
  return root;
}

test('project and library walks preserve numeric order and bound file reads across nested directories', async t => {
  const root = project(t);
  const folder = join(root, 'assets');
  for (const dir of [folder, join(folder, 'more'), join(folder, 'more', 'again')]) {
    mkdirSync(dir, { recursive: true });
    for (let i = 1; i <= 20; i++) writeFileSync(join(dir, 'clip' + i + '.mp4'), Buffer.alloc(i));
    writeFileSync(join(dir, '.hidden.mp4'), '');
  }
  writeFileSync(join(root, 'page.html'), 'hello');
  let pending = 0, peak = 0;
  const stat = fs.stat;
  t.mock.method(fs, 'stat', async (path, ...options) => {
    if (!String(path).endsWith('.mp4')) return stat(path, ...options);
    assert.ok(!path.includes('.hidden'));
    peak = Math.max(peak, ++pending);
    try { return await stat(path, ...options); } finally { pending--; }
  });
  syncBuiltinESMExports();
  for (const run of [() => listFiles(root), () => listLibrary({ recursive: true })]) {
    peak = 0;
    const { files } = await run();
    assert.equal(files.length, 60);
    assert.deepEqual(files.map(f => f.size), Array.from({ length: 60 }, (_, i) => 1 + i % 20));
    assert.ok(peak > 1 && peak <= 8);
    assert.equal(pending, 0);
  }
});

test('alias lookup preserves the first covering entry, observes changes, and yields to restored files', async t => {
  const root = project(t);
  const entry = name => ({ name, to: join(root, 'disk', name), directory: name === 'assets/link', added: 7 });
  const dir = entry('assets/link'), child = entry('assets/link/clip.mp4');
  const target = join(root, child.name);
  changeMediaReferences(root, () => [dir, child]);
  assert.deepEqual(mediaReference(root, target), { entry: dir, tail: ['clip.mp4'] });
  assert.equal(mediaReference(root, join(root, 'assets/link-more')), null);
  changeMediaReferences(root, () => [child, dir]);
  assert.deepEqual(mediaReference(root, target), { entry: child, tail: [] });
  if (process.platform === 'win32') assert.deepEqual(mediaReference(root, join(root, 'assets/LINK/clip.mp4')).entry, child);
  mkdirSync(join(root, dir.name));
  assert.equal((await listFiles(root)).links[child.name].missing, true);
  writeFileSync(target, 'restored');
  assert.equal((await listFiles(root)).links[child.name], undefined);
  changeMediaReferences(root, () => []);
  assert.equal(mediaReference(root, target), null);
});

test('a large project without cached facts sees the very first probe, its replacement and its removal', t => {
  const root = project(t);
  const files = Array.from({ length: 64 }, (_, i) => ({ path: 'assets/' + i + '.wav', kind: 'audio', size: 4, mtime: 1000 }));
  const facts = () => soundsOfVideoFiles(root, { files }).files[0].facts;
  assert.equal(facts(), undefined);
  const dir = join(root, '.openfilm/cache/probe');
  mkdirSync(dir, { recursive: true });
  const key = createHash('sha1').update([files[0].path, 4, 1000].join('\0')).digest('hex').slice(0, 20);
  const path = join(dir, key + '.7.json');
  writeFileSync(path, '{"duration":4}');
  assert.equal(facts().duration, 4);
  writeFileSync(path + '.new', '{"duration":5}');
  renameSync(path + '.new', path);
  assert.equal(facts().duration, 5);
  rmSync(path);
  assert.equal(facts(), undefined);
});

test('thumbnail bytes have independent owners, track disk changes and evict the least recently used file', async t => {
  const root = project(t);
  const dir = join(root, '.openfilm/cache/frames');
  mkdirSync(dir, { recursive: true });
  const rel = 'assets/clip.mp4';
  writeFileSync(join(root, rel), 'test');
  const key = createHash('sha1').update([rel, 4, Math.round(statSync(join(root, rel)).mtimeMs)].join('\0')).digest('hex').slice(0, 20);
  const path = i => join(dir, key + '-' + i + '-160.jpg');
  for (let i = 0; i <= 32; i++) writeFileSync(path(i), Buffer.alloc(256 << 10, i));
  let reads = 0;
  const read = fs.readFile;
  t.mock.method(fs, 'readFile', async (name, ...args) => {
    if (String(name).startsWith(dir + sep)) reads++;
    return read(name, ...args);
  });
  syncBuiltinESMExports();
  const get = i => frame(root, rel, i, 160);
  for (let i = 0; i < 32; i++) (await get(i)).fill(255);
  assert.equal((await get(0))[0], 0);
  assert.equal(reads, 32);
  await get(32);
  assert.equal((await get(0))[0], 0);
  assert.equal(reads, 33);
  assert.equal((await get(1))[0], 1);
  assert.equal(reads, 34);
  writeFileSync(path(0) + '.new', Buffer.alloc(256 << 10, 88));
  renameSync(path(0) + '.new', path(0));
  assert.equal((await get(0))[0], 88);
});

test('serialized project record budget evicts cold records, but keeps a revisited project', t => {
  const root = project(t);
  const body = '{"version":1,"files":{}}'.padEnd(6 << 20);
  const [first, second, third] = ['first', 'second', 'third'].map(name => {
    const file = join(root, name);
    writeFileSync(file, body);
    return file;
  });
  const a = readRecord(first), b = readRecord(second);
  assert.equal(readRecord(first), a);
  readRecord(third);
  assert.equal(readRecord(first), a);
  assert.notEqual(readRecord(second), b);
  writeFileSync(first, '{"version":1,"files":{}}');
  assert.notEqual(readRecord(first), a);
});

test('indexed strip picks match packet timestamps, with fallback for reorder, edits and fragments', async t => {
  const root = project(t);
  const make = (name, options) => {
    const path = join(root, name + '.mp4');
    execFileSync('ffmpeg', ['-v', 'error', '-nostdin', '-f', 'lavfi', '-i', 'testsrc2=s=64x36:d=4:r=30000/1001',
      '-c:v', 'libx264', '-threads', '1', '-pix_fmt', 'yuv420p', '-g', '10', ...options, path], { windowsHide: true });
    return path;
  };
  const plain = make('plain', ['-bf', '0']);
  const edited = join(root, 'edited.mp4');
  execFileSync('ffmpeg', ['-v', 'error', '-ss', '0.12', '-i', plain, '-c', 'copy', edited], { windowsHide: true });
  const inputs = [
    [plain, true], [make('all', ['-g', '1', '-movflags', 'faststart']), true],
    [make('reordered', ['-bf', '3']), false], [edited, false],
    [make('fragments', ['-bf', '0', '-movflags', 'frag_keyframe+empty_moov']), false],
  ];
  for (const [path, direct] of inputs) {
    const index = await simpleKeyTimes(path);
    assert.equal(Boolean(index), direct, path);
    const at = await keyTimes(path);
    if (index) assert.deepEqual(Array.from({ length: index.length }, (_, i) => index.time(i)), at);
    let last = -Infinity;
    const picked = [];
    at.forEach((time, i) => { if (time - last >= 0.47 && picked.length < 7) { picked.push(i); last = time; } });
    assert.deepEqual(await stripKeys(path, 0.47, 7), { picked, times: picked.map(i => Math.max(0, Math.round(at[i] * 1000))) });
  }
  const broken = readFileSync(plain);
  const sync = broken.indexOf('stss');
  assert.ok(sync > 0);
  broken.writeUInt32BE(0xffffffff, sync + 8);
  writeFileSync(plain, broken);
  assert.equal(await simpleKeyTimes(plain), null);
});

test('a failed file in a previous library cannot block the same path in the new one', async t => {
  const root = project(t);
  const listed = [{ path: 'saved/image.png', kind: 'image', size: 32, mtime: 1 }];
  assert.deepEqual((await libraryFacts(listed, 1000)).facts, {});
  const next = process.env.OPENFILM_SAVED = join(root, 'other');
  mkdirSync(next);
  const png = Buffer.alloc(32);
  png.write('PNG', 1);
  png.writeUInt32BE(320, 16);
  png.writeUInt32BE(180, 20);
  writeFileSync(join(next, 'image.png'), png);
  assert.deepEqual((await libraryFacts(listed, 1000)).facts, { 'saved/image.png': [320, 180] });
});

test('a sweep stats paired markers once and leaves unrelated files alone', async t => {
  const root = project(t);
  for (let i = 0; i < 24; i++) {
    writeFileSync(join(root, i + '.mp4'), 'copy');
    writeFileSync(join(root, i + '.mp4.used'), '');
  }
  const notes = join(root, 'notes.txt');
  writeFileSync(notes, 'notes');
  const lstat = fs.lstat;
  let pending = 0, peak = 0, markers = 0, unrelated = 0;
  t.mock.method(fs, 'lstat', async (path, ...options) => {
    if (path === notes) unrelated++;
    if (path.endsWith('.used')) markers++;
    peak = Math.max(peak, ++pending);
    try { return await lstat(path, ...options); } finally { pending--; }
  });
  syncBuiltinESMExports();
  assert.deepEqual(await sweepCopies(root, { copy: /^\d+\.mp4$/ }, { force: true }), { files: 0, bytes: 0 });
  assert.equal(unrelated, 0);
  assert.equal(markers, 24);
  assert.ok(peak > 1 && peak <= 3);
});
