import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { test } from 'node:test';
import { driverOf } from './browser-drive.mjs';
import { inPage } from './browser-keep.mjs';
import { googleSignIn, plainUserAgent } from './browser-policy.mjs';
import { browserIdentity, signingIn } from './browser-signin.mjs';

const accounts = 'https://accounts.google.com/';
const youtube = 'https://accounts.youtube.com/ServiceLogin';
const web = 'https://www.google.com/';

test('only the two HTTPS account origins use the sign-in policy', () => {
  for (const url of [accounts, youtube, 'https://ACCOUNTS.GOOGLE.COM.:443/v3/signin/identifier']) {
    assert.equal(googleSignIn(url), true, url);
  }
  for (const url of [web, 'https://www.youtube.com/', 'https://accounts.google.com.example.org/',
    'https://accounts.google.com@other.example/', web + '?continue=' + accounts, 'http://accounts.google.com/',
    'https://accounts.youtube.com:8443/', 'file://accounts.google.com/', 'about:blank', '']) {
    assert.equal(googleSignIn(url), false, url);
  }
});

test('account requests use the actual engine through redirects without affecting other tabs or client hints', () => {
  const native = 'Mozilla/5.0 OpenFilmDev/1.2.3 Chrome/156.0.8078.100 Electron/45.4.1 Safari/537.36';
  const ordinary = plainUserAgent(native);
  const make = (ua) => ({ getUserAgent: () => ua, setUserAgent: (value) => { ua = value; } });
  let before;
  const session = { ...make(native), webRequest: { onBeforeSendHeaders: (fn) => { before = fn; } } };
  const update = browserIdentity(session);
  const tab = make(session.getUserAgent());
  const other = make(session.getUserAgent());
  const send = (url, from, expected, key = 'User-Agent') => {
    const hints = { 'sec-ch-ua': '"Chromium";v="156"', Accept: 'text/html' };
    const requestHeaders = { ...hints, [key]: from };
    let result;
    before({ url, requestHeaders }, (response) => { result = response; });
    assert.deepEqual(result, expected === from ? {} : { requestHeaders: { ...hints, [key]: expected } });
  };
  send(web, ordinary, ordinary);
  send(accounts, ordinary, native);
  update(tab, accounts);
  assert.equal(tab.getUserAgent(), native);
  assert.equal(other.getUserAgent(), ordinary);
  assert.equal(session.getUserAgent(), ordinary);
  send(youtube, ordinary, native, 'user-agent');
  send(accounts, native, native);
  send(web, native, ordinary);
  send(web, 'unrelated', 'unrelated');
  update(tab, web);
  assert.equal(tab.getUserAgent(), ordinary);
});

test('a driver or Library operation from the previous document cannot run on a sign-in page', async () => {
  const page = Object.assign(new EventEmitter(), {
    isDestroyed: () => false, executeJavaScriptInIsolatedWorld: async () => 1,
  });
  const run = inPage(page);
  const driver = driverOf(page);
  signingIn.add(page);
  assert.equal(await run(() => 1), null);
  await assert.rejects(driver.screenshot(), /sign-in/);
  await assert.rejects(driver.insertText('text'), /sign-in/);
  signingIn.delete(page);
  assert.equal(await run(() => 1), 1);
});
