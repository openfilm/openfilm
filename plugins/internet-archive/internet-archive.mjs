// @ts-check
/**
 * The Internet Archive's old films, with no key. Its search (https://archive.org/advancedsearch.php) and each film's
 * record (https://archive.org/metadata/<id>, https://archive.org/developers/md-read.html), its files under
 * https://archive.org/download/<id>/. It asks every program to name itself and its version, and not to ask for much at
 * once (https://archive.org/developers/bots.html).
 *
 * Anyone uploads to the Archive and marks what they upload as they like, so only three collections are searched, whose
 * keepers mark what is in the public domain, and only what they marked so: the Prelinger Archives (advertising, school,
 * work and home films of the 20th century), Universal Newsreels, and FedFlix (films the United States government made).
 */
import { call, clamp, foundClips, landing, needed, number, plainWords, programHeaders, service, serviceUrl, text } from 'openfilm/service';

/** @typedef {import('openfilm/service').Provider} Provider @typedef {import('openfilm/service').RunContext} RunContext */

const NAME = 'Internet Archive';
/** what it finds */
const MODELS = { 'video-search': [{ id: 'films', name: 'Old films' }] };
/** the collections, by the name each is known by */
const COLLECTIONS = /** @type {Record<string, string>} */ ({ prelinger: 'Prelinger Archives', universal_newsreels: 'Universal Newsreels', FedFlix: 'FedFlix' });
/** a film larger than this (a quarter of an hour and more) is left where it is */
const MOST = 150 << 20;
/** how many records are asked for at a time */
const TOGETHER = 4;
/** The files a page plays, as the Archive names their format: its plain "MPEG4" and "HiRes MPEG4" are an older kind that none does. */
const PLAYS = /^(?:h\.264\b.*|512Kb MPEG4)$/i;

/** @type {Provider} */
const definition = {
  id: 'internet-archive',
  name: NAME,
  env: '',
  /* it takes no key, so none goes anywhere */
  key: { hosts: [] },
  keysUrl: '',
  billingUrl: '',
  verbs: ['video-search'],
  models: MODELS,
  keyless: true,
  async run(verb, args, ctx) {
    if (verb !== 'video-search') throw new Error(`${NAME} does not do ${verb}.`);
    const prompt = needed(args, 'prompt');
    landing('video', args.out, 'mp4');
    if (/portrait|square/.test(text(args.orientation))) throw new Error(`${NAME}'s old films are all landscape: leave --orientation out, and crop the clip in the film.`);
    const asked = clamp(Math.round(number(args.n) ?? 1), 1, 4);
    const base = serviceUrl('INTERNET_ARCHIVE', 'https://archive.org');
    /* one looked at and picked, by its id */
    const ids = text(args.pick) ? [text(args.pick)] : (await search(prompt, { rows: asked * 2 + 4 }, base, ctx)).docs.map((d) => text(d.identifier));
    const records = [];
    for (let i = 0; i < ids.length; i += TOGETHER) records.push(...await Promise.all(ids.slice(i, i + TOGETHER).map((/** @type {string} */ id) => film(id, base, ctx))));
    /* those with a full picture first, then those only a small copy of which can be had */
    const hits = records.flatMap((r) => (r ? [r] : [])).sort((a, b) => Number(b.h >= 400) - Number(a.h >= 400));
    if (!hits.length) throw new Error(`${NAME} found no old film for "${prompt}". It looks for every word: try two or three plain ones.`);
    return foundClips({ service: NAME, provider: 'internet-archive', args, hits, most: MOST, init: { headers: programHeaders() },
      notes: ['These are whole old films, not single shots: look through one for the seconds the film needs, and cut to them.'] }, ctx);
  },
  async look(_verb, { prompt, page, n }, ctx) {
    const base = serviceUrl('INTERNET_ARCHIVE', 'https://archive.org');
    const rows = clamp(n, 1, 50);
    const { docs, all } = await search(prompt, { rows, page }, base, ctx);
    return { more: all > page * rows, finds: docs.map((d) => {
      const id = text(d.identifier);
      const said = whose(id, d);
      return { pick: id, title: said.title, page: said.page, credit: said.credit, license: said.license, thumb: `${base}/services/img/${encodeURIComponent(id)}`, dur: null, w: null, h: null };
    }) };
  },
};

/** The films some words find, in the collections, only what is in the public domain. @param {string} prompt @param {{ rows: number, page?: number }} o @param {string} base @param {RunContext} ctx @returns {Promise<{ docs: any[], all: number }>} */
async function search(prompt, { rows, page = 1 }, base, ctx) {
  /* its words in small letters: AND, OR and NOT in capitals are the search's own */
  const words = plainWords(prompt).toLowerCase();
  const query = new URLSearchParams([['q', `(${words}) AND mediatype:movies AND collection:(${Object.keys(COLLECTIONS).join(' OR ')}) AND licenseurl:*publicdomain*`],
    ...['identifier', 'title', 'date', 'year', 'creator', 'collection', 'licenseurl'].map((field) => ['fl[]', field]), ['rows', String(rows)], ['page', String(page)], ['output', 'json']]);
  const body = /** @type {any} */ (await (await call(NAME, `${base}/advancedsearch.php?${query}`, { headers: programHeaders() }, ctx, { patience: 20_000, retryThrottle: true })).json());
  const { docs, numFound } = body?.response ?? {};
  return { docs: (Array.isArray(docs) ? docs : []).filter((/** @type {any} */ d) => text(d?.identifier)), all: Number(numFound) || 0 };
}

/** Whose a film is and its page, as its record says it. @param {string} id @param {any} said */
function whose(id, said) {
  const year = first(said.date).match(/\b(?:18|19|20)\d\d\b/)?.[0] ?? first(said.year);
  const from = Object.entries(COLLECTIONS).find(([key]) => [said.collection].flat().includes(key))?.[1];
  const by = first(said.creator).slice(0, 80);
  const title = first(said.title).slice(0, 100) || id;
  return {
    title: `${title}${year ? ` (${year})` : ''}`,
    page: `https://archive.org/details/${encodeURIComponent(id)}`,
    credit: `“${title}”${year ? ` (${year})` : ''}${by && !/^unknown/i.test(by) ? ` by ${by}` : ''}, public domain, ${from ? `${from}, ` : ''}${NAME}`,
    license: first(said.licenseurl).replace(/^http:/, 'https:'),
  };
}

/** A film as its record says it: its best file that plays and is not too large, whose it is and its page. @param {string} id @param {string} base @param {RunContext} ctx */
async function film(id, base, ctx) {
  const record = /** @type {any} */ (await call(NAME, `${base}/metadata/${encodeURIComponent(id)}`, { headers: programHeaders() }, ctx, { retryThrottle: true }).then((r) => r.json(), (e) => { if (ctx.signal.aborted) throw e; return null; }));
  const said = record?.metadata;
  const license = first(said?.licenseurl).replace(/^http:/, 'https:');
  /* said again by the film itself: one that also claims a copyright is not taken */
  if (!/publicdomain/i.test(license) || /copyright|©|all rights reserved/i.test(first(said.rights))) return null;
  const files = (Array.isArray(record.files) ? record.files : []).filter((/** @type {any} */ f) => PLAYS.test(text(f?.format)) && f.private !== 'true')
    .map((/** @type {any} */ f) => ({ name: text(f.name), w: Number(f.width) || 0, h: Number(f.height) || 0, size: Number(f.size) || 0, dur: Number(f.length) || null }))
    /* none taller than wide: a film of these years is not, and its file was made wrong */
    .filter((/** @type {any} */ f) => f.name && f.size && f.size <= MOST && f.w >= f.h)
    .sort((/** @type {any} */ a, /** @type {any} */ b) => b.h - a.h || a.size - b.size);
  const best = files[0];
  if (!best) return null;
  const { page, credit } = whose(id, said);
  return {
    url: `${base}/download/${encodeURIComponent(id)}/${best.name.split('/').map(encodeURIComponent).join('/')}`, page, credit, license, dur: best.dur ? Math.round(best.dur * 100) / 100 : null, w: best.w || null, h: best.h || null,
  };
}

/** A record's field: its first value, where it has several. @param {unknown} value */
const first = (value) => text([value].flat()[0]);

export default service(definition);
