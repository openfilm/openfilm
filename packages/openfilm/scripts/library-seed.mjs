#!/usr/bin/env node
// @ts-check
/**
 * The seed a new OpenFilm comes with (library-seed/ in the package): the Community's v2 catalog as published, the
 * shards of its starter packs, and those packs' files, each at the place the library keeps it
 * (studio/server/community-library.mjs), so a library works before it is ever online and the Community's updates are
 * read over it. Made from what the Community published, never by hand: the same ids, versions and files.
 *
 *   node scripts/library-seed.mjs [--from <address>] [--prune]
 *
 *   --from   the Community's library (`…/library/community`, holding v1/ and v2/); openfilm.dev's unless said
 *
 * What came with the package before comes with it in the seed: the files of a starter thing that library/moved.json
 * says was in library/ (its pages, posters, previews, the base sounds). What always came over the network the first
 * time it was used still does (the emoji, the sounds and music of audio.json, the templates' music); their words are
 * in the seed all the same.
 *   --prune  then the things of library/ the Community has (library/moved.json) taken out of it, their folders and
 *            catalog entries (the covers' looks of covers/covers.json too, its names of their groups kept): what stays
 *            is the line of words new text is, an animation's "none", and what is not in the Community yet. Run once the Community lists them,
 *            before the release that ships the seed.
 */
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const LIBRARY = join(HERE, '..', 'library');
const SEED = join(HERE, '..', 'library-seed');
const sha = (/** @type {Buffer} */ b) => createHash('sha256').update(b).digest('hex');

/** @param {string} url @param {number} [limit] */
async function get(url, limit = 64 << 20) {
  const res = await fetch(url, { signal: AbortSignal.timeout(60_000) });
  if (!res.ok) throw new Error(`${url}: ${res.status}`);
  const data = Buffer.from(await res.arrayBuffer());
  if (data.length > limit) throw new Error(`${url}: larger than ${limit} bytes`);
  return data;
}

/** The parts of library/ that always came over the network, never with the package (studio/server/library.mjs PUBLISHED). */
const PUBLISHED = ['audio/', 'voices/', 'stickers/emoji/', 'models/', 'examples/'];

/**
 * Whether a thing of the Community's (by its id) came with the package before, as library/moved.json says.
 * @param {string} [root] @returns {(cid: string) => boolean}
 */
export function cameWithPackage(root = LIBRARY) {
  const moved = JSON.parse(readFileSync(join(root, 'moved.json'), 'utf8'));
  const before = new Map(Object.entries(moved.items ?? {}).map(([old, cid]) => [String(cid), old]));
  return (cid) => { const old = before.get(cid); return Boolean(old) && !PUBLISHED.some((part) => /** @type {string} */ (old).startsWith(part)); };
}

/**
 * The seed from the Community at `from`: its catalog, its starter packs' shards, and the files of what `bring` says
 * comes with the package.
 * @param {string} from @param {(cid: string) => boolean} bring @param {string} [seed]
 */
export async function makeSeed(from, bring, seed = SEED) {
  const catalogBytes = await get(`${from}/v2/catalog.json`, 4 << 20);
  const catalog = JSON.parse(catalogBytes.toString('utf8'));
  const starter = new Set(catalog.starter ?? []);
  rmSync(seed, { recursive: true, force: true });
  const v2 = join(seed, 'community', 'v2');
  mkdirSync(join(v2, 'shards'), { recursive: true });
  writeFileSync(join(v2, 'catalog.json'), catalogBytes);
  let files = 0, bytes = 0;
  for (const pack of catalog.packs) {
    if (!starter.has(pack.id)) continue;
    // eslint-disable-next-line no-await-in-loop
    const body = await get(`${from}/v2/shards/${pack.shard.sha256}.json`, 16 << 20);
    if (sha(body) !== pack.shard.sha256) throw new Error(`the shard of ${pack.id} is not what the catalog says`);
    writeFileSync(join(v2, 'shards', `${pack.shard.sha256}.json`), body);
    const wanted = [];
    if (pack.cover) wanted.push({ at: `community/v1/packs/${pack.id.split('/')[1]}-v${pack.version}-${pack.revision}/cover.jpg`, ...pack.cover });
    for (const item of JSON.parse(body.toString('utf8')).items) {
      if (!bring(item.id)) continue;
      for (const [key, file] of Object.entries(item.files)) wanted.push({ at: `community/v1/${item.id}-v${item.version}-${item.revision}/${key}`, ...file });
    }
    for (let i = 0; i < wanted.length; i += 8) {
      // eslint-disable-next-line no-await-in-loop
      await Promise.all(wanted.slice(i, i + 8).map(async (f) => {
        const data = await get(`${from}/v1/blobs/${f.sha256}`, f.bytes);
        if (data.length !== f.bytes || sha(data) !== f.sha256) throw new Error(`${f.at} is not what the catalog says`);
        const to = join(seed, ...f.at.split('/'));
        mkdirSync(dirname(to), { recursive: true });
        writeFileSync(to, data);
        files += 1;
        bytes += data.length;
      }));
    }
  }
  return { packs: starter.size, files, bytes };
}

/**
 * The things of library/ the Community has taken out of it: each one moved.json names whose Community id `has`, its
 * folder and its entries in every catalog (index.json, catalogs/, stickers.json, audio.json, covers/covers.json); the
 * keyword index is made again after.
 * @param {(cid: string) => boolean} has @param {string} [root]
 */
export function prune(has, root = LIBRARY) {
  const moved = JSON.parse(readFileSync(join(root, 'moved.json'), 'utf8'));
  const gone = new Set(Object.entries(moved.items ?? {}).filter(([, cid]) => has(String(cid))).map(([id]) => id));
  const lists = ['index.json', 'audio.json', 'stickers.json',
    ...(existsSync(join(root, 'catalogs')) ? readdirSync(join(root, 'catalogs')).filter((f) => f.endsWith('.json')).sort().map((f) => `catalogs/${f}`) : [])];
  let entries = 0;
  for (const name of lists) {
    const at = join(root, name);
    if (!existsSync(at)) continue;
    const json = JSON.parse(readFileSync(at, 'utf8'));
    const items = json.items.filter((/** @type {{ id: string }} */ it) => !gone.has(it.id));
    entries += json.items.length - items.length;
    /* a group left with nothing is no group */
    const used = new Set(items.map((/** @type {{ cat: string, group: string }} */ it) => `${it.cat}/${it.group}`));
    const groups = Object.fromEntries(Object.entries(json.groups ?? {}).map(([cat, list]) => [cat, /** @type {{ id: string }[]} */ (list).filter((g) => used.has(`${cat}/${g.id}`))]).filter(([, list]) => list.length));
    writeFileSync(at, `${JSON.stringify({ ...json, groups, items }, null, name === 'index.json' ? 2 : undefined)}\n`);
  }
  /* the covers' looks: `covers/<id>` each (the file stays: its groups and the kinds of film the looks are listed by) */
  const covers = join(root, 'covers', 'covers.json');
  if (existsSync(covers)) {
    const json = JSON.parse(readFileSync(covers, 'utf8'));
    const items = json.items.filter((/** @type {{ id: string }} */ look) => !gone.has(`covers/${look.id}`));
    entries += json.items.length - items.length;
    writeFileSync(covers, `${JSON.stringify({ ...json, items }, null, 1)}\n`);
  }
  let folders = 0;
  for (const id of gone) {
    const at = join(root, ...id.split('/'));
    if (!existsSync(at)) continue;
    rmSync(at, { recursive: true, force: true });
    /* a sound's waveform beside it */
    if (/\.(m4a|mp3)$/.test(id)) rmSync(join(root, ...id.replace(/([^/]+)\.[^./]+$/, 'waves/$1.png').split('/')), { force: true });
    folders += 1;
  }
  /* a filter's sample picture went with it; a folder left empty goes too */
  for (const id of gone) if (id.startsWith('filters/')) rmSync(join(root, 'filters', 'samples', `${id.slice('filters/'.length)}.jpg`), { force: true });
  const empty = (/** @type {string} */ dir) => {
    for (const e of readdirSync(dir, { withFileTypes: true })) if (e.isDirectory()) empty(join(dir, e.name));
    if (dir !== root && !readdirSync(dir).length) rmSync(dir, { recursive: true });
  };
  empty(root);
  return { things: gone.size, entries, folders };
}

async function main() {
  const args = process.argv.slice(2);
  const opt = (/** @type {string} */ n) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : undefined; };
  const from = (opt('--from') ?? 'https://openfilm.dev/library/community').replace(/\/+$/, '');
  const made = await makeSeed(from, cameWithPackage());
  console.log(`library-seed/: ${made.packs} starter packs, ${made.files} files, ${(made.bytes / 1e6).toFixed(1)} MB`);
  if (args.includes('--prune')) {
    const catalog = JSON.parse(readFileSync(join(SEED, 'community', 'v2', 'catalog.json'), 'utf8'));
    /* what the Community lists: every thing of every shard published (read again, the seed holds only the starter's) */
    const cids = new Set();
    for (const pack of catalog.packs) {
      // eslint-disable-next-line no-await-in-loop
      for (const item of JSON.parse((await get(`${from}/v2/shards/${pack.shard.sha256}.json`, 16 << 20)).toString('utf8')).items) cids.add(item.id);
    }
    const pruned = prune((cid) => cids.has(cid));
    /* the keyword index of what is left (scripts/library-search-index.mjs) */
    const { libraryIndex } = await import('../studio/server/library.mjs');
    const { searchFile } = await import('../src/library-search.mjs');
    writeFileSync(join(LIBRARY, 'search.json'), searchFile(/** @type {any} */ (libraryIndex())));
    console.log(`library/: ${pruned.things} things now the Community's taken out (${pruned.entries} catalog entries, ${pruned.folders} folders); search.json made again`);
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
