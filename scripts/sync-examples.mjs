#!/usr/bin/env node
/**
 * `pnpm examples:sync`: the Community's example films and their posters, copied from OpenFilm's service into
 * packages/openfilm/examples-index, which the npm package and the desktop app take with them. Studio shows these at
 * once, before the index is read (studio/server/examples.mjs): the films themselves are fetched when one is opened.
 * This folder is replaced whole, and its SOURCE file says what it was read from.
 *
 *   pnpm examples:sync                 from https://openfilm.dev/v1/community/index
 *   pnpm examples:sync <address|file>  from another index (a development service, a file)
 *   pnpm examples:sync --check         exit 1 when the copy here is not what that index lists now
 *
 * A film shared from OpenFilm keeps its poster by its SHA-256 (hosted/<sha256>.jpg), fetched from the service and
 * checked against the index; one listed from a repository keeps it in its folder (<name>/<poster>), read at its commit.
 * Only the examples and the shelves are copied: news is for now, read when Studio starts.
 */
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const TO = join(ROOT, 'packages', 'openfilm', 'examples-index');
const INDEX = 'https://openfilm.dev/v1/community/index';
const NAME = /^[\w.-]+$/;
const MAX_POSTER = 8 * 1024 * 1024;

const args = process.argv.slice(2);
const check = args.includes('--check');
const from = args.find((a) => !a.startsWith('--')) ?? INDEX;
const fail = (/** @type {string} */ why) => { console.error(`examples:sync: ${why}`); process.exit(1); };
const sha = (/** @type {Buffer} */ b) => createHash('sha256').update(b).digest('hex');

/** @param {string} url */
async function bytes(url) {
  const res = await fetch(url, { headers: { 'user-agent': 'openfilm-examples-sync' }, redirect: 'follow', signal: AbortSignal.timeout(30_000) });
  if (!res.ok) throw new Error(`${res.status} ${url}`);
  const data = Buffer.from(await res.arrayBuffer());
  if (data.length > MAX_POSTER) throw new Error(`too large: ${url}`);
  return data;
}

const raw = /^https?:\/\//.test(from) ? JSON.parse((await bytes(from)).toString('utf8')) : JSON.parse(readFileSync(from, 'utf8'));
if (raw?.version !== 1 || !Array.isArray(raw.examples)) fail(`${from} is not the Community's index`);
const service = /^https?:\/\//.test(from) ? new URL(from).origin : 'https://openfilm.dev';

/** @type {Map<string, () => Promise<Buffer>>} what the folder holds besides examples.json, by path */
const files = new Map();
for (const e of raw.examples) {
  if (e?.via === 'openfilm') {
    const at = e.poster?.sha256;
    if (typeof at !== 'string' || !/^[a-f0-9]{64}$/.test(at) || !NAME.test(String(e.owner)) || !NAME.test(String(e.name))) continue;
    files.set(`hosted/${at}.jpg`, async () => {
      const data = await bytes(`${service}/v1/community/films/${encodeURIComponent(e.owner)}/${encodeURIComponent(e.name)}/poster`);
      if (sha(data) !== at) throw new Error(`the poster of ${e.owner}/${e.name} is not the one the index names`);
      return data;
    });
  } else {
    const repo = /^https:\/\/github\.com\/([\w.-]+)\/([\w.-]+?)(?:\.git)?\/?$/.exec(String(e?.repo));
    const poster = e?.poster;
    if (!repo || !/^[0-9a-f]{40}$/.test(String(e.commit)) || !NAME.test(String(e.name)) || typeof poster !== 'string' || /^https?:\/\//.test(poster) || !poster.split('/').every((p) => NAME.test(p) && p !== '..')) continue;
    files.set(`${e.name}/${poster}`, () => bytes(`https://raw.githubusercontent.com/${repo[1]}/${repo[2]}/${e.commit}/${e.path ? `${e.path}/` : ''}${poster}`));
  }
}
const index = `${JSON.stringify({ version: 1, skills: [], examples: raw.examples, ...(raw.featured ? { featured: raw.featured } : {}) }, null, 2)}\n`;
const source = `${from}\nCopied by \`pnpm examples:sync\`: ${raw.examples.length} examples, index ${sha(Buffer.from(index)).slice(0, 12)}. Change the examples in the Community, not here.\n`;

if (check) {
  const said = existsSync(join(TO, 'SOURCE')) ? readFileSync(join(TO, 'SOURCE'), 'utf8') : '';
  if (said !== source) fail(`the copy is not what ${from} lists now: run pnpm examples:sync`);
  console.log(`examples:sync: packages/openfilm/examples-index is what ${from} lists`);
  process.exit(0);
}

/* everything read before the folder is replaced; a poster that cannot be had is left out (Studio then asks for it) */
const read = new Map();
for (const [path, get] of files) {
  try { read.set(path, await get()); } catch (e) { console.warn(`examples:sync: ${path} left out (${e instanceof Error ? e.message : e})`); }
}
rmSync(TO, { recursive: true, force: true });
mkdirSync(TO, { recursive: true });
writeFileSync(join(TO, 'examples.json'), index);
for (const [path, data] of read) {
  mkdirSync(dirname(join(TO, path)), { recursive: true });
  writeFileSync(join(TO, path), data);
}
writeFileSync(join(TO, 'SOURCE'), source);
console.log(`examples:sync: ${raw.examples.length} examples and ${read.size} posters from ${from} → ${relative(ROOT, TO)}`);
