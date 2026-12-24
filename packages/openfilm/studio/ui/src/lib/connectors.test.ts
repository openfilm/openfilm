import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isConnector } from './plugins.ts';

test('a connector works with a service through its server or through the company\'s own command line, whatever skill it brings', () => {
  assert.equal(isConnector({ mcpServers: { notion: { type: 'http', url: 'https://mcp.notion.com/mcp' } } }), true);
  assert.equal(isConnector({ mcpServers: { blender: { type: 'stdio', command: 'uvx' } } }), true);
  assert.equal(isConnector({ commandLine: 'box' }), true);
  /* an editor, or a skill alone, connects to nothing */
  assert.equal(isConnector({}), false);
});
