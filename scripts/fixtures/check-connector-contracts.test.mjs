import assert from 'node:assert/strict';
import test from 'node:test';
import { contracts, loopback } from './check-connector-contracts.mjs';

test('the synthetic provider only accepts requests to its assigned loopback origin', () => {
  const origin = 'http://127.0.0.1:41495';
  assert.equal(loopback(new Request(origin + '/mcp'), origin).pathname, '/mcp');
  for (const url of ['https://example.invalid/mcp', 'http://127.0.0.1:41496/mcp', 'http://127.0.0.1.example.invalid:41495/',
    'http://127.0.0.1:41495@example.invalid/', 'http://fixture@127.0.0.1:41495/', 'file:///mcp']) {
    assert.throws(() => loopback(url, origin), /Non-fixture address/);
  }
});

test('non-HTTP and unknown IDs cannot select an arbitrary endpoint', async () => {
  await assert.rejects(contracts(['blender']), /HTTP connector IDs/);
  await assert.rejects(contracts(['https://example.invalid/mcp']), /HTTP connector IDs/);
});

test('checkout CLI through the desktop host covers all five HTTP modes without provider access', { timeout: 60_000 }, async () => {
  const ids = ['notion', 'typeform', 'github', 'coverr', 'tencent-meeting', 'shutterstock', 'figma'];
  const prior = process.env.OPENFILM_HOME;
  const result = await contracts(ids);
  assert.equal(process.env.OPENFILM_HOME, prior);
  assert.deepEqual([result.online, result.mode, result.total], [false, 'synthetic-loopback', ids.length]);
  assert.deepEqual(result.counts, { oauth: 1, 'oauth-document': 1, key: 3, public: 1, loopback: 1 });
  assert.deepEqual(result.rows.filter(r => !r.passed), []);
  assert.equal(result.passed, ids.length);
  for (const { kind, checks, seen } of result.rows) {
    const oauth = kind.startsWith('oauth');
    assert.deepEqual(checks, ['connect', 'cli', 'isolation', 'approval', 'errors', 'timeout', 'address', 'restart',
      ...(oauth ? ['refresh'] : []), ...(kind === 'loopback' ? [] : ['revocation']), 'reconnect']);
    assert.equal(seen.registrations, kind === 'oauth' ? 2 : 0);
    assert.equal(seen.grants, oauth ? 2 : 0);
    assert.equal(seen.refreshes, oauth ? 4 : 0);
    assert.deepEqual([seen.timeouts, seen.cancelled], [1, 1]);
  }
  assert.doesNotMatch(JSON.stringify(result), /https?:|Bearer |[a-f0-9]{32}|access_token|refresh_token|client_id|redirect_uri/i);
});
