#!/usr/bin/env node
// Explicit local build step. Installed apps package their own signed helpers.
import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, readFile, realpath, rename, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { promisify } from 'node:util';
import { metalBuildDir, metalManifest, preparedMetal, swiftSnapshot } from '../packages/openfilm/src/macos-helpers.mjs';

const dir = metalBuildDir();
if (!dir) throw new Error('Run in a source checkout with native arm64 Node on macOS.');
const snapshot = await swiftSnapshot('openfilm-metal');
const { helper, code, digest } = snapshot;
const ready = await preparedMetal(snapshot);
if (ready) {
  console.log(ready);
} else {
  const folder = join(dir, digest);
  for (const path of [dirname(dir), dir, folder]) {
    await mkdir(path, { recursive: true, mode: 0o700 });
    if (await realpath(path) !== path) throw new Error('Refusing a linked Metal build directory');
  }
  const work = await mkdtemp(join(folder, '.build-'));
  try {
    for (const [i, file] of helper.files.entries()) await writeFile(join(work, file), code[i]);
    const part = join(work, helper.name);
    await promisify(execFile)('/usr/bin/xcrun', helper.args(part, work), { timeout: 120_000 });
    const manifest = metalManifest(snapshot, await readFile(part));
    await writeFile(join(work, 'manifest.json'), manifest);
    await rename(part, join(folder, helper.name));
    await rename(join(work, 'manifest.json'), join(folder, 'manifest.json'));
    const built = await preparedMetal(await swiftSnapshot('openfilm-metal'));
    if (!built) throw new Error('Metal build did not match current sources. Run the build again.');
    console.log(built);
  } finally { await rm(work, { recursive: true, force: true }); }
}
