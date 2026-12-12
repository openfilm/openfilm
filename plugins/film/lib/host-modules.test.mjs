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

test('a range request for media first encountered while drawing waits for its prepared copy', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'film-deferred-media-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const source = join(dir, 'video.mp4'), copy = join(dir, 'prepared.mp4');
  writeFileSync(source, 'original');
  writeFileSync(copy, 'prepared');
  let ready = false;
  const start = Promise.withResolvers(), release = Promise.withResolvers();
  const site = await serve(dir, {
    prepare: (file) => {
      if (file !== source) return;
      start.resolve();
      return release.promise.then(() => { ready = true; });
    },
    swap: (file) => file === source && ready ? copy : null,
  });
  t.after(() => site.close());
  const response = fetch(site.url + '/video.mp4', { headers: { range: 'bytes=0-3' } });
  await start.promise;
  const original = await fetch(site.url + '/video.mp4?of-original');
  assert.equal(await original.text(), 'original');
  release.resolve();
  const part = await response;
  assert.equal(part.status, 206);
  assert.equal(await part.text(), 'prep');
});
