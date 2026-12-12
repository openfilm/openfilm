import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setImmediate } from 'node:timers/promises';
import { folderServer } from './folder-server.mjs';
import { addLinkedPlaces, changeMediaReferences, fileOf, readableFile } from './media-links.mjs';

// Junctions need no Developer Mode on Windows. Use ordinary directory links elsewhere.
const point = (link, target) => symlinkSync(target, link, process.platform === 'win32' ? 'junction' : 'dir');

async function project(t, hooks = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'openfilm-links-'));
  const old = { OPENFILM_HOME: process.env.OPENFILM_HOME, OPENFILM_SAVED: process.env.OPENFILM_SAVED };
  process.env.OPENFILM_HOME = join(dir, 'home');
  process.env.OPENFILM_SAVED = join(dir, 'saved');
  const root = join(dir, 'project'), inside = join(root, 'original'), outside = join(dir, 'project-other');
  const server = createServer();
  t.after(async () => {
    for (const [key, value] of Object.entries(old)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    if (server.listening) await new Promise(done => server.close(done));
    rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
  });
  mkdirSync(join(root, 'assets'), { recursive: true });
  mkdirSync(inside);
  mkdirSync(outside);
  writeFileSync(join(inside, 'take.mp4'), 'local');
  writeFileSync(join(outside, 'take.mp4'), 'elsewhere');
  const serve = folderServer(root, hooks);
  server.on('request', (req, res) => {
    if (!serve(req, res, req.url)) res.writeHead(403).end();
  });
  await new Promise((resolve, reject) => server.once('error', reject).listen(0, '127.0.0.1', resolve));
  const get = (path, headers) => fetch(`http://127.0.0.1:${server.address().port}/${path}`, { headers });
  return { root, inside, outside, get };
}

test('the file resolver and HTTP server check junctions again for every request', async t => {
  const { root, inside, outside, get } = await project(t);
  const link = join(root, 'assets', 'footage'), path = 'assets/footage/take.mp4';
  point(link, inside);
  assert.equal(fileOf(root, 'film.html', path), join(root, path));
  assert.equal(await (await get(path)).text(), 'local');

  // A sibling whose name starts with the project name is still outside it.
  unlinkSync(link);
  point(link, outside);
  assert.throws(() => fileOf(root, 'film.html', path), /link out/);
  assert.equal((await get(path)).status, 403);
  addLinkedPlaces([outside]);
  assert.equal(fileOf(root, 'film.html', path), join(root, path));
  const response = await get(path, { range: 'bytes=2-5' });
  assert.equal(response.status, 206);
  assert.equal(response.headers.get('content-range'), 'bytes 2-5/9');
  assert.equal(await response.text(), 'sewh');

  point(join(root, 'other'), outside);
  assert.throws(() => fileOf(root, 'film.html', 'other/take.mp4'), /link out/);
  assert.equal((await get('other/take.mp4')).status, 403);
});

test('a junction redirected while media is prepared cannot serve the new external file', async t => {
  let preparations = 0, swaps = 0;
  const { root, inside, outside, get } = await project(t, {
    async prepare() {
      preparations++;
      await setImmediate();
      unlinkSync(link);
      point(link, outside);
    },
    swap() { swaps++; },
  });
  const link = join(root, 'assets', 'footage');
  point(link, inside);
  const response = await get('assets/footage/take.mp4');
  assert.equal(response.status, 403);
  assert.equal(await response.text(), '');
  assert.equal(preparations, 1);
  assert.equal(swaps, 0);
});

test('after preparation a restored file takes precedence over the linked source and supplies fresh range metadata', async t => {
  let source;
  const { root, outside, get } = await project(t, {
    async prepare(asked, query, original) {
      source = original;
      await setImmediate();
      writeFileSync(asked, 'new');
    },
  });
  const original = realpathSync.native(join(outside, 'take.mp4'));
  addLinkedPlaces([original]);
  const name = 'assets/take.mp4';
  changeMediaReferences(root, () => [{ name, to: original, directory: false, added: Date.now() }]);
  const response = await get(name, { range: 'bytes=1-' });
  assert.equal(source, original);
  assert.equal(response.status, 206);
  assert.equal(response.headers.get('content-range'), 'bytes 1-2/3');
  assert.equal(await response.text(), 'ew');
});

test('a replacement selected by swap supplies its own size and range', async t => {
  const { root, get } = await project(t, { swap: () => join(root, 'proxy.mp4') });
  writeFileSync(join(root, 'proxy.mp4'), 'replacement');
  const response = await get('original/take.mp4', { range: 'bytes=7-' });
  assert.equal(response.status, 206);
  assert.equal(response.headers.get('content-range'), 'bytes 7-10/11');
  assert.equal(await response.text(), 'ment');
});

test('Windows retries unsupported native path lookups as a pair and propagates access denial', {
  skip: process.platform !== 'win32',
}, async t => {
  const { root, inside } = await project(t);
  const file = join(inside, 'take.mp4');
  let code = 'ENOTSUP';
  t.mock.method(realpathSync, 'native', path => {
    if (path === root) return join(root, 'provider-root');
    throw Object.assign(new Error(code), { code });
  });
  assert.equal(readableFile(root, file), true);
  code = 'EACCES';
  assert.throws(() => readableFile(root, file), { code });
});
