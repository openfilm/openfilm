import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { checkSignedNode, fetchNode, nodeEntitlements, signedWith, untarEntry } from './bundled-node.mjs';

test('a file is read out of a tar by its name, past the others and their records', { skip: process.platform === 'win32' }, () => {
  const dir = mkdtempSync(join(tmpdir(), 'of-tar-'));
  try {
    const folder = join(dir, 'node-v1-darwin-arm64');
    mkdirSync(join(folder, 'bin'), { recursive: true });
    writeFileSync(join(folder, 'bin/node'), Buffer.alloc(70_000, 7));
    writeFileSync(join(folder, 'LICENSE'), 'MIT and more\n');
    writeFileSync(join(folder, 'README.md'), 'x'.repeat(513));
    execFileSync('tar', ['-czf', join(dir, 'n.tar.gz'), '-C', dir, 'node-v1-darwin-arm64'], { env: { ...process.env, COPYFILE_DISABLE: '1' } });
    const tar = gunzipSync(readFileSync(join(dir, 'n.tar.gz')));
    assert.deepEqual(untarEntry(tar, 'node-v1-darwin-arm64/bin/node'), Buffer.alloc(70_000, 7));
    assert.equal(String(untarEntry(tar, 'node-v1-darwin-arm64/LICENSE')), 'MIT and more\n');
    assert.throws(() => untarEntry(tar, 'node-v1-darwin-arm64/bin/npm'), /has no node-v1-darwin-arm64\/bin\/npm/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('a Node download that is not the one pinned is not kept', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'of-node-'));
  try {
    let asked = 0;
    const fetch = async () => { asked += 1; return new Response('not node'); };
    await assert.rejects(fetchNode(join(dir, 'node'), { platform: 'darwin', arch: 'arm64', fetch }), /did not match its checksum/);
    assert.equal(asked, 3, 'tried again, then given up');
    await assert.rejects(fetchNode(join(dir, 'node'), { platform: 'linux', arch: 'x64', fetch }), /did not match its checksum/);
    await assert.rejects(fetchNode(join(dir, 'node'), { platform: 'freebsd', arch: 'x64', fetch }), /no Node to bring for freebsd-x64/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

const mac = process.platform === 'darwin';
const plist = (file) => JSON.parse(execFileSync('/usr/bin/plutil', ['-convert', 'json', '-o', '-', file], { encoding: 'utf8' }));
/** `program` signed ad hoc, as the release signs it (`--options runtime`) or not, with an entitlements file or none */
const sign = (program, { runtime = true, entitlements } = {}) => execFileSync('/usr/bin/codesign', ['--force', '--sign', '-',
  ...(runtime ? ['--options', 'runtime'] : []), ...(entitlements ? ['--entitlements', entitlements] : []), program], { stdio: 'ignore' });
const JIT = 'com.apple.security.cs.allow-jit';
const UNSIGNED_MEMORY = 'com.apple.security.cs.allow-unsigned-executable-memory';

test('the Mac Node is signed with the compiler on an Apple chip, and executable memory too on an Intel one (#549); the app with no more than before', { skip: !mac }, () => {
  assert.deepEqual(plist(nodeEntitlements('arm64')), { [JIT]: true });
  assert.deepEqual(plist(nodeEntitlements('x64')), { [JIT]: true, [UNSIGNED_MEMORY]: true });
  assert.equal(UNSIGNED_MEMORY in plist(new URL('../build/entitlements.mac.plist', import.meta.url).pathname), false);
  assert.throws(() => nodeEntitlements('ia32'), /no Mac Node for ia32/);
  /* release.mjs builds as it is run, so how it signs is read as written */
  const release = readFileSync(new URL('./release.mjs', import.meta.url), 'utf8');
  const signNode = release.slice(release.indexOf('function signNode(context) {'), release.indexOf('\n}\n', release.indexOf('function signNode(context) {')));
  for (const part of ["'--options', 'runtime'", "'--entitlements', nodeEntitlements(arch), program]", 'checkedNode(program);']) assert.ok(signNode.includes(part), part);
});

test('the release check reads what a program is signed with, and refuses another signature', { skip: !mac }, () => {
  const dir = mkdtempSync(join(tmpdir(), 'of-signed-'));
  try {
    const program = join(dir, 'program');
    copyFileSync('/usr/bin/true', program);
    execFileSync('/usr/bin/codesign', ['--remove-signature', program]);
    assert.throws(() => signedWith(program), /is not signed/);
    sign(program, { runtime: false, entitlements: nodeEntitlements('x64') });
    assert.deepEqual(signedWith(program), { runtime: false, entitlements: { [JIT]: true, [UNSIGNED_MEMORY]: true } });
    assert.throws(() => checkSignedNode(program, { arch: 'x64' }), /not signed with the hardened runtime/);
    /* the Intel Node of 0.5.0 and 0.5.1: signed as the Apple-chip one */
    sign(program, { entitlements: nodeEntitlements('arm64') });
    assert.deepEqual(signedWith(program), { runtime: true, entitlements: { [JIT]: true } });
    assert.throws(() => checkSignedNode(program, { arch: 'x64' }), /is signed with the entitlements \{"com.apple.security.cs.allow-jit":true\}, not .*entitlements\.node\.x64\.plist/);
    /* a program the app signed with its own entitlements (camera, microphone) */
    sign(program, { entitlements: new URL('../build/entitlements.mac.plist', import.meta.url).pathname });
    assert.throws(() => checkSignedNode(program, { arch: 'arm64' }), /is signed with the entitlements/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('a Node signed as the release signs it for this chip starts; signed with less, the check says it does not', { skip: !mac, timeout: 180_000 }, (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'of-signed-node-'));
  try {
    const node = join(dir, 'node');
    copyFileSync(process.execPath, node);
    /* a Node that is one program, as the Node.js Foundation's builds are (Homebrew's loads libraries beside it) */
    sign(node, { runtime: false });
    if (spawnSync(node, ['-e', '0']).status !== 0) { t.skip(`${process.execPath} does not run on its own when copied`); return; }
    const arch = process.arch;
    sign(node, { entitlements: nodeEntitlements(arch) });
    assert.deepEqual(checkSignedNode(node, { arch, version: process.version }), { ran: true });
    /* signed with less: on an Intel chip allow-jit alone (#549: "Check failed: 12 == (*__error())."), on an Apple
       chip nothing (V8 reserves no room for its code) */
    const less = join(dir, 'less.plist');
    if (arch === 'x64') copyFileSync(nodeEntitlements('arm64'), less);
    else writeFileSync(less, '<?xml version="1.0" encoding="UTF-8"?>\n<plist version="1.0"><dict/></plist>\n');
    sign(node, { entitlements: arch === 'x64' ? less : undefined });
    /* a Mac that does not hold the hardened runtime to it (GitHub's macOS runners, virtual machines) starts it anyway:
       there is no refusal to show, and the check above, that the release's signature starts, is what the release needs */
    if (spawnSync(node, ['-e', '0']).status === 0) { t.diagnostic('this Mac starts a Node signed with less: the hardened runtime is not enforced here'); return; }
    assert.throws(() => checkSignedNode(node, { arch, entitlements: less, version: process.version }), /does not start as signed/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
