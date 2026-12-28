/**
 * An app's own MCP server that its maker publishes to npm (剪映's), put on this computer by OpenFilm itself: what
 * `npx -y <name>@<version>` would run, for someone with no Node.js (openfilm/src/local-connector.mjs `integrity`). One
 * exact version, whose checksum its connector gives: fetched from npm, else from npm's mirror in China where npm cannot
 * be reached, and kept only when it is that very archive, whichever sent it. It is unpacked into a folder that stays the
 * same from version to version (an app's server may keep its state by where it runs from, as 剪映's does) and run on the
 * app's own Node (node-runtime.mjs). Its files alone: no dependencies, no scripts of its run on the way in.
 * Reads no Electron module, so `node --test` can use it.
 */
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, isAbsolute } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { download } from './ffmpeg-runtime.mjs';

/** @typedef {import('openfilm/connectors').Local['package'] & {}} NpmPackage */

const REGISTRIES = ['https://registry.npmjs.org', 'https://registry.npmmirror.com'];
/* no byte for this long: the next registry */
const STALL_MS = 30_000;
/* what is unpacked, at most */
const UNPACKED_MAX = 512 * 1024 * 1024;
/* the file in a package's folder that says which one it is: its checksum, written last */
const MARK = '.openfilm-integrity';

/** A package's folder under `dir`, the same for each version. @param {string} dir @param {NpmPackage} its */
const folderOf = (dir, its) => join(dir, ...its.name.split('/'));

/** A package's folder, when the very version asked for is there; else null. @param {string} dir @param {NpmPackage} its */
export function packageIn(dir, its) {
  const folder = folderOf(dir, its);
  try { return readFileSync(join(folder, MARK), 'utf8') === its.integrity ? folder : null; } catch { return null; }
}

/** What a package's folder says of itself. @param {string} folder */
const saidBy = (folder) => JSON.parse(readFileSync(join(folder, 'package.json'), 'utf8'));

/**
 * The program a package runs as a command, as npx picks it: its one, else the one of its own name.
 * @param {string} folder @param {NpmPackage} its
 */
export function programIn(folder, its) {
  const { bin } = saidBy(folder);
  const named = typeof bin === 'string' ? bin : bin?.[its.name.split('/').at(-1) ?? ''] ?? (Object.keys(bin ?? {}).length === 1 ? Object.values(bin)[0] : undefined);
  const file = typeof named === 'string' ? join(folder, named) : '';
  const inside = relative(folder, file);
  if (!file || !inside || inside.startsWith('..') || isAbsolute(inside) || !existsSync(file)) throw new Error(`${its.name} ${its.version} brings no program to run.`);
  return file;
}

/** What a tar says of the file after it in a header of its own (pax: `<length> <key>=<value>` lines). @param {Buffer} data */
function paxOf(data) {
  /** @type {{ path?: string, size?: number }} */
  const said = {};
  for (let at = 0; at < data.length;) {
    const space = data.indexOf(0x20, at);
    const length = space < 0 ? NaN : Number(data.toString('latin1', at, space));
    if (!(length > 0)) break;
    const [, key, value] = data.toString('utf8', space + 1, at + length - 1).match(/^([^=]*)=(.*)$/s) ?? [];
    if (key === 'path') said.path = value;
    if (key === 'size') said.size = Number(value);
    at += length;
  }
  return said;
}

/**
 * The files in a tar in memory, each its path and its bytes; its folders and links are passed over.
 * @param {Buffer} tar @returns {Generator<{ path: string, data: Buffer, executable?: true }>}
 */
export function* filesIn(tar) {
  /** @type {{ path?: string, size?: number }} */
  let said = {};
  for (let at = 0; at + 512 <= tar.length;) {
    const header = tar.subarray(at, at + 512);
    if (header.every((b) => b === 0)) return;
    const field = (/** @type {number} */ from, /** @type {number} */ length) => header.toString('utf8', from, from + length).replace(/\0.*$/s, '');
    const type = field(156, 1) || '0';
    const size = said.size ?? parseInt(field(124, 12).trim() || '0', 8);
    if (!(size >= 0) || at + 512 + size > tar.length) throw new Error('its archive does not read');
    const data = tar.subarray(at + 512, at + 512 + size);
    at += 512 + Math.ceil(size / 512) * 512;
    if (type === 'x') { said = paxOf(data); continue; }
    if (type === 'L') { said = { ...said, path: data.toString('utf8').replace(/\0.*$/s, '') }; continue; }
    if (type === 'g') continue;
    /* a long path is in two (POSIX's ustar; GNU's keeps other things there) */
    const before = header.toString('latin1', 257, 263) === 'ustar\0' ? field(345, 155) : '';
    const path = said.path ?? (before ? `${before}/${field(0, 100)}` : field(0, 100));
    said = {};
    // Preserve only executability, needed by packages that bundle a native runtime.
    if (type === '0') yield { path, data, ...(parseInt(field(100, 8), 8) & 0o100 ? { executable: /** @type {const} */ (true) } : {}) };
  }
}

/** A file's place in a package's folder: its path without the archive's one folder around all. @param {string} path */
function placeOf(path) {
  const parts = path.split('/').slice(1).filter((p) => p && p !== '.');
  if (!parts.length || parts.some((p) => p === '..' || /[\\:\0]/.test(p))) throw new Error(`its archive holds a file outside it (${path})`);
  return parts;
}

/** @typedef {{ fetch?: typeof fetch, signal?: AbortSignal, stallMs?: number, log?: (line: string) => void }} Fetching */

/** @type {Map<string, Promise<string>>} the one being put in each folder now: two at once would unpack over each other */
const puttingIn = new Map();
/**
 * The package's folder, fetched first when the version asked for is not there. Another version of it is replaced, only
 * once the new one is whole.
 * @param {string} dir @param {NpmPackage} its @param {Fetching} [o]
 */
export async function fetchPackage(dir, its, o = {}) {
  const folder = folderOf(dir, its);
  const before = puttingIn.get(folder);
  const mine = (async () => { await before?.catch(() => {}); return packageIn(dir, its) ?? putIn(dir, its, o); })();
  puttingIn.set(folder, mine);
  try { return await mine; } finally { if (puttingIn.get(folder) === mine) puttingIn.delete(folder); }
}

/** Fetched, checked and unpacked. @param {string} dir @param {NpmPackage} its @param {Fetching} o */
async function putIn(dir, its, { fetch: doFetch = fetch, signal, stallMs = STALL_MS, log = () => {} }) {
  const name = `${its.name} ${its.version}`;
  /** @type {typeof fetch} */
  const asked = (url, init) => doFetch(url, { ...init, ...(signal ? { signal: AbortSignal.any([signal, ...(init?.signal ? [init.signal] : [])]) } : {}) });
  /** @type {Buffer | null} */
  let archive = null;
  let why = '';
  for (const registry of REGISTRIES) {
    if (signal?.aborted) throw new Error('cancelled');
    try {
      const bytes = await download(`${registry}/${its.name}/-/${its.name.split('/').at(-1)}-${its.version}.tgz`, asked, stallMs);
      if (`sha512-${createHash('sha512').update(bytes).digest('base64')}` !== its.integrity) throw new Error('what came is not the version asked for');
      archive = bytes;
      break;
    } catch (e) {
      if (signal?.aborted) throw new Error('cancelled');
      why = e instanceof Error ? e.message : String(e);
      log(`${name}: not fetched from ${new URL(registry).host} (${why})`);
    }
  }
  if (!archive) throw new Error(`${name} could not be downloaded (${why}): check the network, then try again.`);
  const folder = folderOf(dir, its);
  const next = `${folder}.next`;
  const gone = /** @type {const} */ ({ recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  rmSync(next, gone);
  try {
    mkdirSync(next, { recursive: true });
    for (const { path, data, executable } of filesIn(gunzipSync(archive, { maxOutputLength: UNPACKED_MAX }))) {
      const file = join(next, ...placeOf(path));
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, data, { mode: executable ? 0o700 : 0o600 });
    }
    const lacks = Object.keys(saidBy(next).dependencies ?? {});
    if (lacks.length) throw new Error(`it needs other packages (${lacks.slice(0, 3).join(', ')}), which OpenFilm does not fetch`);
    writeFileSync(join(next, MARK), its.integrity);
    rmSync(folder, gone);
    renameSync(next, folder);
  } catch (e) {
    rmSync(next, gone);
    throw new Error(`${name} could not be put on this computer: ${e instanceof Error ? e.message : e}`);
  }
  log(`${name}: put in ${folder}`);
  return folder;
}
