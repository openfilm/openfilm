import assert from 'node:assert/strict';
import { test } from 'node:test';
import { steersAgents } from './agent-files.mjs';

test("AtomCode's own files in a film from somebody else are taken for an agent's, a film's are not", () => {
  for (const path of ['ATOMCODE.md', '.atomcode.md', '.atomcode.user.md', '.hooks.json', '.atomcode/settings.json', 'scenes/.AtomCode/mcp.json', 'scenes/AtomCode.md']) {
    assert.equal(steersAgents(path), true, path);
  }
  for (const path of ['film.html', 'atomcode.png', 'notes/atomcode-review.md', 'hooks.json', 'atomcode/film.html']) assert.equal(steersAgents(path), false, path);
});
