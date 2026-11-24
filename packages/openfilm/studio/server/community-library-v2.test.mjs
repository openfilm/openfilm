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
function published(/** @type {Array<{ id: string, items: object[], license?: string, sections?: object[] }>} */ packs, /** @type {string[]} */ starter) {
  /** @type {Map<string, string>} */ const shards = new Map();
  const summary = packs.map((p) => {
    const body = `${JSON.stringify({ version: 2, pack: p.id, items: p.items, ...(p.sections ? { sections: p.sections } : {}) })}\n`;
    shards.set(hex(body), body);
    return { id: p.id, by: p.id.split('/')[0], name: names(p.id), about: `The ${p.id} pack.`, license: p.license ?? 'CC0-1.0', version: 1, revision: hex(p.id), count: p.items.length, cats: [], shard: { sha256: hex(body), bytes: Buffer.byteLength(body) } };
  });
  return { catalog: `${JSON.stringify({ version: 2, packs: summary, starter })}\n`, shards };
}

/** Writes a published catalog where a cache or a seed keeps it (`community/v2/`), and files at their places. */
function keepAt(/** @type {string} */ root, /** @type {ReturnType<typeof published>} */ pub, /** @type {Record<string, string>} */ files = {}) {
  mkdirSync(join(root, 'community', 'v2', 'shards'), { recursive: true });
  writeFileSync(join(root, 'community', 'v2', 'catalog.json'), pub.catalog);
  for (const [sha, body] of pub.shards) writeFileSync(join(root, 'community', 'v2', 'shards', `${sha}.json`), body);
  for (const [path, body] of Object.entries(files)) { mkdirSync(dirname(join(root, path)), { recursive: true }); writeFileSync(join(root, path), body); }
}

const PAGE = { 'saved.json': '{"version":2,"kind":"clip","clip":{"src":"glitch.html"}}', 'files/glitch.html': '<script>tear()</script>', 'poster.jpg': 'poster', 'preview.mp4': 'mp4' };
const EMOJI = { 'saved.json': '{"version":2,"kind":"clip","clip":{"src":"emoji.html","time":[0,3]},"durationMs":3000,"w":256,"h":256}', 'files/emoji.html': '<img src="emoji.png">', 'files/emoji.png': 'png', 'files/LICENSE.txt': 'MIT License', 'poster.png': 'png' };

test('v2: a page with its code, an emoji under MIT, a long text style, a transition by keyframes; a licence or kind not known skipped', async () => {
  const { decodeV2ForTest } = await import('./community-library.mjs');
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

test('v2: the editor\'s own as packs: a fade, a text and a clip animation each of its moment, a cover\'s look; one that does not hold skipped', async () => {
  const { decodeV2ForTest } = await import('./community-library.mjs');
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

/** A server of the Community's library: v1 and v2 under one root, as openfilm.dev/library/community. */
async function serving(/** @type {import('node:test').TestContext} */ t, /** @type {{ pub: ReturnType<typeof published> | null, files: Record<string, string>, down: boolean }} */ state) {
  const server = createServer((req, res) => {
    if (state.down) return res.destroy();
    const url = req.url ?? '';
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
  const { decodeV2ForTest } = await import('./community-library.mjs');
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

test('v2 read, kept on disk and read from there offline; without it, from the seed OpenFilm came with', async (t) => {
  const home = mkdtempSync(join(tmpdir(), 'openfilm-v2-'));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const pub = published([{ id: 'openfilm/basics', items: [thing('transition/glitch', { src: 'glitch.html', place: 'cut' }, PAGE)] }], ['openfilm/basics']);
  const state = { pub, files: PAGE, down: false };
  const url = await serving(t, state);
  environment(t, { OPENFILM_COMMUNITY_LIBRARY_URL: url, OPENFILM_LIBRARY_SEED: join(home, 'seed') });
  let now = Date.UTC(2031, 0, 1);
  t.mock.method(Date, 'now', () => now);
  /* an OpenFilm reading the Community: v2, kept */
  const online = await import('./community-library.mjs?online');
  online.useCommunityCache(() => join(home, 'cache'));
  await online.refreshCommunity();
  assert.deepEqual(online.communityCatalog().items.map((/** @type {any} */ i) => i.cid), ['transition/glitch']);
  assert.equal(readFileSync(join(home, 'cache', 'community', 'v2', 'catalog.json'), 'utf8'), pub.catalog);
  /* the next day, offline, started again: what was kept */
  state.down = true;
  now += 86_400_000;
  const offline = await import('./community-library.mjs?offline');
  offline.useCommunityCache(() => join(home, 'cache'));
  await offline.refreshCommunity();
  assert.deepEqual(offline.communityCatalog().items.map((/** @type {any} */ i) => i.cid), ['transition/glitch']);
  /* a new OpenFilm, never online: its seed, its files there */
  const glitch = offline.communityCatalog().items[0].id;
  keepAt(join(home, 'seed'), pub, Object.fromEntries(Object.entries(PAGE).map(([k, v]) => [`${glitch}/${k}`, v])));
  const fresh = await import('./community-library.mjs?fresh');
  fresh.useCommunityCache(() => join(home, 'empty-cache'));
  await fresh.refreshCommunity();
  assert.deepEqual(fresh.communityCatalog().starter, ['openfilm/basics']);
  assert.ok(fresh.communityReady(join(home, 'empty-cache'), glitch), 'its files are here, in the seed');
  assert.equal(await fresh.fetchCommunity(join(home, 'empty-cache'), glitch), join(home, 'seed', glitch));
  /* online again with a newer catalog (the reading begun offline over): read over the seed */
  await fresh.communityRead();
  state.down = false;
  state.pub = published([{ id: 'openfilm/basics', items: [thing('transition/glitch', { src: 'glitch.html', place: 'cut', version: 2, revision: hex('v2') }, PAGE)] }], ['openfilm/basics']);
  now += 61_000;
  await fresh.refreshCommunity();
  const newer = fresh.communityCatalog().items[0].id;
  assert.match(newer, /glitch-v2-/);
  assert.equal(await fresh.fetchCommunity(join(home, 'empty-cache'), newer), join(home, 'empty-cache', newer), 'a newer version is fetched, the seed\'s left');
});

test('the starter packs go in once, but those the person took out; one started later is offered; old names follow, into every pack their things went', async (t) => {
  const home = mkdtempSync(join(tmpdir(), 'openfilm-v2-'));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  /* a library of before as moved.json says it moved: its light effects split between two packs, its weather and retro
     effects each into one, a maker's pack whose things are OpenFilm's now */
  mkdirSync(join(home, 'built-in'), { recursive: true });
  writeFileSync(join(home, 'built-in', 'moved.json'), JSON.stringify({ version: 1,
    items: { 'transitions/glitch': 'transition/glitch', 'effects/sun': 'effect/sun', 'effects/glow': 'effect/glow' },
    packs: { 'openfilm/transition/camera': ['openfilm/transitions-basic'], 'openfilm/effect/light': ['openfilm/effects-mood', 'openfilm/effects-style'],
      'openfilm/effect/weather': ['openfilm/effects-mood'], 'openfilm/effect/retro': ['openfilm/effects-style'], 'someone/glows': ['openfilm/effects-style'] } }));
  const page = (/** @type {string} */ id) => thing(id, { src: 'x.html' }, { 'saved.json': '{}', 'files/x.html': `<p>${id}`, 'poster.jpg': id });
  const packs = [
    { id: 'openfilm/transitions-basic', items: [thing('transition/glitch', { src: 'glitch.html', place: 'cut' }, PAGE)] },
    { id: 'openfilm/effects-mood', items: [page('effect/sun')] },
    { id: 'openfilm/effects-style', items: [page('effect/glow')] },
    { id: 'openfilm/later', items: [page('effect/later')] },
  ];
  const starter = packs.slice(0, 3).map((p) => p.id);
  const state = { pub: published(packs.slice(0, 3), starter), files: {}, down: false };
  const url = await serving(t, state);
  mkdirSync(join(home, 'saved'), { recursive: true });
  /* the person had taken out the camera transitions, the light and retro effects (all the style pack holds of before;
     the mood pack holds the weather too); had the weather first on their shelf, then the light; had starred the glitch
     and the light effects; had added someone's pack whose things are OpenFilm's now, and one this catalog does not have */
  writeFileSync(join(home, 'saved', '.openfilm-shelf.json'), JSON.stringify({ version: 1, shelf: ['pack:openfilm/effect/weather', 'pack:openfilm/effect/light'],
    hidden: ['pack:openfilm/transition/camera', 'pack:openfilm/effect/light', 'pack:openfilm/effect/retro'] }));
  mkdirSync(join(home, 'shared'), { recursive: true });
  writeFileSync(join(home, 'shared', 'prefs.json'), JSON.stringify({ libraryFavorites: ['transitions/glitch', 'pack:openfilm/effect/light'], libraryAdded: ['someone/glows', 'someone/elsewhere'] }));
  environment(t, { OPENFILM_COMMUNITY_LIBRARY_URL: url, OPENFILM_LIBRARY_CACHE: join(home, 'cache'), OPENFILM_SHARED_HOME: join(home, 'shared'), OPENFILM_SAVED: join(home, 'saved'),
    OPENFILM_LIBRARY_SEED: join(home, 'none'), OPENFILM_BUILT_IN_LIBRARY: join(home, 'built-in') });
  let now = Date.UTC(2032, 0, 1);
  t.mock.method(Date, 'now', () => now);
  const lib = await import('./library.mjs');
  const places = await import('./library-places.mjs');
  /* before the Community has OpenFilm's packs, a group taken out is named as it was (the drawer still has it) */
  assert.deepEqual(places.readHidden(), ['pack:openfilm/transition/camera', 'pack:openfilm/effect/light', 'pack:openfilm/effect/retro']);
  await lib.refreshCommunity();
  /* a pack is out once every group of OpenFilm's it holds was taken out: the basic transitions (the camera moves), the
     style effects (light and retro); the mood effects hold the weather too, and are in */
  assert.deepEqual(places.readHidden(), ['pack:openfilm/transitions-basic', 'pack:openfilm/effects-style']);
  assert.deepEqual(places.readShelf(), ['pack:openfilm/effects-mood', 'pack:openfilm/effects-style'], 'the shelf\'s order, each pack where its first group was');
  const index = /** @type {any} */ (lib.libraryIndex());
  const glitch = index.items.find((/** @type {any} */ i) => i.cid === 'transition/glitch');
  assert.equal(glitch.by, 'openfilm');
  assert.equal(lib.resolveLibraryId('transitions/glitch'), glitch.id);
  assert.equal(lib.resolveLibraryId('transition/glitch'), glitch.id);
  /* in: the mood effects, and the style effects all the same, since someone's pack the person had added went into them */
  assert.deepEqual(lib.libraryAdded(), ['openfilm/effects-style', 'openfilm/effects-mood']);
  assert.deepEqual(lib.libraryFavorites(), [glitch.id, 'pack:openfilm/effects-mood', 'pack:openfilm/effects-style'], 'a star on a group of before is on each pack it went into');
  /* the names given packs: one of before that went into one pack is that pack's; one that went into several, none's;
     one given the pack now stays */
  assert.deepEqual(lib.packNamesNow({ 'someone/glows': 'Glows', 'openfilm/effect/weather': 'Weather', 'openfilm/effects-mood': 'My mood', 'openfilm/effect/light': 'Light' }),
    { 'openfilm/effect/light': 'Light', 'openfilm/effects-mood': 'My mood', 'openfilm/effects-style': 'Glows' });
  /* the person takes them out: they stay out; the pack this catalog does not know is still kept */
  lib.setLibraryAdded([]);
  assert.deepEqual(lib.libraryAdded(), []);
  assert.deepEqual(JSON.parse(readFileSync(join(home, 'shared', 'prefs.json'), 'utf8')).libraryInstalled, ['someone/elsewhere']);
  /* a pack the Community starts later is offered, not put in */
  state.pub = published(packs, [...starter, 'openfilm/later']);
  now += 61_000;
  await lib.refreshCommunity();
  assert.deepEqual(lib.libraryAdded(), []);
  assert.deepEqual(lib.newDefaults(), ['openfilm/later']);
  assert.deepEqual(lib.answerDefaults(['openfilm/later'], true), []);
  assert.deepEqual(lib.libraryAdded(), ['openfilm/later']);
});

test('a cover\'s looks are the cover styles of the packs in the library; OpenFilm\'s own of before only while the Community has them not', async (t) => {
  const home = mkdtempSync(join(tmpdir(), 'openfilm-v2-'));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const files = { 'files/look.html': '<p class="t1">The Community\'s</p>', 'poster.jpg': 'cover' };
  const look = thing('cover/bold-left', { durationMs: 0, src: 'look.html', layout: 'frame', suits: ['knowledge'], props: [{ name: 'Title', type: 'text', at: '.t1' }] }, files);
  /* and things put in by what they say: a text animation, a text style, a fade (their posters only show them) */
  const said = [thing('text/in-rise', { slot: 'in', vars: { '--in': 'rise' } }, { 'poster.jpg': 'rise' }), thing('text/style-neon', { vars: { '--color': '#0ff' } }),
    thing('transition/dissolve', { fade: 'dissolve', place: 'cut' }, { 'poster.jpg': 'dissolve' })];
  const state = { pub: published([{ id: 'openfilm/covers', items: [look] }, { id: 'openfilm/said', items: said }], ['openfilm/covers']), files, down: false };
  const url = await serving(t, state);
  environment(t, { OPENFILM_COMMUNITY_LIBRARY_URL: url, OPENFILM_LIBRARY_CACHE: join(home, 'cache'), OPENFILM_SHARED_HOME: join(home, 'shared'), OPENFILM_SAVED: join(home, 'saved'), OPENFILM_LIBRARY_SEED: join(home, 'none') });
  /* after the starter test's minute, before the next test's: the catalog is read again here */
  t.mock.method(Date, 'now', () => Date.UTC(2032, 6, 1));
  const lib = await import('./library.mjs');
  const covers = await import('./covers.mjs');
  await lib.refreshCommunity();
  const place = /** @type {string} */ (lib.resolveLibraryId('cover/bold-left'));
  const looks = await covers.coverLooks();
  const bold = looks.items.filter((l) => l.id === 'bold-left');
  assert.deepEqual(bold.map((l) => [l.src, l.poster, l.group, l.categories]), [[`${place}/files/look.html`, `${place}/poster.jpg`, 'frame', ['knowledge']]], 'the Community\'s, once');
  /* one of OpenFilm's the Community does not have yet: as it came with OpenFilm */
  assert.equal(looks.items.find((l) => l.id === 'cinema')?.src, 'covers/cinema/look.html');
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
  /* the person takes the pack out: its looks are gone, OpenFilm's of before not back in their place */
  lib.setLibraryAdded([]);
  assert.equal((await covers.coverLooks()).items.some((l) => l.id === 'bold-left'), false);
});

test('a thing whose licence asks for credit goes into a film with its credit in the film\'s CREDITS.md, once', async (t) => {
  const home = mkdtempSync(join(tmpdir(), 'openfilm-v2-'));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const alien = thing('sticker/emoji-alien', { src: 'emoji.html', w: 256, h: 256, license: 'MIT', credit: 'Fluent Emoji © Microsoft Corporation, MIT License', source: { kind: 'third-party', name: 'Microsoft Fluent Emoji', url: 'https://github.com/microsoft/fluentui-emoji' } }, EMOJI);
  const state = { pub: published([{ id: 'openfilm/faces', items: [alien], license: 'MIT' }], ['openfilm/faces']), files: EMOJI, down: false };
  const url = await serving(t, state);
  environment(t, { OPENFILM_COMMUNITY_LIBRARY_URL: url, OPENFILM_LIBRARY_CACHE: join(home, 'cache'), OPENFILM_SHARED_HOME: join(home, 'shared'), OPENFILM_SAVED: join(home, 'saved'), OPENFILM_LIBRARY_SEED: join(home, 'none') });
  t.mock.method(Date, 'now', () => Date.UTC(2033, 0, 1));
  const lib = await import('./library.mjs');
  await lib.refreshCommunity();
  const place = /** @type {string} */ (lib.resolveLibraryId('sticker/emoji-alien'));
  const project = join(home, 'film');
  mkdirSync(project, { recursive: true });
  writeFileSync(join(project, 'film.html'), '<!doctype html><title>x</title>');
  const { takeSaved } = await import('./saved.mjs');
  await takeSaved(project, `openfilm/${place}`);
  await takeSaved(project, `openfilm/${place}`);
  const credits = readFileSync(join(project, 'CREDITS.md'), 'utf8');
  assert.equal(credits, '# Credits\n\n- sticker/emoji-alien (sticker/emoji-alien): Fluent Emoji © Microsoft Corporation, MIT License — MIT\n');
});

test('v2: a piece of music with its cover; a template plays the music it names, found by its name in the Community', async () => {
  const { decodeV2ForTest } = await import('./community-library.mjs');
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
