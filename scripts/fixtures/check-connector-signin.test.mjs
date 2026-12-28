import assert from 'node:assert/strict';
import test from 'node:test';
import { CLIENT_DOCUMENT, documentRedirects } from '../../apps/desktop/src/connectors.mjs';
import { preLogin, validateHandoff } from './check-connector-signin.mjs';

const url = 'https://fixture.invalid/mcp';
const meta = 'https://auth.invalid/.well-known/oauth-authorization-server';
const callback = 'http://127.0.0.1:32015/callback';
const post = data => ({ method: 'POST', body: JSON.stringify(data) });

test('only discovery and one anonymous initialization can leave a sign-in check', async () => {
  const state = {}, sent = [];
  const probe = preLogin({ url }, state, (req, options) => {
    sent.push([req.method, req.url]);
    assert.deepEqual(options, { redirect: 'manual', credentials: 'omit' });
    return req.method === 'POST'
      ? new Response(null, { status: 401, headers: { 'www-authenticate': 'Bearer resource_metadata="' + meta + '"' } })
      : Response.json({ registration_endpoint: 'https://auth.invalid/register', authorization_endpoint: 'https://auth.invalid/authorize' });
  });
  const init = post({ jsonrpc: '2.0', method: 'initialize', params: { clientInfo: { name: 'OpenFilm' } } });
  await assert.rejects(probe(meta));
  await probe(url, init);
  await assert.rejects(probe('https://auth.invalid/register', post({ client_name: 'OpenFilm', redirect_uris: [callback] })));
  await probe(meta);
  assert.equal(state.http, 401);
  const response = await probe('https://auth.invalid/register', post({ client_name: 'OpenFilm', redirect_uris: [callback] }));
  assert.equal(response.status, 201);
  assert.equal(state.registered, callback);
  for (const [endpoint, options] of [
    [url, init], [url, post({ method: 'tools/list' })], ['https://auth.invalid/token', post({ grant_type: 'authorization_code' })],
    [url, post({ client_name: 'OpenFilm', redirect_uris: [url] })], [meta.replace('https:', 'http:')],
    [meta, { headers: { Authorization: 'unexpected' } }], [meta, { headers: { Cookie: 'unexpected' } }], [url],
    ['https://127.0.0.1/.well-known/oauth-authorization-server'], [meta.replace('auth.', 'unrelated.')],
  ]) await assert.rejects(probe(endpoint, options));
  assert.deepEqual(sent, [['POST', url], ['GET', meta]]);
});

test('a reset permits one more initialize, while the raw probe never retries on its own', async () => {
  const state = {}, init = post({ jsonrpc: '2.0', method: 'initialize', params: { clientInfo: { name: 'OpenFilm' } } });
  let sent = 0;
  const probe = preLogin({ url }, state, async () => {
    sent++;
    throw Object.assign(new Error('reset'), { code: 'ECONNRESET' });
  });
  await assert.rejects(probe(url, init), /reset/);
  assert.equal(sent, 1);
  await assert.rejects(probe(url, init), /reset/);
  await assert.rejects(probe(url, init), /Outside public discovery/);
  assert.deepEqual([state.resets, sent], [2, 2]);
});

test('handoff requires a matching callback, state and S256, and never opens a browser', () => {
  const handoff = fields => validateHandoff('https://auth.invalid/authorize?' + new URLSearchParams({
    response_type: 'code', redirect_uri: callback, client_id: 'openfilm-signin-fixture', state: 'value',
    code_challenge_method: 'S256', code_challenge: 'challenge', ...fields,
  }), { registered: callback, authorization: 'https://auth.invalid/authorize' });
  assert.equal(handoff({}), 'simulated-registration');
  assert.equal(handoff({ client_id: CLIENT_DOCUMENT, redirect_uri: documentRedirects()[0] }), 'document');
  assert.equal(handoff({ client_id: CLIENT_DOCUMENT }), 'invalid-client');
  for (const fields of [{ state: '' }, { code_challenge_method: 'plain' }, { redirect_uri: 'https://example.invalid' }]) {
    assert.equal(handoff(fields), 'invalid-handoff');
  }
});
