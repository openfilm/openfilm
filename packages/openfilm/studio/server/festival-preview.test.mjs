import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { previewReporter } from './festival-preview.mjs';

const start = Date.parse('2027-01-01T00:00:00+08:00');
const preview = ['/not-to-be-shared/private-project', { duration: 2 }, { 'entry.test': { mtimeMs: start, size: 35 } }];
const member = async () => 'local-account';
function fixture(options = {}) {
  const requests = [];
  const report = previewReporter({ now: () => start + 1_000, member, saved: async () => start + 100,
    fetch: async (url, init) => {
      requests.push({ url, ...init });
      return Response.json(init.method === 'GET' ? { previewSince: start } : { counted: true });
    }, ...options });
  return { requests, report };
}

test('parallel rendered frames send one anonymous receipt per active member, with no project details', async () => {
  let key = 'first';
  const { requests, report } = fixture({ member: async () => key });
  await Promise.all(Array.from({ length: 5 }, () => report(...preview)));
  await report(...preview);
  assert.equal(requests.length, 2);
  assert.match(requests[0].url, /\/festival\/perks$/);
  assert.match(requests[1].url, /\/festival\/preview$/);
  assert.equal(requests[1].headers.authorization, 'Bearer first');
  const body = JSON.parse(requests[1].body);
  assert.deepEqual(Object.keys(body), ['project']);
  assert.match(body.project, /^[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/);
  key = 'second';
  await report(...preview);
  assert.equal(requests.length, 4);
  assert.equal(requests[3].headers.authorization, 'Bearer second');
});

test('no report from a missing sign-in, stale file, empty film, old project or outside the event', async t => {
  for (const options of [{ member: async () => null }, { saved: async () => start - 1 },
    { now: () => start - 1 }, { now: () => start + 17 * 86_400_000 }]) {
    const { report, requests } = fixture(options);
    await report(...preview);
    assert.equal(requests.length, 0);
  }
  const root = await mkdtemp(join(tmpdir(), 'festival-preview-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const film = join(root, 'entry.test');
  await writeFile(film, 'first revision');
  const of = { 'entry.test': await stat(film) };
  await writeFile(film, 'replaced');
  const real = fixture({ saved: undefined });
  await real.report(root, { duration: 2 }, of);
  assert.equal(real.requests.length, 0);
  const { report, requests } = fixture();
  await report(root, { duration: 0 }, of);
  await report(root, { duration: 2 }, {});
  await report(root, { duration: 2 }, { '../entry.test': of['entry.test'] });
  await report(root, { duration: 2 }, { ...of, another: of['entry.test'] });
  assert.equal(requests.length, 0);
});

test('only currently eligible invitees send a POST and a sign-out aborts pending attribution', async () => {
  let signIns = 0;
  for (const options of [{ member: async () => (++signIns === 1 ? 'signed-in' : null) },
    { saved: async () => start + 10, now: () => start + 7 * 86_400_000 }]) {
    const { report, requests } = fixture(options);
    await report(...preview);
    assert.equal(requests.length, 1);
    assert.equal(requests[0].method, 'GET');
  }
  for (const previewSince of [null, start + 101]) {
    const methods = [];
    const { report } = fixture({ fetch: async (_, init) => { methods.push(init.method); return Response.json({ previewSince }); } });
    await report(...preview);
    assert.deepEqual(methods, ['GET']);
  }
});
