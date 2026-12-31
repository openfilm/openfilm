import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { chmod, copyFile, mkdir, mkdtemp, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { pathToFileURL } from 'node:url';
import { basename, join, resolve } from 'node:path';
import test from 'node:test';
import { metalExecutable } from 'openfilm/kernel/macos-metal';
import { macExecutable, swiftHelpers } from './macos-helpers.mjs';

test('both Mac releases build the Swift sources for the requested architecture', () => {
  for (const [arch, target] of [['arm64', 'arm64'], ['x64', 'x86_64']]) {
    const tools = swiftHelpers(arch);
    const expected = {
      'openfilm-camera': ['macos-camera.swift'],
      ...(arch === 'arm64' ? { 'openfilm-grade': ['metal-grade.swift', 'metal-grade-shader.swift'] } : {}),
      'openfilm-metal': ['metal-render.swift', 'metal-reader.swift', 'metal-colors.swift', 'metal-looks.swift'],
      'openfilm-see': ['macos-see.swift'],
    };
    assert.deepEqual(tools.map(t => t.name).sort(), Object.keys(expected));
    for (const tool of tools) {
      const args = tool.args(tool.name);
      assert.deepEqual(args.slice(0, 5), ['swiftc', '-O', '-parse-as-library', '-target', `${target}-apple-macos13.0`]);
      const files = args.slice(5, -2);
      assert.ok(files.every(file => existsSync(file)));
      assert.deepEqual(files.map(file => basename(file)), expected[tool.name]);
      assert.deepEqual(args.slice(-2), ['-o', tool.name]);
    }
  }
});

test('an installed Mac app resolves its runtime without reading Swift sources or calling a compiler', async () => {
  const before = process.env.OPENFILM_INSTALL_DIR;
  const app = resolve('OpenFilm Preview.app');
  process.env.OPENFILM_INSTALL_DIR = app;
  try {
    const runtime = join(app, 'Contents', 'Resources', 'runtime');
    assert.equal(await metalExecutable(), join(runtime, 'openfilm-metal'));
    assert.equal(await macExecutable('openfilm-camera'), join(runtime, 'openfilm-camera'));
    assert.equal(await macExecutable('openfilm-grade'), join(runtime, 'openfilm-grade'));
    assert.equal(await macExecutable('openfilm-see'), join(runtime, 'openfilm-see'));
  } finally {
    if (before == null) delete process.env.OPENFILM_INSTALL_DIR;
    else process.env.OPENFILM_INSTALL_DIR = before;
  }
});

test('checkout Metal requires the same inputs, checkout and intact native executable', async t => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'metal-checkout-')));
  t.after(() => rm(root, { recursive: true, force: true }));
  const src = join(root, 'packages', 'openfilm', 'src');
  await mkdir(src, { recursive: true });
  const module = join(src, 'macos-helpers.mjs');
  await copyFile(new URL('./macos-helpers.mjs', import.meta.url), module);
  const { swiftSnapshot, metalBuildDir, metalManifest, preparedMetal } = await import(pathToFileURL(module).href);
  const machine = { platform: 'darwin', arch: 'arm64' };
  const before = process.env.OPENFILM_INSTALL_DIR;
  delete process.env.OPENFILM_INSTALL_DIR;
  t.after(() => { if (before != null) process.env.OPENFILM_INSTALL_DIR = before; });
  assert.equal(metalBuildDir(machine), null);
  await writeFile(join(root, '.git'), 'gitdir: fixture');
  await writeFile(join(root, 'pnpm-workspace.yaml'), '');
  assert.equal(metalBuildDir({ ...machine, arch: 'x64' }), null);
  assert.equal(metalBuildDir({ ...machine, platform: 'linux' }), null);
  const name = 'openfilm-metal';
  const { files } = swiftHelpers('arm64').find(tool => tool.name === name);
  for (const file of files) await writeFile(join(src, file), file);
  const snapshot = await swiftSnapshot(name, 'arm64');
  const dir = join(metalBuildDir(machine), snapshot.digest);
  const exe = join(dir, name), manifest = join(dir, 'manifest.json');
  const lookup = (input = snapshot) => preparedMetal(input, machine);
  assert.equal(await lookup(), null);
  await mkdir(dir, { recursive: true });
  const bytes = Buffer.alloc(64);
  bytes.writeUInt32LE(0xfeedfacf, 0);
  bytes.writeUInt32LE(0x0100000c, 4);
  bytes.writeUInt32LE(2, 12);
  await writeFile(exe, bytes, { mode: 0o700 });
  assert.equal(await lookup(), null);
  const record = metalManifest(snapshot, bytes);
  await writeFile(manifest, record);
  assert.equal(await lookup(), exe);
  assert.equal(await lookup({ ...snapshot, helper: { ...snapshot.helper, flags: ['-Onone'] } }), null);
  await writeFile(join(src, files[0]), 'changed');
  assert.equal(await lookup(await swiftSnapshot(name, 'arm64')), null);
  await writeFile(manifest, JSON.stringify({ ...JSON.parse(record), checkout: root + '-other' }));
  assert.equal(await lookup(), null);
  await writeFile(manifest, record);
  const intel = Buffer.from(bytes);
  intel.writeUInt32LE(0x01000007, 4);
  assert.throws(() => metalManifest(snapshot, intel), /arm64/);
  await writeFile(exe, Buffer.concat([bytes, Buffer.of(1)]));
  assert.equal(await lookup(), null);
  if (process.platform !== 'win32') {
    await writeFile(exe, bytes);
    await chmod(exe, 0o600);
    assert.equal(await lookup(), null);
    await chmod(exe, 0o700);
    await rm(exe);
    await writeFile(join(dir, 'other'), bytes, { mode: 0o700 });
    await symlink('other', exe);
    assert.equal(await lookup(), null);
  }
});
