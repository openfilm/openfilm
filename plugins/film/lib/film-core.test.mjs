// film-core.mjs is what a command has of the film (`library('film')`, as Cut's `add` asks for it): it loads no
// browser, so such a command starts at once. What draws (a browser, the film's host, a render) is the film's host and
// render, and the film library's server pieces that draw are film-server.mjs's.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const IMPORT = /(?:import|export)\s[^'"`;]*?from\s*['"]([^'"]+)['"]|import\s*\(\s*['"]([^'"]+)['"]\s*\)/g;

/** Every module `entry` reaches by its imports, and the packages they name. */
function closure(entry) {
  const files = new Set([entry]);
  const packages = new Set();
  for (const file of files) {
    const code = readFileSync(file, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
    for (const m of code.matchAll(IMPORT)) {
      const spec = m[1] ?? m[2];
      if (spec.startsWith('.')) files.add(resolve(dirname(file), spec));
      else if (!spec.startsWith('node:')) packages.add(spec);
    }
  }
  return { files: [...files].map((f) => relative(HERE, f)), packages: [...packages] };
}

test('film-core loads no browser: none of what draws is among what it imports, nor Playwright', () => {
  const { files, packages } = closure(resolve(HERE, 'film-core.mjs'));
  for (const drawing of ['host.mjs', 'shared.mjs', 'render.mjs', 'look.mjs', '../server/covers.mjs', '../server/pageframes.mjs']) {
    assert.ok(!files.includes(drawing), `film-core reaches ${drawing}: ${files.join(', ')}`);
  }
  /* the kernel's browser neither (openfilm/browser) */
  assert.ok(!packages.some((p) => p.startsWith('playwright') || p === 'openfilm/browser'), packages.join(', '));
});
