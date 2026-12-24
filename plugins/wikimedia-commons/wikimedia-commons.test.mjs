import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { steadily } from 'openfilm/service';
import commons from './wikimedia-commons.mjs';

/** A fake Commons (its API and its files) on 127.0.0.1: `reply` answers each request; `seen` keeps them. */
let server, base;
let reply = () => [404, {}];
const seen = [];
const first = steadily.first;

before(async () => {
  server = createServer(async (req, res) => {
    const call = { method: req.method, url: new URL(req.url, 'http://x'), headers: req.headers };
    seen.push(call);
    const [status, body, type = 'application/json'] = await reply(call);
    res.writeHead(status, { 'content-type': type }).end(Buffer.isBuffer(body) ? body : JSON.stringify(body));
  });
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  base = `http://127.0.0.1:${server.address().port}`;
  process.env.OPENFILM_WIKIMEDIA_COMMONS_URL = base;
  steadily.first = 1;
});
after(() => { server.close(); steadily.first = first; });
beforeEach(() => { seen.length = 0; });

const said = [];
const ctx = () => ({ key: '', root: '/project', signal: new AbortController().signal, say: (s) => said.push(s), read: async () => new Uint8Array() });

/** A JPEG header saying its size. */
const jpeg = (w, h) => Buffer.from([0xff, 0xd8, 0xff, 0xc0, 0x00, 0x11, 0x08, h >> 8, h & 255, w >> 8, w & 255, 0x03, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);

const LICENCES = {
  pd: ['pd', 'Public domain'],
  by: ['cc-by-4.0', 'CC BY 4.0', 'https://creativecommons.org/licenses/by/4.0'],
  sa: ['cc-by-sa-4.0', 'CC BY-SA 4.0', 'http://creativecommons.org/licenses/by-sa/4.0'],
  odd: ['gfdl', 'GFDL'],
};
const meta = (licence, artist, more = {}) => {
  const [License, LicenseShortName, LicenseUrl] = LICENCES[licence];
  return Object.fromEntries(Object.entries({ License, LicenseShortName, LicenseUrl, Artist: artist, ...more }).filter(([, v]) => v).map(([k, value]) => [k, { value }]));
};
/** A picture of Commons as its API says it: a small one says of its thumbnail the width it was asked for. */
const picture = (index, name, licence, { artist = 'Ann', w = 4000, h = 3000, mime = 'image/jpeg', more } = {}) => ({
  index, title: `File:${name}.jpg`,
  imageinfo: [{ url: `${base}/files/${name}-original.jpg`, thumburl: `${base}/files/${name}.jpg`, thumbwidth: 1920, thumbheight: Math.round(1920 * h / w), width: w, height: h, mime,
    descriptionurl: `https://commons.wikimedia.org/wiki/File:${name}.jpg`, extmetadata: meta(licence, artist, more) }],
});
const api = (call) => call.url.pathname === '/w/api.php';
const asked = () => seen.filter(api).map((c) => c.url.searchParams.get('gsrsearch'));

test('pictures: the free ones first, each with its title, author and licence; the program names itself', async () => {
  reply = (call) => {
    if (api(call)) {
      return [200, { query: { pages: [
        /* as they come, out of order; the first too small for a film, whatever Commons says of its thumbnail */
        picture(3, 'Castle_in_snow', 'by', { artist: '<a href="//commons.wikimedia.org/wiki/User:Ann" title="User:Ann">Ann &amp; Bo</a> (<a href="/wiki/User_talk:Ann">talk</a> · <a href="/x">contribs</a>) from Lübeck' }),
        picture(1, 'Tiny', 'pd', { w: 515, h: 465 }),
        picture(2, 'Castle_gate', 'pd', { artist: 'Unknown author<span style="display: none;">Unknown author</span>' }),
        picture(4, 'Unlicensed', 'odd'),
      ] } }];
    }
    return [200, jpeg(1920, 1440), 'image/jpeg'];
  };
  const result = await commons.run('image-search', { out: 'castle', prompt: 'castle: "snow" -ruin', n: 2 }, ctx());
  const search = seen.find(api).url.searchParams;
  assert.equal(search.get('gsrsearch'), 'castle snow ruin filetype:bitmap|drawing haslicense:unrestricted|attribution', 'nothing of the words is read as a sign of the search\'s own');
  assert.deepEqual([search.get('gsrnamespace'), search.get('iiurlwidth'), search.get('formatversion')], ['6', '1920', '2']);
  assert.ok(seen.length === 3 && seen.every((c) => /^OpenFilm\/\d+\.\d+\.\d+\S* \(https:\/\/openfilm\.dev;/.test(c.headers['user-agent'])), 'the files are asked for by name too');
  assert.deepEqual(result.receipt.images.map((i) => [i.src, i.credit, i.license, i.page]), [
    ['assets/image/castle.jpg', '“Castle gate”, public domain, on Wikimedia Commons', 'Public domain', 'https://commons.wikimedia.org/wiki/File:Castle_gate.jpg'],
    ['assets/image/castle_2.jpg', '“Castle in snow” by Ann & Bo from Lübeck, CC BY 4.0, on Wikimedia Commons', 'https://creativecommons.org/licenses/by/4.0', 'https://commons.wikimedia.org/wiki/File:Castle_in_snow.jpg'],
  ]);
  assert.equal(result.receipt.notes, undefined);
  assert.equal(result.index[1].from.license, 'https://creativecommons.org/licenses/by/4.0');
});

test('share-alike pictures only where the free ones are too few, and each says what its licence asks', async () => {
  reply = (call) => {
    if (!api(call)) return [200, jpeg(1920, 1080), 'image/jpeg'];
    return [200, { query: { pages: /attribution-same-license/.test(call.url.searchParams.get('gsrsearch')) ? [picture(1, 'Alike', 'sa')] : [picture(1, 'Free', 'by')] } }];
  };
  const one = await commons.run('image-search', { out: 'a', prompt: 'bridge' }, ctx());
  assert.equal(one.receipt.notes, undefined);
  assert.equal(asked().length, 1, 'enough of the free ones: nothing else is asked');
  const two = await commons.run('image-search', { out: 'a', prompt: 'bridge', n: 2 }, ctx());
  assert.deepEqual(two.receipt.images.map((i) => i.license), ['https://creativecommons.org/licenses/by/4.0', 'https://creativecommons.org/licenses/by-sa/4.0']);
  assert.equal(two.receipt.notes.length, 1);
  assert.match(two.receipt.notes[0], /^assets\/image\/a_2\.jpg: it is CC BY-SA 4\.0, which asks that what is made with it be shared under the same licence\./);
});

test('nothing found says what the search wants; a search that is busy is asked again, then said to be', async () => {
  reply = () => [200, { batchcomplete: true }];
  await assert.rejects(commons.run('image-search', { out: 'x', prompt: 'a castle on a hill, wide shot' }, ctx()), /Wikimedia Commons found nothing free to use for "a castle on a hill, wide shot"\. It looks for every word/);
  const busy = { error: { code: 'cirrussearch-too-busy-error', info: 'Search is currently too busy. Please try again later.' } };
  let times = 0;
  reply = (call) => {
    if (!api(call)) return [200, jpeg(1920, 1080), 'image/jpeg'];
    times++;
    return times === 1 ? [200, busy] : times === 2 ? [429, 'You are making too many requests', 'text/plain'] : [200, { query: { pages: [picture(1, 'Late', 'pd')] } }];
  };
  said.length = 0;
  assert.equal((await commons.run('image-search', { out: 'x', prompt: 'bridge' }, ctx())).receipt.landed, 1);
  assert.deepEqual([times, said], [3, ['Wikimedia Commons is busy: asking again for up to a minute.']]);
  seen.length = 0;
  reply = () => [200, busy];
  await assert.rejects(commons.run('image-search', { out: 'x', prompt: 'bridge' }, ctx()), /too many searches to answer right now\. Try again in a few minutes/);
  assert.equal(seen.length, 12);
  /* what is wrong with the asking itself is not asked again */
  seen.length = 0;
  reply = () => [200, { error: { code: 'cirrussearch-query-too-long', info: 'Search request is longer than the maximum allowed length.' } }];
  await assert.rejects(commons.run('image-search', { out: 'x', prompt: 'bridge' }, ctx()), /Wikimedia Commons answered: Search request is longer/);
  assert.equal(seen.length, 1);
});

test('clips: the tallest file that plays, no taller than Full HD and not too large, written to disk as it comes', async (t) => {
  /* this test's own temporary folder, to see what is left in it */
  const key = process.platform === 'win32' ? 'TEMP' : 'TMPDIR';
  const original = process.env[key];
  const kept = mkdtempSync(join(tmpdir(), 'of-commons-'));
  process.env[key] = kept;
  t.after(() => {
    if (original === undefined) delete process.env[key];
    else process.env[key] = original;
    rmSync(kept, { recursive: true, force: true });
  });
  const film = (index, name, info) => ({ index, title: `File:${name}.webm`, videoinfo: [{ url: `${base}/files/${name}.webm`, mime: 'video/webm', width: 3840, height: 2160, size: 900e6, duration: 20.02,
    descriptionurl: `https://commons.wikimedia.org/wiki/File:${name}.webm`, extmetadata: meta('by', 'Dee'), ...info }] });
  const files = (name) => [
    { src: `${base}/files/${name}-1080.webm`, type: 'video/webm; codecs="vp9, opus"', width: 1920, height: 1080, bandwidth: 4e6 },
    { src: `${base}/files/${name}-480.webm`, type: 'video/webm; codecs="vp9, opus"', width: 854, height: 480, bandwidth: 8e5 },
    { src: `${base}/files/${name}-360.mov`, type: 'video/quicktime; codecs="mp4v"', width: 640, height: 360, bandwidth: 9e5 },
  ];
  reply = (call) => {
    if (api(call)) {
      return [200, { query: { pages: [
        film(1, 'Train', { derivatives: files('Train') }),
        /* an older kind of file no page plays, with a small copy that does; and one stood upright */
        film(2, 'Old', { url: `${base}/files/Old.ogv`, mime: 'application/ogg', width: 1920, height: 1080, derivatives: files('Old').slice(1) }),
        film(3, 'Phone', { width: 1080, height: 1920, size: 5e6, derivatives: [] }),
      ] } }];
    }
    return [200, Buffer.from('webm'), 'video/webm'];
  };
  const result = await commons.run('video-search', { out: 'train', prompt: 'steam train', n: 2 }, ctx());
  assert.equal(seen.find(api).url.searchParams.get('viprop'), 'url|size|mime|extmetadata|derivatives');
  assert.deepEqual(seen.filter((c) => !api(c)).map((c) => c.url.pathname), ['/files/Train-1080.webm', '/files/Old-480.webm']);
  assert.deepEqual(result.receipt.clips.map((c) => [c.src, c.dur, c.w, c.h, c.credit]), [
    ['assets/video/train.webm', 20.02, 1920, 1080, '“Train” by Dee, CC BY 4.0, on Wikimedia Commons'],
    ['assets/video/train_2.webm', 20.02, 854, 480, '“Old” by Dee, CC BY 4.0, on Wikimedia Commons'],
  ]);
  /* put in its place, and what was kept until then is gone */
  assert.equal(readdirSync(kept).length, 1);
  await result.files[0].commit(join(kept, 'train.webm'));
  await result.cleanup();
  assert.deepEqual(readdirSync(kept), ['train.webm']);
  assert.equal(readFileSync(join(kept, 'train.webm'), 'utf8'), 'webm');
  /* a shape asked for */
  const upright = await commons.run('video-search', { out: 'train', prompt: 'steam train', orientation: 'portrait' }, ctx());
  assert.equal(upright.receipt.clips[0].page, 'https://commons.wikimedia.org/wiki/File:Phone.webm');
  await upright.cleanup();
  /* nothing that can be had: said, and nothing left behind */
  const had = reply;
  reply = (call) => (api(call) ? had(call) : [500, {}]);
  await assert.rejects(commons.run('video-search', { out: 'train', prompt: 'steam train' }, ctx()), /found no clips for "steam train"/);
  assert.deepEqual(readdirSync(kept), ['train.webm']);
});

test('looked at first: the pictures judged good before the rest, each once; then one got by its page', async () => {
  const small = (index, id, name) => { const one = picture(index, name, 'by'); one.pageid = id; one.imageinfo[0].thumburl = `${base}/thumb/${name}.jpg/500px-${name}.jpg?utm_source=commons.wikimedia.org`; return one; };
  reply = (call) => {
    if (!api(call)) return [200, jpeg(1920, 1440), 'image/jpeg'];
    if (call.url.searchParams.get('pageids')) return [200, { query: { pages: [small(1, 11, 'wave')] } }];
    const judged = call.url.searchParams.get('gsrsearch').includes('haswbstatement');
    return [200, { query: { pages: judged ? [small(1, 11, 'wave')] : [small(1, 11, 'wave'), small(2, 12, 'shore')] } }];
  };
  const { finds } = await commons.look('image-search', { prompt: 'waves', page: 1, n: 24, language: 'en' }, ctx());
  assert.equal(asked().length, 2, 'few are judged good: the rest come with them');
  assert.equal(finds[0].thumb, `${base}/thumb/wave.jpg/500px-wave.jpg`);
  assert.deepEqual(finds.map((f) => [f.pick, f.title, f.preview, f.credit.includes('Ann')]), [['11', 'wave', `${base}/thumb/wave.jpg/1280px-wave.jpg`, true], ['12', 'shore', `${base}/thumb/shore.jpg/1280px-shore.jpg`, true]]);
  seen.length = 0;
  await commons.look('image-search', { prompt: 'waves', page: 2, n: 24, language: 'en' }, ctx());
  assert.ok(asked().every((q) => !q.includes('haswbstatement')) && seen[0].url.searchParams.get('gsroffset') === '0', 'on from there, the rest from their start');
  const got = await commons.run('image-search', { out: 'wave', prompt: 'waves', n: 1, pick: '11' }, ctx());
  assert.equal(got.files.length, 1);
});
