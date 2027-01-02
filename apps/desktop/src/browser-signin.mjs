// @ts-check
import { googleSignIn, plainUserAgent } from './browser-policy.mjs';

/** Keep Electron's own identity for Google Accounts. A tab can leave or enter
 * sign-in through a redirect, after Chromium has prepared its first request.
 * Do not change client hints, replay a navigation or share the tab's UA with
 * another tab in the same session.
 * @param {Electron.Session} session */
export function browserIdentity(session) {
  const native = session.getUserAgent();
  const ordinary = plainUserAgent(native);
  session.setUserAgent(ordinary);
  const identity = (/** @type {string} */ url) => googleSignIn(url) ? native : ordinary;
  session.webRequest.onBeforeSendHeaders(({ url, requestHeaders }, done) => {
    const key = 'User-Agent' in requestHeaders ? 'User-Agent' : 'user-agent';
    const current = requestHeaders[key];
    if (current !== ordinary && current !== native) return done({});
    const expected = identity(url);
    if (current === expected) return done({});
    requestHeaders[key] = expected;
    done({ requestHeaders });
  });
  return (/** @type {Electron.WebContents} */ page, /** @type {string} */ url) => {
    const expected = identity(url);
    if (page.getUserAgent() !== expected) page.setUserAgent(expected);
  };
}

/** A pending navigation counts too. An operation started on the previous
 * page may still be waiting to send input or run a script.
 * @type {WeakSet<object>} */
export const signingIn = new WeakSet();
