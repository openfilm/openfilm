import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { communityPictures, filmPictureKey, jpegShape, tutorialPictureKey } from './community-pictures.mjs';

/* a picture large enough that ffmpeg takes a while to draw it (decoding it three times) */
async function bigPicture(/** @type {string} */ scratch) {
  const file = join(scratch, 'big.png');
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=4000x3000', '-frames:v', '1', '-y', file], { windowsHide: true });
  return readFile(file);
}

/* a picture host on this computer: each request counted; `hold` answers none */
async function host(/** @type {Buffer} */ bytes, { hold = false, status = 200 } = {}) {
  const asked = [];
  /** @type {Set<import('node:http').ServerResponse>} */
  const held = new Set();
  const server = createServer((req, res) => {
    asked.push(req.url);
    if (hold) { held.add(res); return; }
    res.writeHead(status, { 'content-type': bytes[0] === 0xff ? 'image/jpeg' : 'image/png', 'content-length': bytes.length });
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

const digest = (bytes) => createHash('sha256').update(bytes).digest('hex');
const jpegOf = (source) => execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', source, '-frames:v', '1', '-f', 'image2pipe', '-vcodec', 'mjpeg', '-'], { windowsHide: true });

test('a legacy green poster and its immutable URL are replaced once, even if the old JPEG decodes', async (t) => {
  const folder = await mkdtemp(join(tmpdir(), 'of-pictures-'));
  const original = jpegOf('testsrc2=size=180x320');
  const green = jpegOf('color=c=0x008700:size=180x320');
  const media = await host(green);
  const service = await host(original);
  const pictures = communityPictures(folder);
  t.after(async () => {
    await pictures.close();
    await Promise.all([media.close(), service.close()]);
    await rm(folder, { recursive: true, force: true });
  });
  const film = { id: 'mira.night', owner: 'mira', shared: true, url: 'v1', posterFile: media.at('poster'), posterSha256: digest(original) };
  const oldVersion = digest(`${film.url} ${film.posterFile}`).slice(0, 16);
  const oldKey = `film:${film.id}@${oldVersion}`;
  const oldFile = join(folder, digest(oldKey).slice(0, 40));
  await writeFile(oldFile + '.jpg', green);
  await writeFile(oldFile + '.json', JSON.stringify({ key: oldKey, look: { color: '#008700', lqip: 'data:image/jpeg;base64,b2xk' } }));
  const [listed] = await pictures.withFilmPictures([film], () => service.at('poster'));
  const key = filmPictureKey(film);
  assert.notEqual(listed.picture, `/api/community/films/mira/night/poster?v=${oldVersion}`);
  assert.equal(listed.look, undefined);
  const checked = await pictures.picture(key, service.at('poster'), { versioned: true });
  assert.ok(checked && !checked.equals(green));
  assert.notEqual((await pictures.lookOf(key)).color, '#008700');
  assert.equal(media.asked.length, 1);
  assert.equal(service.asked.length, 1, 'the CDN returned a complete but different image');
  await pictures.close();

  const again = communityPictures(folder);
  t.after(() => again.close());
  assert.deepEqual(await again.keptOrAt(key, service.at('poster'), { versioned: true }), { jpeg: checked });
  assert.equal(service.asked.length, 1, 'a verified poster survives a restart');
  const file = join(folder, digest(key).slice(0, 40));
  await writeFile(file + '.jpg', green);
  assert.deepEqual(await again.keptOrAt(key, service.at('poster'), { versioned: true }), { jpeg: checked });
  assert.equal(service.asked.length, 2, 'a later disk error is repaired too');
});

test('incomplete transfers and failed decodes never become permanent covers', async (t) => {
  const folder = await mkdtemp(join(tmpdir(), 'of-pictures-'));
  const source = jpegOf('testsrc2=size=180x320');
  const part = source.subarray(0, Math.floor(source.length / 3));
  const partial = await host(source, { status: 206 });
  const cut = await host(part);
  const corrupt = await host(Buffer.concat([part, Buffer.from([0xff, 0xd9])]));
  const good = await host(source);
  const pictures = communityPictures(folder);
  t.after(async () => {
    await pictures.close();
    await Promise.all([partial, cut, corrupt, good].map((site) => site.close()));
    await rm(folder, { recursive: true, force: true });
  });
  const key = 'tutorial:mira/night@1';
  for (const site of [partial, cut, corrupt]) {
    assert.equal(await pictures.picture(key, site.at('cover'), { versioned: true }), null);
    assert.equal(await pictures.lookOf(key), null);
    assert.deepEqual(await readdir(folder), []);
  }
  const posterKey = filmPictureKey({ id: 'mira.night', posterSha256: 'a'.repeat(64) });
  assert.equal(await pictures.picture(posterKey, good.at('poster'), { versioned: true }), null, 'a cold start checks the service response too');
  const post = { owner: 'mira', name: 'rain', version: 1, coverSha256: 'b'.repeat(64) };
  const before = good.asked.length;
  await pictures.withTutorialPictures([post], async () => good.at('post'));
  const postKey = tutorialPictureKey(post.owner, post.name, post.coverSha256);
  assert.equal(await pictures.picture(postKey, good.at('post'), { versioned: true }), null);
  assert.equal(good.asked.length - before, 2, 'a post and its prefetch share one checked download and retry');
  assert.deepEqual(await readdir(folder), []);
  const file = join(folder, digest(key).slice(0, 40));
  await writeFile(file + '.jpg', source);
  await writeFile(file + '.json', '{"key":');
  let tries = 0;
  const cover = await pictures.picture(key, async () => (++tries === 1 ? cut : good).at('cover'), { versioned: true });
  assert.equal(tries, 2, 'an invalid download is retried without a second card request');
  assert.equal(jpegShape(cover), 0.563);
  assert.deepEqual(await readFile(file + '.jpg'), cover);
  assert.equal(JSON.parse(await readFile(file + '.json', 'utf8')).cardSha256, digest(cover));
});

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
