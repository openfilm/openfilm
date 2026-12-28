// The modules a film's page loads from its host (`__film/…`: host.mjs, vision-assets.mjs), and every module each of them
// imports: one imported and not served leaves the page without its timeline. film-doc.mjs imports media-kind.mjs, so
// the host serves it beside it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs, { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { serve } from './host.mjs';

/* a module's own imports, as written at the start of a line: `import … from './x.mjs'`, `export … from`, `import './x.mjs'` */
const RELATIVE = /(?:^|\n)[ \t]*(?:(?:import|export)\s[^'"`;]*?from\s*['"](\.{1,2}\/[^'"]+)['"]|import\s+['"](\.{1,2}\/[^'"]+)['"])/g;

/* what a film's page loads of its host, by name: the timeline (the film's player), what a page clip and Studio's
   thumbnails import of the host themselves, and every module each of them imports, as it was given */
async function loadedBy(url) {
  const texts = new Map();
  const todo = ['timeline.mjs', 'overrides.mjs', 'captions.mjs'];
  while (todo.length) {
    const name = /** @type {string} */ (todo.pop());
    if (texts.has(name)) continue;
    const res = await fetch(`${url}/__film/${name}`);
    assert.equal(res.status, 200, `__film/${name} is served`);
    const text = await res.text();
    texts.set(name, text);
    for (const m of text.matchAll(RELATIVE)) {
      const next = new URL(m[1] ?? m[2], `http://host/__film/${name}`).pathname.slice('/__film/'.length);
      /* the vision runtime's own files come on demand, from where it was put (vision-assets.mjs, and its tests) */
      if (!next.startsWith('vision/')) todo.push(next);
    }
  }
  return texts;
}

test('every module a film\'s page loads from its host is served, and so is each it imports', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'of-host-modules-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  writeFileSync(join(dir, 'film.html'), '<!doctype html><title>a film</title>');
  const site = await serve(dir);
  t.after(() => site.close());
  const seen = await loadedBy(site.url);
  assert.ok(seen.has('film-doc.mjs') && seen.has('media-kind.mjs'), [...seen.keys()].sort().join(' '));
});

test('OpenFilm\'s files changed while it runs (an update put in its place): a page still gets the ones it started with, all of one version', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'of-host-versions-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  writeFileSync(join(dir, 'film.html'), '<!doctype html><title>a film</title>');
  const site = await serve(dir);
  t.after(() => site.close());
  const before = await loadedBy(site.url);
  const read = fs.readFileSync;
  t.after(() => { fs.readFileSync = read; syncBuiltinESMExports(); });
  /* every module of ours is another from here on, wherever it is read */
  fs.readFileSync = /** @type {typeof read} */ ((file, ...rest) => (String(file).endsWith('.mjs') ? 'export const LATER = 1;' : read(file, ...rest)));
  syncBuiltinESMExports();
  const after = await loadedBy(site.url);
  assert.deepEqual([...after].filter(([name, text]) => text !== before.get(name)).map(([name]) => name), []);
  assert.equal(after.size, before.size);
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
