// @ts-check
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { constants, existsSync } from 'node:fs';
import { access, lstat, mkdir, mkdtemp, readFile, realpath, rename, rm, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const run = promisify(execFile);
const sourceDir = fileURLToPath(new URL('.', import.meta.url));
const sources = {
  'openfilm-camera': ['macos-camera.swift'],
  'openfilm-grade': ['metal-grade.swift', 'metal-grade-shader.swift'],
  'openfilm-metal': ['metal-render.swift', 'metal-reader.swift', 'metal-colors.swift', 'metal-looks.swift'],
  'openfilm-see': ['macos-see.swift'],
};
/** @typedef {keyof typeof sources} Helper */
/** @type {Map<string, Promise<string>>} */
const building = new Map();

/** The same Swift inputs, optimization and deployment target in development and in the installed app.
 * @param {string} arch */
export function swiftHelpers(arch) {
  const target = arch === 'arm64' ? 'arm64' : 'x86_64';
  const flags = ['swiftc', '-O', '-parse-as-library', '-target', target + '-apple-macos13.0'];
  const entries = Object.entries(sources).filter(([name]) => name !== 'openfilm-grade' || arch === 'arm64');
  return entries.map(([name, files]) => ({
    name, files, flags,
    /** @param {string} destination @param {string} [dir] */
    args: (destination, dir = sourceDir) => [...flags, ...files.map(file => join(dir, file)), '-o', destination],
  }));
}

/** @param {Helper} name @param {string} [arch] */
export async function swiftSnapshot(name, arch = process.arch) {
  const helper = swiftHelpers(arch).find(h => h.name === name);
  if (!helper) throw new Error(`Unknown macOS helper ${name}`);
  const code = await Promise.all(helper.files.map(file => readFile(join(sourceDir, file))));
  const hash = createHash('sha256').update(JSON.stringify([helper.flags, helper.files]));
  for (const bytes of code) hash.update(String(bytes.length) + ':').update(bytes);
  return { helper, code, digest: hash.digest('hex'), arch };
}

/** @typedef {Awaited<ReturnType<typeof swiftSnapshot>>} Snapshot */
const checkout = resolve(sourceDir, '../../..');

/** Never look up checkout binaries relative to cwd, an npm installation or an app bundle.
 * @param {{platform: string, arch: string}} [machine] */
export function metalBuildDir(machine = process) {
  if (process.env.OPENFILM_INSTALL_DIR || machine.platform !== 'darwin' || machine.arch !== 'arm64'
    || resolve(sourceDir) !== join(checkout, 'packages', 'openfilm', 'src')
    || !existsSync(join(checkout, '.git')) || !existsSync(join(checkout, 'pnpm-workspace.yaml'))) return null;
  return join(checkout, '.dev', 'apple-metal');
}

/** The manifest binds a thin arm64 Mach-O executable to this checkout and Swift invocation.
 * @param {Snapshot} snapshot @param {Buffer} bytes */
export function metalManifest({ helper, digest, arch }, bytes) {
  if (helper.name !== 'openfilm-metal' || arch !== 'arm64' || bytes.length < 32
    || bytes.readUInt32LE(0) !== 0xfeedfacf || bytes.readUInt32LE(4) !== 0x0100000c
    || bytes.readUInt32LE(12) !== 2) throw new Error('Expected an arm64 Metal executable');
  return JSON.stringify({ version: 1, checkout, arch, name: helper.name, flags: helper.flags, files: helper.files,
    source: digest, binary: createHash('sha256').update(bytes).digest('hex') });
}

/** Only the explicit build script publishes here. A stale, partial or inaccessible build is a cache miss.
 * @param {Snapshot} snapshot @param {{platform: string, arch: string}} [machine] */
export async function preparedMetal(snapshot, machine = process) {
  const dir = metalBuildDir(machine);
  if (!dir) return null;
  const folder = join(dir, snapshot.digest);
  const exe = join(folder, 'openfilm-metal'), manifest = join(folder, 'manifest.json');
  try {
    if (await realpath(folder) !== folder) return null;
    const [program, record] = await Promise.all([lstat(exe), lstat(manifest)]);
    if (!program.isFile() || !record.isFile() || record.size > 16384) return null;
    await access(exe, constants.X_OK);
    const [bytes, expected] = await Promise.all([readFile(exe), readFile(manifest, 'utf8')]);
    return metalManifest(snapshot, bytes) === expected ? exe : null;
  } catch { return null; }
}

/** Installed apps always use their signed runtime. In a checkout, compile a snapshot of all the
 * sources so a concurrent edit cannot publish a different program under their hash.
 * @param {Helper} name @returns {Promise<string>} */
export async function macExecutable(name) {
  const install = process.env.OPENFILM_INSTALL_DIR;
  if (install) return resolve(install, 'Contents', 'Resources', 'runtime', name);
  const snapshot = await swiftSnapshot(name);
  const { helper, code, digest } = snapshot;
  if (name === 'openfilm-metal') {
    const prepared = await preparedMetal(snapshot);
    if (prepared) return prepared;
  }
  const folder = join(homedir(), 'Library', 'Caches', 'openfilm', name, digest.slice(0, 20));
  const exe = join(folder, name);
  if (existsSync(exe)) return exe;
  const pending = building.get(exe);
  if (pending) return pending;
  const build = async () => {
    await mkdir(folder, { recursive: true });
    const work = await mkdtemp(join(folder, '.build-'));
    try {
      for (const [i, file] of helper.files.entries()) await writeFile(join(work, file), code[i]);
      const part = join(work, name);
      await run('/usr/bin/xcrun', helper.args(part, work), { timeout: 120_000 });
      await rename(part, exe);
      return exe;
    } finally { await rm(work, { recursive: true, force: true }); }
  };
  const job = build().finally(() => building.delete(exe));
  building.set(exe, job);
  return job;
}
