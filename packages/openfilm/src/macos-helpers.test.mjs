import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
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
