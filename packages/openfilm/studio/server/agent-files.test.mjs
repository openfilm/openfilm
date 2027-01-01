import assert from 'node:assert/strict';
import { test } from 'node:test';
import { steersAgents } from './agent-files.mjs';

test('imported AtomCode configuration is filtered without excluding ordinary project files', () => {
  for (const path of ['ATOMCODE.md', '.atomcode.md', '.atomcode.user.md', '.hooks.json', '.atomcode/settings.json', 'scenes/.AtomCode/mcp.json', 'scenes/AtomCode.md']) {
    assert.equal(steersAgents(path), true, path);
  }
  for (const path of ['index.html', 'atomcode.png', 'notes/atomcode-review.md', 'hooks.json', 'atomcode/page.html']) assert.equal(steersAgents(path), false, path);
});
