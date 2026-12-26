/**
 * A video of the web played through out of sight by the app itself (src/browser.mjs watch), in a real Electron: one fed
 * to its page in pieces is taken down as it plays, one that is a plain file is fetched, and Studio's service finds the
 * same shots in both. No window is shown. Run after a new Electron: `node bench/web-watch.test.mjs`.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const skip = spawnSync('ffmpeg', ['-version']).status === 0 ? false : 'no ffmpeg';
/** How long each of its shots lasts (s), and where they begin (ms). */
const SHOTS = [1.8, 1.2, 2.4, 2, 1, 2.6];
const BEGIN = [0, 1800, 3000, 5400, 7400, 8400];
const page = (title, body) => `<!doctype html><meta charset="utf-8"><title>${title}</title><meta property="og:type" content="video.other"><meta property="og:title" content="${title}"><div style="width:360px;height:420px;overflow:hidden;transform:translate(90px,40px)"><video playsinline style="width:100%"${body}`;

test('a video in pieces and one that is a file are played or fetched, their shots found, and nothing of it is left open', { skip, timeout: 180_000 }, async () => {
  const scratch = await mkdtemp(join(tmpdir(), 'of-web-watch-'));
  for (const name of ['HOME', 'SHARED_HOME', 'LIBRARY', 'SAVED', 'TRASH_DIR', 'LIBRARY_CACHE']) process.env[`OPENFILM_${name}`] = join(scratch, name.toLowerCase());
  await mkdir(join(scratch, 'data'));
  const { takeApart } = await import('../../../packages/openfilm/studio/server/watched.mjs');
  const inputs = SHOTS.flatMap((d, i) => ['-f', 'lavfi', '-i', `color=c=0x${['1e5f9f', 'bd3e2e', 'eed05f', '7bdb9b', '104f39', 'f080f5'][i]}:s=360x640:r=30:d=${d}`]);
  const film = (name, ...more) => execFileSync('ffmpeg', ['-v', 'error', ...inputs, '-f', 'lavfi', '-i', 'sine=frequency=440:duration=11', '-filter_complex', `${SHOTS.map((_, i) => `[${i}:v]`).join('')}concat=n=6:v=1:a=0,format=yuv420p[v]`, '-map', '[v]', '-map', '6:a', '-c:v', 'libx264', '-profile:v', 'high', '-preset', 'veryfast', '-g', '15', '-c:a', 'aac', ...more, join(scratch, name)]);
  film('whole.mp4', '-movflags', '+faststart');
  film('pieces.mp4', '-movflags', 'frag_keyframe+empty_moov+default_base_moof');
  const pages = {
    '/pieces': page('In pieces', `></video></div><script>const ms = new MediaSource(); document.querySelector('video').src = URL.createObjectURL(ms); ms.addEventListener('sourceopen', async () => { const sb = ms.addSourceBuffer('video/mp4; codecs="avc1.64001e, mp4a.40.2"'), all = new Uint8Array(await (await fetch('/pieces.mp4')).arrayBuffer()); for (let i = 0; i < all.length; i += 60000) { sb.appendBuffer(all.slice(i, i + 60000)); await new Promise((done) => sb.addEventListener('updateend', done, { once: true })); } ms.endOfStream(); });</script>`),
    '/file': page('A file', ' src="/whole.mp4" controls></video></div>'),
    '/none': page('Nothing', ' hidden></video></div>'),
  };
  /* the films there are, by the address a page has them at */
  const films = new Map(['whole.mp4', 'pieces.mp4'].map((name) => [`/${name}`, join(scratch, name)]));
  const asked = [];
  const server = createServer(async (req, res) => {
    const at = req.url.split('?')[0];
    if (at === '/api/watched') {
      let body = '';
      for await (const part of req) body += part;
      asked.push(JSON.parse(body));
      const said = await takeApart(asked.at(-1)).catch((error) => ({ error: String(error?.message ?? error) }));
      res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(said));
    } else if (films.has(at)) {
      const all = await readFile(films.get(at)), range = /bytes=(\d+)-(\d*)/.exec(req.headers.range ?? ''), from = Number(range?.[1] ?? 0), to = Number(range?.[2] || all.length - 1);
      res.writeHead(range ? 206 : 200, { 'content-type': 'video/mp4', 'accept-ranges': 'bytes', 'content-length': to - from + 1, ...(range ? { 'content-range': `bytes ${from}-${to}/${all.length}` } : {}) }).end(all.subarray(from, to + 1));
    } else res.writeHead(pages[at] ? 200 : 404, { 'content-type': 'text/html; charset=utf-8' }).end(pages[at] ?? '');
  });
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  const { port } = server.address();
  try {
    const app = spawn(createRequire(import.meta.url)('electron'), [fileURLToPath(new URL('web-watch-main.mjs', import.meta.url))], {
      env: { ...process.env, SITE: `http://web.test:${port}`, SERVICE: `http://127.0.0.1:${port}`, DATA: join(scratch, 'data'), PAGES: '/pieces,/file,/none' }, stdio: ['ignore', 'pipe', 'ignore'],
    });
    let out = '';
    app.stdout.on('data', (part) => { out += part; });
    assert.equal(await new Promise((done) => app.on('exit', done)), 0, out);
    const [pieces, file, none, beside, away] = out.split('\n').filter((line) => line.startsWith('{"at"')).map((line) => JSON.parse(line));
    const begin = ({ got }) => got.shots.map((one) => one.at);
    assert.equal(asked[0].recorded, true);
    assert.deepEqual([begin(pieces).length, pieces.got.w, pieces.got.h, pieces.got.sound, pieces.got.title], [6, 360, 640, true, 'In pieces'], out);
    begin(pieces).forEach((at, i) => assert.ok(Math.abs(at - BEGIN[i]) <= 120, `shot ${i + 1} at ${at}, not ${BEGIN[i]}`));
    assert.ok(Math.abs(pieces.got.length - 11_000) < 200, String(pieces.got.length));
    assert.deepEqual(pieces.steps, ['seen', 'watching', 'learning']);
    assert.equal(asked[1].recorded, false);
    assert.deepEqual(begin(file), BEGIN);
    assert.deepEqual([none.got, away.got], [{ failed: 'none' }, { failed: 'left' }]);
    assert.ok(away.ms < 1500, `${away.ms} ms`);
    assert.deepEqual([begin(beside).length, beside.got.title], [6, 'In pieces'], 'one beside it is played to its end');
    for (const one of [pieces, file, none, away]) assert.deepEqual(one.left, [0, 0], one.at);
  } finally {
    server.closeAllConnections();
    await new Promise((done) => server.close(done));
    await rm(scratch, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
});
