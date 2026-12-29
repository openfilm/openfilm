import assert from 'node:assert/strict';
import fs, { mkdtempSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { createServer, get } from 'node:http';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { folderServer } from './folder-server.mjs';
import { listenLocal } from './listen-local.mjs';
import { asPlayed, readPlayed } from './open-gop.mjs';

const u32 = (...list) => { const b = Buffer.alloc(4 * list.length); list.forEach((n, i) => b.writeUInt32BE(n >>> 0, 4 * i)); return b; };
const box = (type, ...body) => { const inside = Buffer.concat(body); return Buffer.concat([u32(8 + inside.length), Buffer.from(type), inside]); };
const longBox = (type, ...body) => { const inside = Buffer.concat(body); return Buffer.concat([u32(1), Buffer.from(type), u32(0, 16 + inside.length), inside]); };
const table = (type, ...rows) => box(type, u32(0, rows.length), u32(...rows.flat()));

/* the types of HEVC's pictures: after others (1), after a key frame and shown before it, decoded with the group before
   (9) or without it (7), and the key frames themselves: one that opens a group (21), one that nothing passes (19) */
const PLAIN = 1, NEEDS = 9, OWN = 7, OPEN = 21, CLOSED = 19;
/** When each picture is shown, in the order of the file: a key frame at 9 and one at 15, two pictures before each. */
const SHOWN = [0, 3, 1, 2, 6, 4, 5, 9, 7, 8, 12, 10, 11, 15, 13, 14, 18, 16, 17];
const KEYS = [0, 7, 13];
const groups = (key, before) => SHOWN.map((_, i) => (i === 0 ? CLOSED : KEYS.includes(i) ? key : KEYS.includes(i - 1) || KEYS.includes(i - 2) ? before : PLAIN));

/**
 * A movie of pictures a few bytes long, in chunks of four and of five with sound between them; its tables name them as
 * a camera's do. `front`: its index before them. `long`: 64-bit boxes and places. `stbl`: more tables. `keys`: `stss`.
 * `early`: how many pictures sooner than their place in the file each is shown. `edits`: how long, from where. `light`:
 * how it is said to be lit. A picture lasts a tenth of a second.
 */
function movie({ types = groups(OPEN, NEEDS), shown = SHOWN, keys = KEYS, entry = 'hvc1', front = false, long = false, stbl = [], after = [], early = 0, edits = null, light = null } = {}) {
  const make = long ? longBox : box;
  const piece = (type, n) => { const body = Buffer.concat([Buffer.from([type << 1, 1]), Buffer.alloc(3 + n % 5, n + 1)]); return Buffer.concat([u32(body.length), body]); };
  /* a mark, the parameters and a message before a key frame, a mark before the others */
  const pictures = types.map((type, n) => Buffer.concat([...(type > 15 ? [35, 32, 33, 34, 39] : [35]).map((t) => piece(t, n)), piece(type, n)]));
  const chunks = [pictures.slice(0, 4), pictures.slice(4, 8), pictures.slice(8, 13), pictures.slice(13, 18), pictures.slice(18)].map((c) => Buffer.concat(c));
  const sound = Buffer.from('sound');
  const data = make('mdat', ...chunks.flatMap((c) => [c, sound]));
  const places = (at) => { const of = { pictures: [], sound: [] }; let p = at + (long ? 16 : 8); for (const c of chunks) { of.pictures.push(p); of.sound.push(p += c.length); p += sound.length; } return of; };
  const offsets = (list) => (long ? box('co64', u32(0, list.length), ...list.map((n) => u32(0, n))) : table('stco', ...list.map((n) => [n])));
  const track = (type, tables, ...more) => make('trak', box('tkhd', Buffer.alloc(84)), ...more, make('mdia', box('mdhd', u32(0, 0, 0, 100, 0, 0)), make('minf', box('vmhd', Buffer.alloc(12)), make('stbl', type, ...tables))));
  const edit = ([lasts, from]) => (long ? u32(0, lasts, from < 0 ? -1 : 0, from, 65536) : u32(lasts, from, 65536));
  const index = (at) => {
    const of = places(at), hvcC = Buffer.alloc(23);
    hvcC[21] = 3; // four bytes say how long a piece is
    const about = Buffer.alloc(78);
    about.writeUInt16BE(1920, 24);
    about.writeUInt16BE(1080, 26);
    return make('moov', box('mvhd', u32(0, 0, 0, 1000), Buffer.alloc(84)),
      track(box('stsd', u32(0, 1), box('mp4a', Buffer.alloc(28))), [table('stts', [chunks.length, 1024]), box('stsz', u32(0, sound.length, chunks.length)), table('stsc', [1, 1, 1]), offsets(of.sound)]),
      track(box('stsd', u32(0, 1), box(entry, about, box('hvcC', hvcC), ...(light ? [box('colr', Buffer.from('nclx'), Buffer.from([0, 9, 0, light, 0, 9, 0]))] : []))), [
        table('stts', [types.length, 10]), table('stss', ...keys.map((k) => [k + 1])),
        table('ctts', ...shown.map((s, i) => [1, 10 * (s - i + 1 - early)])),
        table('stsc', [1, 4, 1], [3, 5, 1], [5, 1, 1]), box('stsz', u32(0, 0, pictures.length), u32(...pictures.map((p) => p.length))),
        offsets(of.pictures), ...stbl], ...(edits ? [box('edts', box('elst', u32(long ? 1 << 24 : 0, edits.length), ...edits.map(edit)))] : [])),
      box('udta', Buffer.from('after the tracks')));
  };
  const type = box('ftyp', Buffer.from('isom'), u32(0)), last = after.length ? Buffer.concat(after) : Buffer.alloc(0);
  return front
    ? Buffer.concat([type, index(type.length + index(0).length), data, last])
    : Buffer.concat([type, data, index(type.length), last]);
}

/** The boxes of a file by their names, a track's by the way to them; reads the 64-bit ones too. */
function tree(b, at = 0, end = b.length) {
  const found = [];
  while (at < end) {
    const wide = b.readUInt32BE(at) === 1, size = wide ? Number(b.readBigUInt64BE(at + 8)) : b.readUInt32BE(at), type = b.toString('latin1', at + 4, at + 8);
    assert.ok(size >= 8 && at + size <= end, `${type} ends where its size says`);
    const body = at + (wide ? 16 : 8);
    found.push({ type, body, end: at + size, inside: ['moov', 'trak', 'mdia', 'minf', 'stbl'].includes(type) ? tree(b, body, at + size) : [] });
    at += size;
  }
  return found;
}
const under = (list, ...way) => way.reduce((boxes, type) => boxes.filter((x) => x.type === type).at(-1).inside, list);
const rows = (b, x, wide, from = x.body + 8) => Array.from({ length: b.readUInt32BE(from - 4) }, (_, i) => Array.from({ length: wide }, (_, k) => b.readUInt32BE(from + 4 * (i * wide + k))));

/** The pictures of a movie, each where its index says it is. */
function pictures(b) {
  const stbl = under(tree(b), 'moov', 'trak', 'mdia', 'minf', 'stbl'), one = (type) => stbl.find((x) => x.type === type);
  const starts = one('stco') ? rows(b, one('stco'), 1).flat() : rows(b, one('co64'), 2).map(([high, low]) => high * 2 ** 32 + low);
  const sizes = rows(b, one('stsz'), 1, one('stsz').body + 12).flat(), of = rows(b, one('stsc'), 3);
  const found = [];
  starts.forEach((at, c) => {
    const [, each] = of.filter(([first]) => first <= c + 1).at(-1);
    for (let k = 0; k < each && found.length < sizes.length; k++) { found.push(b.subarray(at, at + sizes[found.length])); at += sizes[found.length - 1]; }
  });
  return found;
}
/** The pictures a file says open a group, by its `sync` table. */
function opening(b) {
  const stbl = under(tree(b), 'moov', 'trak', 'mdia', 'minf', 'stbl'), named = (type) => stbl.filter((x) => x.type === type && b.toString('latin1', x.body + 4, x.body + 8) === 'sync');
  const kinds = named('sgpd').at(-1), [which] = named('sbgp');
  assert.deepEqual([named('sbgp').length, [...b.subarray(kinds.body + 8, kinds.end)]], [1, [0, 0, 0, 1, 0, 0, 0, 1, OPEN]]);
  let i = 0;
  const found = [];
  for (const [run, kind] of rows(b, which, 2, which.body + 12)) { if (kind) for (let k = 0; k < run; k++) found.push(i + k); i += run; }
  assert.equal(i, pictures(b).length, 'every picture is told of');
  return found;
}

const folder = (t) => { const dir = mkdtempSync(join(tmpdir(), 'openfilm-open-gop-')); t.after(() => rmSync(dir, { recursive: true, force: true })); return dir; };
let n = 0;
const save = (dir, bytes) => { const file = join(dir, `${n++}.mov`); writeFileSync(file, bytes); return file; };
const played = (file) => asPlayed(file, statSync(file));
const collect = async (of) => { const all = []; for await (const part of of) all.push(part); return Buffer.concat(all); };

test('a player is told which key frames open a group, wherever the file has its index, and finds every picture', async (t) => {
  const dir = folder(t);
  for (const front of [false, true]) for (const long of [false, true]) {
    const about = `index ${front ? 'before' : 'after'} the pictures, ${long ? 64 : 32} bits`, bytes = movie({ front, long }), file = save(dir, bytes);
    const sent = await played(file), whole = await collect(readPlayed(file, sent, 0, sent.size - 1));
    assert.equal(whole.length, sent.size, about);
    assert.deepEqual(opening(whole), [7, 13], about);
    assert.deepEqual(pictures(whole), pictures(bytes), about);
    assert.equal(pictures(bytes).length, SHOWN.length);
    /* an index before the pictures would move them by growing: the longer one comes after them */
    assert.deepEqual(tree(whole).map((x) => x.type), front ? ['ftyp', 'skip', 'mdat', 'moov'] : ['ftyp', 'mdat', 'moov'], about);
    assert.deepEqual(under(tree(whole), 'moov').map((x) => x.type), ['mvhd', 'trak', 'trak', 'udta'], about);
    assert.deepEqual(readFileSync(file), bytes, 'nothing is written');
    assert.equal(await played(file), sent, 'read once');
    /* any stretch of it, across the places where it leaves the file */
    for (let i = 0; i < 200; i++) {
      const a = Math.floor((i / 200) * sent.size), b = Math.min(sent.size - 1, a + (i * 37) % 400);
      assert.deepEqual(await collect(readPlayed(file, sent, a, b)), whole.subarray(a, b + 1), `${about}, ${a} to ${b}`);
    }
  }
});

/** The kinds of key frame a file has, closed and open: not yet which is which. */
const KINDS = box('sgpd', u32(1 << 24), Buffer.from('sync'), u32(1, 2), Buffer.from([CLOSED, OPEN]));

test('a file that only lists the kinds of key frame it has does not say which are such: it is told so', async (t) => {
  const file = save(folder(t), movie({ stbl: [KINDS] })), sent = await played(file);
  assert.deepEqual(opening(await collect(readPlayed(file, sent, 0, sent.size - 1))), [7, 13]);
});

test('key frames named apart from the first one are told too: in a table of their own, or as places to start from', async (t) => {
  const dir = folder(t);
  for (const stbl of [[table('stps', [8], [14])], [
    box('sgpd', u32(1 << 24), Buffer.from('rap '), u32(1, 1), Buffer.from([0x84])),
    box('sbgp', u32(0), Buffer.from('rap '), u32(5), u32(7, 0, 1, 1, 5, 0, 1, 1, 5, 0)),
  ]]) {
    const file = save(dir, movie({ keys: [0], stbl })), sent = await played(file);
    assert.deepEqual(opening(await collect(readPlayed(file, sent, 0, sent.size - 1))), [7, 13]);
  }
});

test('whoever drags is told where a player decodes a group more, by the clock it is sought on', async (t) => {
  const dir = folder(t);
  /* from the first picture shown before each such key frame (7 and 13) to the one after it: a player counts them all as
     one picture late, as the first in the file is, which the files with a list of edits take back */
  const told = async (options) => { const { each, slow } = await played(save(dir, movie(options))); return [each, slow.map((span) => span.map((s) => Math.round(s * 1e6) / 1e6))]; };
  const from = (s) => [0.1, [[0.7 + s, 1 + s], [1.3 + s, 1.6 + s]].map((span) => span.map((x) => Math.round(x * 1e6) / 1e6))];
  assert.deepEqual(await told(), from(0.1));
  assert.deepEqual(await told({ early: 1 }), from(0), 'the first picture shown at its place');
  for (const long of [false, true]) {
    assert.deepEqual(await told({ long, edits: [[1900, 10]] }), from(0));
    assert.deepEqual(await told({ long, edits: [[1200, 80]] }), from(-0.7), 'the start of it cut off');
    assert.deepEqual(await told({ long, edits: [[500, -1], [1900, 10]] }), from(0.5), 'nothing shown first');
    assert.deepEqual((await told({ long, edits: [[500, 10], [500, 90]] }))[1], [], 'more than one part of it: nothing is said');
  }
  const { width, height, hlg } = await played(save(dir, movie()));
  assert.deepEqual([width, height, hlg], [1920, 1080, false]);
  assert.deepEqual([(await played(save(dir, movie({ light: 18 })))).hlg, (await played(save(dir, movie({ light: 16 })))).hlg], [true, false]);
});

test('a file a player shows every picture of is sent as it is', async (t) => {
  const dir = folder(t), closed = SHOWN.map((_, i) => i);
  for (const [name, bytes] of Object.entries({
    'closed groups': movie({ types: groups(CLOSED, PLAIN), shown: closed }),
    'closed groups with pictures of their own before the key frame': movie({ types: groups(CLOSED, OWN) }),
    'H.264': movie({ entry: 'avc1' }),
    'one that names them itself': movie({ stbl: [KINDS, box('sbgp', u32(0), Buffer.from('sync'), u32(1), u32(19, 1))] }),
    'one group': movie({ keys: [0] }),
    'an index before the pictures and a last box that says no length': movie({ front: true, after: [Buffer.concat([u32(0), Buffer.from('mdat'), Buffer.from('to the end')])] }),
    'an index that tells of more pictures than there are': (() => {
      const bytes = movie({ stbl: [box('sbgp', u32(0), Buffer.from('rap '), u32(1), u32(0xffffffff, 1))] });
      bytes.writeUInt32BE(0xffffffff, bytes.lastIndexOf('stsz') + 12);
      return bytes;
    })(),
    'no index': box('mdat', Buffer.alloc(100)),
    'not a movie': Buffer.from('a file of words, called a movie by its name'),
    'nothing': Buffer.alloc(0),
  })) assert.equal(await played(save(dir, bytes)), null, name);
});

test('a damaged file never stops a request: it is sent as it is, or as long as it says', { timeout: 60_000 }, async (t) => {
  const dir = folder(t);
  let seed = 7;
  const random = (below) => { seed = (Math.imul(seed, 1103515245) + 12345) >>> 0; return Math.floor((seed / 2 ** 32) * below); };
  const check = async (bytes) => {
    const file = save(dir, bytes), sent = await played(file);
    if (sent) assert.equal((await collect(readPlayed(file, sent, 0, sent.size - 1))).length, sent.size);
    rmSync(file);
  };
  for (const front of [false, true]) {
    const whole = movie({ front, stbl: [box('sbgp', u32(0), Buffer.from('rap '), u32(2), u32(7, 0, 12, 1))] });
    for (let cut = 0; cut < whole.length; cut += 61) await check(whole.subarray(0, cut));
    const index = whole.indexOf('moov') - 4;
    for (let i = 0; i < 120; i++) {
      const bytes = Buffer.from(whole);
      for (let k = 0; k < 1 + i % 3; k++) bytes.writeUInt32BE([0, 1, 0x7fffffff, 0xffffffff, random(2 ** 32)][random(5)], index + 4 * random(Math.floor((front ? whole.indexOf('mdat') - 4 - index : whole.length - index) / 4)));
      await check(bytes);
    }
  }
});

test('a changed file is read again, and one that could not be opened is asked for again', async (t) => {
  const dir = folder(t), file = join(dir, 'camera.mov');
  writeFileSync(file, movie({ types: groups(CLOSED, OWN) }));
  assert.equal(await played(file), null);
  writeFileSync(file, movie({ front: true }));
  utimesSync(file, 1, 1); // Windows' clock may not have moved since the first
  const stat = statSync(file), sent = await asPlayed(file, stat);
  assert.ok(sent);
  const bytes = readFileSync(file), other = join(dir, 'late.mov');
  await assert.rejects(asPlayed(other, stat), { code: 'ENOENT' });
  writeFileSync(other, bytes);
  assert.deepEqual(await asPlayed(other, stat), sent);
});

/** A folder served to a page drawn one picture at a time, or as `options` say, and what it answers. */
async function site(t, dir, options = { everyPicture: true }) {
  const files = folderServer(dir, options), server = createServer((req, res) => { const { pathname, searchParams } = new URL(req.url, 'http://local'); if (!files(req, res, pathname, searchParams)) res.writeHead(403).end(); });
  const port = await listenLocal(server);
  t.after(() => new Promise((done) => { server.close(done); server.closeAllConnections(); }));
  const ask = (path, headers = {}, method = 'GET') => new Promise((done, fail) => {
    const req = get({ host: '127.0.0.1', port, path, headers, method, agent: false }, async (res) => done({ status: res.statusCode, headers: res.headers, body: await collect(res) }));
    req.on('error', fail);
  });
  return { ask, port };
}

test('a <video> drawn one picture at a time is sent the file its player needs, in ranges as one file; a script reads the file as it is', async (t) => {
  const dir = folder(t), bytes = movie({ front: true });
  for (const name of ['camera.mov', 'phone.mp4', 'words.txt']) writeFileSync(join(dir, name), bytes);
  writeFileSync(join(dir, 'closed.mp4'), movie({ types: groups(CLOSED, OWN) }));
  const { ask } = await site(t, dir), video = { 'sec-fetch-dest': 'video' };
  const sent = await played(join(dir, 'camera.mov')), whole = await collect(readPlayed(join(dir, 'camera.mov'), sent, 0, sent.size - 1));
  for (const path of ['/camera.mov', '/phone.mp4']) {
    const full = await ask(path, video);
    assert.deepEqual([full.status, full.headers['content-length'], full.body], [200, String(sent.size), whole]);
    for (const [range, from, to] of [['bytes=0-', 0, sent.size - 1], ['bytes=30-900', 30, 900], [`bytes=${bytes.length - 9}-${bytes.length + 9}`, bytes.length - 9, bytes.length + 9],
      [`bytes=${sent.size - 40}-`, sent.size - 40, sent.size - 1], ['bytes=-25', sent.size - 25, sent.size - 1], [`bytes=10-${sent.size + 500}`, 10, sent.size - 1]]) {
      const part = await ask(path, { ...video, range });
      assert.deepEqual([part.status, part.headers['content-range'], part.headers['content-length'], part.body],
        [206, `bytes ${from}-${to}/${sent.size}`, String(to - from + 1), whole.subarray(from, to + 1)], `${path} ${range}`);
    }
    const past = await ask(path, { ...video, range: `bytes=${sent.size}-` });
    assert.deepEqual([past.status, past.headers['content-range']], [416, `bytes */${sent.size}`]);
    assert.deepEqual([(await ask(path, video, 'HEAD')).status, full.headers['x-openfilm-media-id']], [200, (await ask(path)).headers['x-openfilm-media-id']]);
    /* a script counts places in the file (the preview's own reader of pictures); `empty` is how the browser names it */
    for (const headers of [{}, { 'sec-fetch-dest': 'empty' }]) {
      assert.deepEqual((await ask(path, headers)).body, bytes);
      const part = await ask(path, { ...headers, range: 'bytes=8-19' });
      assert.deepEqual([part.headers['content-range'], part.body], [`bytes 8-19/${bytes.length}`, bytes.subarray(8, 20)]);
    }
  }
  assert.deepEqual((await ask('/words.txt', video)).body, bytes, 'by its name no video');
  const plain = await site(t, dir, {});
  assert.deepEqual((await plain.ask('/camera.mov', video)).body, bytes, 'unless it is asked for, the file is sent as it is');
  assert.deepEqual((await ask('/closed.mp4', video)).body, readFileSync(join(dir, 'closed.mp4')));
});

test('a page asks where a video is slow to seek at its own address, and is never sent the file for it', async (t) => {
  const dir = folder(t), about = { 'x-openfilm-ask': 'seeks' };
  for (const name of ['camera.mov', 'phone.mp4', 'words.txt']) writeFileSync(join(dir, name), movie());
  writeFileSync(join(dir, 'closed.mp4'), movie({ types: groups(CLOSED, OWN) }));
  const { each, slow } = await played(join(dir, 'camera.mov')), said = { each, slow };
  const answers = async ({ ask }, paths = ['/camera.mov', '/phone.mp4', '/closed.mp4', '/words.txt']) => Promise.all(paths.map(async (path) => {
    const { status, headers, body } = await ask(path, about);
    assert.deepEqual([status, headers['content-type']], [200, 'application/json'], path);
    return JSON.parse(body);
  }));
  assert.equal(slow.length, 2);
  assert.deepEqual(await answers(await site(t, dir)), [said, said, null, null]);
  assert.deepEqual(await answers(await site(t, dir, {})), [null, null, null, null], 'where the file is sent as it is');
  /* a host may say so of some videos, by what they are and how they are asked for */
  const asked = [], some = await site(t, dir, { everyPicture: (video, query) => { asked.push([video.width, video.height, video.hlg]); return !query?.has('own'); } });
  assert.deepEqual(await answers(some, ['/camera.mov', '/camera.mov?own', '/closed.mp4']), [said, null, null]);
  const sizes = await Promise.all(['/camera.mov', '/camera.mov?own'].map(async (path) => (await some.ask(path, { 'sec-fetch-dest': 'video' })).body.length));
  assert.deepEqual(sizes, [(await played(join(dir, 'camera.mov'))).size, movie().length]);
  assert.deepEqual(asked, Array(4).fill([1920, 1080, false]));
});

test('a player that leaves closes the file it was reading', { timeout: 10_000 }, async (t) => {
  const dir = folder(t), file = join(dir, 'camera.mov');
  writeFileSync(file, movie({ after: [box('free', Buffer.alloc(16 << 20))] }));
  const streams = [], create = fs.createReadStream;
  const mocked = t.mock.method(fs, 'createReadStream', (...args) => { const stream = create(...args); streams.push(stream); return stream; });
  syncBuiltinESMExports();
  t.after(() => { mocked.mock.restore(); syncBuiltinESMExports(); });
  const { port } = await site(t, dir);
  for (const headers of [{}, { range: `bytes=5-${(16 << 20) - 1}` }]) {
    await new Promise((done, fail) => get({ host: '127.0.0.1', port, path: '/camera.mov', headers: { 'sec-fetch-dest': 'video', ...headers }, agent: false }, (res) => {
      res.on('error', () => {});
      res.once('data', () => { res.destroy(); done(); });
    }).on('error', fail));
    const last = streams.at(-1);
    if (!last.closed) await new Promise((done) => last.once('close', done));
    assert.ok(streams.every((s) => s.closed), 'none is left open');
  }
  assert.ok(streams.length >= 2);
});
