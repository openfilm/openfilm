import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { sourceManifest, desktopTargets, serializeManifest } from './source-manifest.mjs';
import { verifyDownload, verifyStored } from './source-download.mjs';
import { prepareSources, checkRetained, checkDesktopSources, checkReviewedSources, reviewTemplate } from './release-sources.mjs';

const bytes = Buffer.from('source archive');
const item = {
  path: 'editor/sample.tgz', file: 'sample.tgz', size: bytes.length, url: 'https://example.org/sample.tgz',
  sha256: createHash('sha256').update(bytes).digest('hex'),
};
const sample = { files: [item] };

async function fixture(t) {
  const base = await mkdtemp(join(tmpdir(), 'of-sources-'));
  t.after(() => rm(base, { recursive: true, force: true }));
  await mkdir(join(base, 'editor'));
  await writeFile(join(base, item.path), bytes);
  await writeFile(join(base, 'editor', 'unrelated.txt'), 'not for distribution');
  return { base, out: join(base, 'sources') };
}

test('each platform receives only the sources for the tools it bundles', () => {
  const all = sourceManifest();
  assert.deepEqual(Object.keys(all.targets), desktopTargets);
  assert.equal(new Set(all.files.map(item => item.path)).size, all.files.length);
  const cli = sourceManifest([]);
  assert.equal(cli.files.length, 7);
  assert.ok(cli.files.every(item => item.path.startsWith('editor/')));
  for (const target of desktopTargets) {
    const manifest = sourceManifest([target]);
    const { ffmpegSources, ffmpegDownloads } = manifest.targets[target];
    assert.deepEqual(Object.keys(manifest.targets), [target]);
    assert.equal(ffmpegSources.length > 0, target !== 'win32-arm64');
    assert.equal(ffmpegDownloads.length > 0, target !== 'win32-arm64');
    const selected = new Set([...manifest.editor, ...manifest.browser, ...ffmpegSources]);
    assert.deepEqual(new Set(manifest.files.map(item => item.path)), selected);
  }
  assert.throws(() => sourceManifest(['linux-arm64']), /Unexpected/);
  assert.throws(() => sourceManifest(['linux-x64', 'linux-x64']), /Unexpected/);
  assert.throws(() => sourceManifest(['linux-x64'], '0.0.0'), /Review/);
});

test('retention is allow-listed, repeatable and detects same-size changes and missing records', async t => {
  const { base, out } = await fixture(t);
  assert.equal(await prepareSources(base, out, sample), 1);
  assert.deepEqual(await readdir(join(out, 'editor')), ['sample.tgz']);
  await assert.rejects(prepareSources(base, out, sample), /EEXIST/);
  assert.equal(await checkRetained(out, sample), 1);
  await writeFile(join(out, item.path), Buffer.alloc(bytes.length));
  await assert.rejects(checkRetained(out, sample), /SHA-256/);
  await writeFile(join(out, item.path), bytes);
  await rm(join(out, 'SOURCE-MANIFEST.json'));
  await assert.rejects(checkRetained(out, sample), /SOURCE-MANIFEST/);
});

test('invalid, insecure or truncated inputs stop preparation and leave no partial output', async t => {
  const { base, out } = await fixture(t);
  await assert.rejects(checkRetained('', sample), /OPENFILM_SOURCE_CACHE/);
  await assert.rejects(checkRetained('http://example.org', sample), /HTTPS/);
  await assert.rejects(prepareSources(base, out, { files: [{ ...item, path: 'editor/../a' }] }), /Invalid/);
  await assert.rejects(prepareSources(base, out, { files: [item, item] }), /Invalid/);
  await assert.rejects(verifyStored({ ...item, url: 'file:///a' }, join(base, item.path)), /URL/);
  await writeFile(join(base, item.path), 'bad');
  await assert.rejects(prepareSources(base, out, sample), /SHA-256/);
  await assert.rejects(readdir(out), /ENOENT/);
});

test('online checks read full responses and never overwrite an existing download', async t => {
  const { out } = await fixture(t);
  const request = async url => ({ url, ok: true, body: [bytes.subarray(0, 2), bytes.subarray(2)] });
  await verifyDownload(item, out, request);
  await assert.rejects(verifyDownload(item, out, request), /EEXIST/);
  assert.deepEqual(await readFile(out), bytes);
  await rm(out);
  await assert.rejects(verifyDownload({ ...item, size: 1 }, out, request), /Oversize/);
  await assert.rejects(readFile(out), /ENOENT/);
});

test('HTTPS retention reads the same files and keeps the private token out of the manifest and errors', async t => {
  const { base, out } = await fixture(t);
  await prepareSources(base, out, sample);
  const calls = new Set();
  const token = 'test-only';
  t.mock.method(globalThis, 'fetch', async url => {
    const { pathname, search } = new URL(url);
    assert.equal(search, '?access=' + token);
    assert.ok(pathname.startsWith('/cache/'));
    const file = pathname.slice('/cache/'.length);
    calls.add(file);
    const data = await readFile(join(out, file));
    if (file === 'SOURCE-MANIFEST.json') assert.equal(data.includes(token), false);
    return { url, ok: true, body: [data] };
  });
  assert.equal(await checkRetained('https://example.org/cache?access=' + token, sample), 1);
  assert.ok(calls.has('editor/sample.tgz') && calls.has('SHA256SUMS') && calls.has('SOURCE-MANIFEST.json'));
  await assert.rejects(checkRetained('https://?access=' + token, sample), err => !String(err).includes(token));
});

test('a partial archive must cover both shipped targets and cannot pass a full release', async t => {
  const { base } = await fixture(t);
  const header = join(base, 'SOURCE-MANIFEST.json');
  const writeManifest = targets => writeFile(header, serializeManifest(sourceManifest(targets)));
  // A matching header advances to the first required companion. Never accept
  // a header alone, and never retry a different scope after that point.
  await writeManifest(['darwin-arm64', 'win32-x64']);
  await assert.rejects(checkDesktopSources(base), /SOURCE-MANIFEST/);
  await assert.rejects(checkDesktopSources(base, true), /SOURCES\.md/);
  for (const targets of [[], ['darwin-arm64'], ['win32-x64'], ['linux-x64']]) {
    await writeManifest(targets);
    await assert.rejects(checkDesktopSources(base, true), /SOURCE-MANIFEST/);
  }
  await writeManifest(undefined);
  await assert.rejects(checkDesktopSources(base), /SOURCES\.md/);
  await assert.rejects(checkDesktopSources(base, true), /SOURCES\.md/);
});

async function reviewFixture(t) {
  const { base, out } = await fixture(t);
  const optional = { ...item, path: 'ff-inputs/sample.tgz' };
  await mkdir(join(base, 'ff-inputs'));
  await writeFile(join(base, optional.path), bytes);
  const manifest = { files: [item, optional], browserReview: ['browser'], targets: { os: { review: ['media'] } } };
  await prepareSources(base, out, manifest);
  const review = reviewTemplate(manifest);
  const prefix = 'https://downloads.example.org/sources';
  const directory = prefix + '/' + review.version;
  const calls = [];
  const responses = new Map();
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.equal(options.redirect, 'error');
    assert.equal(options.credentials, 'omit');
    assert.equal(options.headers, undefined);
    assert.ok(url.startsWith(directory + '/'));
    const path = url.slice(directory.length + 1);
    calls.push(path);
    if (responses.has(path)) return responses.get(path);
    const body = path === 'REVIEW.json' ? Buffer.from(JSON.stringify(review))
      : path.startsWith('evidence/') ? bytes : await readFile(join(out, path));
    return { url, status: 200, ok: true, body: [body] };
  });
  function complete() {
    for (const entry of review.items) {
      entry.status = 'resolved';
      entry.evidence = [{ file: entry.issue + '.txt', size: bytes.length, sha256: item.sha256 }];
    }
    Object.assign(review.sources[1], { decision: 'exclude', reason: 'Unused alternative' });
  }
  return { out, manifest, review, prefix, directory, calls, responses, complete };
}

test('public downloads cover each resolution and each selected source, with private alternatives kept separate', async t => {
  const { out, manifest, review, prefix, directory, calls, complete } = await reviewFixture(t);
  const check = () => checkReviewedSources(out, prefix, manifest);
  await assert.rejects(check(), /resolution/);
  complete();
  const result = await check();
  assert.deepEqual(result, {
    url: directory + '/REVIEW.json', sha256: createHash('sha256').update(JSON.stringify(review)).digest('hex'),
  });
  assert.deepEqual(new Set(calls), new Set(['REVIEW.json', 'SOURCE-MANIFEST.json', 'SOURCES.md', 'EDITOR_SOURCES.json',
    'evidence/browser.txt', 'evidence/media.txt', item.path]));
  await rm(join(out, manifest.files[1].path));
  await assert.rejects(check(), /ENOENT/);
});

test('stale, unanswered or repeated issues and unknown, omitted or unjustified decisions block a release', async t => {
  const { out, manifest, review, prefix, complete } = await reviewFixture(t);
  const check = () => checkReviewedSources(out, prefix, manifest);
  complete();
  const original = structuredClone(review);
  for (const [mutate, pattern] of [
    [r => r.version += '-stale', /version/],
    [r => r.manifestSha256 = '0'.repeat(64), /manifest/],
    [r => r.items.pop(), /Unresolved/],
    [r => r.items[0].issue = 'old', /resolution/],
    [r => r.items[0].evidence = [], /resolution/],
    [r => r.items[1] = r.items[0], /resolution/],
    [r => r.items[0].evidence[0].file = '../other', /Invalid evidence/],
    [r => r.sources.pop(), /Missing public source/],
    [r => r.sources[1].path = 'unknown', /unknown source/],
    [r => r.sources[1].reason = ' ', /justify/],
    [r => Object.assign(r.sources[0], { decision: 'exclude', reason: 'skip editor' }), /editor/],
  ]) {
    Object.assign(review, structuredClone(original));
    mutate(review);
    await assert.rejects(check(), pattern);
  }
});

test('public checks refuse credentials, redirects and changed evidence, without disclosing private values', async t => {
  const { out, manifest, prefix, directory, calls, responses, complete } = await reviewFixture(t);
  complete();
  for (const url of ['', '/tmp', 'http://example.org', 'https://127.0.0.1', 'https://localhost',
    'https://private@example.org/', prefix + '?token=private', prefix + '#private', prefix + '/../dir']) {
    await assert.rejects(checkReviewedSources(out, url, manifest), err => /OPENFILM_PUBLIC_SOURCES/.test(err.message) && !err.message.includes('private'));
  }
  assert.deepEqual(calls, []);
  responses.set('REVIEW.json', { url: 'https://example.org/?secret', redirected: true, status: 200, body: [bytes] });
  await assert.rejects(checkReviewedSources(out, prefix, manifest), /Cannot read a public/);
  responses.delete('REVIEW.json');
  const path = 'evidence/browser.txt';
  responses.set(path, { url: directory + '/' + path, status: 200, ok: true, body: [Buffer.alloc(bytes.length)] });
  await assert.rejects(checkReviewedSources(out, prefix, manifest), /missing or changed: evidence\/browser/);
});

test('a shared archive requires all files to be distributable and reads them anonymously only once', async t => {
  const { manifest, review, prefix, directory, calls, complete } = await reviewFixture(t);
  complete();
  const check = () => checkReviewedSources(directory + '/', prefix + '/', manifest);
  await assert.rejects(check(), /separate private cache/);
  review.sources[1].decision = 'publish';
  calls.length = 0;
  await check();
  assert.equal(new Set(calls).size, calls.length);
  assert.ok(calls.includes('SHA256SUMS') && calls.includes(item.path) && calls.includes('ff-inputs/sample.tgz'));
});

test('a partial review only matches the explicitly allowed smaller manifest', async t => {
  const { out, manifest, prefix, complete } = await reviewFixture(t);
  const full = { ...manifest, targets: { ...manifest.targets, linux: { review: ['Linux inputs'] } } };
  complete();
  await assert.rejects(checkReviewedSources(out, prefix, full), /does not match/);
  await checkReviewedSources(out, prefix, full, manifest);
});
