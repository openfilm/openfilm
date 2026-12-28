import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, beforeEach, test } from 'node:test';
import { downloadModel, forgetDownload, patience } from './model-download.mjs';

const model = randomBytes(900_000), sha256 = createHash('sha256').update(model).digest('hex'), bytes = model.length;
/** What the next requests get, in turn: the last one stays. @type {((req: import('node:http').IncomingMessage, res: import('node:http').ServerResponse) => void)[]} */
let answers = [];
/** @type {string[]} */
let asked = [];
const server = createServer((req, res) => {
  asked.push(`${req.url} ${req.headers.range ?? 'whole'}`);
  (answers.length > 1 ? answers.shift() : answers[0])(req, res);
});
let host = '', dir = '', to = '';

/** The file from where it is asked for on, breaking off after `cut` bytes, or falling silent there. */
const serve = ({ cut = Infinity, silent = false, ranges = true, body = model } = {}) => (req, res) => {
  const from = ranges ? Number(/bytes=(\d+)-/.exec(req.headers.range ?? '')?.[1] ?? 0) : 0;
  const rest = body.subarray(from);
  res.writeHead(from ? 206 : 200, { 'content-length': rest.length, ...(from ? { 'content-range': `bytes ${from}-${body.length - 1}/${body.length}` } : {}) });
  if (rest.length <= cut) { res.end(rest); return; }
  res.write(rest.subarray(0, cut), () => { if (!silent) setTimeout(() => res.destroy(), 20); });
};
const status = (code) => (req, res) => { res.writeHead(code); res.end(); };
const get = (o = {}) => downloadModel({ urls: [`${host}/ours`, `${host}/publisher`], to, bytes, sha256, ...o });

before(async () => { await new Promise((done) => server.listen(0, '127.0.0.1', () => done(undefined))); host = `http://127.0.0.1:${server.address().port}`; });
after(() => { server.closeAllConnections(); server.close(); });
beforeEach((t) => {
  patience.waitsMs = [5, 5]; patience.stallMs = 5000; asked = [];
  dir = mkdtempSync(join(tmpdir(), 'model-download-')); to = join(dir, 'm.onnx');
  t.after?.(() => rmSync(dir, { recursive: true, force: true }));
});
const whole = () => { assert.deepEqual(readFileSync(to), model); assert.deepEqual(readdirSync(dir), ['m.onnx'], 'nothing else is left'); };

test('a line that breaks again and again still brings the file, each try going on where the last one stopped', async () => {
  answers = [serve({ cut: 300_000 })];
  const seen = [];
  await get({ progress: (n) => seen.push(n) });
  whole();
  assert.equal(asked[0], '/ours whole');
  assert.ok(asked.length >= 3 && asked.slice(1).every((a) => /^\/ours bytes=\d+-$/.test(a)), asked.join(', '));
  assert.ok(seen.every((n, i) => !i || n >= seen[i - 1]), 'how far it is never goes back');
  assert.equal(seen.at(-1), bytes);
});

test('the publisher is asked where ours has no such file, and goes on with what ours had brought', async () => {
  answers = [status(404), serve()];
  await get();
  whole();
  assert.deepEqual(asked, ['/ours whole', '/publisher whole'], 'a file that is not there is not asked for again');
  rmSync(to); asked = [];
  answers = [serve({ cut: 100_000 }), status(503), status(503), serve()];
  await get();
  whole();
  assert.match(asked.at(-1), /^\/publisher bytes=\d+-$/);
});

test('what came of a download that failed or was stopped is gone on with the next time', async () => {
  answers = [serve({ cut: 200_000 }), status(503)];
  await assert.rejects(get(), /127\.0\.0\.1:\d+: answered 503; 127\.0\.0\.1:\d+: answered 503/);
  assert.deepEqual(readdirSync(dir), ['m.onnx.part']);
  asked = []; answers = [serve({ cut: 100_000, silent: true })];
  const stop = new AbortController();
  await assert.rejects(get({ signal: stop.signal, progress: (n) => { if (n >= 250_000) stop.abort(); } }));
  assert.deepEqual(readdirSync(dir), ['m.onnx.part']);
  asked = []; answers = [serve()];
  await get();
  whole();
  assert.equal(asked.length, 1);
  assert.ok(Number(/bytes=(\d+)-/.exec(asked[0])[1]) >= 250_000);
});

test('the part a process that died had brought is taken over, one of a live process never is', async () => {
  writeFileSync(`${to}.part-999999999`, model.subarray(0, 400_000));
  writeFileSync(`${to}.part-${process.ppid}`, model.subarray(0, 500_000));
  answers = [serve()];
  await get();
  assert.deepEqual(asked, ['/ours bytes=400000-']);
  assert.deepEqual(readdirSync(dir).sort(), ['m.onnx', `m.onnx.part-${process.ppid}`]);
});

test('an address that falls silent is given up, not waited for without end', async () => {
  patience.stallMs = 150;
  answers = [serve({ cut: 100_000, silent: true }), serve()];
  await get();
  whole();
  answers = [() => {}]; rmSync(to);
  patience.waitsMs = [];
  await assert.rejects(get(), /nothing came for 0\.15 s/);
});

test('kept bytes of another file are thrown away and the file begun anew', async () => {
  writeFileSync(`${to}.part`, randomBytes(300_000));
  answers = [serve()];
  await get();
  whole();
  assert.deepEqual(asked, ['/ours bytes=300000-', '/ours whole']);
  rmSync(to); asked = [];
  writeFileSync(`${to}.part`, model.subarray(0, 300_000));
  answers = [serve({ ranges: false })];
  await get();
  whole();
  assert.equal(asked.length, 1, 'a host that knows no ranges sends the whole, which replaces what there was');
});

test('a page that is not the file, or another file, is never put in place', async () => {
  answers = [(req, res) => res.end('<html>Sign in to this network</html>')];
  await assert.rejects(get(), /a file of another size/);
  assert.deepEqual(readdirSync(dir), []);
  assert.equal(asked.length, 2, 'each address once');
  answers = [serve({ body: randomBytes(bytes) })];
  await assert.rejects(get(), /SHA-256 checksum mismatch/);
  assert.deepEqual(readdirSync(dir), []);
});

test('a file listed without a size comes whole or not at all, and a kept part can be forgotten', async () => {
  answers = [serve({ cut: 100_000 }), serve()];
  await downloadModel({ urls: [`${host}/ours`], to });
  whole();
  assert.deepEqual(asked, ['/ours whole', '/ours whole']);
  writeFileSync(`${to}.part`, 'some');
  await forgetDownload(to);
  assert.equal(existsSync(`${to}.part`), false);
});
