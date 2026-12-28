import { test } from 'node:test';
import assert from 'node:assert/strict';
import { outsideCommand } from './outside-command.mjs';

test('the desktop app\'s own command, else npm\'s, as it is typed and as a host starts it', () => {
  const own = (path, platform) => outsideCommand({ env: { OPENFILM_COMMAND: path }, platform, source: true });
  assert.deepEqual(own('/Users/me/.openfilm/bin/openfilm', 'darwin'),
    { typed: '/Users/me/.openfilm/bin/openfilm', mcp: { command: '/Users/me/.openfilm/bin/openfilm', args: ['mcp'] }, app: true });
  assert.equal(own("/Users/me/it's mine/.openfilm/bin/openfilm", 'darwin').typed, "'/Users/me/it'\\''s mine/.openfilm/bin/openfilm'");
  assert.deepEqual(outsideCommand({ env: {}, platform: 'linux', source: false }), { typed: 'npx -y openfilm@latest', mcp: { command: 'npx', args: ['-y', 'openfilm@latest', 'mcp'] }, app: false });
});

test('on Windows cmd starts it, and it is typed as PowerShell and Git Bash both take it', () => {
  const at = 'C:\\Users\\me\\My Files\\.openfilm\\bin\\openfilm.cmd';
  assert.deepEqual(outsideCommand({ env: { OPENFILM_COMMAND: at }, platform: 'win32' }),
    { typed: '"C:/Users/me/My Files/.openfilm/bin/openfilm.cmd"', mcp: { command: 'cmd', args: ['/c', at, 'mcp'] }, app: true });
  assert.deepEqual(outsideCommand({ env: {}, platform: 'win32', source: false }).mcp, { command: 'cmd', args: ['/c', 'npx', '-y', 'openfilm@latest', 'mcp'] });
});

test('from a checkout, its own file run by this Node', () => {
  const { typed, mcp, app } = outsideCommand({ env: {}, platform: 'darwin', source: true });
  assert.equal(app, false);
  assert.equal(mcp.command, process.execPath);
  assert.match(mcp.args[0], /bin[\\/]openfilm\.mjs$/);
  assert.match(typed, /openfilm\.mjs'?$/);
});
