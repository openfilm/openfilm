/**
 * Where "OpenFilm Pages" (openfilm-pages.m), the export's unseen windows, comes from. The installed app has it beside its
 * own program (scripts/release.mjs). A checkout makes one here the first time: a clone of the Electron it runs on, with
 * the program and the windows' own script (src/pages.cjs) in it.
 */
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { copyFile, mkdir, mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const run = promisify(execFile);
const require = createRequire(import.meta.url);
const here = dirname(fileURLToPath(import.meta.url));
const source = join(here, 'openfilm-pages.m');
/** What Electron runs in it: package.json `main`, and what that one reads. */
const scripts = ['pages.cjs', 'pages-mark.cjs'].map((name) => join(here, '..', 'src', name));

export const PAGES = 'OpenFilm Pages';

/** How it is compiled, for a checkout and for the installed app alike. @param {string} destination */
export const pagesCompiler = (destination) => ['clang', '-fobjc-arc', '-O2', '-Wall', '-Werror', '-arch', 'arm64', '-mmacosx-version-min=13.0',
  '-o', destination, source, '-framework', 'ApplicationServices', '-framework', 'Foundation', '-framework', 'IOSurface'];

/** The program made from this checkout, or null where there is none to make: another system, an Intel Mac, Electron not
 * installed. */
export async function pagesOfCheckout() {
  if (process.platform !== 'darwin' || process.arch !== 'arm64') return null;
  /* asked for its path where it is not installed, Electron downloads itself */
  if (!existsSync(join(dirname(require.resolve('electron/package.json')), 'path.txt'))) return null;
  const electron = resolve(/** @type {string} */ (/** @type {unknown} */ (require('electron'))), '../../..');
  const hash = createHash('sha256').update(JSON.stringify([require('electron/package.json').version, pagesCompiler('')]));
  for (const file of [source, ...scripts]) hash.update(await readFile(file));
  const cache = join(homedir(), 'Library', 'Caches', 'openfilm', 'openfilm-pages');
  const folder = join(cache, hash.digest('hex').slice(0, 20));
  const program = join(folder, 'Electron.app', 'Contents', 'MacOS', PAGES);
  if (existsSync(program)) return program;
  await mkdir(cache, { recursive: true });
  const work = await mkdtemp(join(cache, '.build-'));
  try {
    const app = join(work, 'Electron.app');
    /* a clone: no more room on the disk than what is added to it */
    await run('/bin/cp', ['-cR', electron, app]);
    await run('/usr/bin/xcrun', pagesCompiler(join(app, 'Contents', 'MacOS', PAGES)), { timeout: 120_000 });
    const own = join(app, 'Contents', 'Resources', 'app');
    await mkdir(own);
    await writeFile(join(own, 'package.json'), JSON.stringify({ name: 'openfilm-pages', main: 'pages.cjs' }));
    for (const file of scripts) await copyFile(file, join(own, file.slice(file.lastIndexOf('/') + 1)));
    /* another process may have made the same meanwhile */
    await rename(work, folder).catch((error) => { if (!existsSync(program)) throw error; });
    return program;
  } finally { await rm(work, { recursive: true, force: true }); }
}
