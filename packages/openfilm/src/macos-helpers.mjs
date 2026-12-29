// @ts-check
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises';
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

/** Installed apps always use their signed runtime. In a checkout, compile a snapshot of all the
 * sources so a concurrent edit cannot publish a different program under their hash.
 * @param {Helper} name @returns {Promise<string>} */
export async function macExecutable(name) {
  const install = process.env.OPENFILM_INSTALL_DIR;
  if (install) return resolve(install, 'Contents', 'Resources', 'runtime', name);
  const helper = swiftHelpers(process.arch).find(h => h.name === name);
  if (!helper) throw new Error(`Unknown macOS helper ${name}`);
  const code = await Promise.all(helper.files.map(file => readFile(join(sourceDir, file))));
  const hash = createHash('sha256').update(JSON.stringify([helper.flags, helper.files]));
  for (const bytes of code) hash.update(String(bytes.length) + ':').update(bytes);
  const folder = join(homedir(), 'Library', 'Caches', 'openfilm', name, hash.digest('hex').slice(0, 20));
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
