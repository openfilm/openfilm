// @ts-check
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ABSENT_MS, sseReader, startCommunityLive } from './community-live.mjs';

test('a stream of Server-Sent Events is read as it comes, in any pieces', () => {
  /** @type {Array<{ event: string, data: any }>} */
  const heard = [];
  const read = sseReader((h) => heard.push(h));
  read('retry: 10000\n\nevent: hel');
  read('lo\ndata: {"v":1,"index":"\\"a\\""}\r\n\r\n: ping\n\n');
  read('event: social\ndata: {"ids":["example:a/b"],"rev":7}\n\n');
  read('data: not json\n\nevent: index\ndata: {"tag":"\\"b\\""}\n');
  assert.deepEqual(heard, [
    { event: 'retry', data: 10000 },
    { event: 'hello', data: { v: 1, index: '"a"' } },
    { event: 'social', data: { ids: ['example:a/b'], rev: 7 } },
  ], 'an event is told only once a blank line ends it; what is not JSON is not ours');
  read('\n');
  assert.deepEqual(heard.at(-1), { event: 'index', data: { tag: '"b"' } });
});

/** A service that answers each connection as `answers` says, in turn; what each was asked with is kept. */
function service(/** @type {Array<(signal: AbortSignal) => Response>} */ answers) {
  /** @type {Array<{ url: string, authorization: string | null }>} */
  const asked = [];
  /** @type {Array<() => void>} */
  const waiting = [];
  const get = /** @type {typeof fetch} */ (async (url, init = {}) => {
    asked.push({ url: String(url), authorization: new Headers(init.headers ?? {}).get('authorization') });
    for (const w of waiting.splice(0)) w();
    const answer = answers.shift();
    if (!answer) return new Promise((_, reject) => init.signal?.addEventListener('abort', () => reject(new Error('aborted')), { once: true }));
    return answer(/** @type {AbortSignal} */ (init.signal));
  });
  /** Resolves once the service has been asked `n` times in all. */
  const askedTimes = (/** @type {number} */ n) => new Promise((done) => {
    const check = () => { if (asked.length >= n) done(undefined); else waiting.push(check); };
    check();
  });
  return { get, asked, askedTimes };
}

/** A stream that says `text`, then stays open until its connection is aborted. */
function streaming(/** @type {string} */ text) {
  return (/** @type {AbortSignal} */ signal) => new Response(new ReadableStream({
    start(c) {
      c.enqueue(new TextEncoder().encode(text));
      signal.addEventListener('abort', () => { try { c.error(signal.reason); } catch { /* closed */ } }, { once: true });
    },
  }), { status: 200, headers: { 'content-type': 'text/event-stream' } });
}

const settle = () => new Promise((done) => setTimeout(done, 20));

test('heard: each event passed on, live while a stream is open; a refused key is left out, another account connects at once', async (t) => {
  /** @type {Array<{ event: string, data: any }>} */
  const told = [];
  /** @type {boolean[]} */
  const live = [];
  /** @type {number[]} */
  const waits = [];
  let key = /** @type {string | null} */ ('key-one');
  const { get, asked, askedTimes } = service([
    () => new Response('{"error":"unauthorized"}', { status: 401 }),
    streaming('event: hello\ndata: {"v":1,"index":"\\"a\\"","signedIn":false}\n\nevent: index\ndata: {"tag":"\\"b\\""}\n\n'),
    streaming('event: hello\ndata: {"v":1,"index":"\\"b\\"","signedIn":true,"unread":3,"submissions":"1:5"}\n\n'),
  ]);
  const listening = startCommunityLive({
    key: async () => key,
    told: (h) => told.push(h),
    changed: (s) => live.push(s.live),
    fetch: get,
    base: () => 'https://openfilm.dev',
    wait: async (ms) => { waits.push(ms); },
  });
  t.after(() => listening.stop());
  await askedTimes(2);
  await settle();
  /* the key was refused (signed out elsewhere): asked again a moment later without it */
  assert.deepEqual(asked.map((a) => a.authorization), ['Bearer key-one', null]);
  assert.equal(waits[0], 1000);
  assert.deepEqual(told.map((h) => h.event), ['hello', 'index']);
  assert.deepEqual(told[1].data, { tag: '"b"' });
  assert.deepEqual(listening.state(), { live: true, signedIn: false });
  /* someone signs in: connected again at once, with the new key */
  key = 'key-two';
  listening.again();
  await askedTimes(3);
  await settle();
  assert.equal(asked[2].authorization, 'Bearer key-two');
  assert.equal(waits[1], 0, 'no wait: the account changed');
  assert.deepEqual(listening.state(), { live: true, signedIn: true });
  assert.deepEqual(told.at(-1), { event: 'hello', data: { v: 1, index: '"b"', signedIn: true, unread: 3, submissions: '1:5' } });
  assert.deepEqual(live, [true, false, true]);
  listening.stop();
  await settle();
  assert.equal(listening.state().live, false);
});

test('a service with no stream yet is asked again only after a long while; one failing, later and later', async (t) => {
  /** @type {number[]} */
  const waits = [];
  const { get, askedTimes } = service([
    () => new Response('not found', { status: 404 }),
    () => new Response('bad gateway', { status: 502 }),
    () => new Response('bad gateway', { status: 502 }),
  ]);
  const listening = startCommunityLive({
    key: async () => null,
    told: () => {},
    fetch: get,
    base: () => 'https://openfilm.dev',
    wait: async (ms) => { waits.push(ms); },
  });
  t.after(() => listening.stop());
  await askedTimes(4);
  listening.stop();
  assert.equal(waits[0], ABSENT_MS);
  assert.ok(waits[1] >= 7_500 && waits[1] <= 12_500, `first failure: about ten seconds (${waits[1]})`);
  assert.ok(waits[2] >= 15_000 && waits[2] <= 25_000, `second: about twice that (${waits[2]})`);
});

test('desktop event streams stay silent until sign-in, including after rejection', async t => {
  const { get, asked, askedTimes } = service([() => new Response('{}', { status: 401 })]);
  let key = /** @type {string | null} */ (null);
  const stream = startCommunityLive({ signedInOnly: true, key: async () => key, fetch: get, told() {} });
  t.after(() => stream.stop());
  await settle();
  assert.equal(asked.length, 0);
  key = 'one';
  stream.again();
  await askedTimes(1);
  await settle();
  stream.again();
  await settle();
  assert.equal(asked.length, 1);
  assert.equal(asked[0].authorization, 'Bearer one');
});
