import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const script = fileURLToPath(new URL('./check-connectors.mjs', import.meta.url));
const run = (...args) => JSON.parse(execFileSync(process.execPath, [script, '--json', ...args], {
  env: { ...process.env, OPENFILM_PLUGINS: 'not-the-checkout' }, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'],
}));

test('the offline inventory covers the checkout, and a subset never silently expands', () => {
  const all = run();
  assert.ok(all.rows.length > 100);
  assert.equal(new Set(all.rows.map((r) => r.id)).size, all.rows.length);
  assert.deepEqual(all.counts, { inventory: all.rows.length });
  assert.deepEqual(all.ports, {});
  const subset = run('box', 'github', 'blender', 'shutterstock', 'figma', 'notion', 'typeform');
  assert.deepEqual(Object.fromEntries(subset.rows.map((r) => [r.id, r.kind])), {
    box: 'cli', github: 'key', blender: 'stdio', shutterstock: 'public', figma: 'loopback', notion: 'oauth', typeform: 'oauth-document',
  });
  assert.throws(() => run('--live', 'unsupported-connector-id'), /Check the connector IDs/);
});
