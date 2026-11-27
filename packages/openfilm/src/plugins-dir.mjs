// @ts-check
/**
 * Where OpenFilm's own plugins are, each a folder (OPENFILM_PLUGINS: another folder of them, which a test makes). A
 * module of its own, so what the plugins' list (plugins.mjs) cannot be imported by reads it too: project-folder.mjs,
 * which locations.mjs, and so plugins.mjs, imports.
 */
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const pluginsDir = () => process.env.OPENFILM_PLUGINS || join(dirname(fileURLToPath(import.meta.url)), '..', 'plugins');
