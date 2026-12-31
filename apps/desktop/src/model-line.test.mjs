import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const dir = mkdtempSync(join(tmpdir(), 'of-model-line-'));
let noCertificate = false;
try {
  execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', join(dir, 'k.pem'), '-out', join(dir, 'c.pem'), '-days', '2', '-subj', '/CN=localhost'], { stdio: 'ignore' });
} catch { noCertificate = 'no openssl here to make a certificate with'; }
process.on('exit', () => rmSync(dir, { recursive: true, force: true }));

/* In a process of its own: the module sets the process's fetch. A TLS service behind a line that can go dead without a word. */
const PROGRAM = `
import http2 from 'node:http2'; import http from 'node:http'; import net from 'node:net'; import { readFileSync } from 'node:fs';
const [dir, module, proxied] = process.argv.slice(1);
const service = http2.createSecureServer({ key: readFileSync(dir + '/k.pem'), cert: readFileSync(dir + '/c.pem') }, (q, r) => {
  let n = 0; q.on('error', () => {}); q.on('data', d => { n += d.length; });
  q.on('end', () => setTimeout(() => { try { r.writeHead(200); r.end(String(n)); } catch {} }, Number(q.headers['x-think'] ?? 0)));
});
const listen = s => new Promise(done => s.listen(0, '127.0.0.1', () => done(s.address().port)));
const servicePort = await listen(service);
const lines = [];
const line = net.createServer(a => {
  const b = net.connect(servicePort, '127.0.0.1'), own = { dead: false }; lines.push(own);
  a.on('data', d => { if (!own.dead) b.write(d); }); b.on('data', d => { if (!own.dead) a.write(d); });
  a.on('error', () => {}); b.on('error', () => {}); a.on('close', () => b.destroy());
});
const port = await listen(line);
if (proxied === 'proxy') {
  const proxy = http.createServer();
  proxy.on('connect', (q, s, head) => { const u = net.connect(port, '127.0.0.1', () => { s.write('HTTP/1.1 200 OK\\r\\n\\r\\n'); if (head.length) u.write(head); s.pipe(u).pipe(s); }); u.on('error', () => s.destroy()); s.on('error', () => u.destroy()); s.on('close', () => u.destroy()); });
  process.env.HTTPS_PROXY = process.env.https_proxy = 'http://127.0.0.1:' + await listen(proxy);
}
const { modelLine } = await import(module);
const model = modelLine({ waitMs: 30_000, pingMs: 200, silentMs: 1200 });
const ask = async (think = 0) => {
  const at = Date.now();
  try { const r = await fetch('https://localhost:' + port + '/', { method: 'POST', body: 'x'.repeat(300_000), headers: { 'x-think': String(think) } }); return { said: await r.text(), ms: Date.now() - at, lines: lines.length }; }
  catch (e) { return { failed: e.cause?.code ?? e.name, ms: Date.now() - at, lines: lines.length }; }
};
const kill = () => lines.forEach(l => { l.dead = true; });
const out = { first: await ask(), quiet: await ask(3000) };
kill(); out.dead = await ask(); out.next = await ask();
kill(); model.renew(); out.renewed = await ask();
console.log(JSON.stringify(out)); process.exit();
`;

for (const way of ['direct', 'proxy']) {
  test(`a connection that went dead is given up and the next request goes on a new one (${way})`, { timeout: 30_000, skip: noCertificate }, async () => {
    const env = { ...process.env, NODE_TLS_REJECT_UNAUTHORIZED: '0', NO_PROXY: '', no_proxy: '', HTTPS_PROXY: '', https_proxy: '', HTTP_PROXY: '', http_proxy: '' };
    const child = spawn(process.execPath, ['--input-type=module', '-e', PROGRAM, dir, new URL('./model-line.mjs', import.meta.url).href, way], { env });
    let text = '', errors = '';
    child.stdout.on('data', (d) => { text += d; });
    child.stderr.on('data', (d) => { errors += d; });
    await new Promise((done) => child.on('close', done));
    assert.ok(text, errors);
    const { first, quiet, dead, next, renewed } = JSON.parse(text);
    assert.deepEqual([first.said, first.lines], ['300000', 1]);
    assert.deepEqual([quiet.said, quiet.lines], ['300000', 1], 'a service thinking longer than that is left alone');
    assert.equal(dead.failed, 'ETIMEDOUT');
    assert.ok(dead.ms < 6000, `given up after ${dead.ms} ms, not after the 30 s a service may think`);
    assert.deepEqual([next.said, next.lines], ['300000', 2]);
    assert.deepEqual([renewed.said, renewed.lines], ['300000', 3], 'renewed, it does not wait for the dead one');
  });
}
