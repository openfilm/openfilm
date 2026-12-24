import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { steadily } from 'openfilm/service';
import nasa from './nasa.mjs';

/** A fake library of NASA's (its API and its files) on 127.0.0.1: `reply` answers each request; `seen` keeps them. */
let server, base;
let reply = () => [404, {}];
const seen = [];
const first = steadily.first;

before(async () => {
  server = createServer(async (req, res) => {
    const call = { method: req.method, url: new URL(req.url, 'http://x'), headers: req.headers };
    seen.push(call);
    const [status, body, type = 'application/json', length] = await reply(call);
    const sent = Buffer.isBuffer(body) ? body : JSON.stringify(body);
    res.writeHead(status, { 'content-type': type, 'content-length': length ?? Buffer.byteLength(sent) });
    res.end(call.method === 'HEAD' ? undefined : sent);
  });
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  base = `http://127.0.0.1:${server.address().port}`;
  process.env.OPENFILM_NASA_URL = base;
  steadily.first = 1;
});
after(() => { server.close(); steadily.first = first; });
beforeEach(() => { seen.length = 0; });

const ctx = () => ({ key: '', root: '/project', signal: new AbortController().signal, say: () => {}, read: async () => new Uint8Array() });
const jpeg = (w, h) => Buffer.from([0xff, 0xd8, 0xff, 0xc0, 0x00, 0x11, 0x08, h >> 8, h & 255, w >> 8, w & 255, 0x03, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);

const TERMS = 'https://www.nasa.gov/nasa-brand-center/images-and-media/';
/** Something of the library, with a picture's sizes: `sizes` by name, a width or null for one it does not say. */
const item = (nasa_id, data = {}, sizes = {}) => ({
  data: [{ nasa_id, title: nasa_id, center: 'JSC', media_type: 'image', ...data }],
  links: Object.entries(sizes).map(([name, width]) => ({ href: `${base}/files/${nasa_id}~${name}.${name === 'orig' ? 'png' : 'jpg'}`, render: 'image', ...(width ? { width, height: Math.round(width * 0.75) } : {}) })),
});
const listed = (...items) => [200, { collection: { items } }];
const files = () => seen.filter((c) => c.method === 'GET' && c.url.pathname.startsWith('/files/')).map((c) => c.url.pathname.slice(7));

test('pictures: each as wide as a film needs, credited as NASA says it, with what may be done with it', async () => {
  reply = (call) => {
    if (call.url.pathname === '/search') {
      return listed(
        item('moon 1', { photographer: 'N/A' }, { orig: 5568, large: 1920, medium: 1280, small: 640 }),
        /* only a small copy and an original that does not say its size: the original, unless it is too heavy */
        item('dunes', { center: 'JPL', description: 'Sand on Mars.\n<b>Image Credit:</b> NASA/JPL-Caltech/MSSS. <a href="x">Read more</a>' }, { orig: null, small: 640 }),
        item('heavy', { center: 'HQ' }, { orig: null, small: 640 }),
        item('theirs', { description: 'A rocket. Copyright 2020 Somebody Else' }, { large: 1920 }),
      );
    }
    if (call.method === 'HEAD') return [200, Buffer.alloc(0), 'image/png', call.url.pathname.includes('heavy') ? 90 << 20 : 3 << 20];
    return [200, jpeg(1920, 1440), 'image/jpeg'];
  };
  const result = await nasa.run('image-search', { out: 'space', prompt: 'moon', n: 4 }, ctx());
  const search = seen[0].url.searchParams;
  assert.deepEqual([search.get('q'), search.get('media_type'), seen.some((c) => c.headers.authorization)], ['moon', 'image', false]);
  assert.deepEqual(files(), ['moon%201~large.jpg', 'dunes~orig.png', 'heavy~small.jpg'], 'what speaks of a copyright is left out');
  assert.deepEqual(result.receipt.images.map((i) => [i.credit, i.license, i.page]), [
    ['NASA/JSC', TERMS, 'https://images.nasa.gov/details/moon%201'],
    ['NASA/JPL-Caltech/MSSS', TERMS, 'https://images.nasa.gov/details/dunes'],
    ['NASA', TERMS, 'https://images.nasa.gov/details/heavy'],
  ]);
  assert.deepEqual([result.receipt.asked, result.receipt.landed, result.receipt.notes], [4, 3, undefined]);
});

test('clips: Full HD where it is not too heavy, one with only a small file last, and someone named beside NASA said', async () => {
  const SIZES = { talk: { large: 900, medium: 400, orig: 700, small: 90 }, launch: { orig: 105, large: 20, medium: 15, small: 7 }, view: { orig: 60, medium: 130, small: 30 } };
  reply = (call) => {
    if (call.url.pathname === '/search') return listed(item('talk', { center: 'HQ' }), item('launch', { center: 'KSC', photographer: 'Rocket Works' }), item('view'));
    const asset = call.url.pathname.match(/^\/asset\/(\w+)$/)?.[1];
    if (asset) return [200, { collection: { items: [...Object.keys(SIZES[asset]), 'mobile'].map((k) => ({ href: `${base}/files/${asset}~${k}.mp4` })) } }];
    const [, id, kind] = call.url.pathname.match(/^\/files\/(\w+)~(\w+)\.mp4$/);
    return call.method === 'HEAD' ? [200, Buffer.alloc(0), 'video/mp4', SIZES[id][kind] * 1e6] : [200, Buffer.from('mp4'), 'video/mp4'];
  };
  const result = await nasa.run('video-search', { out: 'launch', prompt: 'rocket launch', n: 3 }, ctx());
  assert.deepEqual(files(), ['launch~large.mp4', 'view~orig.mp4', 'talk~small.mp4']);
  assert.deepEqual(result.receipt.clips.map((c) => [c.src, c.credit]), [
    ['assets/video/launch.mp4', 'Rocket Works, NASA/KSC'], ['assets/video/launch_2.mp4', 'NASA/JSC'], ['assets/video/launch_3.mp4', 'NASA'],
  ]);
  assert.equal(result.receipt.notes.length, 1);
  assert.match(result.receipt.notes[0], /^assets\/video\/launch\.mp4: Rocket Works is named beside NASA, so it may be theirs/);
  await result.cleanup();
  seen.length = 0;
  await assert.rejects(nasa.run('video-search', { out: 'x', prompt: 'rocket', orientation: 'portrait' }, ctx()), /does not say what shape its clips are/);
  assert.equal(seen.length, 0);
});

test('nothing found says what the search wants', async () => {
  reply = () => listed();
  await assert.rejects(nasa.run('image-search', { out: 'x', prompt: 'a lone astronaut walking at dusk' }, ctx()), /NASA found nothing for "a lone astronaut walking at dusk"\. It looks for every word/);
});

test('looked at first: small pictures with whose they are, a clip\'s small file, nothing downloaded; then one got by its id', async () => {
  reply = (call) => {
    if (call.url.pathname === '/search') {
      const id = call.url.searchParams.get('nasa_id');
      const all = [item('moon 1', { title: 'The Moon', photographer: 'N/A' }, { large: 1920, medium: 1280, small: 640, thumb: 320 }), item('theirs', { description: 'Copyright 2020 Somebody Else' }, { large: 1920 })];
      return [200, { collection: { items: id ? all.filter((i) => i.data[0].nasa_id === id) : all, links: [{ rel: 'next', href: 'x' }] } }];
    }
    return [200, jpeg(1920, 1440), 'image/jpeg'];
  };
  const { finds, more } = await nasa.look('image-search', { prompt: 'moon', page: 2, n: 24, language: 'en' }, ctx());
  assert.deepEqual(['q', 'page', 'page_size', 'media_type'].map((k) => seen[0].url.searchParams.get(k)), ['moon', '2', '24', 'image']);
  assert.equal(more, true);
  assert.deepEqual(finds.map((f) => [f.pick, f.title, f.thumb, f.preview, f.w, f.license]), [['moon 1', 'The Moon', `${base}/files/moon%201~small.jpg`, `${base}/files/moon%201~medium.jpg`, 1920, TERMS]]);
  assert.deepEqual(files(), []);
  const got = await nasa.run('image-search', { out: 'moon', prompt: 'moon', n: 1, pick: 'moon 1' }, ctx());
  assert.equal(got.files.length, 1);
  assert.deepEqual(files(), ['moon%201~large.jpg']);
});
