// @ts-check
import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { COLOR_RULES_VERSION } from '../../src/color/preset.mjs';
import { HttpError } from './http.mjs';
import {
  appendProjectProvenance,
  colorProvenanceRoute,
  readProjectProvenance,
} from './color-provenance.mjs';

/**
 * Creates a lightweight mock HTTP request/response pair for `colorProvenanceRoute`.
 * @param {string} method
 * @param {unknown} [body]
 */
function mockHttp(method, body) {
  const payload = body === undefined ? '' : JSON.stringify(body);
  const req = /** @type {any} */ (Readable.from(payload ? [Buffer.from(payload, 'utf8')] : []));
  req.method = method;
  req.headers = { 'content-type': 'application/json' };

  /** @type {{ status: number, headers: Record<string, string>, raw: string }} */
  const reply = { status: 0, headers: {}, raw: '' };
  const res = /** @type {any} */ ({
    writeHead(status, headers) {
      reply.status = status;
      reply.headers = headers || {};
    },
    end(chunk) {
      if (chunk !== undefined) reply.raw += String(chunk);
    },
  });
  return {
    req,
    res,
    reply,
    json: () => JSON.parse(reply.raw),
  };
}

describe('color-provenance', () => {
  /** @type {string} */
  let root;

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'openfilm-color-prov-'));
  });

  afterEach(() => {
    rmSync(root, { recursive: true, force: true });
  });

  it('returns { data: null, rev: null } when provenance file does not exist', () => {
    const res = readProjectProvenance(root);
    assert.deepEqual(res, { data: null, rev: null });
  });

  it('serializes 5 concurrent appendProjectProvenance calls without losing entries (newest first)', async () => {
    const results = await Promise.all(
      [1, 2, 3, 4, 5].map((n) =>
        appendProjectProvenance(root, {
          source: n % 2 === 0 ? 'agent' : 'panel',
          tool: `tool-${n}`,
          seq: n,
        }),
      ),
    );

    assert.equal(results.length, 5);
    for (const r of results) {
      assert.equal(typeof r.rev, 'string');
      assert.equal(r.rev.length, 16);
      assert.equal(typeof r.entry.id, 'string');
      assert.equal(typeof r.entry.at, 'string');
      assert.equal(r.entry.rulesVersion, COLOR_RULES_VERSION);
    }

    const final = readProjectProvenance(root);
    assert.ok(final.data);
    assert.equal(final.data.rulesVersion, COLOR_RULES_VERSION);
    assert.equal(final.data.entries.length, 5);
    assert.deepEqual(
      final.data.entries.map((/** @type {any} */ e) => e.seq),
      [5, 4, 3, 2, 1],
    );
    assert.equal(final.rev, results[4].rev);
  });

  it('normalizes invalid source values to panel and caps entries at 100', async () => {
    for (let i = 1; i <= 105; i++) {
      await appendProjectProvenance(root, {
        source: i === 105 ? 'unknown-source' : 'agent',
        seq: i,
      });
    }

    const stored = readProjectProvenance(root);
    assert.ok(stored.data);
    assert.equal(stored.data.entries.length, 100);
    assert.equal(stored.data.entries[0].seq, 105);
    assert.equal(stored.data.entries[0].source, 'panel');
    assert.equal(stored.data.entries[99].seq, 6);
  });

  it('throws HttpError(500) on corrupted JSON and refuses to overwrite original bytes', async () => {
    const dir = join(root, '.openfilm');
    const file = join(dir, 'color-provenance.json');
    const badBytes = '{not valid json!!!';
    mkdirSync(dir, { recursive: true });
    writeFileSync(file, badBytes, 'utf8');

    assert.throws(
      () => readProjectProvenance(root),
      (err) => err instanceof HttpError && err.status === 500,
    );

    await assert.rejects(
      () => appendProjectProvenance(root, { source: 'panel', tool: 'inspector' }),
      (err) => err instanceof HttpError && err.status === 500,
    );

    assert.equal(readFileSync(file, 'utf8'), badBytes);
  });

  it('handles GET and POST on colorProvenanceRoute and rejects invalid payloads', async () => {
    // Non-matching route returns false
    const skip = mockHttp('GET');
    assert.equal(await colorProvenanceRoute(skip.req, skip.res, root, 'other'), false);

    // Unsupported method returns false
    const del = mockHttp('DELETE');
    assert.equal(await colorProvenanceRoute(del.req, del.res, root, 'color-provenance'), false);

    // GET when empty
    const getEmpty = mockHttp('GET');
    assert.equal(await colorProvenanceRoute(getEmpty.req, getEmpty.res, root, 'color-provenance'), true);
    assert.equal(getEmpty.reply.status, 200);
    assert.deepEqual(getEmpty.json(), { data: null, rev: null });

    // POST invalid entry -> 400
    const badPost = mockHttp('POST', { entry: 'not-an-object' });
    await assert.rejects(
      () => colorProvenanceRoute(badPost.req, badPost.res, root, 'color-provenance'),
      (err) => err instanceof HttpError && err.status === 400,
    );

    // POST valid entry -> 200
    const post = mockHttp('POST', {
      entry: { source: 'panel', tool: 'inspector', clipIds: ['c1'], summaryLabel: 'exposure' },
    });
    assert.equal(await colorProvenanceRoute(post.req, post.res, root, 'color-provenance'), true);
    assert.equal(post.reply.status, 200);
    const posted = post.json();
    assert.equal(posted.entry.source, 'panel');
    assert.equal(posted.entry.rulesVersion, COLOR_RULES_VERSION);
    assert.equal(posted.data.entries.length, 1);

    // GET after POST returns stored entry
    const getAfter = mockHttp('GET');
    assert.equal(await colorProvenanceRoute(getAfter.req, getAfter.res, root, 'color-provenance'), true);
    assert.equal(getAfter.reply.status, 200);
    const loaded = getAfter.json();
    assert.equal(loaded.rev, posted.rev);
    assert.equal(loaded.data.entries[0].id, posted.entry.id);
    assert.equal(loaded.data.entries[0].summaryLabel, 'exposure');
  });
});
