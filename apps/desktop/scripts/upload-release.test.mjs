import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { checkRelease, readFeed, uploadRelease as upload } from './upload-release.mjs';
import { reviewTemplate } from '../../../scripts/release-sources.mjs';
import { sourceManifest } from '../../../scripts/source-manifest.mjs';

// The in-memory bucket tests exercise the upload plan without reading release credentials.
const review = { url: 'https://example.org/sources/0.4.2/REVIEW.json', sha256: 'a'.repeat(64) };
const uploadRelease = (folder, version, bucket, options) =>
  upload(folder, version, bucket, { verifySources: async () => review, ...options });

const sha = (text) => createHash('sha512').update(text).digest('base64');
const feed = (version, files) => `version: ${version}\nfiles:\n${files.map(([name, text]) => `  - url: ${name}\n    sha512: ${sha(text)}\n    size: ${Buffer.byteLength(text)}\n`).join('')}path: ${files[0][0]}\nsha512: ${sha(files[0][1])}\nreleaseDate: '2026-11-20T00:42:29.025Z'\n`;

/* a release folder as the workflow gathers it */
function releaseFolder(version, change = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'upload-release-'));
  const files = {
    [`OpenFilm-${version}-arm64-mac.zip`]: 'arm zip', 'OpenFilm-arm64.dmg': 'arm dmg',
    'OpenFilm-Setup-x64.exe': 'exe', 'OpenFilm-Setup-x64.exe.blockmap': 'map',
    'OpenFilm-x64.AppImage': 'appimage', 'OpenFilm-x64.deb': 'deb',
  };
  const feeds = {
    'latest-mac-arm64.yml': feed(version, [[`OpenFilm-${version}-arm64-mac.zip`, files[`OpenFilm-${version}-arm64-mac.zip`]], ['OpenFilm-arm64.dmg', files['OpenFilm-arm64.dmg']]]),
    'latest-win-x64.yml': feed(version, [['OpenFilm-Setup-x64.exe', files['OpenFilm-Setup-x64.exe']]]),
    'latest-linux-x64.yml': feed(version, [['OpenFilm-x64.AppImage', files['OpenFilm-x64.AppImage']], ['OpenFilm-x64.deb', files['OpenFilm-x64.deb']]]),
  };
  for (const [name, text] of Object.entries({ ...files, ...feeds, ...change })) if (text !== null) writeFileSync(join(dir, name), text);
  return dir;
}

/* the bucket as upload-release.mjs uses it, in memory */
function memoryBucket() {
  const objects = new Map();
  return {
    name: 'test-downloads', objects,
    head: (key) => objects.get(key) ?? null,
    put: (key, path, { sha512 } = {}) => { const bytes = readFileSync(path); objects.set(key, { size: bytes.length, sha512: sha512 ?? null, bytes }); },
  };
}

test('a feed\'s version and files', () => {
  const f = readFeed(feed('0.4.2', [['a.zip', 'aa'], ['b.dmg', 'bbb']]));
  assert.equal(f.version, '0.4.2');
  assert.deepEqual(f.files, [{ name: 'a.zip', sha512: sha('aa'), size: 2 }, { name: 'b.dmg', sha512: sha('bbb'), size: 3 }]);
});

test('a release is whole: every target\'s feed, for this version, and each file it lists as listed', async () => {
  const good = await checkRelease(releaseFolder('0.4.2'), '0.4.2');
  assert.deepEqual(good.problems, []);
  assert.deepEqual(good.files.slice(-3).map((f) => f.name), ['latest-linux-x64.yml', 'latest-mac-arm64.yml', 'latest-win-x64.yml']);
  assert.match((await checkRelease(releaseFolder('0.4.2', { 'latest-mac-arm64.yml': null }), '0.4.2')).problems.join('\n'), /no latest-mac-arm64\.yml/);
  assert.match((await checkRelease(releaseFolder('0.4.2'), '0.4.3')).problems.join('\n'), /is for 0\.4\.2, not 0\.4\.3/);
  assert.match((await checkRelease(releaseFolder('0.4.2', { 'latest-win-x64.yml': null }), '0.4.2')).problems.join('\n'), /no latest-win-x64\.yml/);
  assert.match((await checkRelease(releaseFolder('0.4.2', { 'latest-linux-x64.yml': null }), '0.4.2')).problems.join('\n'), /no latest-linux-x64\.yml/);
  assert.match((await checkRelease(releaseFolder('0.4.2', { 'OpenFilm-x64.deb': null }), '0.4.2')).problems.join('\n'), /OpenFilm-x64\.deb is in a feed and not in the folder/);
  assert.match((await checkRelease(releaseFolder('0.4.2', { 'OpenFilm-arm64.dmg': 'other' }), '0.4.2')).problems.join('\n'), /OpenFilm-arm64\.dmg is not the file its feed lists/);
  assert.match((await checkRelease(releaseFolder('0.4.2', { 'OpenFilm-Setup-x64.exe': null }), '0.4.2')).problems.join('\n'), /OpenFilm-Setup-x64\.exe is in a feed and not in the folder/);
});

test('uploaded once, feeds and release.json last; the same bytes kept, other bytes refused', async () => {
  const bucket = memoryBucket();
  const order = [];
  const put = bucket.put;
  bucket.put = (key, ...rest) => { order.push(key); return put(key, ...rest); };
  const quiet = () => {};
  const first = await uploadRelease(releaseFolder('0.4.2'), '0.4.2', bucket, { log: quiet, commit: 'abc' });
  assert.equal(first.uploaded.length, 9);
  assert.equal(order.at(-1), 'desktop/0.4.2/release.json');
  assert.deepEqual(order.slice(-4, -1), ['desktop/0.4.2/latest-linux-x64.yml', 'desktop/0.4.2/latest-mac-arm64.yml', 'desktop/0.4.2/latest-win-x64.yml']);
  const manifest = JSON.parse(bucket.objects.get('desktop/0.4.2/release.json').bytes);
  assert.equal(manifest.commit, 'abc');
  assert.deepEqual(manifest.sourceReview, review);
  assert.equal(manifest.files.length, 9);
  assert.equal(bucket.objects.get('desktop/0.4.2/OpenFilm-arm64.dmg').sha512, sha('arm dmg'));

  const again = await uploadRelease(releaseFolder('0.4.2'), '0.4.2', bucket, { log: quiet });
  assert.deepEqual(again.uploaded, []);
  assert.equal(again.kept.length, 9);

  const rebuilt = releaseFolder('0.4.2', { 'OpenFilm-Setup-x64.exe.blockmap': 'another map' });
  await assert.rejects(uploadRelease(rebuilt, '0.4.2', bucket, { log: quiet }), /already in test-downloads with other bytes/);

  const dry = memoryBucket();
  await uploadRelease(releaseFolder('0.4.3'), '0.4.3', dry, { log: quiet, dryRun: true });
  assert.equal(dry.objects.size, 0);
});

test('the real source gate rejects a pending public review before any bucket access and leaves dry runs alone', async t => {
  const template = reviewTemplate(sourceManifest());
  const { version } = template;
  const folder = releaseFolder(version);
  const bucket = memoryBucket();
  const head = t.mock.method(bucket, 'head');
  const prefix = 'https://downloads.example.org/sources';
  for (const [name, value] of Object.entries({ OPENFILM_SOURCE_CACHE: folder, OPENFILM_PUBLIC_SOURCES: prefix })) {
    const previous = process.env[name];
    t.after(() => { if (previous === undefined) delete process.env[name]; else process.env[name] = previous; });
    process.env[name] = value;
  }
  const request = t.mock.method(globalThis, 'fetch', async url => {
    assert.equal(url, prefix + '/' + version + '/REVIEW.json');
    return { url, status: 200, body: [Buffer.from(JSON.stringify(template))] };
  });
  await assert.rejects(upload(folder, version, bucket), /resolution/);
  await assert.rejects(upload(folder, version, bucket, { verifySources: async () => {} }), /Missing verified/);
  await assert.rejects(upload(releaseFolder(version + '-stale'), version + '-stale', bucket), /checkout version/);
  assert.equal(head.mock.callCount(), 0);
  await upload(folder, version, bucket, { dryRun: true, log: () => {} });
  assert.equal(request.mock.callCount(), 1);
  assert.equal(bucket.objects.size, 0);
});

test('Linux comes later: the rest goes up without it, and the whole folder again adds it', async () => {
  const bucket = memoryBucket();
  const quiet = () => {};
  const none = { 'latest-linux-x64.yml': null, 'OpenFilm-x64.AppImage': null, 'OpenFilm-x64.deb': null };
  await assert.rejects(uploadRelease(releaseFolder('0.4.2', none), '0.4.2', bucket, { log: quiet }), /no latest-linux-x64\.yml/);
  await assert.rejects(uploadRelease(releaseFolder('0.4.2', { ...none, 'latest-mac-arm64.yml': null }), '0.4.2', bucket, { log: quiet, later: ['linux-x64'] }), /no latest-mac-arm64\.yml/);
  assert.equal((await uploadRelease(releaseFolder('0.4.2', none), '0.4.2', bucket, { log: quiet, later: ['linux-x64'] })).uploaded.length, 6);
  const whole = await uploadRelease(releaseFolder('0.4.2'), '0.4.2', bucket, { log: quiet });
  assert.deepEqual(whole.uploaded.sort(), ['OpenFilm-x64.AppImage', 'OpenFilm-x64.deb', 'latest-linux-x64.yml']);
  assert.equal(JSON.parse(bucket.objects.get('desktop/0.4.2/release.json').bytes).files.length, 9);
});

test('a deferred Linux build permits a smaller source set only for a Mac and Windows release', async () => {
  const bucket = memoryBucket();
  const none = { 'latest-linux-x64.yml': null, 'OpenFilm-x64.AppImage': null, 'OpenFilm-x64.deb': null };
  const decisions = [];
  const verifySources = async linuxLater => {
    decisions.push(linuxLater);
    throw Error('blocked before upload');
  };
  const opts = { later: ['linux-x64'], log: () => {}, verifySources };
  for (const name of ['unexpected.deb', 'unexpected.AppImage', 'unexpected.AppImage.blockmap', 'latest-linux.yml']) {
    const dir = releaseFolder('0.4.2', { ...none, [name]: 'unexpected' });
    await assert.rejects(upload(dir, '0.4.2', bucket, opts), /no latest-linux-x64/);
  }
  const partial = releaseFolder('0.4.2', none);
  await assert.rejects(upload(partial, '0.4.2', bucket, { ...opts, later: [] }), /no latest-linux-x64/);
  await upload(partial, '0.4.2', bucket, { ...opts, dryRun: true });
  assert.deepEqual(decisions, []);
  await assert.rejects(upload(partial, '0.4.2', bucket, opts), /blocked before upload/);
  await assert.rejects(upload(releaseFolder('0.4.2'), '0.4.2', bucket, opts), /blocked before upload/);
  await assert.rejects(upload(releaseFolder('0.4.2'), '0.4.2', bucket, { ...opts, later: [] }), /blocked before upload/);
  assert.deepEqual(decisions, [true, false, false]);
  assert.equal(bucket.objects.size, 0);
});
