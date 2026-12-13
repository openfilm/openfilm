import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import test from 'node:test';
import { metalExecutable } from 'openfilm/kernel/macos-metal';
import { macExecutable, swiftHelpers } from './macos-helpers.mjs';

test('both Mac releases build the Swift sources for the requested architecture', () => {
  for (const [arch, target] of [['arm64', 'arm64'], ['x64', 'x86_64']]) {
    const tools = swiftHelpers(arch);
    assert.deepEqual(tools.map(t => t.name).sort(), ['openfilm-camera', 'openfilm-metal']);
    for (const tool of tools) {
      const args = tool.args(tool.name);
      assert.deepEqual(args.slice(0, 5), ['swiftc', '-O', '-parse-as-library', '-target', `${target}-apple-macos13.0`]);
      const files = args.slice(5, -2);
      assert.ok(files.every(file => existsSync(file)));
      assert.deepEqual(files.map(file => basename(file)), tool.name === 'openfilm-camera'
        ? ['macos-camera.swift'] : ['metal-render.swift', 'metal-reader.swift']);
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
  } finally {
    if (before == null) delete process.env.OPENFILM_INSTALL_DIR;
    else process.env.OPENFILM_INSTALL_DIR = before;
  }
});
