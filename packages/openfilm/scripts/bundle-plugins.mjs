#!/usr/bin/env node
// @ts-check
/**
 * `node scripts/bundle-plugins.mjs [--clean]`: the plugins that come with OpenFilm (the repository's top-level
 * `plugins/`, every folder there) copied into this package's own `plugins/`, as a package built from it carries them:
 * npm's (prepack) and the desktop app's (its release); `--clean` takes the copy away again (postpack), so a checkout
 * reads the repository's own (src/plugins-dir.mjs). Tests, their fixtures, dev scripts, tsconfigs and node_modules are
 * left out; the workbenches' sources go along (small, and what a person reading the package looks for).
 */
import { cpSync, existsSync, rmSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const PACKAGE = join(dirname(fileURLToPath(import.meta.url)), '..');
const SOURCE = join(PACKAGE, '..', '..', 'plugins');
const BUNDLED = join(PACKAGE, 'plugins');

rmSync(BUNDLED, { recursive: true, force: true });
if (!process.argv.includes('--clean')) {
  if (!existsSync(SOURCE)) throw new Error(`no plugins to bundle at ${SOURCE}`);
  cpSync(SOURCE, BUNDLED, {
    recursive: true,
    filter: (from) => {
      const name = basename(from);
      /* a plugin's dev tools (its scripts/, its tsconfig) stay in the repository as its tests do */
      return name !== 'node_modules' && name !== 'test' && name !== 'scripts' && name !== '.DS_Store' && !/\.test\.[cm]?[jt]sx?$/.test(name) && !/^tsconfig[^/]*\.json$/.test(name);
    },
  });
}
