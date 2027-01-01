// The Community's media (footage, pictures, recordings): read from its catalog, and kept as files of the person's own:
// a pack as a folder named after it (savePack), a file alone in a folder (copyFromLibrary), each under its name.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

const hex = (bytes) => createHash('sha256').update(bytes).digest('hex');
const names = (en, zh) => ({ en, 'zh-CN': zh, ja: en, ko: en, es: en });
const file = (bytes) => ({ bytes: bytes.length, sha256: hex(bytes) });

test('a media pack of the Community is kept as a folder of the person\'s own, each file under its name; a file alone too', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'of-community-media-'));
  const video = Buffer.from('a short clip'), poster = Buffer.from('its poster'), picture = Buffer.from('a picture'), sound = Buffer.from('a recording');
  const item = (slug, media, files, durationMs) => ({ id: `media/${slug}`, version: 1, revision: 'b'.repeat(64), by: 'ana',
    name: names(slug.replace('-', ' '), `素材 ${slug}`), about: 'For a test.', tags: ['test'], durationMs, media, files });
  const catalog = {
    version: 1,
    packs: [{ id: 'city', license: 'CC-BY-4.0', version: 1, revision: 'c'.repeat(64), by: 'ana', name: names('City', '城市'), about: 'A city.', items: ['media/street', 'media/sky', 'media/rain'] },
      { id: 'odd', license: 'CC-BY-4.0', version: 1, revision: 'd'.repeat(64), by: 'ana', name: names('CON', 'CON'), about: 'Odd.', items: ['media/last'] }],
    items: [
      item('street', 'video', { 'community-media-street.mp4': file(video), 'poster.jpg': file(poster) }, 4000),
      item('sky', 'image', { 'community-media-sky.jpg': file(picture) }, 0),
      item('rain', 'audio', { 'community-media-rain.m4a': file(sound) }, 6000),
      { ...item('last', 'audio', { 'community-media-last.m4a': file(sound) }, 6000), name: names('Rain at last...', '雨') },
    ],
  };
  const blobs = new Map([video, poster, picture, sound].map((b) => [`/blobs/${hex(b)}`, b]));
  let submission, sent, uploaded;
  const server = createServer(async (req, res) => {
    if (req.url === '/catalog.json') return res.end(JSON.stringify(catalog));
    if (req.url === '/v1/community/submissions' && req.method === 'POST') {
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      sent = JSON.parse(Buffer.concat(chunks).toString());
      submission = { id: 'rain', state: 'uploading', title: sent.pack.title };
      const upload = { sha256: sent.items[0].file.sha256, url: `http://127.0.0.1:${server.address().port}/upload`, headers: {} };
      return res.end(JSON.stringify({ submission, uploads: [upload] }));
    }
    if (req.url === '/upload' && req.method === 'PUT') {
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      uploaded = Buffer.concat(chunks);
      return res.end();
    }
    if (req.url === '/v1/community/submissions/rain/commit' && req.method === 'POST' && uploaded) {
      submission.state = 'reviewing';
      return res.end(JSON.stringify({ submission }));
    }
    if (req.url === '/v1/community/submissions?items=first') return res.end(JSON.stringify({ submissions: [submission] }));
    const blob = blobs.get(req.url ?? '');
    return blob ? res.end(blob) : res.writeHead(404).end();
  });
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  const dirs = ['HOME', 'SHARED_HOME', 'LIBRARY', 'SAVED', 'EXPORTS', 'LIBRARY_CACHE'];
  const keys = [...dirs, 'COMMUNITY_LIBRARY_URL', 'COMMUNITY_LIBRARY_V2_URL', 'API_URL', 'API_KEY'];
  const before = new Map(keys.map((k) => [k, process.env[`OPENFILM_${k}`]]));
  for (const k of dirs) process.env[`OPENFILM_${k}`] = join(root, k.toLowerCase());
  delete process.env.OPENFILM_API_KEY;
  delete process.env.OPENFILM_COMMUNITY_LIBRARY_V2_URL;
  process.env.OPENFILM_API_URL = process.env.OPENFILM_COMMUNITY_LIBRARY_URL = `http://127.0.0.1:${server.address().port}`;
  const { startStudio } = await import('./server.mjs');
  const studio = await startStudio({ port: 0, openBrowser: () => {} });
  t.after(async () => {
    await studio.close();
    server.closeAllConnections();
    await new Promise((done) => server.close(done));
    for (const [k, v] of before) { if (v === undefined) delete process.env[`OPENFILM_${k}`]; else process.env[`OPENFILM_${k}`] = v; }
    rmSync(root, { recursive: true, force: true });
  });
  const api = (path, body) => fetch(studio.origin + path, { method: body ? 'POST' : 'GET', headers: { 'x-studio-key': studio.key, ...(body ? { 'content-type': 'application/json' } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) });

  /* read: each a file of its kind, the footage with its poster, the picture its own; the pack holds the three */
  const index = await (await api('/api/library')).json();
  const media = index.items.filter((it) => it.cat === 'media');
  assert.deepEqual(media.map((it) => [it.kind, it.media, Boolean(it.poster)]), [['file', 'video', true], ['file', 'image', false], ['file', 'audio', false], ['file', 'audio', false]]);
  const pack = index.packs.find((p) => p.id === 'ana/city');
  assert.deepEqual([pack.cats, pack.count], [['media'], 3]);

  /* the pack kept: a new folder named after it, the three files in it by their names, and the pack added */
  const saved = await (await api('/api/library/packs/save', { pack: 'ana/city', lang: 'zh-CN' })).json();
  assert.equal(saved.path, 'saved/城市');
  assert.deepEqual(readdirSync(join(root, 'saved', '城市')).sort(), ['素材 rain.m4a', '素材 sky.jpg', '素材 street.mp4']);
  assert.deepEqual(readFileSync(join(root, 'saved', '城市', '素材 street.mp4')), video);
  assert.ok((await (await api('/api/library/added')).json()).ids.includes('ana/city'));
  /* again: another folder beside it, never over it */
  assert.equal((await (await api('/api/library/packs/save', { pack: 'ana/city', lang: 'en' })).json()).path, 'saved/City');
  /* a name Windows cannot open is made one it can, and what a copy cut short left behind is cleared a day later */
  const cut = join(root, 'saved', '.openfilm-pack-cut'), going = join(root, 'saved', '.openfilm-pack-going');
  for (const dir of [cut, going]) mkdirSync(dir);
  utimesSync(cut, new Date(Date.now() - 25 * 3_600_000), new Date(Date.now() - 25 * 3_600_000));
  assert.equal((await (await api('/api/library/packs/save', { pack: 'ana/odd', lang: 'en' })).json()).path, 'saved/_CON');
  assert.deepEqual(readdirSync(join(root, 'saved', '_CON')), ['Rain at last.m4a']);
  assert.deepEqual([existsSync(cut), existsSync(going)], [false, true]);
  rmSync(going, { recursive: true });
  /* A second file library gets its own copy even if the pack has already been added. */
  const spaces = await (await api('/api/saved/spaces', { action: 'create', name: 'Footage' })).json();
  const space = spaces.spaces.find((s) => s.id === spaces.active);
  const other = await (await api('/api/library/packs/save', { pack: 'ana/city', lang: 'en' })).json();
  assert.equal(other.path, `saved/${space.dir}/City`);
  assert.deepEqual(readFileSync(join(root, other.path, 'street.mp4')), video);
  /* no such pack, or one with no media: said */
  assert.equal((await api('/api/library/packs/save', { pack: 'ana/none' })).status, 404);

  /* a file alone: into a folder of the person's, under its name */
  const sky = media.find((it) => it.media === 'image');
  const one = await (await api('/api/saved/files/from-library', { from: `openfilm/${sky.id}`, into: 'saved/City', name: 'Blue sky' })).json();
  assert.equal(one.path, 'saved/City/Blue sky.jpg');
  assert.ok(existsSync(join(root, 'saved', 'City', 'Blue sky.jpg')));
  // Saves from different windows can refer to separate local copies of the same version.
  const { board } = await (await api('/api/library/boards', { name: 'City' })).json();
  const append = async (paths, shapes) => (await api(`/api/library/boards/${board.id}/pictures`, { paths, shapes })).json();
  const first = await Promise.all([append([one.path]), append(['saved/City/sky.jpg'])]);
  assert.equal(first.flatMap(result => result.ids).length, 1);
  const clip = 'saved/City/street.mp4';
  const mixed = await append([one.path, clip, clip], [1, 9 / 16, 1]);
  assert.equal(mixed.added, 1);
  const { board: now } = await (await api(`/api/library/boards/${board.id}`)).json();
  assert.equal(now.things.length, 2);
  assert.deepEqual(mixed.ids, [now.things[1].id]);
  assert.equal(now.things[1].path, clip);
  assert.equal(now.things[1].w / now.things[1].h, 9 / 16);
  assert.deepEqual(await append([one.path, clip]), { added: 0, ids: [] });
  const { sourceLine } = await import('./asset-library.mjs');
  for (const path of [one.path, 'saved/城市/素材 street.mp4']) {
    assert.deepEqual(await sourceLine(path, 'assets/media'), [
      { of: 'assets/media', says: '@ana — CC-BY-4.0. https://openfilm.dev/packs/ana/city https://creativecommons.org/licenses/by/4.0/' },
    ]);
  }

  await t.test('while using the second library, import audio into a personal media pack, check it and send the file for review', async () => {
    const own = await (await api('/api/saved/packs', { op: 'create', name: 'Rain', kind: 'media' })).json();
    assert.equal(own.path, 'saved/OpenFilm Packs/Rain');
    const wav = execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'sine=frequency=220:duration=1', '-f', 'wav', 'pipe:1']);
    const path = own.path + '/sound.wav';
    const put = await fetch(studio.origin + '/api/saved/files?path=' + encodeURIComponent(path), { method: 'PUT', headers: { 'x-studio-key': studio.key }, body: wav });
    assert.equal((await put.json()).path, path);
    const mine = await (await api('/api/saved/packs')).json();
    assert.equal(mine.packs.find(p => p.id === own.id)?.count, 1);
    const check = () => api('/api/community/share/check', { paths: [own.path], category: 'media' });
    assert.equal((await check()).status, 403);
    mkdirSync(join(root, 'home'), { recursive: true });
    writeFileSync(join(root, 'home', 'providers.json'), JSON.stringify({ keys: { openfilm: 'test-key' }, accounts: { openfilm: 'editor@example.test' } }));
    const found = await (await check()).json();
    assert.equal(found.folder, 'Rain');
    assert.deepEqual(found.items.map(it => [it.path, it.media, it.problem]), [[path, 'audio', undefined]]);
    const response = await api('/api/community/share', {
      category: 'media', language: 'en', agreed: true, folder: own.path,
      pack: { name: 'rain', title: 'Rain', about: 'Rain in the city.' },
      items: [{ path, name: 'rain-sound', title: 'Sound', about: 'A field recording.', source: { kind: 'own' } }],
    });
    const { job } = await response.json();
    assert.ok(job);
    let result;
    for (let i = 0; i < 100; i++) {
      result = await (await api('/api/community/share/' + job)).json();
      if (['done', 'failed'].includes(result.state)) break;
      await new Promise(resolve => setTimeout(resolve, 25));
    }
    assert.equal(result.state, 'done', JSON.stringify(result));
    assert.equal(result.submission.state, 'reviewing');
    assert.equal(sent.pack.name, 'rain');
    assert.deepEqual(uploaded, wav);
    assert.deepEqual((await (await api('/api/community/submissions')).json()).submissions, [submission]);
    assert.equal((await (await check()).json()).pack, 'rain');
  });

  await t.test('refresh a cached catalog and retry a partial download, preserving a single section and file extensions', async () => {
    const id = 'ana/new-city', west = Buffer.from('west');
    const harbor = (side, data) => ({
      ...item('city-' + side, 'image', { [`community-media-city-${side}.jpg`]: file(data) }, 0),
      name: names('Harbor', '港口'),
    });
    const shard = Buffer.from(JSON.stringify({
      version: 2, pack: id,
      items: [harbor('east', picture), harbor('west', west), item('city-field', 'audio', { 'community-media-city-field.wav': file(sound) }, 6000)],
      sections: [{ id: 'night', name: names('Night', '夜景'), items: ['media/city-east', 'media/city-west'] }],
    }));
    blobs.set(`/v2/shards/${hex(shard)}.json`, shard);
    blobs.set('/v2/catalog.json', Buffer.from(JSON.stringify({ version: 2, packs: [
      { ...catalog.packs[0], id, name: names('New city', '新城'), shard: file(shard) },
    ] })));
    assert.ok(!(await (await api('/api/library')).json()).packs.some(pack => pack.id === id));
    const refreshed = await (await api('/api/library?refresh=1')).json();
    const pack = refreshed.packs.find(p => p.id === id);
    assert.equal(refreshed.refreshFailed, undefined);
    assert.equal(pack?.count, 3);
    assert.deepEqual(pack.sections.map(section => section.id), ['night']);
    assert.equal(pack.sections[0].items.length, 2);
    // A bad response keeps the most recent good catalog, and only this request carries the warning.
    const good = blobs.get('/v2/catalog.json');
    blobs.set('/v2/catalog.json', Buffer.from('incomplete'));
    const stale = await (await api('/api/library?refresh=1')).json();
    assert.equal(stale.refreshFailed, true);
    assert.deepEqual(stale.packs, refreshed.packs);
    assert.equal((await (await api('/api/library')).json()).refreshFailed, undefined);
    blobs.set('/v2/catalog.json', good);
    assert.equal((await (await api('/api/library?refresh=1')).json()).refreshFailed, undefined);
    const save = () => api('/api/library/packs/save', { pack: id, lang: 'en' });
    const parent = join(root, 'saved', space.dir);
    const before = readdirSync(parent);
    assert.equal((await save()).status, 502);
    assert.deepEqual(readdirSync(parent), before);
    assert.ok(!(await (await api('/api/library/added')).json()).ids.includes(id));
    blobs.set('/blobs/' + hex(west), west);
    const { path } = await (await save()).json();
    assert.equal(path, `saved/${space.dir}/New city`);
    assert.deepEqual(readFileSync(join(root, path, 'Night/Harbor.jpg')), picture);
    assert.deepEqual(readFileSync(join(root, path, 'Night/Harbor 2.jpg')), west);
    assert.deepEqual(readFileSync(join(root, path, 'city field.wav')), sound);
    assert.match((await sourceLine(path + '/Night/Harbor 2.jpg', 'assets/media'))[0].says, /ana\/new-city/);
  });
});

test('a media entry of the catalog is one file of its kind (footage with its poster), or the catalog is not read', async () => {
  const { decodeForTest } = await import('./community-library.mjs');
  const bytes = { bytes: 3, sha256: 'a'.repeat(64) };
  const entry = (media, files, durationMs = 1000) => ({ id: 'media/one', version: 1, revision: 'b'.repeat(64), by: 'ana',
    name: names('One', '一'), about: '', tags: [], durationMs, media, files });
  const read = (e) => decodeForTest({ version: 1, items: [e] });
  assert.equal(read(entry('video', { 'community-media-one.mov': bytes, 'poster.jpg': bytes })).items[0].poster, `community/v1/media/one-v1-${'b'.repeat(64)}/poster.jpg`);
  assert.equal(read(entry('image', { 'community-media-one.webp': bytes }, 0)).items[0].kind, 'file');
  assert.throws(() => read(entry('video', { 'community-media-one.mp4': bytes })), /files/, 'footage without its poster');
  assert.throws(() => read(entry('image', { 'community-media-one.png': bytes, 'poster.jpg': bytes }, 0)), /files/, 'a picture with a poster');
  assert.throws(() => read(entry('audio', { 'community-media-one.ogg': bytes })), /file/, 'a kind of file not taken');
  assert.throws(() => read(entry('model', { 'community-media-one.glb': bytes })), /item/, 'no such media');
  assert.throws(() => read(entry('audio', { 'community-media-one.m4a': bytes }, 0)), /item/, 'a recording lasts');
  assert.throws(() => read(entry('video', { 'community-media-one.mp4': { bytes: 60 * 1024 * 1024, sha256: 'a'.repeat(64) }, 'poster.jpg': bytes })), /file/, 'too large');
});

test('only the intact legacy CC0 footage release splits, preserving each original community file', async () => {
  const { decodeV2ForTest } = await import('./community-library.mjs');
  const id = 'riverisbuilding/footage';
  const slugs = [
    'skyline-day-to-night city-lights-night city-sunrise-timelapse chain-bridge-night harbour-lights-night skyscrapers-sky escalators-underground spiral-staircase espresso-from-above candy-texture marble-texture weathered-wood rusty-chain old-brick-wall',
    'iss-ocean-clouds iss-sahara-curve iss-red-sea iss-desert-limb iss-into-night aurora-from-orbit earth-night-globe moon-phases sun-flare artemis-launch hubble-deep-field earthrise blue-marble',
    'lava-fountain lava-river-aerial lava-night geyser-steam hot-spring-timelapse geyser-basin-steam waterfall-cliff canyon-river joshua-tree-timelapse ocean-waves lightning-storm moose-frosty-morning foggy-meadow-sunrise canyon-arch-sunrise grand-canyon-panorama denali-peak',
  ].join(' ').split(' ');
  const items = slugs.map(slug => ({
    id: 'media/' + slug, by: 'riverisbuilding', version: 1, revision: hex(slug), name: names(slug, slug), about: '',
    tags: [], media: 'image', durationMs: 0, files: { ['community-media-' + slug + '.jpg']: file(Buffer.from(slug)) },
  }));
  const read = (files, version = 1) => {
    const body = { version: 2, pack: id, items: files };
    const header = { id, by: 'riverisbuilding', version, license: 'CC0-1.0', name: names('Footage', '实拍素材'),
      about: '', revision: hex(id), shard: file(Buffer.from(JSON.stringify(body))) };
    return decodeV2ForTest({ version: 2, starter: [id], packs: [header] }, () => body);
  };
  const result = read([...items].reverse());
  assert.deepEqual(result.starter, ['riverisbuilding/city-textures', 'riverisbuilding/earth-space', 'riverisbuilding/nature-landscapes']);
  assert.deepEqual(result.groups.media.map(group => group.id), result.starter);
  assert.deepEqual(result.packs.map(p => p.items.length), [14, 13, 16]);
  for (const pack of result.packs) {
    assert.equal(pack.about, pack.words.about.en);
    for (const language of ['en', 'zh-CN', 'ja', 'ko', 'es']) {
      assert.ok(pack.name[language]?.trim(), `${pack.id} name in ${language}`);
      assert.ok(pack.words.about[language]?.trim(), `${pack.id} description in ${language}`);
    }
  }
  const byPath = new Map(result.items.map(item => [item.id, item]));
  const originals = result.packs.flatMap(p => p.items.map(path => {
    assert.equal(byPath.get(path).group, p.id);
    return byPath.get(path).cid;
  }));
  assert.deepEqual(originals, items.map(it => it.id));
  assert.equal(read(items.slice(1)).packs[0].id, id);
  assert.equal(read(items, 2).packs[0].id, id);
});
