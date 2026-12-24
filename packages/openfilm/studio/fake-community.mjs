// @ts-check
/**
 * A Community of the tests' own: the library's v2 catalog, its shards and its things' files, served from this process
 * as openfilm.dev/library/community serves them (community-library.mjs reads it), with a few things of every kind in
 * packs of @openfilm's. Nothing comes with OpenFilm (library/ holds only what the editor is made of), so a test that
 * needs the library's things starts one of these and points OpenFilm at it (useFakeCommunity).
 */
import { createHash } from 'node:crypto';
import { mkdtempSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const hex = (/** @type {string | Buffer} */ bytes) => createHash('sha256').update(bytes).digest('hex');
export const names = (/** @type {string} */ en, /** @type {string} */ zh = en) => ({ en, 'zh-CN': zh, ja: en, ko: en, es: en });

/** A page that draws something, as a page of the library is (it never loads anything). @param {string} body @param {number} [secs] */
export const page = (body, secs = 1) => `<!doctype html><html><head><meta charset="utf-8"></head><body style="margin:0">${body}<script>window.film = { duration: ${secs}, frame() {} };</script></body></html>\n`;

/** @typedef {{ record: Record<string, any>, files: Record<string, string | Buffer> }} Thing */

/**
 * A thing as the Community's v2 shard lists it (cloud community-library-items.ts libraryRecord), and its files.
 * @param {string} id @param {Record<string, unknown>} [over] @param {Record<string, string | Buffer>} [files] @returns {Thing}
 */
export function thing(id, over = {}, files = {}) {
  const record = {
    id, name: names(id.split('/')[1] ?? id), about: 'A thing of the tests\' own.', tags: [], by: 'openfilm', durationMs: 1000, version: 1, revision: hex(`${id}:${JSON.stringify(over)}`),
    fingerprint: hex(`f${id}`), license: 'CC0-1.0', source: { kind: 'own' }, ...over,
    files: Object.fromEntries(Object.entries(files).map(([path, body]) => [path, { sha256: hex(body), bytes: Buffer.byteLength(body) }])),
  };
  return { record, files };
}

const shown = { 'poster.jpg': 'a poster', 'preview.mp4': 'a preview' };
const bundle = (/** @type {string} */ src, /** @type {string} */ html, secs = 1) => ({ 'saved.json': JSON.stringify({ version: 2, kind: 'clip', clip: { src, time: [0, secs] }, durationMs: secs * 1000 }), [`files/${src}`]: html, ...shown });
const audio = (/** @type {string} */ cat, /** @type {string} */ slug, /** @type {string} */ ext = 'm4a') => ({ [`community-${cat}-${slug}.${ext}`]: `${cat} ${slug}`, [`waves/community-${cat}-${slug}.png`]: `wave ${slug}` });

/**
 * A few things of every kind, as @openfilm's packs are made: a transition page, a fade, a transition by keyframes, an
 * effect, a filter, a text style, a text animation, a clip animation, stickers and a shape, sounds, music, a template
 * and a cover's look.
 * @returns {Array<{ id: string, items: Thing[], license?: string, sections?: object[] }>}
 */
export function officialPacks() {
  return [
    { id: 'openfilm/transitions-basic', items: [
      thing('transition/glitch', { name: names('Glitch', '故障'), tags: ['glitch', 'tech'], src: 'glitch.html', place: 'cut', durationMs: 800 }, bundle('glitch.html', page('<div style="width:100%;height:100%;background:#0f0"></div>'))),
      thing('transition/dissolve', { name: names('Cross dissolve', '叠化'), tags: ['fade', 'soft'], fade: 'dissolve', place: 'cut' }, shown),
      thing('transition/move-push-left', { name: names('Push left', '向左推'), tags: ['slide'], place: 'cut', lap: true, motion: { in: { name: 'motion-cut-in-push-left', body: 'from { translate: 100vw 0 }', secs: 0.6, ease: 'ease' } } }, { 'poster.jpg': 'push' }),
    ] },
    { id: 'openfilm/effects-mood', items: [
      thing('effect/snow', { name: names('Snow', '飘雪'), tags: ['weather-fx', 'particles'], src: 'snow.html', durationMs: 4000 }, bundle('snow.html', page('<div style="width:100%;height:100%;background:#fff8"></div>', 4), 4)),
    ] },
    { id: 'openfilm/filters-basic', items: [
      thing('filter/warm-film', { name: names('Warm film', '暖色胶片'), tags: ['warm-tone', 'retro'], durationMs: 0, grade: { mix: [1.05, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0.9, 0], sat: 0.95 } }, { 'sample.jpg': 'a sample' }),
      thing('filter/cool-night', { name: names('Cool night', '冷调夜色'), tags: ['cool-tone', 'night'], durationMs: 0, grade: { sat: 0.8 } }, { 'sample.jpg': 'another sample' }),
    ] },
    { id: 'openfilm/word-art', items: [
      thing('text/style-neon', { name: names('Neon', '霓虹'), tags: ['neon'], durationMs: 0, vars: { '--color': '#0ff' } }),
    ] },
    { id: 'openfilm/text-motions', items: [
      thing('text/in-rise', { name: names('Rise', '上升'), slot: 'in', vars: { '--in': 'rise', '--in-time': '0.6s' } }, shown),
      thing('text/loop-float', { name: names('Float', '漂浮'), slot: 'loop', vars: { '--loop': 'float' } }, shown),
    ] },
    { id: 'openfilm/clip-motions', items: [
      thing('animation/in-fade', { name: names('Fade in', '渐显'), motion: { in: { name: 'motion-in-fade', body: 'from { opacity: 0 }', secs: 0.5, ease: 'ease-out' } } }, shown),
    ] },
    { id: 'openfilm/stickers', items: [
      thing('sticker/heart', { name: names('Heart', '爱心'), tags: ['cute', 'celebration'], src: 'heart.html', w: 400, h: 400, durationMs: 3000 }, bundle('heart.html', page('<b>♥</b>', 3), 3)),
      thing('sticker/shape-rectangle', { name: names('Rectangle', '矩形'), tags: ['shapes'], src: 'rectangle.html', durationMs: 5000 }, bundle('rectangle.html', page('<div style="width:100%;height:100%;background:var(--fill,#888)"></div>', 5), 5)),
    ] },
    { id: 'openfilm/sounds-editing', items: [
      thing('sound/whoosh', { name: names('Whoosh', '呼啸'), tags: ['whoosh', 'transition'], durationMs: 900 }, audio('sound', 'whoosh')),
      thing('sound/rain', { name: names('Rain', '雨声'), tags: ['rain', 'weather'], durationMs: 12000, loop: true }, audio('sound', 'rain')),
    ] },
    { id: 'openfilm/music-everyday', items: [
      thing('music/calm-piano', { name: names('Calm piano', '舒缓钢琴'), tags: ['calm', 'piano', 'morning', 'soft'], durationMs: 64000, energy: 1, bpm: 72 }, { ...audio('music', 'calm-piano', 'mp3'), 'cover.jpg': 'cover' }),
      thing('music/upbeat-pop', { name: names('Upbeat pop', '轻快流行'), tags: ['happy', 'pop', 'intense'], durationMs: 90000, energy: 4, bpm: 120 }, audio('music', 'upbeat-pop', 'mp3')),
    ] },
    { id: 'openfilm/templates', items: [
      thing('template/travel-vlog', { name: names('Travel vlog', '旅行 Vlog'), tags: ['travel', 'vlog'], durationMs: 11000, slots: 2, uses: ['music/calm-piano'] },
        { 'saved.json': JSON.stringify({ version: 2, kind: 'group', clips: [] }), 'files/title.html': page('<h1>Trip</h1>'), ...shown }),
    ] },
    { id: 'openfilm/covers', items: ['bold-left', 'labels', 'poster'].map((slug, i) => thing(`cover/${slug}`, { name: names(slug, slug), durationMs: 0, src: 'look.html',
      layout: i < 2 ? 'frame' : 'design', suits: ['knowledge'], props: [{ name: 'Title', type: 'text', at: '.t1' }, { name: 'Accent', type: 'var', var: '--accent' }] },
    { 'files/look.html': page(`<p class="t1">${slug}</p>`), 'poster.jpg': `${slug} poster` })) },
  ];
}

/**
 * The v2 catalog and its shards, and every file by its SHA-256, of packs of things: what the Community publishes.
 * @param {Array<{ id: string, items: Thing[], license?: string, sections?: object[] }>} packs @param {string[]} [starter]
 */
export function published(packs, starter = packs.map((p) => p.id)) {
  /** @type {Map<string, string>} */ const shards = new Map();
  /** @type {Map<string, string | Buffer>} */ const blobs = new Map();
  const summary = packs.map((p) => {
    for (const t of p.items) for (const body of Object.values(t.files)) blobs.set(hex(body), body);
    const body = `${JSON.stringify({ version: 2, pack: p.id, items: p.items.map((t) => t.record), ...(p.sections ? { sections: p.sections } : {}) })}\n`;
    shards.set(hex(body), body);
    return { id: p.id, by: p.id.split('/')[0], name: names(p.id.split('/')[1] ?? p.id), about: `The ${p.id} pack.`, license: p.license ?? 'CC0-1.0', version: 1, revision: hex(p.id),
      count: p.items.length, cats: [], shard: { sha256: hex(body), bytes: Buffer.byteLength(body) } };
  });
  return { catalog: `${JSON.stringify({ version: 2, packs: summary, starter })}\n`, shards, blobs };
}

/**
 * The Community served from this process (`state.pub` what it publishes, `state.down` when it does not answer,
 * `state.send` what sends a file itself, in its own time: true when it does): its address as
 * OPENFILM_COMMUNITY_LIBRARY_URL takes it (`…/community/v1`), and how to stop it.
 * @param {{ pub: ReturnType<typeof published>, down?: boolean, send?: (body: string | Buffer, res: import('node:http').ServerResponse) => boolean }} state
 */
export async function serveCommunity(state) {
  const server = createServer((req, res) => {
    if (state.down) return res.destroy();
    const url = req.url ?? '';
    if (url === '/v2/catalog.json') return res.end(state.pub.catalog);
    const shard = /^\/v2\/shards\/([a-f0-9]{64})\.json$/.exec(url)?.[1];
    if (shard && state.pub.shards.has(shard)) return res.end(state.pub.shards.get(shard));
    const blob = /^\/v1\/blobs\/([a-f0-9]{64})$/.exec(url)?.[1];
    if (blob && state.pub.blobs.has(blob)) return state.send?.(state.pub.blobs.get(blob) ?? '', res) ? undefined : res.end(state.pub.blobs.get(blob));
    if (url === '/v1/catalog.json') return res.end(JSON.stringify({ version: 1, items: [] }));
    return res.writeHead(404).end();
  });
  await new Promise((done) => server.listen(0, '127.0.0.1', () => done(null)));
  const url = `http://127.0.0.1:${/** @type {import('node:net').AddressInfo} */ (server.address()).port}/v1`;
  const close = async () => { server.closeAllConnections(); await new Promise((done) => server.close(() => done(null))); };
  return { url, close };
}

/**
 * OpenFilm pointed at a Community of the tests' own: its address and a cache of its own (the shared home's too when
 * not set), until `restore` puts the environment back.
 * @param {string} url @param {string} [home]
 */
export function useFakeCommunity(url, home = mkdtempSync(join(tmpdir(), 'of-fake-community-'))) {
  const set = { OPENFILM_COMMUNITY_LIBRARY_URL: url, OPENFILM_LIBRARY_CACHE: join(home, 'library-cache'), ...(process.env.OPENFILM_SHARED_HOME ? {} : { OPENFILM_SHARED_HOME: join(home, 'shared') }) };
  const before = Object.fromEntries(Object.keys(set).map((k) => [k, process.env[k]]));
  Object.assign(process.env, set);
  return () => { for (const [k, v] of Object.entries(before)) { if (v == null) delete process.env[k]; else process.env[k] = v; } };
}
