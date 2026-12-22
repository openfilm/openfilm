import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import firecrawl from './firecrawl.mjs';

const KEY = 'fc-test-key-0123456789';
/** A fake Firecrawl on 127.0.0.1: `reply` answers each request; `seen` keeps them. */
let server;
let reply = () => [404, {}];
const seen = [];

before(async () => {
  server = createServer(async (req, res) => {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const call = { method: req.method, url: new URL(req.url, 'http://x'), headers: req.headers, body: JSON.parse(Buffer.concat(chunks).toString() || 'null') };
    seen.push(call);
    const [status, body] = await reply(call);
    res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body));
  });
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  process.env.OPENFILM_FIRECRAWL_URL = `http://127.0.0.1:${server.address().port}`;
});
after(() => server.close());

const ctx = (model) => ({ key: KEY, model, root: '/project', signal: new AbortController().signal, say: () => {}, read: async () => new Uint8Array() });

test('a search with the key, in the lane the person chose', async () => {
  reply = () => [200, {
    success: true,
    data: {
      web: [{ title: 'GSAP Docs', url: 'https://gsap.com/docs', description: 'Timelines let you sequence…', position: 1 }],
    },
  }];
  const result = await firecrawl.run('web-search', { query: 'gsap' }, ctx('ultra'));
  const search = seen.at(-1);
  assert.equal(search.url.pathname, '/v2/search');
  assert.equal(search.headers.authorization, `Bearer ${KEY}`);
  assert.deepEqual(search.body, { query: 'gsap', limit: 8, sources: ['web'], lane: 'ultra', origin: 'openfilm' });
  assert.deepEqual(result.receipt, {
    provider: 'firecrawl',
    query: 'gsap',
    hits: [{ title: 'GSAP Docs', url: 'https://gsap.com/docs', excerpt: 'Timelines let you sequence…' }],
  });
  assert.deepEqual(result.cost, { note: 'billed by Firecrawl to your key' });

  await firecrawl.run('web-search', { query: 'x'.repeat(600) }, ctx());
  assert.equal(seen.at(-1).body.lane, 'instant');
  assert.equal(seen.at(-1).body.query.length, 500);
});

test('Ultra keeps structured results alongside the ranked web hits, even for the same URL', async () => {
  const url = 'https://example.com';
  const record = { type: 'company', url, title: 'Example Corp', summary: 'Founded in 2018.',
    asOf: '2026-01-15', attribution: 'Directory', data: { name: 'Example Corp', founded: 2018 } };
  reply = () => [200, { success: true, lane: 'ultra', creditsUsed: 6, data: {
    web: [{ title: 'Example', url, description: 'Homepage' }], additionalResults: [record],
  } }];
  const result = await firecrawl.run('web-search', { query: 'Example' }, ctx('ultra'));
  assert.deepEqual(result.receipt.hits, [
    { title: 'Example', url, excerpt: 'Homepage' },
    { title: record.title, url, excerpt: record.summary, type: record.type, asOf: record.asOf, attribution: record.attribution, data: record.data },
  ]);
  assert.equal(result.receipt.creditsUsed, 6);
  assert.match(result.cost.note, /6 credits/);
});

test('supplemental records work without web hits and stay with the right query on both lanes', async () => {
  reply = ({ body }) => [200, { success: true, creditsUsed: body.query === 'first' ? 2 : 3, data: {
    web: [], additionalResults: [null, {}, { type: 'stock', attachedToUrl: 'https://example.com/quote',
      data: { name: body.query, price: 17 } }],
  } }];
  for (const lane of ['instant', 'ultra']) {
    const result = await firecrawl.run('web-search', { query: ['first', 'second'] }, ctx(lane));
    assert.deepEqual(result.receipt.searches.map(row => [row.query, row.hits.length, row.hits[0]?.data.name, row.creditsUsed]),
      [['first', 1, 'first', 2], ['second', 1, 'second', 3]]);
    const hit = result.receipt.searches[0].hits[0];
    assert.equal(hit.url, 'https://example.com/quote');
    assert.match(hit.excerpt, /17/);
    assert.match(result.cost.note, /5 credits/);
  }
});

test('an absent usage count is not reported as a free search or included in a partial total', async () => {
  reply = ({ body }) => [200, { success: true, ...(body.query === 'first' ? { creditsUsed: 2 } : {}), data: { web: [] } }];
  const result = await firecrawl.run('web-search', { query: ['first', 'second'] }, ctx('ultra'));
  assert.equal(result.receipt.searches[0].creditsUsed, 2);
  assert.equal(result.receipt.searches[1].creditsUsed, undefined);
  assert.deepEqual(result.cost, { note: 'billed by Firecrawl to your key' });
});

test('pages read by Firecrawl as Markdown, heading or metadata as title; failed pages are reported', async () => {
  reply = (call) => {
    if (call.body.url === 'https://gsap.com/docs') {
      return [200, { success: true, data: { markdown: '# GSAP\n\nAnimate anything.', metadata: { title: 'GSAP Docs' } } }];
    }
    if (call.body.url === 'https://example.com') {
      return [200, { success: true, data: { markdown: 'Plain body text.', metadata: { title: 'Example Domain' } } }];
    }
    if (call.body.url === 'https://empty.test') {
      return [200, { success: true, data: { markdown: '   ', metadata: {} } }];
    }
    return [500, { success: false, error: 'Scrape failed' }];
  };
  seen.length = 0;
  const result = await firecrawl.run('web-fetch', {
    url: ['https://gsap.com/docs', 'https://example.com', 'https://empty.test', 'https://ignored.test'],
  }, ctx());
  assert.equal(seen.length, 3);
  assert.deepEqual(seen[0].url.pathname, '/v2/scrape');
  assert.deepEqual(seen[0].body, {
    url: 'https://gsap.com/docs', formats: ['markdown'], onlyMainContent: true, origin: 'openfilm',
  });
  assert.match(Buffer.from(result.files[0].bytes).toString(), /# GSAP\n\nAnimate anything\.\n$/);
  assert.match(Buffer.from(result.files[1].bytes).toString(), /# Example Domain\n\nPlain body text\.\n$/);
  assert.equal(result.receipt.pages[0].title, 'GSAP');
  assert.equal(result.receipt.pages[1].title, 'Example Domain');
  assert.deepEqual(result.receipt.failed, [{ url: 'https://empty.test', why: 'Firecrawl read no text from it.' }]);
  assert.deepEqual(result.receipt.ignored, ['https://ignored.test']);
});

test('out of credits is an empty balance, and invalid keys never echo the key', async () => {
  reply = () => [402, { success: false, error: 'Payment Required: Insufficient credits to perform this request.' }];
  await assert.rejects(firecrawl.run('web-search', { query: 'x' }, ctx()), (e) => e.code === 'balance');
  await assert.rejects(firecrawl.run('web-fetch', { url: 'https://example.com' }, ctx()), (e) => e.code === 'balance');

  reply = () => [401, { success: false, error: `Unauthorized: Invalid token ${KEY}` }];
  await assert.rejects(firecrawl.run('web-search', { query: 'x' }, ctx()), (e) => /did not accept your key \(401\)/.test(e.message) && !e.message.includes(KEY));
});

test('an objective is no concern of Firecrawl: its request is the same with and without one, and it takes none', async () => {
  reply = () => [200, { success: true, data: { web: [] } }];
  seen.length = 0;
  await firecrawl.run('web-search', { query: 'blender' }, ctx());
  await firecrawl.run('web-search', { query: 'blender', objective: 'Find the Blender site.' }, ctx());
  const [plain, given] = seen;
  assert.equal(seen.length, 2);
  assert.deepEqual([given.method, given.url.href, given.headers, given.body], [plain.method, plain.url.href, plain.headers, plain.body]);
  assert.equal(firecrawl.takes, undefined);
});

test('unsupported verbs are refused', async () => {
  await assert.rejects(firecrawl.run('image', { prompt: 'sunset' }, ctx()), /Firecrawl does not do image/);
});
