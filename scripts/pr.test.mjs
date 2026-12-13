import assert from 'node:assert/strict';
import { test } from 'node:test';
import { prBody } from './pr.mjs';

test('the default PR form identifies Windows and WSL development', () => {
  assert.match(prBody(undefined, 'win32'), /\[x\] Developed on Windows/);
  assert.match(prBody(undefined, 'linux', 'Ubuntu'), /\[x\] Developed on Windows/);
  assert.match(prBody(undefined, 'darwin'), /\[ \] Developed on Windows/);
});

test('a custom PR body keeps its text and exactly one current platform choice', () => {
  const body = prBody('Changes\n\n- [x] Tested locally', 'win32');
  assert.match(body, /^Changes\n\n- \[x\] Tested locally\n\n- \[x\] Developed on Windows/);
  const edited = prBody(body, 'darwin');
  assert.equal(edited.match(/Developed on Windows/g).length, 1);
  assert.match(edited, /\[ \] Developed on Windows/);
});
