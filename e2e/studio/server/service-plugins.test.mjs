/**
 * OpenFilm's own services are plugins (plugins/<id>/: its plugin.json's `service`, its code `<id>.mjs`): what Studio
 * runs, what the cloud runs with OpenFilm's keys, held to one set of rules. Each says what its code does in its
 * manifest (the repository's scripts/service-plugins.mjs writes it), so its page and Settings show it before any code
 * runs; none reads a key; each imports what services share by its public name only.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import { codePart, OFFICIAL_SERVICES, servicePlugins } from '../../../scripts/service-plugins.mjs';
import { serviceOf } from '../../../packages/openfilm/src/service-manifest.mjs';
import { appIconIn } from '../../../packages/openfilm/src/skills.mjs';
import { listProviders, servicesReady } from '../../../packages/openfilm/studio/server/providers/index.mjs';

const PLUGINS = fileURLToPath(new URL('../../../plugins/', import.meta.url));
const manifest = (/** @type {string} */ id) => JSON.parse(readFileSync(join(PLUGINS, id, 'plugin.json'), 'utf8'));
/** The plugins that bring a service. */
const services = readdirSync(PLUGINS, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name)
  .filter((id) => { try { return Boolean(manifest(id).extensions?.['dev.openfilm']?.service); } catch { return false; } }).sort();
/** A service's own modules: its `<id>.mjs` and those beside it (`<id>-*.mjs`), not its tests or its tools. */
const modulesOf = (/** @type {string} */ id) => readdirSync(join(PLUGINS, id)).filter((f) => f.endsWith('.mjs') && !f.endsWith('.test.mjs'));
/** A module's code, its comments taken out (a JSDoc `import()` or an example in a comment is no import). */
const code = (/** @type {string} */ file) => readFileSync(file, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
const IMPORT = /(?:import|export)\s[^'"`;]*?from\s*['"]([^'"]+)['"]|import\s*\(\s*['"]([^'"]+)['"]\s*\)|import\s+['"]([^'"]+)['"]/g;

/** The services that take no key at all: public collections. */
const OPEN = new Set(['wikimedia-commons', 'nasa', 'internet-archive']);

test('the services are the ones OpenFilm brings, each a plugin of its own, its code its <id>.mjs', () => {
  assert.deepEqual(services, [...OFFICIAL_SERVICES].sort());
  for (const id of services) assert.ok(modulesOf(id).includes(`${id}.mjs`), id);
});

test('each service plugin declares what its code does: what it makes and with which models, where its key goes, its pages', async () => {
  for (const p of await servicePlugins()) {
    const declared = p.has?.extensions?.['dev.openfilm']?.service;
    assert.ok(declared, `${p.id}: plugin.json has its service`);
    assert.ok('service' in serviceOf(declared), `${p.id}: ${JSON.stringify(serviceOf(declared))}`);
    assert.ok(isDeepStrictEqual(codePart(declared), codePart(p.want.extensions['dev.openfilm'].service)),
      `plugins/${p.id}/plugin.json says other than its code: node scripts/service-plugins.mjs --write`);
  }
});

test('a service may opt into web-search\'s objective by `takes`, and into nothing else', () => {
  const keenable = manifest('keenable').extensions['dev.openfilm'].service;
  assert.deepEqual(serviceOf(keenable).service.takes, { 'web-search': ['objective'] });
  assert.equal(serviceOf(manifest('brave').extensions['dev.openfilm'].service).service.takes, undefined, 'a service that says nothing takes nothing');
  for (const takes of [{ 'web-search': ['query'] }, { 'web-search': [] }, { tts: ['objective'] }, { 'web-fetch': ['objective'] }, ['objective'], 'objective']) {
    assert.match(serviceOf({ ...keenable, takes }).problem ?? '', /its service\.takes/, JSON.stringify(takes));
  }
  /* a verb it does not serve cannot be opted into */
  assert.match(serviceOf({ ...keenable, verbs: ['web-fetch'], takes: { 'web-search': ['objective'] } }).problem ?? '', /its service\.takes/);
});

test('no service reads a key: each writes {key} where its key goes and sends through its door', () => {
  const READS = [
    [/\bctx\??\.key\b/, 'ctx.key'],
    [/\bctx\s*\[\s*['"`]key['"`]\s*\]/, 'ctx["key"]'],
    [/\{[^{}]*\bkey\b[^{}]*\}\s*=\s*ctx\b/, 'a key taken out of ctx'],
    [/process\.env(?:\.|\[\s*['"`])[A-Z0-9_]*(?:KEY|TOKEN|SECRET)\b/, 'a key read from the environment'],
  ];
  for (const id of services) {
    for (const f of modulesOf(id)) {
      for (const [pattern, what] of READS) assert.doesNotMatch(code(join(PLUGINS, id, f)), /** @type {RegExp} */ (pattern), `${id}/${f} reads ${what}`);
    }
  }
});

test('a service imports only OpenFilm\'s public module for services, Node\'s own modules and its own files', () => {
  for (const id of services) {
    for (const f of modulesOf(id)) {
      for (const m of code(join(PLUGINS, id, f)).matchAll(IMPORT)) {
        const spec = m[1] ?? m[2] ?? m[3];
        const own = /^\.\/[a-z0-9-]+\.mjs$/.test(spec) && (spec === `./${id}.mjs` || spec.startsWith(`./${id}-`));
        assert.ok(spec === 'openfilm/service' || spec.startsWith('node:') || own, `${id}/${f} imports ${spec}: a service imports openfilm/service, node:* and its own files only`);
      }
    }
  }
});

test('each service says where its key goes, and holds a pasted key to its rules', async () => {
  for (const id of services) {
    const provider = (await import(pathToFileURL(join(PLUGINS, id, `${id}.mjs`)).href)).default;
    assert.equal(provider.id, id);
    /* one open to everyone takes no key, so names no host for one, and no variable it may be read from */
    if (OPEN.has(id)) assert.deepEqual([provider.key, provider.keyless, provider.env, provider.keysUrl], [{ hosts: [] }, true, '', ''], id);
    else assert.ok(Array.isArray(provider.key?.hosts) && provider.key.hosts.length, `${id}: key.hosts`);
    for (const host of provider.key.hosts) assert.match(host, /^(?:\*\.)?[a-z0-9-]+(?:\.[a-z0-9-]+)+$/, `${id}: ${host}`);
    for (const name of provider.key.urls ?? []) assert.match(name, /^OPENFILM_[A-Z0-9_]+_URL$/, `${id}: ${name}`);
    assert.equal(typeof provider.checkKey, 'function', `${id}: checkKey`);
  }
});

test('each service plugin brings its own icon: its mark, drawn in one color on a clear ground', () => {
  for (const id of services) {
    const file = appIconIn(join(PLUGINS, id));
    assert.equal(file, 'icon.svg', `${id}: icon.svg`);
    const svg = readFileSync(join(PLUGINS, id, file), 'utf8');
    assert.match(svg, /^<svg [^>]*viewBox="0 0 24 24"/, `${id}: a 24 × 24 drawing`);
    assert.match(svg, /<path d="[Mm]/, `${id}: its mark's paths`);
  }
});

test('Studio lists service plugins in Settings order, followed by the built-in services', async () => {
  await servicesReady();
  assert.deepEqual(listProviders().filter((p) => !p.added).map((p) => p.id), [...OFFICIAL_SERVICES, 'openfilm', 'local', 'comfyui']);
});
