// What a connector asks the person for in place of a sign-in (user-config.mjs): read as its plugin says it, put in
// its server's headers, checked before it is kept.
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { readManifest } from './plugin-manifest.mjs';
import { asksOf, headersWith, placesIn, signInOf, userConfigOf, valuesFor } from './user-config.mjs';

test('what a plugin asks for: its words in each language, where to get it, secret and needed unless it says not', () => {
  assert.deepEqual(userConfigOf({
    token: { title: { en: 'Access token', 'zh-CN': '访问令牌', xx_YY: 'no' }, description: 'From your settings.', url: 'https://example.com/tokens' },
    region: { title: 'Region', sensitive: false, required: false, url: 'http://example.com' },
    'bad name': { title: 'x' }, '9lives': {}, list: [1], empty: {},
  }), {
    token: { title: { en: 'Access token', 'zh-CN': '访问令牌' }, description: { en: 'From your settings.' }, url: 'https://example.com/tokens', sensitive: true, required: true },
    region: { title: { en: 'Region' }, sensitive: false, required: false },
    empty: { title: { en: 'empty' }, sensitive: true, required: true },
  });
  assert.equal(userConfigOf(null), undefined);
  assert.equal(userConfigOf([]), undefined);
  assert.equal(userConfigOf({}), undefined);
});

test('how a connector is signed in to: not at all, for the permissions it names, by OpenFilm\'s document, or as its server says', () => {
  assert.equal(signInOf(false), false);
  assert.deepEqual(signInOf({ scopes: ['posts:read', 'posts:write', 'posts:read'] }), { scopes: ['posts:read', 'posts:write'] });
  assert.deepEqual(signInOf({ document: true }), { document: true });
  assert.deepEqual(signInOf({ document: true, scopes: ['forms:read'], other: 1 }), { scopes: ['forms:read'], document: true });
  assert.deepEqual(signInOf({ scopes: ['https://service.example/auth/files', 'two words', 7, '', 'quote"d', 'x'.repeat(200)] }), { scopes: ['https://service.example/auth/files'] });
  for (const other of [undefined, null, true, 'posts:read', [], ['posts:read'], {}, { scopes: [] }, { scopes: 'posts:read' }, { document: false }, { document: 'yes' }]) assert.equal(signInOf(other), undefined, JSON.stringify(other));
});

test('what a server asks for is what its headers put, declared or plainly by its name', () => {
  const headers = { Authorization: 'Bearer ${user_config.token}', 'X-Team': '${user_config.team}-${user_config.team}', Accept: 'none' };
  assert.deepEqual(placesIn(headers), ['token', 'team']);
  const declared = userConfigOf({ token: { title: 'Token' }, unused: { title: 'Unused' } });
  assert.deepEqual(asksOf(declared, headers), { token: { title: { en: 'Token' }, sensitive: true, required: true }, team: { title: { en: 'team' }, sensitive: true, required: true } });
  assert.equal(asksOf(declared, { Accept: 'x' }), undefined, 'headers that put nothing ask for nothing');
  assert.equal(asksOf(declared, undefined), undefined);
});

test('values are checked before they are kept: a needed one missing, one too long or on two lines, said', () => {
  const asks = /** @type {NonNullable<ReturnType<typeof userConfigOf>>} */ (userConfigOf({ token: { title: 'Token' }, team: { title: 'Team', required: false } }));
  assert.deepEqual(valuesFor(asks, { token: '  abc  ', extra: 'dropped' }), { token: 'abc' });
  assert.deepEqual(valuesFor(asks, { token: 'abc', team: 'film' }), { token: 'abc', team: 'film' });
  assert.throws(() => valuesFor(asks, {}), /Put in Token first/);
  assert.throws(() => valuesFor(asks, { token: '   ' }), /Put in Token first/);
  assert.throws(() => valuesFor(asks, { token: 5 }), /Put in Token first/);
  assert.throws(() => valuesFor(asks, { token: 'a\nb' }), /line break/);
  assert.throws(() => valuesFor(asks, { token: 'x'.repeat(5000) }), /too long/);
  assert.throws(() => valuesFor(asks, null), /Put in Token first/);
});

test('the headers sent: the values put in, a header whose value was not given left out, none of the request\'s own', () => {
  const headers = { Authorization: 'Bearer ${user_config.token}', 'X-Team': 'team ${user_config.team}', 'X-Static': 'yes',
    Host: 'evil.example', 'Content-Length': '0', 'mcp-session-id': 'x', 'bad header': 'x' };
  assert.deepEqual(headersWith(headers, { token: 'abc' }), { Authorization: 'Bearer abc', 'X-Static': 'yes' });
  assert.deepEqual(headersWith(headers, { token: 'abc', team: 'film' }), { Authorization: 'Bearer abc', 'X-Team': 'team film', 'X-Static': 'yes' });
  assert.deepEqual(headersWith(undefined, { token: 'abc' }), {});
  /* a value is put in once: what it holds is never read as another place */
  assert.deepEqual(headersWith({ A: '${user_config.token}' }, { token: '${user_config.other}' }), { A: '${user_config.other}' });
});

test('a Claude Code plugin\'s own userConfig is read as ours', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'user-config-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  mkdirSync(join(dir, '.claude-plugin'));
  writeFileSync(join(dir, '.claude-plugin', 'plugin.json'), JSON.stringify({ name: 'tracker', userConfig: { api_token: { description: 'Your API token', sensitive: true } } }));
  const read = readManifest(dir);
  assert.deepEqual(userConfigOf(read?.manifest?.openfilm.userConfig), { api_token: { title: { en: 'api_token' }, description: { en: 'Your API token' }, sensitive: true, required: true } });
});
