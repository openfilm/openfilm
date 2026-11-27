// The modules a film's page loads from its host (`__film/…`: host.mjs, vision-assets.mjs), and every module each of them
// imports: one imported and not served leaves the page without its timeline. film-doc.mjs imports media-kind.mjs, so
// the host serves it beside it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { serve } from './host.mjs';

/* a module's own imports, as written at the start of a line: `import … from './x.mjs'`, `export … from`, `import './x.mjs'` */
const RELATIVE = /(?:^|\n)[ \t]*(?:(?:import|export)\s[^'"`;]*?from\s*['"](\.{1,2}\/[^'"]+)['"]|import\s+['"](\.{1,2}\/[^'"]+)['"])/g;

test('every module a film\'s page loads from its host is served, and so is each it imports', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'of-host-modules-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  writeFileSync(join(dir, 'film.html'), '<!doctype html><title>a film</title>');
  const site = await serve(dir);
  t.after(() => site.close());
  const seen = new Set();
  /* the timeline (the film's player), and what a page clip and Studio's thumbnails import of the host themselves */
  const todo = ['timeline.mjs', 'overrides.mjs', 'captions.mjs'];
  while (todo.length) {
    const name = /** @type {string} */ (todo.pop());
    if (seen.has(name)) continue;
    seen.add(name);
    const res = await fetch(`${site.url}/__film/${name}`);
    assert.equal(res.status, 200, `__film/${name} is served`);
    const text = await res.text();
    for (const m of text.matchAll(RELATIVE)) {
      const next = new URL(m[1] ?? m[2], `http://host/__film/${name}`).pathname.slice('/__film/'.length);
      /* the vision runtime's own files come on demand, from where it was put (vision-assets.mjs, and its tests) */
      if (!next.startsWith('vision/')) todo.push(next);
    }
  }
  assert.ok(seen.has('film-doc.mjs') && seen.has('media-kind.mjs'), [...seen].sort().join(' '));
});
