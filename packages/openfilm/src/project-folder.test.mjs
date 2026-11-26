import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { isProjectFolder, projectAround } from './project-folder.mjs';

test('a project is a folder Studio has (its id) or one holding a film; the one around a folder is the nearest above', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'of-project-folder-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  /* Studio's: an id, and no film yet */
  const made = join(root, 'boards');
  mkdirSync(join(made, '.film'), { recursive: true });
  writeFileSync(join(made, '.film', 'id'), 'abc123\n');
  mkdirSync(join(made, 'notes', 'deep'), { recursive: true });
  assert.equal(isProjectFolder(made), true);
  assert.equal(projectAround(join(made, 'notes', 'deep')), made);
  /* a film cloned or copied, which Studio has not shown yet */
  const cloned = join(root, 'cloned');
  mkdirSync(join(cloned, 'scenes'), { recursive: true });
  writeFileSync(join(cloned, 'film.html'), '<!doctype html>');
  assert.equal(projectAround(join(cloned, 'scenes')), cloned);
  /* a .film/ folder alone (a look at a page outside any project keeps its pictures there) is no project */
  const page = join(root, 'pages');
  mkdirSync(join(page, '.film', 'cache'), { recursive: true });
  assert.equal(isProjectFolder(page), false);
  assert.equal(projectAround(page), null);
  /* nor is a plain folder */
  assert.equal(projectAround(root), null);
});
