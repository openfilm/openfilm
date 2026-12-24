import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import pixabay from './pixabay.mjs';

const KEY = 'pixabay-test-key-0123456789';
/** A fake Pixabay (its API and its picture files) on 127.0.0.1: `reply` answers each request; `seen` keeps them. */
let server, base;
let reply = () => [404, {}];
const seen = [];

before(async () => {
  server = createServer(async (req, res) => {
    const call = { method: req.method, url: new URL(req.url, 'http://x'), headers: req.headers };
    seen.push(call);
    const [status, body, type = 'application/json'] = await reply(call);
    res.writeHead(status, { 'content-type': type }).end(Buffer.isBuffer(body) ? body : typeof body === 'string' ? body : JSON.stringify(body));
  });
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  base = `http://127.0.0.1:${server.address().port}`;
  process.env.OPENFILM_PIXABAY_URL = base;
});
after(() => server.close());

const ctx = (model) => ({ key: KEY, model, root: '/project', signal: new AbortController().signal, say: () => {}, read: async () => new Uint8Array() });

function png(w, h) {
  const b = Buffer.alloc(33);
  b.writeUInt32BE(0x89504e47, 0);
  b.writeUInt32BE(w, 16);
  b.writeUInt32BE(h, 20);
  return b;
}

test('pictures found with the key, the largest a key gets downloaded, each with its credit', async () => {
  reply = (call) => {
    if (call.url.pathname === '/api/') {
      return [200, { total: 2, totalHits: 2, hits: [
        { id: 7, pageURL: 'https://pixabay.com/photos/key-7/', user: 'Dee', largeImageURL: `${base}/get/7_1280.png`, webformatURL: `${base}/get/7_640.png` },
      ] }];
    }
    if (call.url.pathname === '/get/7_1280.png') return [200, png(1280, 853), 'image/png'];
    return [404, {}];
  };
  const result = await pixabay.run('image-search', { out: 'key.png', prompt: 'brass key', n: 3 }, ctx('illustration'));
  const search = seen.find((c) => c.url.pathname === '/api/').url.searchParams;
  assert.deepEqual([search.get('key'), search.get('q'), search.get('image_type'), search.get('safesearch'), search.get('per_page')], [KEY, 'brass key', 'illustration', 'true', '5']);
  assert.deepEqual(result.files.map((f) => f.path), ['assets/image/key.png']);
  assert.deepEqual(result.receipt.images[0], { src: 'assets/image/key.png', width: 1280, height: 853, source: 'web', alpha: false, credit: 'Image by Dee on Pixabay', page: 'https://pixabay.com/photos/key-7/' });
  assert.deepEqual([result.receipt.asked, result.receipt.landed], [3, 1]);
});

test('photos unless the person chose otherwise; a long prompt is cut to what Pixabay takes, and said', async () => {
  seen.length = 0;
  reply = (call) => call.url.pathname === '/api/' ? [200, { hits: [{ pageURL: 'p', user: 'u', largeImageURL: `${base}/get/1.png` }] }] : [200, png(4, 4), 'image/png'];
  const result = await pixabay.run('image-search', { out: 'x', prompt: 'a'.repeat(120) }, ctx());
  const search = seen.find((c) => c.url.pathname === '/api/').url.searchParams;
  assert.equal(search.get('image_type'), 'photo');
  assert.equal(search.get('q').length, 100);
  assert.equal(search.get('per_page'), '3');
  assert.equal(result.receipt.notes.length, 1);
});

test('a key it does not take is said like any refused key; an error echoing the key does not show it', async () => {
  reply = () => [400, '[ERROR 400] Invalid or missing API key (https://pixabay.com/api/docs/).', 'text/plain'];
  await assert.rejects(pixabay.run('image-search', { out: 'x', prompt: 'y' }, ctx()), /Pixabay did not accept your key\. Check it in Studio/);
  reply = () => [500, `failed for key=${KEY}`, 'text/plain'];
  await assert.rejects(pixabay.run('image-search', { out: 'x', prompt: 'y' }, ctx()), (e) => e.message === 'Pixabay answered 500: failed for key=•••');
});

test('clips found: footage by default, its Full HD rendition, with its length and who made it', async () => {
  seen.length = 0;
  reply = (call) => {
    if (call.url.pathname === '/api/videos/') {
      return [200, { hits: [{ pageURL: 'https://pixabay.com/videos/id-9/', duration: 8, user: 'Eva',
        videos: { large: { url: '', width: 0, height: 0 }, medium: { url: `${base}/files/9-m.mp4`, width: 1920, height: 1080 }, small: { url: `${base}/files/9-s.mp4`, width: 1280, height: 720 } } }] }];
    }
    if (call.url.pathname.startsWith('/files/')) return [200, Buffer.from('mp4'), 'video/mp4'];
    return [404, {}];
  };
  const result = await pixabay.run('video-search', { out: 'sea', prompt: 'waves at dusk' }, ctx());
  const search = seen.find((c) => c.url.pathname === '/api/videos/');
  assert.deepEqual([search.url.searchParams.get('video_type'), search.url.searchParams.get('q')], ['film', 'waves at dusk']);
  assert.deepEqual(result.receipt.clips, [{ src: 'assets/video/sea.mp4', dur: 8, w: 1920, h: 1080, source: 'web', credit: 'Video by Eva on Pixabay', page: 'https://pixabay.com/videos/id-9/' }]);
});

test('looked at first, in the person\'s language: named by its first tags, then one got by its id', async () => {
  seen.length = 0;
  const key = { id: 7, pageURL: 'https://pixabay.com/photos/key-7/', user: 'Dee', tags: 'key, brass, old, door', largeImageURL: `${base}/get/7_1280.png`, webformatURL: `${base}/get/7_640.png`, imageWidth: 4000, imageHeight: 3000 };
  reply = (call) => (call.url.pathname === '/api/' ? [200, { hits: [key] }] : [200, png(1280, 960), 'image/png']);
  const { finds, more } = await pixabay.look('image-search', { prompt: '钥匙', page: 1, n: 24, language: 'zh-CN' }, ctx());
  assert.equal(seen[0].url.searchParams.get('lang'), 'zh');
  assert.equal(more, false);
  assert.deepEqual(finds.map((f) => [f.pick, f.title, f.thumb, f.preview, f.w, f.h]), [['7', 'key, brass, old', `${base}/get/7_640.png`, `${base}/get/7_1280.png`, 4000, 3000]]);
  await pixabay.run('image-search', { out: 'key', prompt: '钥匙', n: 1, pick: '7' }, ctx());
  assert.equal(seen.filter((c) => c.url.pathname === '/api/').at(-1).url.searchParams.get('id'), '7');
});
