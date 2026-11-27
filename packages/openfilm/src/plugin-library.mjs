// @ts-check
/**
 * A library's code, for another plugin's Node code (`library` in openfilm/plugin-command and openfilm/plugin-server): a
 * plugin builds on a library it requires (its manifest's `requires`, the film and the media libraries) by asking for it
 * by its id, as an extension asks VS Code for another's API, never by a path into its folder. What it is given is what
 * the library's package exports (its package.json `exports` "." or `main`, else index.mjs), loaded from where OpenFilm
 * keeps the plugins (plugins-dir.mjs), once: the same module the library's own server code runs, so what it keeps (the
 * person's edits of the film) is one.
 */
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { pluginsDir } from './plugins-dir.mjs';

/** @type {Map<string, Promise<Record<string, any>>>} each library's module, by its folder */
const loaded = new Map();

/**
 * The library with that id, as its package exports it. Throws for an id that is no library here.
 * @param {string} id @returns {Promise<Record<string, any>>}
 */
export function library(id) {
  if (!/^[a-z][a-z0-9-]*$/.test(id)) return Promise.reject(new Error(`${JSON.stringify(id)} is no plugin's id.`));
  const folder = join(pluginsDir(), id);
  const known = loaded.get(folder);
  if (known) return known;
  /** @type {any} */
  let manifest = null;
  /** @type {any} */
  let pkg = null;
  try {
    manifest = JSON.parse(readFileSync(join(folder, 'plugin.json'), 'utf8'));
    pkg = existsSync(join(folder, 'package.json')) ? JSON.parse(readFileSync(join(folder, 'package.json'), 'utf8')) : {};
  } catch { /* none, or one that does not read: said below */ }
  if (manifest?.extensions?.['dev.openfilm']?.library !== true) {
    return Promise.reject(new Error(`There is no ${id} library here: a plugin builds on the libraries its manifest requires (film, media).`));
  }
  const entry = typeof pkg?.exports === 'string' ? pkg.exports : (pkg?.exports?.['.'] ?? pkg?.main ?? './index.mjs');
  const module = import(pathToFileURL(join(folder, entry)).href);
  loaded.set(folder, module);
  return module;
}
