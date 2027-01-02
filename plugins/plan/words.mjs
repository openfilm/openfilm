// @ts-check
/**
 * A `words` for the Node side: what the page reads from its i18n dictionaries, the command and the runner read
 * from here. `wordsFor('zh-CN')` answers a `words(key, vars)` that reads the plugin's merged dictionary
 * (`i18n/<lang>.json`); the language is read once and kept, so repeated calls answer the same function.
 */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
/** the languages shipped with the plugin */
const LANGS = /** @type {const} */ (['zh-CN', 'en']);
/** the words function per language, made once */
/** @type {Map<string, (key: string, vars?: Record<string, string | number>) => string>} */
const made = new Map();
/** the dictionary per language, read once */
/** @type {Map<string, Record<string, unknown>>} */
const tables = new Map();

/** A key's value in a dictionary, or undefined. @param {Record<string, unknown>} table @param {string} key */
const inTable = (table, key) =>
  key.split('.').reduce((/** @type {unknown} */ at, part) => (at && typeof at === 'object' ? /** @type {Record<string, unknown>} */ (at)[part] : undefined), table);

/** A language's dictionary, read from disk once. @param {string} name @returns {Record<string, unknown>} */
const tableOf = (name) => {
  let table = tables.get(name);
  if (!table) {
    try { table = /** @type {Record<string, unknown>} */ (JSON.parse(readFileSync(join(HERE, 'i18n', `${name}.json`), 'utf8'))); }
    catch { table = {}; }
    tables.set(name, table);
  }
  return table;
};

/**
 * The words for a language: `{name}` in a string is filled from the second argument; a key the language's
 * dictionary lacks falls back to the English one, then to the key itself. A language other than the shipped ones
 * reads as `en`.
 * @param {string} lang @returns {(key: string, vars?: Record<string, string | number>) => string}
 */
export function wordsFor(lang) {
  const name = /** @type {string} */ (LANGS.includes(/** @type {any} */ (lang)) ? lang : 'en');
  const there = made.get(name);
  if (there) return there;
  /** @type {(key: string, vars?: Record<string, string | number>) => string} */
  const words = (key, vars) => {
    let said = inTable(tableOf(name), key);
    if (typeof said !== 'string' && name !== 'en') said = inTable(tableOf('en'), key);
    let text = typeof said === 'string' ? said : key;
    if (vars) for (const [part, value] of Object.entries(vars)) text = text.replaceAll(`{${part}}`, String(value));
    return text;
  };
  made.set(name, words);
  return words;
}
