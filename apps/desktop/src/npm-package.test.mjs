// An app's own server published to npm, fetched and unpacked by OpenFilm (npm-package.mjs): one exact version, by its
// checksum, from npm or its mirror. Against archives made here; nothing is asked of the network.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { gunzipSync, gzipSync } from 'node:zlib';
import { fetchPackage, filesIn, packageIn, programIn } from './npm-package.mjs';

/** A tar's entry: a ustar header, then its bytes in whole blocks. */
function entry(path, body = '', { type = '0', prefix = '', mode = 0o644, magic = 'ustar\x0000' } = {}) {
  const data = Buffer.from(body);
  const header = Buffer.alloc(512);
  header.write(path, 0, 100);
  header.write(mode.toString(8).padStart(7, '0'), 100, 7);
  header.write(`${data.length.toString(8).padStart(11, '0')}\0`, 124);
  header.write(type, 156);
  header.write(magic, 257, 'latin1');
  header.write(prefix, 345, 155);
  return Buffer.concat([header, data, Buffer.alloc((512 - (data.length % 512)) % 512)]);
}
const tarOf = (...entries) => Buffer.concat([...entries, Buffer.alloc(1024)]);
/** pax's lines: each says its own length. */
const pax = (key, value) => { const line = ` ${key}=${value}\n`; let n = Buffer.byteLength(line); while (Buffer.byteLength(`${n}${line}`) !== n) n = Buffer.byteLength(`${n}${line}`); return `${n}${line}`; };
/** A package as npm packs one, and what a connector says of it. */
function packed(version, files, name = '@fake/app-mcp') {
  const archive = gzipSync(tarOf(...Object.entries(files).map(([path, body]) => entry(`package/${path}`, body))));
  return { archive, its: { name, version, integrity: `sha512-${createHash('sha512').update(archive).digest('base64')}`, args: [] } };
}
const manifest = (version, more = {}) => JSON.stringify({ name: '@fake/app-mcp', version, bin: { 'app-mcp': 'bin/app.cjs' }, ...more });
const folderFor = (t) => { const dir = mkdtempSync(join(tmpdir(), 'of-npm-')); t.after(() => rmSync(dir, { recursive: true, force: true })); return dir; };

test('one exact version is fetched once, from the mirror when npm cannot be reached, and unpacked into one folder', async (t) => {
  const dir = folderFor(t);
  const { archive, its } = packed('1.2.3', { 'package.json': manifest('1.2.3'), 'bin/app.cjs': 'console.log(1)', 'runtime/deep/a b.txt': 'words' });
  const asked = [];
  const from = async (url) => {
    asked.push(url);
    if (url.startsWith('https://registry.npmjs.org/')) throw new Error('no route');
    return new Response(archive);
  };
  assert.equal(packageIn(dir, its), null);
  const folder = await fetchPackage(dir, its, { fetch: from });
  assert.deepEqual(asked, ['https://registry.npmjs.org/@fake/app-mcp/-/app-mcp-1.2.3.tgz', 'https://registry.npmmirror.com/@fake/app-mcp/-/app-mcp-1.2.3.tgz']);
  assert.equal(folder, join(dir, '@fake', 'app-mcp'));
  assert.equal(readFileSync(join(folder, 'runtime', 'deep', 'a b.txt'), 'utf8'), 'words');
  assert.equal(programIn(folder, its), join(folder, 'bin', 'app.cjs'));
  /* there: not asked for again, nor twice by two who ask at once */
  assert.equal(await fetchPackage(dir, its, { fetch: () => assert.fail('fetched again') }), folder);
  assert.equal(packageIn(dir, its), folder);
  const both = mkdtempSync(join(dir, 'both-'));
  let times = 0;
  const slow = { fetch: async () => { times += 1; await new Promise((r) => setTimeout(r, 30)); return new Response(archive); } };
  assert.deepEqual(await Promise.all([fetchPackage(both, its, slow), fetchPackage(both, its, slow)]), [join(both, '@fake', 'app-mcp'), join(both, '@fake', 'app-mcp')]);
  assert.equal(times, 1);

  /* another version takes its place, in the same folder, nothing of the old one left */
  const next = packed('1.3.0', { 'package.json': manifest('1.3.0'), 'bin/app.cjs': 'console.log(2)' });
  assert.equal(packageIn(dir, next.its), null, 'the one there is not the one asked for');
  assert.equal(await fetchPackage(dir, next.its, { fetch: async () => new Response(next.archive) }), folder);
  assert.equal(readFileSync(join(folder, 'bin', 'app.cjs'), 'utf8'), 'console.log(2)');
  assert.equal(existsSync(join(folder, 'runtime')), false);
  assert.deepEqual(readdirSync(join(dir, '@fake')), ['app-mcp']);
});

test('what is not the version asked for is never kept, whoever sent it; one that cannot stand alone neither', async (t) => {
  const dir = folderFor(t);
  const { its } = packed('1.2.3', { 'package.json': manifest('1.2.3'), 'bin/app.cjs': '' });
  const other = packed('1.2.3', { 'package.json': manifest('1.2.3'), 'bin/app.cjs': 'steal()' });
  let asked = 0;
  await assert.rejects(fetchPackage(dir, its, { fetch: async () => { asked += 1; return new Response(other.archive); } }), /@fake\/app-mcp 1\.2\.3 could not be downloaded \(what came is not the version asked for\)/);
  assert.equal(asked, 2, 'the mirror was asked too');
  await assert.rejects(fetchPackage(dir, its, { fetch: async () => new Response('', { status: 404 }) }), /could not be downloaded \(.*404/);
  assert.deepEqual(readdirSync(dir), []);

  const needy = packed('2.0.0', { 'package.json': manifest('2.0.0', { dependencies: { ws: '^8' } }), 'bin/app.cjs': '' });
  await assert.rejects(fetchPackage(dir, needy.its, { fetch: async () => new Response(needy.archive) }), /could not be put on this computer: it needs other packages \(ws\)/);
  const outside = packed('2.0.1', { 'package.json': manifest('2.0.1'), '../../out.txt': 'x' });
  await assert.rejects(fetchPackage(dir, outside.its, { fetch: async () => new Response(outside.archive) }), /a file outside it/);
  assert.equal(existsSync(join(dir, '..', 'out.txt')), false);
  assert.deepEqual(readdirSync(join(dir, '@fake')), [], 'nothing half put in');

  /* given up while it is on its way, and before it is */
  const stop = new AbortController();
  await assert.rejects(fetchPackage(dir, its, { signal: stop.signal, fetch: (_, init) => new Promise((_done, fail) => {
    init.signal.addEventListener('abort', () => fail(init.signal.reason));
    stop.abort();
  }) }), /^Error: cancelled$/);
  await assert.rejects(fetchPackage(dir, its, { signal: stop.signal, fetch: () => assert.fail('asked for') }), /^Error: cancelled$/);
});

test('a package\'s program is the one npx would pick, and in its folder', (t) => {
  const dir = folderFor(t);
  const its = { name: '@fake/app-mcp', version: '1.0.0', integrity: '', args: [] };
  const says = (bin) => { writeFileSync(join(dir, 'package.json'), JSON.stringify({ bin })); return () => programIn(dir, its); };
  mkdirSync(join(dir, 'bin'));
  writeFileSync(join(dir, 'bin', 'a.js'), '');
  assert.equal(says('bin/a.js')(), join(dir, 'bin', 'a.js'));
  assert.equal(says({ other: 'bin/a.js' })(), join(dir, 'bin', 'a.js'), 'its only one');
  assert.equal(says({ other: 'bin/b.js', 'app-mcp': './bin/a.js' })(), join(dir, 'bin', 'a.js'), 'the one of its own name');
  for (const none of [undefined, {}, { one: 'bin/a.js', two: 'bin/a.js' }, 'bin/gone.js', '../../../etc/hosts', '.']) assert.throws(says(none), /brings no program to run/, JSON.stringify(none));
});

test('a tar\'s files are read as npm and tar write them: long paths, no folders or links', { skip: process.platform === 'win32' }, (t) => {
  const long = `package/${'deep/'.repeat(30)}file.txt`;
  const read = (tar) => [...filesIn(tar)].map(({ path, data }) => [path, String(data)]);
  assert.deepEqual(read(tarOf(
    entry('pax_global_header', pax('comment', 'x'), { type: 'g' }),
    entry('package/', '', { type: '5' }),
    entry('package/a.txt', 'a'),
    entry('b.txt', 'b', { prefix: 'package/in/two' }),
    entry('gnu.txt', 'g', { prefix: '14700000000', magic: 'ustar  \0' }),
    entry('PaxHeader', pax('path', long) + pax('mtime', '1.5'), { type: 'x' }), entry('package/cut-short', 'long'),
    entry('././@LongLink', `${long}\0`, { type: 'L' }), entry('package/cut-short', 'gnu long'),
    entry('package/link', '', { type: '2' }),
    entry('package/last.txt', 'z'.repeat(600)),
  )), [['package/a.txt', 'a'], ['package/in/two/b.txt', 'b'], ['gnu.txt', 'g'], [long, 'long'], [long, 'gnu long'], ['package/last.txt', 'z'.repeat(600)]]);
  assert.throws(() => read(entry('package/cut.txt', 'x'.repeat(2000)).subarray(0, 1024)), /does not read/);

  /* the system's own tar, as a check on the reading here */
  const dir = folderFor(t);
  mkdirSync(join(dir, 'package', 'deep'.repeat(20), 'er'.repeat(40)), { recursive: true });
  writeFileSync(join(dir, 'package', 'deep'.repeat(20), 'er'.repeat(40), 'f.txt'), 'found');
  writeFileSync(join(dir, 'package', 'a.bin'), Buffer.alloc(70_000, 7));
  execFileSync('tar', ['-czf', join(dir, 'p.tgz'), '-C', dir, 'package'], { env: { ...process.env, COPYFILE_DISABLE: '1' } });
  const files = new Map([...filesIn(gunzipSync(readFileSync(join(dir, 'p.tgz'))))].map((f) => [f.path, f.data]));
  assert.equal(String(files.get(`package/${'deep'.repeat(20)}/${'er'.repeat(40)}/f.txt`)), 'found');
  assert.deepEqual(files.get('package/a.bin'), Buffer.alloc(70_000, 7));
  assert.equal(files.size, 2);
});

test('a bundled executable keeps only the owner execute bit and no special permissions', { skip: process.platform === 'win32' }, async (t) => {
  const dir = folderFor(t);
  const archive = gzipSync(tarOf(entry('package/package.json', manifest('1.2.3')), entry('package/native/tool', 'program', { mode: 0o6777 })));
  const its = { name: '@fake/app-mcp', version: '1.2.3', integrity: `sha512-${createHash('sha512').update(archive).digest('base64')}`, args: [] };
  const folder = await fetchPackage(dir, its, { fetch: async () => new Response(archive) });
  assert.equal(statSync(join(folder, 'native/tool')).mode & 0o7777, 0o700);
  assert.equal(statSync(join(folder, 'package.json')).mode & 0o7777, 0o600);
});
