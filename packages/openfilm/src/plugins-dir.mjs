// @ts-check
/**
 * Where the plugins that come with OpenFilm are, each a folder (OPENFILM_PLUGINS: another folder of them, which a test
 * makes). In a checkout of the repository they are its top-level `plugins/`, beside this package;
 * a package built from it (npm, the desktop app) carries a copy in its own `plugins/`
 * (scripts/bundle-plugins.mjs), which it reads instead. A module of its own, so what the plugins' list (plugins.mjs)
 * cannot be imported by reads it too: project-folder.mjs, which locations.mjs, and so plugins.mjs, imports.
 */
import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { unpacked } from './node-program.mjs';

const PACKAGE = join(dirname(fileURLToPath(import.meta.url)), '..');
/** External programs such as Blender need the installed package's files on disk, outside Electron's app.asar. */
const BUNDLED = unpacked(join(PACKAGE, 'plugins'));
/** a checkout of the repository: the plugins beside the package */
const SOURCE = join(PACKAGE, '..', '..', 'plugins');

export const pluginsDir = () => process.env.OPENFILM_PLUGINS || (existsSync(BUNDLED) ? BUNDLED : SOURCE);
