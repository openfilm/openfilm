import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';

const hex = (/** @type {string | Buffer} */ bytes) => createHash('sha256').update(bytes).digest('hex');
const names = (/** @type {string} */ en) => ({ en, 'zh-CN': en, ja: en, ko: en, es: en });
const blob = (/** @type {string} */ body) => ({ sha256: hex(body), bytes: Buffer.byteLength(body) });

/** A thing as the Community's v2 shard lists it (cloud community-library-items.ts libraryRecord). */
const thing = (/** @type {string} */ id, /** @type {Record<string, unknown>} */ over = {}, /** @type {Record<string, string>} */ files = {}) => ({
  id, name: names(id), about: `${id}, for a test.`, tags: ['test'], by: 'openfilm', durationMs: 1000, version: 1, revision: hex(id), fingerprint: hex(`f${id}`),
  files: Object.fromEntries(Object.entries(files).map(([path, body]) => [path, blob(body)])), license: 'CC0-1.0', source: { kind: 'ai', tool: 'a test' }, ...over,
});

/** The Community's v2 catalog and its shards, from packs of things: what a server or a seed holds. */
function published(/** @type {Array<{ id: string, items: object[], license?: string, sections?: object[], at?: string }>} */ packs, /** @type {string[]} */ starter) {
  /** @type {Map<string, string>} */ const shards = new Map();
  const summary = packs.map((p) => {
    const body = `${JSON.stringify({ version: 2, pack: p.id, items: p.items, ...(p.sections ? { sections: p.sections } : {}) })}\n`;
    shards.set(hex(body), body);
    return { id: p.id, by: p.id.split('/')[0], name: names(p.id), about: `The ${p.id} pack.`, license: p.license ?? 'CC0-1.0', version: 1, revision: hex(p.id), count: p.items.length, cats: [], ...(p.at ? { at: p.at } : {}), shard: { sha256: hex(body), bytes: Buffer.byteLength(body) } };
  });
  return { catalog: `${JSON.stringify({ version: 2, packs: summary, starter })}\n`, shards };
}

const PAGE = { 'saved.json': '{"version":2,"kind":"clip","clip":{"src":"glitch.html"}}', 'files/glitch.html': '<script>tear()</script>', 'poster.jpg': 'poster', 'preview.mp4': 'mp4' };
const EMOJI = { 'saved.json': '{"version":2,"kind":"clip","clip":{"src":"emoji.html","time":[0,3]},"durationMs":3000,"w":256,"h":256}', 'files/emoji.html': '<img src="emoji.png">', 'files/emoji.png': 'png', 'files/LICENSE.txt': 'MIT License', 'poster.png': 'png' };

test('v2: a page with its code, an emoji under MIT, a long text style, a transition by keyframes; a licence or kind not known skipped', async () => {
  const { decodeV2ForTest } = await import('../../../packages/openfilm/studio/server/community-library.mjs');
  const shard = { version: 2, pack: 'openfilm/basics', items: [
    thing('transition/glitch', { src: 'glitch.html', place: 'cut' }, PAGE),
    thing('sticker/emoji-alien', { src: 'emoji.html', w: 256, h: 256, fit: 0.3, still: true, license: 'MIT', credit: 'Fluent Emoji © Microsoft Corporation, MIT License', source: { kind: 'third-party', name: 'Microsoft Fluent Emoji', url: 'https://github.com/microsoft/fluentui-emoji' } }, EMOJI),
    thing('text/style-candy', { durationMs: 0, vars: { '--shadow': Array.from({ length: 30 }, (_, i) => `0.0${i}em 0.0${i}em 0 #7a0f08`).join(', ') } }),
    thing('transition/push-left', { place: 'cut', lap: true, motion: { in: { name: 'motion-cut-in-push-left', body: 'from { translate: 100vw 0 }', secs: 0.6, ease: 'ease' } } }, { 'poster.jpg': 'p2' }),
    thing('filter/odd', { license: 'CC-BY-NC-4.0', grade: { sat: 1 } }, { 'sample.jpg': 's' }),
    thing('hologram/orb', {}, { 'orb.glb': 'glb' }),
  ] };
  const { catalog, shards } = published([{ id: 'openfilm/basics', items: shard.items }], ['openfilm/basics']);
  const read = decodeV2ForTest(JSON.parse(catalog), (/** @type {string} */ sha) => JSON.parse(/** @type {string} */ (shards.get(sha))));
  assert.deepEqual(read.items.map((/** @type {any} */ i) => [i.cid, i.kind]), [['transition/glitch', 'page'], ['sticker/emoji-alien', 'page'], ['text/style-candy', 'textstyle'], ['transition/push-left', 'motion']]);
  const [glitch, alien, , push] = read.items;
  assert.equal(glitch.src, 'glitch.html');
  assert.equal(glitch.place, 'cut');
  assert.deepEqual(read.bundles.get(glitch.id), [`${glitch.id}/saved.json`, `${glitch.id}/files/glitch.html`]);
  assert.equal(alien.license, 'MIT');
  assert.match(alien.credit, /Microsoft/);
  assert.equal(alien.poster, `${alien.id}/poster.png`);
  assert.ok(read.bundles.get(alien.id)?.includes(`${alien.id}/files/LICENSE.txt`), 'its licence goes with it');
  assert.equal(push.motion.in.secs, 0.6);
  assert.deepEqual(read.packs.map((/** @type {any} */ p) => [p.id, p.items.length]), [['openfilm/basics', 4]]);
  assert.deepEqual(read.starter, ['openfilm/basics']);
  /* a shard not here (offline, never read): its pack waits, the rest is read */
  assert.deepEqual(decodeV2ForTest(JSON.parse(catalog), () => null).packs, []);
});

test('v2: a person\'s sticker, piece of music and sound as the cloud lists them; under CC BY its credit and notice go with it; a pack says when it was first listed', async () => {
  const { decodeV2ForTest } = await import('../../../packages/openfilm/studio/server/community-library.mjs');
  /* as the cloud lists what a person shares (community-review.ts mediaListings): a sticker a page showing its picture */
  const star = thing('sticker/mika-star', { by: 'mika', via: 'openfilm', durationMs: 3000, src: 'sticker.html', w: 512, h: 480, fit: 0.3, still: true, license: 'CC-BY-4.0', source: { kind: 'own' }, credit: 'Star by Mika Films (@mika), CC BY 4.0' },
    { 'saved.json': '{"version":2,"kind":"clip","clip":{"src":"sticker.html","size":{"w":512,"h":480}},"durationMs":3000}', 'files/sticker.html': '<img src="sticker.png">', 'files/sticker.png': 'png', 'files/LICENSE.txt': 'CC BY 4.0' });
  const tune = thing('music/mika-night-drive', { by: 'mika', via: 'openfilm', durationMs: 92_000 }, { 'community-music-mika-night-drive.m4a': 'm4a', 'waves/community-music-mika-night-drive.png': 'wave' });
  const drip = thing('sound/mika-drip', { by: 'mika', via: 'openfilm' }, { 'community-sound-mika-drip.m4a': 'm4a', 'waves/community-sound-mika-drip.png': 'wave' });
  const { catalog, shards } = published([
    { id: 'mika/mika-night-sky', items: [star], license: 'CC-BY-4.0', at: '2026-11-29T12:00:00.000Z' },
    { id: 'mika/music-mika-night-drive', items: [tune], at: '2026-11-29T12:01:00.000Z' },
    { id: 'mika/sound-mika-drip', items: [drip], at: 'yesterday' },
  ], []);
  const read = decodeV2ForTest(JSON.parse(catalog), (/** @type {string} */ sha) => JSON.parse(/** @type {string} */ (shards.get(sha))));
  assert.deepEqual(read.items.map((/** @type {any} */ i) => [i.cid, i.kind]), [['sticker/mika-star', 'page'], ['music/mika-night-drive', 'sound'], ['sound/mika-drip', 'sound']]);
  const [sticker, music, sound] = read.items;
  assert.deepEqual([sticker.src, sticker.w, sticker.h, sticker.fit, sticker.still, sticker.license, sticker.credit], ['sticker.html', 512, 480, 0.3, true, 'CC-BY-4.0', 'Star by Mika Films (@mika), CC BY 4.0']);
  assert.equal(sticker.poster, `${sticker.id}/files/sticker.png`, 'its picture is its poster');
  assert.ok(read.bundles.get(sticker.id)?.includes(`${sticker.id}/files/LICENSE.txt`), 'its notice goes with it');
  assert.ok(music.id.endsWith('/community-music-mika-night-drive.m4a') && sound.id.endsWith('/community-sound-mika-drip.m4a'));
  /* when each pack was first listed; one not said as a date, not said */
  assert.deepEqual(read.packs.map((/** @type {any} */ p) => [p.id, p.license, p.at]), [
    ['mika/mika-night-sky', 'CC-BY-4.0', '2026-11-29T12:00:00.000Z'], ['mika/music-mika-night-drive', 'CC0-1.0', '2026-11-29T12:01:00.000Z'], ['mika/sound-mika-drip', 'CC0-1.0', undefined],
  ]);
});

test('v2: the editor\'s own as packs: a fade, a text and a clip animation each of its moment, a cover\'s look; one that does not hold skipped', async () => {
  const { decodeV2ForTest } = await import('../../../packages/openfilm/studio/server/community-library.mjs');
  const shown = { 'poster.jpg': 'p', 'preview.mp4': 'v' };
  const items = [
    thing('transition/dissolve', { fade: 'dissolve', place: 'cut' }, shown),
    thing('transition/swirl', { fade: 'swirl', place: 'cut' }, shown),
    thing('text/in-rise', { slot: 'in', vars: { '--in': 'rise', '--in-time': '0.6s' } }, shown),
    thing('text/in-odd', { slot: 'in', vars: { '--out': 'sink' } }, shown),
    thing('animation/loop-pulse', { motion: { loop: { name: 'motion-loop-pulse', body: '50% { scale: 1.06 }', secs: 1.2, ease: 'ease-in-out' } } }, shown),
    thing('animation/both', { motion: { in: { name: 'a', body: 'from { opacity: 0 }', secs: 1, ease: 'ease' }, out: { name: 'b', body: 'to { opacity: 0 }', secs: 1, ease: 'ease' } } }, shown),
    thing('cover/bold-left', { durationMs: 0, src: 'look.html', layout: 'frame', suits: ['knowledge', 'review'], props: [{ name: 'Title', type: 'text', at: '.t1' }, { name: 'Accent', type: 'var', var: '--accent' }] },
      { 'files/look.html': '<p class="t1">', 'poster.jpg': 'cover' }),
  ];
  const { catalog, shards } = published([{ id: 'openfilm/own', items }], []);
  const read = decodeV2ForTest(JSON.parse(catalog), (/** @type {string} */ sha) => JSON.parse(/** @type {string} */ (shards.get(sha))));
  assert.deepEqual(read.items.map((/** @type {any} */ i) => [i.cid, i.kind, i.slot ?? i.fade ?? i.layout]), [
    ['transition/dissolve', 'fade', 'dissolve'], ['text/in-rise', 'textmotion', 'in'], ['animation/loop-pulse', 'motion', 'loop'], ['cover/bold-left', 'cover', 'frame'],
  ]);
  const [dissolve, rise, pulse, cover] = read.items;
  assert.equal(dissolve.place, 'cut');
  assert.equal(dissolve.poster, `${dissolve.id}/poster.jpg`);
  assert.deepEqual(rise.vars, { '--in': 'rise', '--in-time': '0.6s' });
  assert.equal(pulse.place, undefined, 'a clip\'s animation is not a cut\'s');
  assert.equal(pulse.cat, 'animation');
  assert.deepEqual([cover.src, cover.suits, cover.props.length], ['look.html', ['knowledge', 'review'], 2]);
  assert.deepEqual(read.bundles.get(cover.id), [`${cover.id}/files/look.html`]);
});

/** A server of the Community's library: v1 and v2 under one root, as openfilm.dev/library/community. `before`: what an answer waits for. */
async function serving(/** @type {import('node:test').TestContext} */ t, /** @type {{ pub: ReturnType<typeof published> | null, files: Record<string, string>, down: boolean, before?: (url: string) => Promise<unknown> | void }} */ state) {
  const server = createServer(async (req, res) => {
    if (state.down) return res.destroy();
    const url = req.url ?? '';
    await state.before?.(url);
    if (url === '/v2/catalog.json' && state.pub) return res.end(state.pub.catalog);
    const shard = /^\/v2\/shards\/([a-f0-9]{64})\.json$/.exec(url)?.[1];
    if (shard && state.pub?.shards.has(shard)) return res.end(state.pub.shards.get(shard));
    const file = /^\/v1\/blobs\/([a-f0-9]{64})$/.exec(url)?.[1];
    const body = Object.values(state.files).find((b) => hex(b) === file);
    if (body !== undefined) return res.end(body);
    if (url === '/v1/catalog.json') return res.end(JSON.stringify({ version: 1, items: [] }));
    return res.writeHead(404).end();
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(null)));
  t.after(async () => { server.closeAllConnections(); await new Promise((resolve) => server.close(resolve)); });
  return `http://127.0.0.1:${/** @type {import('node:net').AddressInfo} */ (server.address()).port}/v1`;
}

/** The environment a test's OpenFilm reads, put back after it. */
function environment(/** @type {import('node:test').TestContext} */ t, /** @type {Record<string, string>} */ set) {
  const before = Object.fromEntries(Object.keys(set).map((k) => [k, process.env[k]]));
  Object.assign(process.env, set);
  t.after(() => { for (const [k, v] of Object.entries(before)) { if (v == null) delete process.env[k]; else process.env[k] = v; } });
}

test('v2: a pack\'s parts, each its things by their places here, as the side bar shows them under it', async () => {
  const { decodeV2ForTest } = await import('../../../packages/openfilm/studio/server/community-library.mjs');
  const items = [
    thing('transition/glitch', { src: 'glitch.html', place: 'cut' }, PAGE),
    thing('transition/tear', { src: 'glitch.html', place: 'cut' }, PAGE),
    thing('transition/push-left', { place: 'cut', motion: { in: { name: 'motion-cut-in-push-left', body: 'from { translate: 100vw 0 }', secs: 0.6, ease: 'ease' } } }, { 'poster.jpg': 'p2' }),
    thing('hologram/orb', {}, { 'orb.glb': 'glb' }),
  ];
  const sections = [
    { id: 'glitch', name: names('Glitch'), items: ['transition/glitch', 'transition/tear', 'transition/gone'] },
    { id: 'camera', name: names('Camera moves'), items: ['transition/push-left'] },
    /* a part of a kind this OpenFilm does not read: nothing of it here, left out */
    { id: 'holograms', name: names('Holograms'), items: ['hologram/orb'] },
  ];
  const at = (/** @type {object[]} */ secs) => {
    const { catalog, shards } = published([{ id: 'openfilm/transitions', items, sections: secs }], []);
    return decodeV2ForTest(JSON.parse(catalog), (/** @type {string} */ sha) => JSON.parse(/** @type {string} */ (shards.get(sha))));
  };
  const read = at(sections);
  const place = (/** @type {string} */ cid) => read.items.find((/** @type {any} */ i) => i.cid === cid)?.id;
  assert.deepEqual(read.packs[0].sections, [
    { id: 'glitch', name: names('Glitch'), items: [place('transition/glitch'), place('transition/tear')] },
    { id: 'camera', name: names('Camera moves'), items: [place('transition/push-left')] },
  ]);
  /* one part left is the pack itself; parts not read (a name missing) are left out */
  assert.equal(at([sections[0], sections[2]]).packs[0].sections, undefined);
  assert.equal(at([sections[0], { ...sections[1], name: { en: 'Camera' } }]).packs[0].sections, undefined);
  assert.equal(at([]).packs[0].sections, undefined);
});

test('v2 read, kept on disk and read from there offline; a new OpenFilm offline has nothing until it is online', async (t) => {
  const home = mkdtempSync(join(tmpdir(), 'openfilm-v2-'));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const pub = published([{ id: 'openfilm/basics', items: [thing('transition/glitch', { src: 'glitch.html', place: 'cut' }, PAGE)] }], ['openfilm/basics']);
  const state = { pub, files: PAGE, down: false };
  const url = await serving(t, state);
  environment(t, { OPENFILM_COMMUNITY_LIBRARY_URL: url });
  let now = Date.UTC(2031, 0, 1);
  t.mock.method(Date, 'now', () => now);
  /* an OpenFilm reading the Community: v2, kept */
  const online = await import('../../../packages/openfilm/studio/server/community-library.mjs?online');
  online.useCommunityCache(() => join(home, 'cache'));
  await online.refreshCommunity();
  assert.deepEqual(online.communityCatalog().items.map((/** @type {any} */ i) => i.cid), ['transition/glitch']);
  assert.equal(readFileSync(join(home, 'cache', 'community', 'v2', 'catalog.json'), 'utf8'), pub.catalog);
  const glitch = online.communityCatalog().items[0].id;
  assert.equal(await online.fetchCommunity(join(home, 'cache'), glitch), join(home, 'cache', glitch));
  /* the next day, offline, started again: what was kept, its files with it */
  state.down = true;
  now += 86_400_000;
  const offline = await import('../../../packages/openfilm/studio/server/community-library.mjs?offline');
  offline.useCommunityCache(() => join(home, 'cache'));
  await offline.refreshCommunity();
  assert.deepEqual(offline.communityCatalog().items.map((/** @type {any} */ i) => i.cid), ['transition/glitch']);
  assert.ok(offline.communityReady(join(home, 'cache'), glitch));
  /* a new OpenFilm, never online: nothing comes with it */
  const fresh = await import('../../../packages/openfilm/studio/server/community-library.mjs?fresh');
  fresh.useCommunityCache(() => join(home, 'empty-cache'));
  await fresh.refreshCommunity();
  await fresh.communityRead();
  assert.deepEqual(fresh.communityCatalog().packs, []);
  assert.equal(fresh.communityHere(), false, 'and it says that nothing is here');
  /* online: a newer catalog read, its newer version fetched; with nothing here it is asked for again within seconds, not a minute */
  state.down = false;
  state.pub = published([{ id: 'openfilm/basics', items: [thing('transition/glitch', { src: 'glitch.html', place: 'cut', version: 2, revision: hex('v2') }, PAGE)] }], ['openfilm/basics']);
  now += 5_001;
  await fresh.refreshCommunity();
  assert.equal(fresh.communityHere(), true);
  const newer = fresh.communityCatalog().items[0].id;
  assert.match(newer, /glitch-v2-/);
  assert.equal(await fresh.fetchCommunity(join(home, 'empty-cache'), newer), join(home, 'empty-cache', newer));
});

test('v2: its parts are read side by side; one that is not whole leaves the catalog as it was, and only that one is asked for again', async (t) => {
  const home = mkdtempSync(join(tmpdir(), 'openfilm-v2-'));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const pub = published(Array.from({ length: 20 }, (_, i) => ({ id: `openfilm/pack-${i}`, items: [thing(`transition/glitch-${i}`, { src: 'glitch.html', place: 'cut' }, PAGE)] })), []);
  const [bad] = pub.shards.keys();
  const whole = /** @type {string} */ (pub.shards.get(bad));
  pub.shards.set(bad, whole.replace('glitch', 'GLITCH'));
  /** @type {string[]} */ const asked = [];
  /** @type {() => void} */ let all = () => {};
  const every = new Promise((resolve) => { all = () => resolve(null); });
  /* no part is answered before every one has been asked for */
  const state = { pub, files: {}, down: false, before: (/** @type {string} */ url) => {
    if (!url.startsWith('/v2/shards/')) return undefined;
    asked.push(url);
    if (asked.length === 20) all();
    return every;
  } };
  const url = await serving(t, state);
  environment(t, { OPENFILM_COMMUNITY_LIBRARY_URL: url });
  let now = Date.UTC(2033, 0, 1);
  t.mock.method(Date, 'now', () => now);
  const library = await import('../../../packages/openfilm/studio/server/community-library.mjs?parts');
  library.useCommunityCache(() => join(home, 'cache'));
  await library.refreshCommunity();
  assert.equal(asked.length, 20);
  assert.deepEqual(library.communityCatalog().items, [], 'not a catalog with a part missing');
  asked.length = 0;
  pub.shards.set(bad, whole);
  now += 61_000;
  await library.refreshCommunity();
  assert.equal(library.communityCatalog().items.length, 20);
  assert.deepEqual(asked, [`/v2/shards/${bad}.json`], 'the others were kept');
});

test('what asks for the library as it is now has it as it was read before, at once, while it is read again behind', async (t) => {
  const home = mkdtempSync(join(tmpdir(), 'openfilm-v2-'));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const at = (/** @type {string} */ id) => published([{ id: 'openfilm/basics', items: [thing(id, { src: 'glitch.html', place: 'cut' }, PAGE)] }], []);
  /** @type {Parameters<typeof serving>[1]} */ const state = { pub: at('transition/first'), files: {}, down: false };
  const url = await serving(t, state);
  environment(t, { OPENFILM_COMMUNITY_LIBRARY_URL: url });
  let now = Date.UTC(2034, 0, 1);
  t.mock.method(Date, 'now', () => now);
  const library = await import('../../../packages/openfilm/studio/server/community-library.mjs?now');
  library.useCommunityCache(() => join(home, 'cache'));
  const cids = () => library.communityCatalog().items.map((/** @type {any} */ i) => i.cid);
  await library.catalogNow();
  assert.deepEqual(cids(), ['transition/first'], 'nothing read yet: waited for');
  /** @type {() => void} */ let answer = () => {};
  const held = new Promise((resolve) => { answer = () => resolve(null); });
  state.before = () => held;
  state.pub = at('transition/second');
  now += 61_000;
  await library.catalogNow();
  assert.deepEqual(cids(), ['transition/first']);
  answer();
  await library.communityRead();
  assert.deepEqual(cids(), ['transition/second']);
});

test('the starter packs go in once each, as they are known (one started later too, unasked); one taken out stays out', async (t) => {
  const home = mkdtempSync(join(tmpdir(), 'openfilm-v2-'));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const page = (/** @type {string} */ id) => thing(id, { src: 'x.html' }, { 'saved.json': '{}', 'files/x.html': `<p>${id}`, 'poster.jpg': id });
  const packs = [
    { id: 'openfilm/transitions-basic', items: [thing('transition/glitch', { src: 'glitch.html', place: 'cut' }, PAGE)] },
    { id: 'openfilm/effects-mood', items: [page('effect/sun')] },
    { id: 'openfilm/later', items: [page('effect/later')] },
  ];
  const starter = packs.slice(0, 2).map((p) => p.id);
  const state = { pub: published(packs.slice(0, 2), starter), files: {}, down: false };
  const url = await serving(t, state);
  mkdirSync(join(home, 'shared'), { recursive: true });
  /* a pack of the Community's this catalog does not have (read offline before): it is kept */
  writeFileSync(join(home, 'shared', 'prefs.json'), JSON.stringify({ libraryInstalled: ['someone/elsewhere'] }));
  environment(t, { OPENFILM_COMMUNITY_LIBRARY_URL: url, OPENFILM_LIBRARY_CACHE: join(home, 'cache'), OPENFILM_SHARED_HOME: join(home, 'shared'), OPENFILM_SAVED: join(home, 'saved') });
  let now = Date.UTC(2032, 0, 1);
  t.mock.method(Date, 'now', () => now);
  const lib = await import('../../../packages/openfilm/studio/server/library.mjs');
  await lib.refreshCommunity();
  const index = /** @type {any} */ (lib.libraryIndex());
  const glitch = index.items.find((/** @type {any} */ i) => i.cid === 'transition/glitch');
  assert.equal(glitch.by, 'openfilm');
  assert.equal(lib.resolveLibraryId('transition/glitch'), glitch.id);
  assert.equal(lib.resolveLibraryId('transitions/glitch'), null, 'no names of before');
  assert.deepEqual(index.packs.map((/** @type {any} */ p) => p.id), starter, 'the Community\'s packs, none of OpenFilm itself');
  /* in: the starter packs, once */
  assert.deepEqual(lib.libraryAdded(), starter);
  const prefs = () => JSON.parse(readFileSync(join(home, 'shared', 'prefs.json'), 'utf8'));
  assert.deepEqual(prefs().libraryOffered, starter);
  assert.equal(prefs().libraryAdded, undefined, 'only what this OpenFilm reads is written');
  /* the person takes one out: it stays out; the pack this catalog does not know is still kept */
  lib.setLibraryAdded([starter[1]]);
  assert.deepEqual(lib.libraryAdded(), [starter[1]]);
  assert.deepEqual(prefs().libraryInstalled, [starter[1], 'someone/elsewhere']);
  /* a pack the Community starts later is put in as it is known, unasked; the one taken out stays out */
  state.pub = published(packs, [...starter, 'openfilm/later']);
  now += 61_000;
  await lib.refreshCommunity();
  assert.deepEqual(lib.libraryAdded(), [starter[1], 'openfilm/later']);
  assert.deepEqual(prefs().libraryOffered, [...starter, 'openfilm/later']);
  /* taken out, it too stays out */
  lib.setLibraryAdded([starter[1]]);
  assert.deepEqual(lib.libraryAdded(), [starter[1]]);
});

test('a pack the Community takes down stays, retired, for whom has it in their library, its things as they were; for no one else', async (t) => {
  const home = mkdtempSync(join(tmpdir(), 'openfilm-v2-'));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const files = { 'saved.json': '{}', 'files/x.html': '<p>rain</p>', 'poster.jpg': 'rain' };
  const rain = { id: 'mika/rain', items: [thing('effect/rain', { src: 'x.html', by: 'mika' }, files)] };
  const snow = { id: 'mika/snow', items: [thing('effect/snow', { src: 'x.html', by: 'mika' }, { ...files, 'files/x.html': '<p>snow</p>' })] };
  const state = { pub: published([rain, snow], []), files, down: false };
  const url = await serving(t, state);
  mkdirSync(join(home, 'shared'), { recursive: true });
  environment(t, { OPENFILM_COMMUNITY_LIBRARY_URL: url, OPENFILM_LIBRARY_CACHE: join(home, 'cache'), OPENFILM_SHARED_HOME: join(home, 'shared'), OPENFILM_SAVED: join(home, 'saved') });
  let now = Date.UTC(2032, 3, 1);
  t.mock.method(Date, 'now', () => now);
  const lib = await import('../../../packages/openfilm/studio/server/library.mjs');
  await lib.refreshCommunity();
  lib.setLibraryAdded(['mika/rain']);
  const place = /** @type {string} */ (lib.resolveLibraryId('effect/rain'));
  /* the Community takes both down: the one in the library stays, marked, its thing still put in */
  state.pub = published([], []);
  now += 61_000;
  await lib.refreshCommunity();
  const index = /** @type {any} */ (lib.libraryIndex());
  assert.deepEqual(index.packs.map((/** @type {any} */ p) => [p.id, p.retired]), [['mika/rain', true]]);
  assert.equal(lib.resolveLibraryId('effect/rain'), place, 'its things as they were');
  assert.equal(lib.resolveLibraryId('effect/snow'), null, 'one not in the library is gone');
  assert.equal(await lib.fetchItem(place), true, 'its files still fetched');
  assert.deepEqual(lib.libraryAdded(), ['mika/rain']);
  /* read again offline, from what was kept: the same */
  state.down = true;
  now += 61_000;
  await lib.refreshCommunity();
  assert.deepEqual((/** @type {any} */ (lib.libraryIndex())).packs.map((/** @type {any} */ p) => p.id), ['mika/rain']);
  /* taken out of the library: gone */
  lib.setLibraryAdded([]);
  assert.deepEqual((/** @type {any} */ (lib.libraryIndex())).packs, []);
  assert.equal(lib.resolveLibraryId('effect/rain'), null);
});

test('a cover\'s looks are the cover styles of the packs in the library, and nothing else', async (t) => {
  const home = mkdtempSync(join(tmpdir(), 'openfilm-v2-'));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const files = { 'files/look.html': '<p class="t1">The Community\'s</p>', 'poster.jpg': 'cover' };
  const look = thing('cover/bold-left', { durationMs: 0, src: 'look.html', layout: 'frame', suits: ['knowledge'], props: [{ name: 'Title', type: 'text', at: '.t1' }] }, files);
  /* and things put in by what they say: a text animation, a text style, a fade (their posters only show them) */
  const said = [thing('text/in-rise', { slot: 'in', vars: { '--in': 'rise' } }, { 'poster.jpg': 'rise' }), thing('text/style-neon', { vars: { '--color': '#0ff' } }),
    thing('transition/dissolve', { fade: 'dissolve', place: 'cut' }, { 'poster.jpg': 'dissolve' })];
  const state = { pub: published([{ id: 'openfilm/covers', items: [look] }, { id: 'openfilm/said', items: said }], ['openfilm/covers']), files, down: false };
  const url = await serving(t, state);
  environment(t, { OPENFILM_COMMUNITY_LIBRARY_URL: url, OPENFILM_LIBRARY_CACHE: join(home, 'cache'), OPENFILM_SHARED_HOME: join(home, 'shared'), OPENFILM_SAVED: join(home, 'saved') });
  /* after the starter test's minute, before the next test's: the catalog is read again here */
  t.mock.method(Date, 'now', () => Date.UTC(2032, 6, 1));
  const lib = await import('../../../packages/openfilm/studio/server/library.mjs');
  const covers = await import('../../../plugins/film/server/covers.mjs');
  await lib.refreshCommunity();
  const place = /** @type {string} */ (lib.resolveLibraryId('cover/bold-left'));
  const looks = await covers.coverLooks();
  const bold = looks.items.filter((l) => l.id === 'bold-left');
  assert.deepEqual(bold.map((l) => [l.src, l.poster, l.group, l.categories]), [[`${place}/files/look.html`, `${place}/poster.jpg`, 'frame', ['knowledge']]], 'the Community\'s, once');
  assert.deepEqual(looks.items.map((l) => l.id), ['bold-left']);
  assert.deepEqual(looks.groups.map((g) => g.id), ['frame', 'design']);
  /* a cover made with it: the Community's page, fetched and copied in */
  const project = join(home, 'film');
  mkdirSync(project, { recursive: true });
  writeFileSync(join(project, 'film.html'), '<!doctype html><title>x</title><script type="application/json" id="film">{"stage":{"w":320,"h":180},"tracks":[]}</script>');
  const folder = await covers.makeCover(project, { name: 'card', stage: { w: 320, h: 180 }, look: 'bold-left' });
  assert.equal(readFileSync(join(project, folder, 'look-bold-left.html'), 'utf8'), files['files/look.html']);
  /* nothing to fetch before one of those goes in; a look's page is */
  const places = said.map((x) => /** @type {string} */ (lib.resolveLibraryId(x.id)));
  assert.deepEqual(lib.notHere(places), []);
  for (const at of places) assert.equal(await lib.fetchItem(at), true, at);
  /* the person takes the pack out: its looks are gone */
  lib.setLibraryAdded([]);
  assert.equal((await covers.coverLooks()).items.some((l) => l.id === 'bold-left'), false);
});

test('a thing whose licence asks for credit goes into a film with its credit in the film\'s CREDITS.md, once', async (t) => {
  const home = mkdtempSync(join(tmpdir(), 'openfilm-v2-'));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const alien = thing('sticker/emoji-alien', { src: 'emoji.html', w: 256, h: 256, license: 'MIT', credit: 'Fluent Emoji © Microsoft Corporation, MIT License', source: { kind: 'third-party', name: 'Microsoft Fluent Emoji', url: 'https://github.com/microsoft/fluentui-emoji' } }, EMOJI);
  const state = { pub: published([{ id: 'openfilm/faces', items: [alien], license: 'MIT' }], ['openfilm/faces']), files: EMOJI, down: false };
  const url = await serving(t, state);
  environment(t, { OPENFILM_COMMUNITY_LIBRARY_URL: url, OPENFILM_LIBRARY_CACHE: join(home, 'cache'), OPENFILM_SHARED_HOME: join(home, 'shared'), OPENFILM_SAVED: join(home, 'saved') });
  t.mock.method(Date, 'now', () => Date.UTC(2033, 0, 1));
  const lib = await import('../../../packages/openfilm/studio/server/library.mjs');
  await lib.refreshCommunity();
  const place = /** @type {string} */ (lib.resolveLibraryId('sticker/emoji-alien'));
  const project = join(home, 'film');
  mkdirSync(project, { recursive: true });
  writeFileSync(join(project, 'film.html'), '<!doctype html><title>x</title>');
  const { takeSaved } = await import('../../../packages/openfilm/studio/server/saved.mjs');
  await takeSaved(project, `openfilm/${place}`);
  await takeSaved(project, `openfilm/${place}`);
  const credits = readFileSync(join(project, 'CREDITS.md'), 'utf8');
  assert.equal(credits, '# Credits\n\n- sticker/emoji-alien (sticker/emoji-alien): Fluent Emoji © Microsoft Corporation, MIT License — MIT\n');
});

test('CC BY imports keep the source and licence, falling back to the pack and maker without custom credit', async (t) => {
  const home = mkdtempSync(join(tmpdir(), 'openfilm-v2-'));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const base = { by: 'mika', src: 'emoji.html', w: 256, h: 256 };
  const items = [
    thing('sticker/star', { ...base, license: undefined }, EMOJI),
    thing('sticker/moon', { ...base, license: 'CC-BY-4.0', source: { url: 'https://example.org/moon' }, credit: 'Moon by Mika Films' }, EMOJI),
    thing('sticker/sun', { ...base, license: 'CC0-1.0' }, EMOJI),
    thing('sticker/dusk', { ...base, license: 'CC-BY-4.0', source: { url: 'https://example.org/dusk?signature=private' } }, EMOJI),
    thing('sticker/dawn', { ...base, license: 'CC-BY-4.0', source: { url: 'https://user@example.org/dawn' } }, EMOJI),
  ];
  const lone = thing('sticker/solo', { ...base, license: 'CC-BY-4.0', name: names('[Solo]'), credit: 'Mika <Studio>' }, EMOJI);
  const pub = published([{ id: 'mika/sky', items, license: 'CC-BY-4.0' }, { id: 'mika/solo', items: [lone] }], ['mika/sky', 'mika/solo']);
  const catalog = JSON.parse(pub.catalog);
  catalog.packs[1].lone = true;
  pub.catalog = JSON.stringify(catalog);
  const url = await serving(t, { pub, files: EMOJI, down: false });
  environment(t, { OPENFILM_COMMUNITY_LIBRARY_URL: url, OPENFILM_LIBRARY_CACHE: join(home, 'cache'), OPENFILM_SHARED_HOME: join(home, 'shared'), OPENFILM_SAVED: join(home, 'saved') });
  t.mock.method(Date, 'now', () => Date.UTC(2033, 1, 1));
  const lib = await import('../../../packages/openfilm/studio/server/library.mjs');
  const { takeSaved } = await import('../../../packages/openfilm/studio/server/saved.mjs');
  await lib.refreshCommunity();
  const project = join(home, 'film');
  mkdirSync(project, { recursive: true });
  writeFileSync(join(project, 'film.html'), '<!doctype html><title>x</title>');
  for (const name of ['star', 'moon', 'sun', 'star', 'dusk', 'dawn', 'solo']) {
    const id = lib.resolveLibraryId(`sticker/${name}`);
    assert.ok(id);
    await takeSaved(project, `openfilm/${id}`);
  }
  assert.equal(readFileSync(join(project, 'CREDITS.md'), 'utf8'), [
    '# Credits', '',
    '- sticker/star (sticker/star): @mika — CC-BY-4.0 https://openfilm.dev/packs/mika/sky https://creativecommons.org/licenses/by/4.0/',
    '- sticker/moon (sticker/moon): Moon by Mika Films — CC-BY-4.0 https://example.org/moon https://creativecommons.org/licenses/by/4.0/',
    '- sticker/dusk (sticker/dusk): @mika — CC-BY-4.0 https://openfilm.dev/packs/mika/sky https://creativecommons.org/licenses/by/4.0/',
    '- sticker/dawn (sticker/dawn): @mika — CC-BY-4.0 https://openfilm.dev/packs/mika/sky https://creativecommons.org/licenses/by/4.0/',
    '- \\[Solo\\] (sticker/solo): Mika \\<Studio\\> — CC-BY-4.0 https://openfilm.dev/packs/mika/solo https://creativecommons.org/licenses/by/4.0/',
    '',
  ].join('\n'));
});

test('my-media credits each requested Community style, animation and fade once', async (t) => {
  const home = mkdtempSync(join(tmpdir(), 'openfilm-v2-'));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const items = [
    thing('text/style-candy', { license: undefined, durationMs: 0, vars: { '--color': '#0ff' } }),
    thing('text/move', { license: undefined, slot: 'in', vars: { '--in': 'rise' } }),
    thing('transition/dissolve', { license: undefined, fade: 'dissolve' }),
    thing('transition/push-left', { license: undefined, place: 'cut', lap: true, motion: { in: { name: 'motion-cut-in-push-left', body: 'from { translate: 100vw 0 }', secs: 0.6, ease: 'ease' } } }),
  ];
  const pub = published([{ id: 'openfilm/basics', items, license: 'CC-BY-4.0' }], ['openfilm/basics']);
  const url = await serving(t, { pub, files: {}, down: false });
  environment(t, { OPENFILM_COMMUNITY_LIBRARY_URL: url, OPENFILM_LIBRARY_CACHE: join(home, 'cache'), OPENFILM_SHARED_HOME: join(home, 'shared'), OPENFILM_SAVED: join(home, 'saved'), OPENFILM_HOME: join(home, 'home') });
  const { refreshCommunity } = await import('../../../packages/openfilm/studio/server/library.mjs');
  const { myMediaGet } = await import('../../../packages/openfilm/studio/server/media-library-get.mjs');
  t.mock.method(Date, 'now', () => Date.UTC(2033, 2, 1));
  await refreshCommunity();
  const root = join(home, 'film');
  mkdirSync(root, { recursive: true });
  writeFileSync(join(root, 'film.html'), '<!doctype html><title>Test</title>');
  for (const item of [...items, items[0]]) {
    const result = await myMediaGet({ take: `library:${item.id}` }, root);
    assert.equal(result.code, 0, result.lines.join('\n'));
  }
  assert.deepEqual(readFileSync(join(root, 'CREDITS.md'), 'utf8').trim().split('\n').slice(2),
    items.map(item => `- ${item.id} (${item.id}): @openfilm — CC-BY-4.0 https://openfilm.dev/packs/openfilm/basics https://creativecommons.org/licenses/by/4.0/`));
});

test('saved Community media keeps a custom credit without a licence and ordinary web bookmarks stay private', async (t) => {
  const home = mkdtempSync(join(tmpdir(), 'openfilm-v2-'));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const files = { 'community-media-sky.jpg': 'A sky photo' };
  const item = thing('media/sky', { media: 'image', license: undefined, credit: 'Sky by Ada' }, files);
  const pub = published([{ id: 'openfilm/views', items: [item] }], ['openfilm/views']);
  const catalog = JSON.parse(pub.catalog);
  delete catalog.packs[0].license;
  pub.catalog = JSON.stringify(catalog);
  const url = await serving(t, { pub, files, down: false });
  environment(t, { OPENFILM_COMMUNITY_LIBRARY_URL: url, OPENFILM_LIBRARY_CACHE: join(home, 'cache'), OPENFILM_SHARED_HOME: join(home, 'shared'), OPENFILM_SAVED: join(home, 'saved'), OPENFILM_HOME: join(home, 'home') });
  const { resolveLibraryId, refreshCommunity } = await import('../../../packages/openfilm/studio/server/library.mjs');
  const { copyFromLibrary, libraryPath } = await import('../../../packages/openfilm/studio/server/saved.mjs');
  const { sourceLine, noteSource } = await import('../../../packages/openfilm/studio/server/asset-library.mjs');
  const { myMediaGet } = await import('../../../packages/openfilm/studio/server/media-library-get.mjs');
  const { fingerprint } = await import('../../../packages/openfilm/src/media-fingerprint.mjs');
  t.mock.method(Date, 'now', () => Date.UTC(2033, 3, 1));
  await refreshCommunity();
  const root = join(home, 'film');
  mkdirSync(root, { recursive: true });
  writeFileSync(join(root, 'film.html'), '<!doctype html><title>Test</title>');
  const rel = await copyFromLibrary(`openfilm/${resolveLibraryId(item.id)}`, '', 'Sky');
  assert.deepEqual(await sourceLine(libraryPath(rel), 'assets/Sky.jpg'), [{ of: 'assets/Sky.jpg', says: 'Sky by Ada.' }]);
  await noteSource('saved/web.jpg', { credit: 'a personal bookmark' });
  assert.deepEqual(await sourceLine('saved/web.jpg', 'assets/web.jpg'), []);
  await noteSource('saved/stock.jpg', { credit: 'Stock photo', license: 'CC0-1.0' });
  assert.deepEqual(await sourceLine('saved/stock.jpg', 'assets/stock.jpg'), [{ of: 'assets/stock.jpg', says: 'Stock photo.' }]);
  assert.deepEqual(await sourceLine('saved/stock.jpg', 'assets/stock.jpg', { communityOnly: true }), []);
  const fp = await fingerprint(join(home, 'saved', rel));
  for (let i = 0; i < 2; i++) assert.equal((await myMediaGet({ take: fp }, root)).code, 0);
  assert.equal(readFileSync(join(root, 'CREDITS.md'), 'utf8'), '# Credits\n\n- assets/Sky.jpg: Sky by Ada.\n');
});

test('v2: a piece of music with its cover; a template plays the music it names, found by its name in the Community', async () => {
  const { decodeV2ForTest } = await import('../../../packages/openfilm/studio/server/community-library.mjs');
  const tune = thing('music/calm-pads', { durationMs: 64000, energy: 3, bpm: 80, source: { kind: 'own' } }, { 'community-music-calm-pads.mp3': 'mp3', 'waves/community-music-calm-pads.png': 'wave', 'cover.jpg': 'cover' });
  const vlog = thing('template/travel-vlog', { durationMs: 11000, slots: 4, uses: ['music/calm-pads'] }, { 'saved.json': '{"version":2,"kind":"group","clips":[]}', 'files/title.html': '<p>', 'poster.jpg': 'p', 'preview.mp4': 'v' });
  /* the template in one pack, its music in another */
  const { catalog, shards } = published([{ id: 'openfilm/templates', items: [vlog] }, { id: 'openfilm/music', items: [tune] }], []);
  const read = decodeV2ForTest(JSON.parse(catalog), (/** @type {string} */ sha) => JSON.parse(/** @type {string} */ (shards.get(sha))));
  const music = read.items.find((/** @type {any} */ i) => i.cid === 'music/calm-pads');
  const template = read.items.find((/** @type {any} */ i) => i.cid === 'template/travel-vlog');
  assert.equal(music.kind, 'sound');
  assert.equal(music.cover, `${music.id.replace(/\/[^/]+$/, '')}/cover.jpg`);
  assert.deepEqual([music.energy, music.bpm], [3, 80]);
  assert.equal(template.kind, 'group');
  assert.equal(template.slots, 4);
  assert.equal(template.music, music.id, 'its music, by its place, fetched and put in with it');
});

test('a filter of the Community goes into a film as the filter layer\'s page, under its own name (#582)', async (t) => {
  const home = mkdtempSync(join(tmpdir(), 'openfilm-v2-'));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const warm = thing('filter/warm', { durationMs: 0, grade: { sat: 1.1 } }, { 'sample.jpg': 's' });
  const state = { pub: published([{ id: 'openfilm/filters', items: [warm] }], ['openfilm/filters']), files: { 'sample.jpg': 's' }, down: false };
  const url = await serving(t, state);
  environment(t, { OPENFILM_COMMUNITY_LIBRARY_URL: url, OPENFILM_LIBRARY_CACHE: join(home, 'cache'), OPENFILM_SHARED_HOME: join(home, 'shared'), OPENFILM_SAVED: join(home, 'saved') });
  /* later than any other test's read, so the catalog is read again */
  t.mock.method(Date, 'now', () => Date.UTC(2034, 0, 1));
  const lib = await import('../../../packages/openfilm/studio/server/library.mjs');
  await lib.refreshCommunity();
  const place = /** @type {string} */ (lib.resolveLibraryId('filter/warm'));
  assert.match(place, /^community\//);
  const project = join(home, 'film');
  mkdirSync(project, { recursive: true });
  writeFileSync(join(project, 'film.html'), '<!doctype html><title>x</title>');
  const { takeSaved } = await import('../../../packages/openfilm/studio/server/saved.mjs');
  const taken = /** @type {{ clip: { src: string } }} */ (await takeSaved(project, `openfilm/${place}`));
  assert.match(taken.clip.src, /^saved\/openfilm\/community-v1-filter-warm-v1-[0-9a-f]+\/layer\.html$/);
  assert.equal(readFileSync(join(project, taken.clip.src), 'utf8'), readFileSync(join(lib.builtInRoot(), 'filters/layer/files/layer.html'), 'utf8'));
});
