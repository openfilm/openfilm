import assert from 'node:assert/strict';
import { test } from 'node:test';
import { keepsakeScope, observeSignIn, offerKeepsakes, watchKeepsakeScope } from './keepsakes.ts';

const facts = [{
  kind: 'edit', work: 'a3yp.w71f', rev: 'm912.z2d0',
  data: { splits: 1, trims: 0, deltaFrames: 0, undoDepth: 0, replaced: 0 },
}];
const owner = { source: 'file' as const, account: 'a@example.test', accountId: 'one' };

test('a workspace stays private until local sign-in is confirmed, and a switch cancels its pending offers', async t => {
  const calls: RequestInit[] = [];
  const names: (string | null)[] = [];
  const stop = watchKeepsakeScope(() => names.push(keepsakeScope()));
  let complete!: () => void;
  const gate = new Promise<void>(resolve => { complete = resolve; });
  t.mock.method(globalThis, 'fetch', async (_path: string, init: RequestInit) => {
    calls.push(init);
    await gate;
    return Response.json({ added: ['cut1'] });
  });
  t.after(() => { stop(); observeSignIn(null); });
  for (const invalid of [undefined, { ...owner, source: 'env' as const }, { ...owner, account: null }, { ...owner, connectionError: 'expired' }]) {
    observeSignIn(invalid);
    assert.equal(keepsakeScope(), null);
    assert.equal(await offerKeepsakes('one', facts), false);
  }
  assert.equal(calls.length, 0);
  observeSignIn(owner);
  observeSignIn(owner);
  const pending = offerKeepsakes('one', facts);
  observeSignIn({ ...owner, accountId: 'two' });
  complete();
  assert.equal(await pending, false);
  assert.equal(calls[0]?.signal?.aborted, true);
  assert.equal(calls[0]?.body, JSON.stringify({ facts }));
  observeSignIn(null);
  assert.equal(await offerKeepsakes('two', facts), false);
  assert.equal(calls.length, 1);
  assert.deepEqual(names, ['one', 'two', null]);
});

test('only confirmed service grants count and an empty response can refresh progress', async t => {
  const events = new EventTarget();
  const counts: number[] = [];
  Object.defineProperty(globalThis, 'window', { configurable: true, value: events });
  events.addEventListener('openfilm:badges-changed', event => counts.push((event as CustomEvent).detail.count));
  observeSignIn(owner);
  t.after(() => { observeSignIn(null); Reflect.deleteProperty(globalThis, 'window'); });
  const responses = [
    Response.json({ added: ['cut1', 'frame', 'cut1'] }), Response.json({ added: [] }),
    Response.json({ added: [null] }), Response.json({ id: 'cut1' }), Response.json({}, { status: 403 }),
  ];
  const requests = t.mock.method(globalThis, 'fetch', async () => responses.shift());
  assert.equal(await offerKeepsakes('one', []), false);
  assert.equal(await offerKeepsakes('one', [{ ...facts[0]!, work: 'assets/local.mov' }]), false);
  assert.equal(await offerKeepsakes('one', [{ ...facts[0]!, data: { ...facts[0]!.data, user: 1 } }]), false);
  assert.equal(await offerKeepsakes('one', [{ ...facts[0]!, kind: 'cut1' }]), false);
  assert.equal(requests.mock.callCount(), 0);
  assert.equal(await offerKeepsakes('one', facts), true);
  assert.equal(await offerKeepsakes('one', facts), true);
  for (let i = 0; i < 3; i++) assert.equal(await offerKeepsakes('one', facts), false);
  assert.equal(requests.mock.callCount(), 5);
  assert.deepEqual(counts, [2, 0]);
});

test('the same facts can be offered after a transient outage', async t => {
  Object.defineProperty(globalThis, 'window', { configurable: true, value: new EventTarget() });
  observeSignIn(owner);
  t.after(() => { observeSignIn(null); Reflect.deleteProperty(globalThis, 'window'); });
  const calls: RequestInit[] = [];
  t.mock.method(globalThis, 'fetch', async (_path: string, init: RequestInit) => {
    calls.push(init);
    if (calls.length === 1) throw new Error('offline');
    return Response.json({ added: ['cut1'] });
  });
  assert.equal(await offerKeepsakes('one', facts), false);
  assert.equal(await offerKeepsakes('one', facts), true);
  assert.equal(calls[0]?.body, calls[1]?.body);
  assert.equal(new Headers(calls[1]?.headers).get('x-openfilm-account'), 'one');
});

const batch = ['work1', 'work2', 'work3'].map(work => ({ ...facts[0]!, work }));
const refused = (rejectedFacts: unknown, status = 400, code = 'invalid_badges') =>
  Response.json({ code, rejectedFacts }, { status });

test('only explicit rejections are removed and only grants on the single retry are announced', async t => {
  const events = new EventTarget();
  const counts: number[] = [];
  Object.defineProperty(globalThis, 'window', { configurable: true, value: events });
  events.addEventListener('openfilm:badges-changed', e => counts.push((e as CustomEvent).detail.count));
  observeSignIn(owner);
  t.after(() => { observeSignIn(null); Reflect.deleteProperty(globalThis, 'window'); });
  const replies = [refused([1]), Response.json({ added: ['cut1'] }), refused([2, 0, 1])];
  const calls: RequestInit[] = [];
  t.mock.method(globalThis, 'fetch', async (_path: string, init: RequestInit) => {
    calls.push(init);
    return replies.shift();
  });
  assert.equal(await offerKeepsakes('one', batch), true);
  assert.equal(await offerKeepsakes('one', batch), true);
  assert.deepEqual(calls.map(r => JSON.parse(String(r.body)).facts), [batch, [batch[0], batch[2]], batch]);
  for (const call of calls) assert.equal(new Headers(call.headers).get('x-openfilm-account'), 'one');
  assert.deepEqual(counts, [1], 'no event for a fully rejected batch');
});

test('a generic refusal, invalid row indexes, or a failed retry never acknowledge the batch', async t => {
  observeSignIn(owner);
  t.after(() => observeSignIn(null));
  const replies: (Response | Error)[] = [];
  const calls: RequestInit[] = [];
  t.mock.method(globalThis, 'fetch', async (_path: string, init: RequestInit) => {
    calls.push(init);
    const reply = replies.shift();
    if (reply instanceof Error) throw reply;
    return reply;
  });
  for (const reply of [
    Response.json({ error: 'bad request' }, { status: 400 }), refused(undefined), refused([0], 400, 'other'),
    ...[401, 403, 409, 429, 500, 502].map(code => refused([0], code)),
    ...[null, '0', {}, [], [0, 0], [3], [-1], [1.5], ['1'], [0, null], [true], [0, 1, 2, 3]].map(rows => refused(rows)),
  ]) {
    calls.length = 0;
    replies.push(reply);
    assert.equal(await offerKeepsakes('one', batch), false);
    assert.equal(calls.length, 1);
  }
  for (const retry of [refused([0]), refused([0], 429), Response.json({}), new Error('offline')]) {
    calls.length = 0;
    replies.push(refused([0]), retry);
    assert.equal(await offerKeepsakes('one', batch), false);
    assert.deepEqual(calls.map(r => JSON.parse(String(r.body)).facts), [batch, batch.slice(1)]);
  }
});

test('an account switch invalidates any rejection, even if the same user signs back in', async t => {
  observeSignIn(owner);
  t.after(() => observeSignIn(null));
  const calls = t.mock.method(globalThis, 'fetch', async () => {
    observeSignIn({ ...owner, accountId: 'two' });
    observeSignIn(owner);
    return refused([0]);
  });
  assert.equal(await offerKeepsakes('one', batch), false);
  assert.equal(await offerKeepsakes('one', facts), false);
  assert.equal(calls.mock.callCount(), 2);
});
