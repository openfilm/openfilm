import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { sourceManifest, desktopTargets, serializeManifest } from './source-manifest.mjs';
import { verifyDownload, verifyStored } from './source-download.mjs';
import { prepareSources, checkRetained, checkDesktopSources } from './release-sources.mjs';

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
