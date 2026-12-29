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

const PACKAGE = join(dirname(fileURLToPath(import.meta.url)), '..');
/**
 * a package built for people: the copy it carries. In the installed app it is named inside app.asar, as Studio is, so
 * that a plugin's code imports the very modules Studio runs (one write lock, one history, one HttpError); what another
 * program reads of it is named on disk where it is handed over (connector-list.mjs)
 */
const BUNDLED = join(PACKAGE, 'plugins');
/** a checkout of the repository: the plugins beside the package */
const SOURCE = join(PACKAGE, '..', '..', 'plugins');

export const pluginsDir = () => process.env.OPENFILM_PLUGINS || (existsSync(BUNDLED) ? BUNDLED : SOURCE);
