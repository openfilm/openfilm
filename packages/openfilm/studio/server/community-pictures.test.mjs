import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createServer } from 'node:http';
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { communityPictures, jpegShape } from './community-pictures.mjs';

/* a picture large enough that ffmpeg takes a while to draw it (decoding it three times) */
async function bigPicture(/** @type {string} */ scratch) {
  const file = join(scratch, 'big.png');
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=4000x3000', '-frames:v', '1', '-y', file], { windowsHide: true });
  return readFile(file);
}

/* a picture host on this computer: each request counted; `hold` answers none */
async function host(/** @type {Buffer} */ bytes, { hold = false } = {}) {
  const asked = [];
  /** @type {Set<import('node:http').ServerResponse>} */
  const held = new Set();
  const server = createServer((req, res) => {
    asked.push(req.url);
    if (hold) { held.add(res); return; }
    res.writeHead(200, { 'content-type': 'image/png', 'content-length': bytes.length });
    res.end(bytes);
  });
  await new Promise((done) => server.listen(0, '127.0.0.1', () => done(undefined)));
  const { port } = /** @type {import('node:net').AddressInfo} */ (server.address());
  return {
    at: (/** @type {string} */ name) => `http://127.0.0.1:${port}/${name}`,
    asked,
    async close() { for (const res of held) res.destroy(); server.closeAllConnections(); await new Promise((done) => server.close(() => done(undefined))); },
  };
}

test('a picture is fetched once, drawn, kept with its look, and read from the folder by the next Studio', async () => {
  const scratch = await mkdtemp(join(tmpdir(), 'of-pictures-'));
  const pictureHost = await host(execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=c=0x336699:size=64x36', '-frames:v', '1', '-f', 'image2pipe', '-vcodec', 'png', '-'], { windowsHide: true }));
  try {
    const folder = join(scratch, 'community-pictures');
    const pictures = communityPictures(folder);
    const [one, two] = await Promise.all([pictures.picture('film:a.b@1', pictureHost.at('poster'), { versioned: true }), pictures.picture('film:a.b@1', pictureHost.at('poster'), { versioned: true })]);
    assert.ok(one && one[0] === 0xff && one[1] === 0xd8, 'a JPEG');
    assert.deepEqual(two, one, 'asked twice at once: fetched once');
    assert.equal(pictureHost.asked.length, 1);
    const look = await pictures.lookOf('film:a.b@1');
    assert.match(String(look?.color), /^#[0-9a-f]{6}$/);
    assert.match(String(look?.lqip), /^data:image\/jpeg;base64,/);
    assert.equal(look?.shape, 1.778, 'its shape kept with it (64x36), so a card is laid out at once');
    assert.deepEqual((await readdir(folder)).filter((f) => f.startsWith('.raw-') || f.endsWith('.part')), [], 'nothing half made is left');
    await pictures.close();

    const again = communityPictures(folder);
    assert.deepEqual(await again.picture('film:a.b@1', pictureHost.at('poster'), { versioned: true }), one);
    assert.deepEqual(await again.lookOf('film:a.b@1'), look);
    assert.equal(pictureHost.asked.length, 1, 'kept: not fetched again');
    await again.close();
  } finally {
    await pictureHost.close();
    await rm(scratch, { recursive: true, force: true });
  }
});

test('closed while a picture is drawn: ffmpeg is stopped, its file is gone when close answers, and nothing is kept or fetched after (Windows: a file ffmpeg holds cannot be removed)', { timeout: 60_000 }, async () => {
  const scratch = await mkdtemp(join(tmpdir(), 'of-pictures-'));
  const pictureHost = await host(await bigPicture(scratch));
  try {
    const folder = join(scratch, 'community-pictures');
    const pictures = communityPictures(folder);
    pictures.warm([{ key: 'film:a.big@1', address: pictureHost.at('big') }, { key: 'film:a.next@1', address: pictureHost.at('next') }, { key: 'film:a.last@1', address: pictureHost.at('last') }]);
    /* until ffmpeg reads one: its file is in the folder */
    const drawing = async () => (await readdir(folder).catch(() => [])).some((f) => f.startsWith('.raw-'));
    const since = Date.now();
    while (!(await drawing())) {
      assert.ok(Date.now() - since < 30_000, 'a picture began to be drawn');
      await new Promise((done) => setTimeout(done, 2));
    }
    await pictures.close();
    assert.deepEqual(await readdir(folder), [], 'nothing is left in its folder: no file ffmpeg read, no picture half kept');
    /* the folder can be removed at once, as a test's home is after its Studio closed */
    await rm(folder, { recursive: true });
    const asked = pictureHost.asked.length;
    pictures.warm([{ key: 'film:a.other@1', address: pictureHost.at('other') }]);
    assert.equal(await pictures.picture('film:a.other@1', pictureHost.at('other')), null);
    await new Promise((done) => setTimeout(done, 100));
    assert.equal(pictureHost.asked.length, asked, 'once closed nothing is fetched');
    assert.equal(await readdir(folder).catch(() => null), null, 'nor kept');
  } finally {
    await pictureHost.close();
    await rm(scratch, { recursive: true, force: true });
  }
});

test('closed while a picture is still coming: close answers at once', async () => {
  const scratch = await mkdtemp(join(tmpdir(), 'of-pictures-'));
  const pictureHost = await host(Buffer.alloc(0), { hold: true });
  try {
    const folder = join(scratch, 'community-pictures');
    const pictures = communityPictures(folder);
    const going = pictures.picture('film:a.slow@1', pictureHost.at('slow'), { versioned: true });
    /* an address found by reading something that never answers (an article's cover) */
    pictures.warm([{ key: 'tutorial:a/slow@1', address: () => new Promise(() => {}) }]);
    while (pictureHost.asked.length < 1) await new Promise((done) => setTimeout(done, 5));
    const since = Date.now();
    await pictures.close();
    assert.ok(Date.now() - since < 2_000, `close answered in ${Date.now() - since} ms`);
    assert.equal(await going, null);
    assert.equal(await readdir(folder).catch(() => null), null, 'nothing was kept');
  } finally {
    await pictureHost.close();
    await rm(scratch, { recursive: true, force: true });
  }
});

test("a JPEG's shape is read from its frame header, past the markers before it", () => {
  const jpeg = (/** @type {string} */ size, /** @type {string[]} */ more = []) => execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', `color=c=gray:size=${size}`, '-frames:v', '1', ...more, '-f', 'image2pipe', '-vcodec', 'mjpeg', '-'], { windowsHide: true });
  assert.equal(jpegShape(jpeg('426x884')), 0.482);
  assert.equal(jpegShape(jpeg('1280x512')), 2.5);
  assert.equal(jpegShape(jpeg('640x360', ['-metadata', 'comment=a long comment before the frame'])), 1.778);
  assert.equal(jpegShape(new Uint8Array([0xff, 0xd8, 0xff, 0xd9])), null, 'none: no frame header');
  assert.equal(jpegShape(new Uint8Array()), null);
});

test('a film\'s poster is fetched from its own address first, the service asked only when it is not there; a card is sent there while it is kept', async () => {
  const scratch = await mkdtemp(join(tmpdir(), 'of-pictures-'));
  const png = execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=c=0x336699:size=64x36', '-frames:v', '1', '-f', 'image2pipe', '-vcodec', 'png', '-'], { windowsHide: true });
  const media = await host(png);
  const service = await host(png);
  try {
    const pictures = communityPictures(join(scratch, 'community-pictures'));
    const film = { id: 'nenov.or', owner: 'nenov', shared: /** @type {const} */ (true), url: 'v1', posterFile: media.at('films/nenov/or/picture-a.jpg') };
    const [listed] = await pictures.withFilmPictures([film], () => service.at('poster'));
    const key = `film:nenov.or@${new URL(`http://x${listed?.picture}`).searchParams.get('v')}`;
    /* not kept yet: sent to its own address, and kept behind */
    const first = await pictures.keptOrAt(key, service.at('poster'), { versioned: true });
    assert.deepEqual(first, { at: media.at('films/nenov/or/picture-a.jpg') });
    let kept = null;
    for (let i = 0; i < 100 && !kept; i += 1) { await new Promise((r) => setTimeout(r, 50)); kept = await pictures.keptOrAt(key, service.at('poster'), { versioned: true }); if (kept && 'at' in kept) kept = null; }
    assert.ok(kept && 'jpeg' in kept && kept.jpeg[0] === 0xff, 'kept: from here now');
    /* a card fetches one not kept from its own address itself; once kept, from Studio */
    assert.equal(listed?.pictureAt, media.at('films/nenov/or/picture-a.jpg'));
    const [again] = await pictures.withFilmPictures([film], () => service.at('poster'));
    assert.equal(again?.pictureAt, undefined);
    assert.ok(media.asked.length >= 1);
    assert.equal(service.asked.length, 0, 'the service was not asked');
    /* one not at its own address yet: the service is asked */
    const missing = { ...film, id: 'nenov.new', posterFile: 'http://127.0.0.1:9/films/nenov/new/picture-b.jpg' };
    const [other] = await pictures.withFilmPictures([missing], () => service.at('poster'));
    const otherKey = `film:nenov.new@${new URL(`http://x${other?.picture}`).searchParams.get('v')}`;
    const waited = await pictures.picture(otherKey, service.at('poster'), { versioned: true });
    assert.ok(waited && waited[0] === 0xff);
    assert.equal(service.asked.length, 1);
    await pictures.close();
  } finally {
    await media.close();
    await service.close();
    await rm(scratch, { recursive: true, force: true });
  }
});
