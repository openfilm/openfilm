import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { actionsOf } from 'openfilm/testing/actions';
import { answerMcp } from 'openfilm/testing/mcp-server';

const manifest = JSON.parse(readFileSync(new URL('../plugin.json', import.meta.url), 'utf8'));
const apply = manifest.extensions['dev.openfilm'].actions['color-filter-apply'];

test('MCP tools/list carries the entire built-in color-filter-apply description and input schema', async (t) => {
  const home = mkdtempSync(join(tmpdir(), 'cut-mcp-'));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const reply = await answerMcp({ jsonrpc: '2.0', id: 1, method: 'tools/list' }, { home, cwd: home, run: 'openfilm', say: () => {} });
  const tool = reply.result.tools.find((entry) => entry.name === 'cut_color-filter-apply');
  assert.ok(tool);
  assert.ok(apply.description.length > 1000);
  assert.equal(tool.description.length, apply.description.length);
  assert.equal(tool.description, apply.description);
  assert.deepEqual(tool.inputSchema, apply.input);
  const get = manifest.extensions['dev.openfilm'].actions['color-get'];
  assert.ok(get.description.length > 1000);
  assert.equal(reply.result.tools.find((entry) => entry.name === 'cut_color-get')?.description, get.description);
});

test('external plugins still get 1000 characters even with the same plugin and action names', () => {
  const [external] = actionsOf({ 'color-filter-apply': apply }, 'cut', '.');
  assert.equal(external.description, apply.description.slice(0, 1000));
});

test('the Cut skill lists all eight color-filter-apply operations and their constraints', () => {
  const skill = readFileSync(new URL('../skills/cut/SKILL.md', import.meta.url), 'utf8');
  const kinds = skill.match(/^- `kind`: (.+)$/m)?.[1].split(' | ').map((word) => word.slice(1, -1));
  assert.equal(apply.input.properties.kind.enum.length, 8);
  assert.deepEqual(kinds?.sort(), [...apply.input.properties.kind.enum].sort());
  assert.match(skill, /`move`.*`direction`.*`-1`.*`1`/);
  assert.match(skill, /`replace-style`.*official `presetId`.*enabled final style/);
});
