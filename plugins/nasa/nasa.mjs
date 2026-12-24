// @ts-check
/**
 * NASA's Image and Video Library, with no key: NASA's own photographs and footage. REST API
 * (https://images.nasa.gov/docs/images.nasa.gov_api_docs.pdf): `/search`, then `/asset/<id>`, which lists a clip's
 * files. What NASA makes is free of copyright in the United States, and NASA asks to be named as where it is from
 * (https://www.nasa.gov/nasa-brand-center/images-and-media/). The library also holds what others gave it: something
 * whose words speak of a copyright is left out, and someone named beside NASA is said.
 */
import { call, clamp, foundClips, foundPictures, landing, needed, number, service, serviceUrl, text } from 'openfilm/service';

/** @typedef {import('openfilm/service').Provider} Provider @typedef {import('openfilm/service').RunContext} RunContext @typedef {import('openfilm/service').Found} Found */

const NAME = 'NASA';
/** what may be done with what NASA made, in NASA's words */
const TERMS = 'https://www.nasa.gov/nasa-brand-center/images-and-media/';
/** what it finds */
const MODELS = { 'image-search': [{ id: 'pictures', name: 'Pictures' }], 'video-search': [{ id: 'clips', name: 'Clips' }] };
/** a picture whose longer side is at least this fills a film's frame; a smaller one stands in only for want of it */
const WIDE = 1600;
/** and one looked at first, a tile */
const THUMB = 380;
/** and seen large, before it is taken */
const SEEN = 1200;
/** a file larger than this is left where it is: a picture's original, a clip (three minutes and more in Full HD) */
const MOST_PICTURE = 30 << 20;
const MOST_CLIP = 120 << 20;
/** a clip's files, the first wanted first: Full HD, 1280 × 720, as it was given (4K, or heavier than it need be), 640 × 360 */
const FILES = ['large', 'medium', 'orig', 'small'];

/** @type {Provider} */
const definition = {
  id: 'nasa',
  name: NAME,
  env: '',
  /* it takes no key, so none goes anywhere */
  key: { hosts: [] },
  keysUrl: '',
  billingUrl: '',
  verbs: ['image-search', 'video-search'],
  models: MODELS,
  keyless: true,
  async run(verb, args, ctx) {
    const video = verb === 'video-search';
    if (!video && verb !== 'image-search') throw new Error(`${NAME} does not do ${verb}.`);
    const prompt = needed(args, 'prompt');
    landing(video ? 'video' : 'image', args.out, video ? 'mp4' : 'jpg');
    if (/portrait|square/.test(text(args.orientation))) throw new Error(`${NAME} does not say what shape its clips are, and nearly all are landscape: leave --orientation out, and crop the clip in the film.`);
    const asked = clamp(Math.round(number(args.n) ?? 1), 1, 8);
    const base = serviceUrl('NASA', 'https://images-api.nasa.gov');
    /* one looked at and picked, by its id */
    const pick = text(args.pick);
    const { items } = await search({ ...(pick ? { nasa_id: pick } : { q: prompt, page_size: String(asked * 2 + 8) }), media_type: video ? 'video' : 'image' }, base, ctx);
    if (!items.length) throw new Error(`${NAME} found nothing for "${prompt}". It looks for every word: try two or three plain ones.`);
    if (video) {
      const hits = await clips(items, asked, base, ctx);
      return foundClips({ service: NAME, provider: 'nasa', args, hits, notes: [], most: MOST_CLIP }, ctx);
    }
    const hits = (await Promise.all(items.slice(0, asked + 3).map(async (/** @type {any} */ i) => {
      const url = await picture(i.links, ctx);
      return url ? [{ url, ...saidOf(i.data[0]) }] : [];
    }))).flat();
    return foundPictures({ service: NAME, provider: 'nasa', args, hits, notes: [] }, ctx);
  },
  async look(verb, { prompt, page, n }, ctx) {
    const video = verb === 'video-search';
    const { items, more } = await search({ q: prompt, media_type: video ? 'video' : 'image', page: String(page), page_size: String(clamp(n, 1, 100)) }, serviceUrl('NASA', 'https://images-api.nasa.gov'), ctx);
    return { more, finds: items.flatMap(({ data: [d], links }) => {
      const sizes = filesOf(links);
      const thumb = sizes.find((f) => f.side >= THUMB) ?? sizes.at(-1);
      const full = sizes.at(-1);
      const seen = sizes.find((f) => f.side >= SEEN) ?? full;
      return thumb ? [{ pick: String(d.nasa_id), title: text(d.title), ...saidOf(d), thumb: thumb.url, dur: null, w: video ? null : full?.w ?? null, h: video ? null : full?.h ?? null,
        /* a clip's small file is kept under its id, as all of them are */
        ...(!video ? (seen ? { preview: seen.url } : {}) : { preview: `https://images-assets.nasa.gov/video/${encodeURIComponent(d.nasa_id)}/${encodeURIComponent(d.nasa_id)}~mobile.mp4` }) }] : [];
    }) };
  },
};

/** What a search of the library finds, less what is somebody else's. @param {Record<string, string>} asks @param {string} base @param {RunContext} ctx @returns {Promise<{ items: any[], more: boolean }>} */
async function search(asks, base, ctx) {
  const body = /** @type {any} */ (await (await call(NAME, `${base}/search?${new URLSearchParams(asks)}`, {}, ctx, { patience: 20_000 })).json());
  const { items, links } = body?.collection ?? {};
  return { items: (Array.isArray(items) ? items : []).filter((/** @type {any} */ i) => i?.data?.[0]?.nasa_id && !OTHERS.test(wordsOf(i.data[0]))),
    more: (Array.isArray(links) ? links : []).some((/** @type {any} */ l) => l?.rel === 'next') };
}

/** Words that say something is somebody else's. */
const OTHERS = /copyright|©|\(c\)\s|all rights reserved/i;
const wordsOf = (/** @type {any} */ d) => [d.title, d.description, d.description_508, d.photographer, d.secondary_creator].map(text).join('\n');

/**
 * Whose something is, as NASA says it: the credit line in its words, else who took it, else its center; and its page.
 * @param {any} d
 */
function saidOf(d) {
  const line = text(d.description).match(/\bcredits?:\s*(?:<[^>]*>\s*)*([^\n<]{3,140}?)\s*(?:\.(?:\s|$)|[\n<]|$)/i)?.[1];
  const who = [line, d.photographer, d.secondary_creator].map((v) => text(v).replace(/\s+/g, ' ')).find((v) => v && !/^(?:n\/?a|nasa)$/i.test(v)) ?? '';
  const center = d.center && d.center !== 'HQ' ? `${NAME}/${d.center === 'JPL' ? 'JPL-Caltech' : text(d.center)}` : NAME;
  const theirs = Boolean(who) && !/nasa/i.test(who);
  return {
    page: `https://images.nasa.gov/details/${encodeURIComponent(d.nasa_id)}`,
    credit: theirs ? `${who}, ${center}` : who || center,
    license: TERMS,
    ...(theirs ? { note: `${who} is named beside NASA, so it may be theirs and not free of copyright. Read its page before a film with it is published.` } : {}),
  };
}

/** How large a file is, or null when its place does not say. @param {string} url @param {RunContext} ctx */
async function sizeOf(url, ctx) {
  const res = await call(NAME, url, { method: 'HEAD' }, ctx, { patience: 8000 }).catch((e) => { if (ctx.signal.aborted) throw e; return null; });
  return Number(res?.headers.get('content-length')) || null;
}
/** An address as it is asked: https, its spaces and marks encoded. @param {unknown} href */
const address = (href) => { try { return new URL(text(href)).href.replace(/^http:\/\/images-assets\.nasa\.gov/, 'https://images-assets.nasa.gov'); } catch { return ''; } };

/** Its pictures, each with its size where the library says it. @param {any} links */
const pictures = (links) => (Array.isArray(links) ? links : []).filter((l) => /\.(?:jpe?g|png)$/i.test(text(l?.href)))
  .map((l) => ({ url: address(l.href), w: Number(l.width) || 0, h: Number(l.height) || 0, side: Math.max(Number(l.width) || 0, Number(l.height) || 0) })).filter((f) => f.url);
/** Those whose size it says, the smallest first. @param {any} links */
const filesOf = (links) => pictures(links).filter((f) => f.side).sort((a, b) => a.side - b.side);

/** A picture's file: the smallest that fills a film's frame, else its original, else the largest there is. @param {any} links @param {RunContext} ctx */
async function picture(links, ctx) {
  const files = pictures(links);
  const sized = filesOf(links);
  const wide = sized.find((f) => f.side >= WIDE);
  if (wide) return wide.url;
  const original = files.find((f) => !f.side);
  const size = original ? await sizeOf(original.url, ctx) : null;
  return (size && size <= MOST_PICTURE ? original?.url : sized.at(-1)?.url) ?? null;
}

/**
 * Clips: of each, the first of its FILES that is not too large. The library says no lengths, and holds whole broadcasts
 * beside short shots: one of which only the small file could be taken comes after the rest.
 * @param {any[]} items @param {number} asked @param {string} base @param {RunContext} ctx
 */
async function clips(items, asked, base, ctx) {
  /** @type {(Found & { dur: null, w: null, h: null })[]} */
  const good = [];
  /** @type {typeof good} */
  const small = [];
  for (const { data: [d] } of items) {
    if (good.length >= asked + 1) break;
    const body = /** @type {any} */ (await call(NAME, `${base}/asset/${encodeURIComponent(d.nasa_id)}`, {}, ctx).then((r) => r.json(), (e) => { if (ctx.signal.aborted) throw e; return null; }));
    const files = (body?.collection?.items ?? []).map((/** @type {any} */ i) => address(i?.href));
    for (const kind of FILES) {
      const url = files.find((/** @type {string} */ u) => u.endsWith(`~${kind}.mp4`));
      const size = url ? await sizeOf(url, ctx) : null;
      if (!url || !size || size > MOST_CLIP) continue;
      (kind === 'small' ? small : good).push({ url, dur: null, w: null, h: null, ...saidOf(d) });
      break;
    }
  }
  return [...good, ...small];
}

export default service(definition);
