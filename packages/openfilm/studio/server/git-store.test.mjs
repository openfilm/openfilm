import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, truncateSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { GitStore } from './git-store.mjs';

/* the real git says whether what is written here is right, and makes what is read here: without it there is nothing to compare with */
const hasGit = (() => { try { execFileSync('git', ['--version'], { stdio: 'ignore' }); return true; } catch { return false; } })();
const made = [];
after(() => { for (const dir of made) rmSync(dir, { recursive: true, force: true }); });
const folder = () => { const dir = mkdtempSync(join(tmpdir(), 'of-git-store-')); made.push(dir); return dir; };

const git = (dir, args, { input, env = {} } = {}) => execFileSync('git', args, {
  cwd: dir, input, maxBuffer: 1 << 28, stdio: ['pipe', 'pipe', 'pipe'],
  env: { ...process.env, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null', GIT_AUTHOR_NAME: 'a', GIT_AUTHOR_EMAIL: 'a@a', GIT_COMMITTER_NAME: 'c', GIT_COMMITTER_EMAIL: 'c@c', ...env },
});
const text = (dir, args, o) => git(dir, args, o).toString().trim();

/** A repository made by git (in one go, its fast-import): names of every kind, a file that changes a little each time, a merge, tags. */
function gitMade(format = 'sha1') {
  const work = folder();
  git(work, ['init', '-q', '--initial-branch=main', `--object-format=${format}`]);
  git(work, ['config', 'gc.auto', '0']);
  /** @type {Buffer[]} */
  const out = [];
  const say = (line) => out.push(Buffer.from(`${line}\n`));
  const data = (bytes) => { const b = Buffer.from(bytes); say(`data ${b.length}`); out.push(b, Buffer.from('\n')); };
  const file = (path, bytes, mode = '100644') => { say(`M ${mode} inline ${JSON.stringify(path)}`); data(bytes); };
  const commit = (ref, message, at, more = []) => { say(`commit ${ref}`); say(`mark :${++marks}`); say(`committer c <c@c> ${at} +0800`); data(message); for (const line of more) say(line); return marks; };
  let marks = 0;
  const lines = Array.from({ length: 3000 }, (_, i) => `line ${i} ${randomBytes(6).toString('hex')}`);
  const at = (i) => 1_700_000_000 + i * 60;
  for (let i = 0; i < 24; i++) {
    commit('refs/heads/main', `version ${i}\n\nOpenfilm-Version: named\n`, at(i));
    lines[(i * 131) % lines.length] = `changed ${i} ${randomBytes(9).toString('hex')}`;
    if (i % 5 === 0) lines.splice(i * 7, 0, `a line more ${i}`);
    file('story.html', lines.join('\n'));
    if (i === 3) file('a/b/c/深/名字 with space.txt', 'names\n');
    if (i === 4) { file('a.b', 'before a/ in git\'s order'); file('a-b', 'before too'); file('empty', ''); }
    if (i === 6) file('run.sh', '#!/bin/sh\n', '100755');
    if (i % 3 === 0) file(`bin/${i}.dat`, randomBytes(2000 + i * 999));
  }
  const side = commit('refs/heads/side', 'on the side', at(30), ['from :11']);
  file('side.txt', 'on the side');
  commit('refs/heads/main', 'both', at(40), ['from :24', `merge :${side}`]);
  file('side.txt', 'on the side');
  say('tag noted'); say('from :22'); say(`tagger c <c@c> ${at(41)} +0800`); data('a tag with a note');
  say('reset refs/tags/plain'); say('from :21');
  git(work, ['-c', 'fastimport.unpackLimit=100000', 'fast-import', '--quiet'], { input: Buffer.concat(out) });
  return work;
}

/** Everything the store reads of `work`, against what git says of it. */
async function sameAsGit(work, format = 'sha1') {
  const dir = join(work, '.git');
  const store = new GitStore(dir, { algo: format });
  const all = text(work, ['rev-list', '--objects', '--all', '--no-object-names']).split('\n');
  const said = text(work, ['cat-file', '--batch-check'], { input: `${all.join('\n')}\n` }).split('\n').map((l) => l.split(' '));
  assert.ok(said.length > 100, `${said.length} objects`);
  let read = 0;
  await store.readMany(all, (oid, object) => {
    const [, type, size] = said.find(([id]) => id === oid);
    assert.equal(object.type, type);
    assert.equal(object.data.length, Number(size));
    read += 1;
  });
  assert.equal(read, all.length);
  for (const [oid, type, size] of said.slice(0, 20)) assert.deepEqual(await store.info(oid), { type, size: Number(size) });
  /* the commits, their graph, and what each holds */
  const log = text(work, ['log', '--all', '--format=%H%x1f%P%x1f%T%x1f%ct%x1f%s']).split('\n').map((l) => l.split('\x1f'));
  const tips = (await store.refs('refs/heads/')).map((r) => r.oid);
  const reached = await store.reach(tips);
  assert.equal(reached.size, log.length);
  for (const [i, [oid, parents, tree, at, subject]] of log.entries()) {
    const c = reached.get(oid);
    assert.deepEqual([c.parents.join(' '), c.tree, c.at / 1000, c.subject], [parents, tree, Number(at), subject]);
    if (i % 5) continue;
    const files = await store.files(tree);
    const listed = git(work, ['ls-tree', '-r', '-z', '--full-tree', oid]).toString().split('\0').filter(Boolean)
      .map((l) => { const [head, path] = [l.slice(0, l.indexOf('\t')), l.slice(l.indexOf('\t') + 1)]; const [mode, , blob] = head.split(' '); return [path, { mode, oid: blob }]; });
    assert.deepEqual([...files], listed);
  }
  /* the refs, and what the tags point at */
  const refs = text(work, ['for-each-ref', '--format=%(refname) %(objectname)']).split('\n').map((l) => l.split(' '));
  assert.deepEqual((await store.refs('refs/')).map((r) => [r.name, r.oid]), refs);
  for (const tag of ['noted', 'plain']) assert.equal(await store.peel(await store.ref(`refs/tags/${tag}`)), text(work, ['rev-parse', `${tag}^{commit}`]));
  assert.deepEqual(await store.head(), { ref: 'refs/heads/main', commit: text(work, ['rev-parse', 'HEAD']), broken: false });
  /* an id said short */
  const head = text(work, ['rev-parse', 'HEAD~4']);
  assert.equal(await store.named(head.slice(0, 12)), head);
  assert.equal(await store.named(head), head);
  assert.equal(await store.named('0'.repeat(12)), null);
  assert.equal(await store.named(said.find(([, type]) => type === 'blob')[0]), null, 'a blob is no version');
  await store.close();
}

test('what git keeps is read as git reads it: loose, packed with deltas, by either index, sha1 and sha256', { skip: !hasGit }, async () => {
  const work = gitMade();
  await sameAsGit(work);
  git(work, ['gc', '-q']);
  assert.ok(existsSync(join(work, '.git', 'packed-refs')));
  await sameAsGit(work);
  git(work, ['repack', '-adfq', '--depth=60', '--window=60']);
  assert.ok(text(work, ['count-objects', '-v']).includes('count: 0'), 'nothing loose');
  await sameAsGit(work);
  git(work, ['-c', 'pack.indexVersion=1', 'repack', '-adfq']);
  await sameAsGit(work);
  git(work, ['-c', 'repack.useDeltaBaseOffset=false', 'repack', '-adfq']);
  await sameAsGit(work);
  const other = gitMade('sha256');
  await sameAsGit(other, 'sha256');
  git(other, ['gc', '-q']);
  await sameAsGit(other, 'sha256');
});

/** A repository of ours, as history.mjs makes one. */
function ours(format = 'sha1') {
  const dir = folder();
  mkdirSync(join(dir, 'objects'), { recursive: true });
  mkdirSync(join(dir, 'refs', 'heads'), { recursive: true });
  writeFileSync(join(dir, 'HEAD'), 'ref: refs/heads/main\n');
  writeFileSync(join(dir, 'config'), `[core]\n\trepositoryformatversion = ${format === 'sha256' ? 1 : 0}\n\tbare = true\n${format === 'sha256' ? '[extensions]\n\tobjectformat = sha256\n' : ''}`);
  return dir;
}

test('a pack reads the same wherever its entries lie, many at once; of one cut short, what is there still reads', async () => {
  const dir = ours();
  const contents = Array.from({ length: 160 }, (_, i) => (i % 40 === 7 ? Buffer.alloc(3 << 20, i) : randomBytes([0, 1, 60, 900, 21_000, 65_500, 65_536, 65_537, 131_072, 210_000][i % 10] + (i >> 4))));
  const oids = await new GitStore(dir).writeMany(contents.map((data) => ({ type: 'blob', data })));
  const pack = join(dir, 'objects', 'pack', readdirSync(join(dir, 'objects', 'pack')).find((n) => n.endsWith('.pack')));
  const read = async () => {
    const store = new GitStore(dir);
    const got = await Promise.all(oids.map((oid) => store.read(oid)));
    await store.close();
    return got.map((o) => o && o.data);
  };
  assert.ok((await read()).every((data, i) => data?.equals(contents[i])));
  /* one alone, small on the disk and large when opened */
  const [zeros] = await new GitStore(dir).writeMany([{ type: 'blob', data: Buffer.alloc(5 << 20) }]);
  assert.equal((await new GitStore(dir).read(zeros)).data.length, 5 << 20);
  chmodSync(pack, 0o644);
  const { size } = statSync(pack);
  truncateSync(pack, size >> 1);
  const left = await read();
  assert.ok(left.every((data, i) => data === null || data.equals(contents[i])));
  const there = left.filter(Boolean).length;
  assert.ok(there > 40 && there < 120, `${there} of 160`);
});

for (const format of ['sha1', 'sha256']) {
  test(`what is written here is git's: it finds nothing wrong, and reads the same (${format})`, { skip: !hasGit }, async () => {
    const dir = ours(format);
    const store = new GitStore(dir, { algo: format });
    const contents = [Buffer.alloc(0), Buffer.from('a'), Buffer.from('中文\n'), randomBytes(15), randomBytes(16), randomBytes(17), randomBytes(2047), randomBytes(2048), randomBytes(300_000), Buffer.alloc(500_000, 65)];
    const blobs = await store.writeMany(contents.map((data) => ({ type: 'blob', data })));
    contents.forEach((data, i) => assert.deepEqual(git(dir, ['cat-file', 'blob', blobs[i]]), data));
    /* git's order of names: a folder after a file it starts with */
    const files = [['a', blobs[0]], ['a.b', blobs[1]], ['a-b', blobs[2]], ['ab/c', blobs[3]], ['ab.c', blobs[4]], ['ab-c', blobs[5]], ['ab0', blobs[6]], ['é/文/x y', blobs[7]], ['z/z/z/z', blobs[8]], ['name\nwith a line', blobs[9]]]
      .map(([path, oid], i) => [path, { mode: i === 1 ? '100755' : '100644', oid }]);
    const tree = await store.writeTree(files);
    const first = await store.writeCommit({ tree, message: 'The first\n\nOpenfilm-Version: named\n' });
    await store.setRef('refs/heads/main', first, { was: null, message: 'named: The first' });
    const second = await store.writeCommit({ tree: await store.writeTree(files.slice(0, 4)), parents: [first], message: '第二版\n', at: Date.now() + 5000 });
    await store.setRef('refs/heads/main', second, { was: first, message: 'named: 第二版' });
    git(dir, ['fsck', '--full', '--strict']);
    assert.equal(text(dir, ['log', '--format=%s|%an|%ae']), '第二版|OpenFilm Studio|studio@openfilm.local\nThe first|OpenFilm Studio|studio@openfilm.local');
    const listed = git(dir, ['ls-tree', '-r', '-z', '--name-only', first]).toString().split('\0').filter(Boolean);
    assert.deepEqual(listed.sort(), files.map(([p]) => p).sort());
    assert.equal(text(dir, ['reflog', '--format=%gs', 'main']), 'named: 第二版\nnamed: The first');
    assert.equal(text(dir, ['rev-parse', 'HEAD@{1}']), first);
    /* the same tree git makes of the same files */
    const index = join(dir, 'scratch-index');
    /* git for Windows leaves out a name Windows cannot have (a line in it), unless told that nothing is written there */
    git(dir, ['-c', 'core.protectNTFS=false', 'update-index', '-z', '--index-info'], { input: files.map(([p, f]) => `${f.mode} ${f.oid}\t${p}\0`).join(''), env: { GIT_INDEX_FILE: index } });
    assert.equal(text(dir, ['write-tree'], { env: { GIT_INDEX_FILE: index } }), tree);

    /* many at once: one pack, which git reads, checks and takes into its own */
    const many = Array.from({ length: 400 }, (_, i) => ({ type: 'blob', data: i % 7 ? Buffer.from(`file ${i}\n`.repeat(i)) : randomBytes(i * 40) }));
    const ids = await store.writeMany(many);
    const packs = readdirSync(join(dir, 'objects', 'pack'));
    assert.equal(packs.filter((n) => n.endsWith('.pack')).length, 1);
    git(dir, ['verify-pack', join(dir, 'objects', 'pack', packs.find((n) => n.endsWith('.idx')))]);
    const all = await store.writeTree(ids.map((oid, i) => [`many/${i}`, { mode: '100644', oid }]));
    const third = await store.writeCommit({ tree: all, parents: [second], message: 'many' });
    await store.setRef('refs/heads/main', third, { was: second });
    git(dir, ['fsck', '--full', '--strict']);
    git(dir, ['gc', '-q', '--prune=now']);
    const again = new GitStore(dir, { algo: format });
    let n = 0;
    await again.readMany(ids, (oid, o) => { assert.deepEqual(o.data, many[ids.indexOf(oid)].data); n += 1; });
    assert.equal(n, new Set(ids).size);
    /* and one that had the old files open finds the new ones */
    assert.deepEqual((await store.read(ids[9])).data, many[9].data);
    assert.equal((await store.reach([third])).size, 3);
    assert.ok(await store.isAncestor(first, third) && !(await store.isAncestor(third, first)));
    /* kept again, nothing is written */
    const before = readdirSync(join(dir, 'objects', 'pack')).length;
    await store.writeMany(many);
    assert.equal(readdirSync(join(dir, 'objects', 'pack')).length, before);
    await store.close(); await again.close();
  });
}

test('a damaged object is as good as missing, and keeping the same content again mends it', async () => {
  const dir = ours();
  const store = new GitStore(dir);
  const data = randomBytes(5000);
  const oid = await store.write('blob', data);
  const path = store.loosePath(oid);
  for (const bad of [Buffer.alloc(0), readFileSync(path).subarray(0, 900), Buffer.alloc(4000), randomBytes(5000)]) {
    chmodSync(path, 0o644);
    writeFileSync(path, bad);
    assert.equal(await store.read(oid), null);
    assert.equal(await store.write('blob', data), oid);
    assert.deepEqual((await store.read(oid)).data, data);
  }
  assert.equal(await store.commit(oid), null, 'a blob is no version');
  assert.equal(await store.read('0'.repeat(40)), null);
  assert.equal(await store.read('../../etc/passwd'), null);
  /* a line of versions with one that does not read ends there */
  const tree = await store.writeTree([['a', { mode: '100644', oid }]]);
  const one = await store.writeCommit({ tree, message: 'one' });
  const two = await store.writeCommit({ tree, message: 'two', parents: [one] });
  const three = await store.writeCommit({ tree, message: 'three', parents: [two] });
  chmodSync(store.loosePath(two), 0o644);
  writeFileSync(store.loosePath(two), '');
  assert.deepEqual([...(await new GitStore(dir).reach([three])).keys()], [three]);
  assert.deepEqual(readdirSync(dirname(path)).filter((n) => n.startsWith('tmp_')), [], 'nothing half written is left');
  /* a damaged pack: what is sound of it is read, what is not is missing, and kept again beside it */
  const many = Array.from({ length: 40 }, () => ({ type: 'blob', data: randomBytes(3000) }));
  const ids = await store.writeMany(many);
  const pack = join(dir, 'objects', 'pack', readdirSync(join(dir, 'objects', 'pack')).find((n) => n.endsWith('.pack')));
  const bytes = readFileSync(pack);
  bytes.fill(0, 50_000, 60_000);
  await store.close();
  chmodSync(pack, 0o644);
  writeFileSync(pack, bytes);
  const fresh = new GitStore(dir);
  const read = await Promise.all(ids.map((id) => fresh.read(id)));
  const lost = read.filter((o) => !o).length;
  assert.ok(lost >= 3 && lost <= 6, `${lost} of 40 lost`);
  await fresh.writeMany(many);
  assert.ok((await Promise.all(ids.map((id) => fresh.read(id)))).every(Boolean));
  await fresh.close();
});

test('refs: one that moved meanwhile is refused, packed ones are taken away, a lock left behind is passed', { skip: !hasGit }, async () => {
  const dir = ours();
  const store = new GitStore(dir);
  const tree = await store.writeTree([]);
  const commits = [];
  for (let i = 0; i < 6; i++) commits.push(await store.writeCommit({ tree, message: `v${i}`, parents: commits.slice(-1) }));
  await store.setRef('refs/heads/main', commits[0], { was: null });
  await assert.rejects(store.setRef('refs/heads/main', commits[1], { was: null }), { code: 'changed' });
  await assert.rejects(store.setRef('refs/heads/main', commits[1], { was: commits[2] }), { code: 'changed' });
  await store.setRef('refs/heads/main', commits[5], { was: commits[0] });
  for (let i = 0; i < 5; i++) await store.setRef(`refs/openfilm/turns/local-${i}`, commits[i]);
  git(dir, ['tag', '-a', 'noted', '-m', 'x', commits[1]]);
  git(dir, ['pack-refs', '--all']);
  assert.equal(existsSync(join(dir, 'refs', 'openfilm', 'turns', 'local-1')), false);
  assert.equal(await store.ref('refs/openfilm/turns/local-1'), commits[1]);
  await store.setRef('refs/openfilm/turns/local-1', commits[4], { was: commits[1] });
  assert.equal((await store.refs('refs/openfilm/turns/')).find((r) => r.name.endsWith('-1')).oid, commits[4], 'a loose one stands over a packed one');
  await store.deleteRefs(['refs/openfilm/turns/local-1', 'refs/openfilm/turns/local-3', 'refs/tags/noted', 'refs/openfilm/turns/none']);
  assert.deepEqual(text(dir, ['for-each-ref', '--format=%(refname)']).split('\n'), ['refs/heads/main', 'refs/openfilm/turns/local-0', 'refs/openfilm/turns/local-2', 'refs/openfilm/turns/local-4']);
  assert.equal(await store.ref('refs/openfilm/turns/local-1'), null);
  git(dir, ['fsck', '--full', '--strict']);
  /* checked out on its own, and back */
  await store.setHead({ commit: commits[2] }, 'checkout');
  assert.equal(text(dir, ['rev-parse', 'HEAD']), commits[2]);
  assert.deepEqual(await store.head(), { ref: null, commit: commits[2], broken: false });
  await store.setHead({ ref: 'refs/heads/main' });
  assert.equal(text(dir, ['symbolic-ref', 'HEAD']), 'refs/heads/main');
  for (const bad of ['', 'ref: \n', 'nonsense', 'ref: ../../x']) {
    writeFileSync(join(dir, 'HEAD'), bad);
    assert.equal((await store.head()).broken, true);
  }
  await store.setHead({ ref: 'refs/heads/main' });
  /* names that lead out, or that git does not allow */
  for (const name of ['refs/../../x', 'refs/heads/a b', 'refs/heads/x.lock', 'heads/main', 'refs/heads/.x', 'refs/heads//x']) await assert.rejects(store.setRef(name, commits[0]), { code: 'name' });
  /* a lock a stopped program left */
  const lock = join(dir, 'refs', 'heads', 'main.lock');
  writeFileSync(lock, '');
  const old = new Date(Date.now() - 60_000);
  utimesSync(lock, old, old);
  await store.setRef('refs/heads/main', commits[3]);
  assert.equal(await store.ref('refs/heads/main'), commits[3]);
  assert.equal(existsSync(lock), false);
});

test('git at work beside us, packing objects and refs: nothing that is there is taken for missing', { skip: !hasGit }, async () => {
  const dir = ours();
  const store = new GitStore(dir, { durable: false });
  const oids = [];
  for (let i = 0; i < 12; i++) {
    const blob = await store.write('blob', `page ${i}\n`.repeat(40));
    const commit = await store.writeCommit({ tree: await store.writeTree([[`p${i}.html`, { mode: '100644', oid: blob }]]), message: `v${i}`, parents: oids.slice(-1) });
    oids.push(blob, commit);
  }
  const names = Array.from({ length: 60 }, (_, i) => `refs/openfilm/turns/t${i}`);
  await store.setRef('refs/heads/main', oids.at(-1));
  let going = true, runs = 0;
  const other = (async () => {
    while (going) {
      for (const name of names) { mkdirSync(join(dir, 'refs', 'openfilm', 'turns'), { recursive: true }); writeFileSync(join(dir, name), `${oids[1]}\n`); }
      for (const args of [['pack-refs', '--all', '--prune'], runs % 2 ? ['repack', '-a', '-d', '-f', '-q'] : ['gc', '-q', '--prune=now']]) {
        const child = spawn('git', [`--git-dir=${dir}`, ...args], { stdio: 'ignore' });
        await new Promise((done) => child.on('exit', done));
      }
      runs += 1;
    }
  })();
  for (const until = Date.now() + 4_000; Date.now() < until || runs < 2;) {
    const reader = new GitStore(dir);
    const got = new Set();
    await reader.readMany(oids, (oid) => got.add(oid));
    assert.equal(got.size, oids.length);
    if (runs) assert.equal((await reader.refs('refs/')).length, names.length + 1);
    await reader.close();
  }
  going = false;
  await other;
});

test('a pack left damaged is written anew when its objects are kept again', async () => {
  const objects = Array.from({ length: 45 }, (_, i) => ({ type: /** @type {const} */ ('blob'), data: Buffer.from(`file ${i} `.repeat(50)) }));
  for (const damage of [(/** @type {string} */ path) => truncateSync(path, 0), (/** @type {string} */ path) => writeFileSync(path, Buffer.alloc(statSync(path).size))]) {
    const dir = ours();
    const first = new GitStore(dir);
    const ids = await first.writeMany(objects);
    await first.close();
    const pack = join(dir, 'objects', 'pack', readdirSync(join(dir, 'objects', 'pack')).find((n) => n.endsWith('.pack')));
    chmodSync(pack, 0o644);
    damage(pack);
    const again = new GitStore(dir);
    assert.equal(await again.read(ids[0]), null);
    await again.writeMany(objects);
    for (const store of [again, new GitStore(dir)]) { assert.ok((await Promise.all(ids.map((id) => store.read(id)))).every(Boolean)); await store.close(); }
  }
});

test('what cannot be read just now is not taken for missing: it fails, and is there the next time', { skip: (process.platform === 'win32' || process.getuid?.() === 0) && 'by the rights of a file' }, async () => {
  const dir = ours();
  const store = new GitStore(dir);
  const commit = await store.writeCommit({ tree: await store.writeTree([]), message: 'v' });
  await store.setRef('refs/heads/main', commit);
  for (const [path, look] of /** @type {[string, (s: GitStore) => Promise<unknown>][]} */ ([
    [store.loosePath(commit), (s) => s.read(commit)], [join(dir, 'objects', 'pack'), (s) => s.read('0'.repeat(40))],
    [join(dir, 'refs', 'heads'), (s) => s.refs('refs/')], [join(dir, 'logs'), (s) => s.reflog('refs/heads/main')],
  ])) {
    if (!existsSync(path)) continue;
    const { mode } = statSync(path);
    chmodSync(path, 0);
    try { await assert.rejects(look(new GitStore(dir)), { code: 'EACCES' }, path); } finally { chmodSync(path, mode); }
    await look(new GitStore(dir));
  }
});

test('two programs moving one ref at once lose none of their moves', async () => {
  const dir = ours();
  const store = new GitStore(dir);
  const empty = await store.writeTree([]);
  await store.setRef('refs/heads/main', await store.writeCommit({ tree: empty, message: 'start' }));
  const work = `
    import { GitStore } from ${JSON.stringify(new URL('./git-store.mjs', import.meta.url).href)};
    const store = new GitStore(${JSON.stringify(dir)});
    for (let i = 0; i < 12;) {
      const was = await store.ref('refs/heads/main');
      const made = await store.writeCommit({ tree: ${JSON.stringify(empty)}, parents: [was], message: process.argv[1] + ' ' + i });
      try { await store.setRef('refs/heads/main', made, { was }); i++; } catch (e) { if (e.code !== 'changed') throw e; }
    }`;
  const runs = ['a', 'b', 'c'].map((name) => new Promise((done, fail) => {
    const child = spawn(process.execPath, ['--input-type=module', '-e', work, name], { stdio: ['ignore', 'ignore', 'inherit'] });
    child.on('error', fail);
    child.on('exit', (code) => (code ? fail(new Error(`${name} stopped with ${code}`)) : done()));
  }));
  await Promise.all(runs);
  const all = await store.reach([await store.ref('refs/heads/main')]);
  assert.equal(all.size, 1 + 3 * 12);
});

test('objects are read-only files, as git leaves them', { skip: process.platform === 'win32' }, async () => {
  const store = new GitStore(ours());
  const oid = await store.write('blob', 'x');
  assert.equal(statSync(store.loosePath(oid)).mode & 0o777, 0o444);
  assert.ok(fileURLToPath(import.meta.url));
});
