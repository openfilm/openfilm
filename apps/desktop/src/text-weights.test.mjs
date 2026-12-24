/**
 * How heavy the app's words are. A Mac draws Chinese at every weight between 500 and 600 heavier than at 600 itself, so
 * a label at 550 stood out over its own heading. No page of the app says such a weight: a name or a heading is 600,
 * what is pressed 500. A film's own words are its maker's, and are not looked at here.
 */
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { readdir, readFile } from 'node:fs/promises';
import { join, relative } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../../..', import.meta.url));
/* Studio's pages, the chat's, the window's own; each workbench's are in its plugin */
const PAGES = ['packages/openfilm/studio/ui/src', 'apps/desktop/chat/src', 'apps/desktop/shell', 'apps/desktop/src'];
/* what was built from them, and from an earlier state of them, is not a page */
const BUILT = /[\\/](?:dist|node_modules)(?:[\\/]|$)/;
/* in a stylesheet, in a component's style, in a class */
const BETWEEN = /(?:font-weight\s*:|fontWeight\s*[:=]|font\s*:|font-\[)[\s{'"]*(5(?!00)\d\d)\b/g;

test('no words of the app are between 500 and 600, where a Mac draws Chinese heavier than at 600', async () => {
  const plugins = (await readdir(join(ROOT, 'plugins'))).map((id) => `plugins/${id}/src`).filter((folder) => existsSync(join(ROOT, folder)));
  /** @type {string[]} */
  const found = [];
  let read = 0;
  for (const folder of [...PAGES, ...plugins]) {
    for (const entry of await readdir(join(ROOT, folder), { recursive: true, withFileTypes: true })) {
      if (!entry.isFile() || !/\.(css|tsx|html)$/.test(entry.name) || BUILT.test(entry.parentPath)) continue;
      const file = join(entry.parentPath, entry.name), text = await readFile(file, 'utf8');
      read += 1;
      for (const { 1: weight, index } of text.matchAll(BETWEEN)) found.push(`${relative(ROOT, file)}:${text.slice(0, index).split('\n').length} ${weight}`);
    }
  }
  assert.ok(read > 200, `only ${read} files of pages were found`);
  assert.deepEqual(found, []);
});
