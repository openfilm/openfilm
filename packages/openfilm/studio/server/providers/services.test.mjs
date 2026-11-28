import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
/** The kernel's own files here: the door, the public module and what it re-exports, the registry and its catalog of models, and the two services that are the kernel's (the OpenFilm account, Local services). */
const KERNEL = new Set(['common.mjs', 'contract.mjs', 'door.mjs', 'signers.mjs', 'service.mjs', 'web.mjs', 'index.mjs', 'catalog.mjs', 'added.mjs', 'local.mjs', 'openfilm.mjs']);
const modules = readdirSync(HERE).filter((f) => f.endsWith('.mjs') && !f.endsWith('.test.mjs'));
/** The services' code: every module here that is not the kernel's (OpenFilm's own services, plugins/<id>/ declares each). */
const services = modules.filter((f) => !KERNEL.has(f));
/** A module's code, its comments taken out (a JSDoc `import()` or an example in a comment is no import). */
const code = (/** @type {string} */ f) => readFileSync(join(HERE, f), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
const IMPORT = /(?:import|export)\s[^'"`;]*?from\s*['"]([^'"]+)['"]|import\s*\(\s*['"]([^'"]+)['"]\s*\)|import\s+['"]([^'"]+)['"]/g;
const importsOf = (/** @type {string} */ f) => [...code(f).matchAll(IMPORT)].map((m) => m[1] ?? m[2] ?? m[3]);

test('the services are the ones OpenFilm brings, each its own module', () => {
  assert.deepEqual(services.filter((f) => !f.includes('-')).sort(),
    ['azure', 'brave', 'cartesia', 'dashscope', 'doubao', 'elevenlabs', 'fal', 'google', 'groq', 'inworld', 'keenable', 'mimo', 'openai', 'openrouter', 'pexels', 'pixabay', 'tavily', 'volcengine'].map((id) => `${id}.mjs`));
});

test('no service reads a key: each writes {key} where its key goes and sends through its door', () => {
  const READS = [
    [/\bctx\??\.key\b/, 'ctx.key'],
    [/\bctx\s*\[\s*['"`]key['"`]\s*\]/, 'ctx["key"]'],
    [/\{[^{}]*\bkey\b[^{}]*\}\s*=\s*ctx\b/, 'a key taken out of ctx'],
    [/process\.env(?:\.|\[\s*['"`])[A-Z0-9_]*(?:KEY|TOKEN|SECRET)\b/, 'a key read from the environment'],
  ];
  /* the kernel's two services hold to it as well: neither reads a key, each has a door */
  for (const f of [...services, 'openfilm.mjs', 'local.mjs']) {
    for (const [pattern, what] of READS) assert.doesNotMatch(code(f), /** @type {RegExp} */ (pattern), `${f} reads ${what}`);
  }
});

test('a service imports only OpenFilm\'s public module for services, Node\'s own modules and its own files', () => {
  for (const f of services) {
    const family = f.replace(/\.mjs$/, '').split('-')[0];
    for (const spec of importsOf(f)) {
      const own = /^\.\/[a-z0-9-]+\.mjs$/.test(spec) && (spec === `./${family}.mjs` || spec.startsWith(`./${family}-`));
      assert.ok(spec === 'openfilm/service' || spec.startsWith('node:') || own, `${f} imports ${spec}: a service imports openfilm/service, node:* and its own files only`);
    }
  }
});

test('openfilm/service is a public module of the package, named as a plugin imports it', async () => {
  const pkg = JSON.parse(readFileSync(join(HERE, '../../../package.json'), 'utf8'));
  assert.equal(pkg.exports['./service'], './studio/server/providers/service.mjs');
  const named = await import('openfilm/service');
  const here = await import('./service.mjs');
  assert.equal(named, here);
  for (const name of ['service', 'withDoor', 'call', 'landing', 'serviceUrl', 'readPage']) assert.equal(typeof named[name], 'function', name);
  /* the door itself is not given out */
  assert.equal(named.openDoor, undefined);
  assert.equal(named.doorFor, undefined);
});

test('each service says where its key goes, and holds a pasted key to its rules', async () => {
  for (const f of services.filter((x) => !x.includes('-'))) {
    const provider = (await import(`./${f}`)).default;
    assert.ok(Array.isArray(provider.key?.hosts) && provider.key.hosts.length, `${f}: key.hosts`);
    for (const host of provider.key.hosts) assert.match(host, /^(?:\*\.)?[a-z0-9-]+(?:\.[a-z0-9-]+)+$/, `${f}: ${host}`);
    for (const name of provider.key.urls ?? []) assert.match(name, /^OPENFILM_[A-Z0-9_]+_URL$/, `${f}: ${name}`);
    assert.equal(typeof provider.checkKey, 'function', `${f}: checkKey`);
  }
});
