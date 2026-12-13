import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
/**
 * The kernel's own files here: the door, the public module and what it re-exports, the registry and its catalog of
 * models, and the three services that are the kernel's (the OpenFilm account, and on the person's own computer Local
 * services and their ComfyUI). Every other service is a plugin's (plugins/<id>/, its plugin.json's `service`): e2e's service-plugins test holds them to the same rules.
 */
const KERNEL = ['common.mjs', 'contract.mjs', 'door.mjs', 'signers.mjs', 'service.mjs', 'web.mjs', 'index.mjs', 'catalog.mjs', 'added.mjs', 'local.mjs', 'comfyui.mjs', 'openfilm.mjs'];
const modules = readdirSync(HERE).filter((f) => f.endsWith('.mjs') && !f.endsWith('.test.mjs'));
/** A module's code, its comments taken out (a JSDoc `import()` or an example in a comment is no import). */
const code = (/** @type {string} */ f) => readFileSync(join(HERE, f), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');

test('only the kernel\'s own are here: every other service is a plugin\'s', () => {
  assert.deepEqual(modules.sort(), [...KERNEL].sort());
});

test('none of the kernel\'s three services reads a key: each has a door, or needs none', () => {
  const READS = [
    [/\bctx\??\.key\b/, 'ctx.key'],
    [/\bctx\s*\[\s*['"`]key['"`]\s*\]/, 'ctx["key"]'],
    [/\{[^{}]*\bkey\b[^{}]*\}\s*=\s*ctx\b/, 'a key taken out of ctx'],
    [/process\.env(?:\.|\[\s*['"`])[A-Z0-9_]*(?:KEY|TOKEN|SECRET)\b/, 'a key read from the environment'],
  ];
  for (const f of ['openfilm.mjs', 'local.mjs', 'comfyui.mjs']) {
    for (const [pattern, what] of READS) assert.doesNotMatch(code(f), /** @type {RegExp} */ (pattern), `${f} reads ${what}`);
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
