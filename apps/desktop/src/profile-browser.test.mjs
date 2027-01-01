import assert from 'node:assert/strict';
import { join } from 'node:path';
import { test } from 'node:test';
import { installedBrowsers, profileAddress } from './profile-browser.mjs';

test('only public pages cross into the personal browser, and a Google challenge starts fresh', () => {
  for (const url of ['http://localhost:1234', 'http://127.1', 'https://printer.local', 'https://[::1]/',
    'file:///etc/hosts', 'about:blank', 'mailto:name@example.com', 'https://user:pass@example.com',
    'https://site.test/?%63ode=123', 'https://site.test/#access_token=test', 'https://site.test/?state=secret',
    'https://site.test/#/callback?access_token=private']) {
    assert.equal(profileAddress(url), null, url);
  }
  assert.equal(profileAddress('https://accounts.google.com/signin?state=private'), 'https://myaccount.google.com/');
  assert.equal(profileAddress('https://accounts.youtube.com/ServiceLogin?continue=private'), 'https://myaccount.google.com/');
  const video = 'https://www.youtube.com/watch?v=123&t=45';
  assert.equal(profileAddress(video), video);
  assert.equal(profileAddress('https://accounts.google.com.example.org/'), 'https://accounts.google.com.example.org/');
});

test('browser choices use known installations without searching PATH or opening any profile files', () => {
  const env = { ProgramFiles: 'apps', LOCALAPPDATA: 'local', PATH: 'untrusted' };
  const found = [join('apps', 'Microsoft/Edge/Application/msedge.exe'), join('local', 'Google/Chrome/Application/chrome.exe')];
  assert.deepEqual(installedBrowsers('win32', env, (p) => found.includes(p)),
    [{ name: 'Google Chrome', path: found[1] }, { name: 'Microsoft Edge', path: found[0] }]);
  assert.deepEqual(installedBrowsers('win32', env, () => false), []);
});
