// @ts-check
/**
 * Wikimedia Commons, with no key: pictures and clips people have given, each under a licence of its own. The MediaWiki
 * Action API (https://commons.wikimedia.org/w/api.php). Wikimedia asks a program to name itself in `User-Agent`
 * (https://foundation.wikimedia.org/wiki/Policy:Wikimedia_Foundation_User-Agent_Policy), and lets one that does ask
 * more often. What comes from a cloud's network (a VPN's way out is often one) shares a small part of its search with
 * everyone else's programs (https://github.com/wikimedia/operations-mediawiki-config, PoolCounterSettings.php), which at
 * some hours turns most away at once ("too busy"): it is asked again every few seconds, for about a minute.
 *
 * A search asks for what is in the public domain, or free to use with its author named (CC0, CC BY). Only where that
 * gives too few, also for CC BY-SA, whose licence a film with it may have to take too, which is said. What allows no
 * changes or no sales is not on Commons at all. Each comes with its title, its author and its licence: a CC BY work is
 * shown with all three.
 */
import { call, clamp, foundClips, foundPictures, landing, needed, number, plainWords, programHeaders, service, serviceUrl, sleep, steadily, text } from 'openfilm/service';

/** @typedef {import('openfilm/service').Provider} Provider @typedef {import('openfilm/service').RunContext} RunContext @typedef {import('openfilm/service').Found} Found */

const NAME = 'Wikimedia Commons';
/** what it finds */
const MODELS = { 'image-search': [{ id: 'pictures', name: 'Pictures' }], 'video-search': [{ id: 'clips', name: 'Clips' }] };
/** a picture as wide as a film, one of the widths Commons keeps ready, and none smaller than this; a clip no taller than one */
const WIDTH = 1920;
const SMALLEST = 800;
const HEIGHT = 1080;
/** a picture looked at first, one of those widths too; and its clip's small copy */
const THUMB = 500;
const SMALL = 360;
/** and a picture seen large before it is taken: a width Commons keeps ready */
const SEEN = 1280;
/** a clip larger than this is left where it is */
const MOST = 200 << 20;
/** how long to wait between one asking and the next while Commons is busy (in `steadily.first`s, a second each) */
const WAITS = [2, 3, 4, 5, 6, 6, 6, 6, 6, 6, 6];
/** after which it is not asked again, however slowly it answered */
const MOST_ASKING = 60_000;

/** The licences taken, as Commons' search names them (haslicense) and as its files do (`License`). */
const FREE = { search: 'haslicense:unrestricted|attribution', is: /^(?:pd|cc0|cc-by-\d)/i };
const ALIKE = { search: 'haslicense:attribution-same-license', is: /^cc-by-sa-\d/i };
/** The pictures Commons' own people judged good (quality, featured, valued), as its search knows them. */
const JUDGED = 'haswbstatement:P6731=Q63348069|P6731=Q63348049|P6731=Q63348040';

/** @type {Provider} */
const definition = {
  id: 'wikimedia-commons',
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
    if (verb === 'image-search') {
      landing('image', args.out, 'jpg');
      const hits = await found('filetype:bitmap|drawing', picture, args, ctx);
      return foundPictures({ service: NAME, provider: 'wikimedia-commons', args, hits, notes: [], init: { headers: programHeaders() } }, ctx);
    }
    if (verb === 'video-search') {
      landing('video', args.out, 'mp4');
      const hits = await found('filetype:video', clip, args, ctx);
      return foundClips({ service: NAME, provider: 'wikimedia-commons', args, hits, notes: [], init: { headers: programHeaders() }, most: MOST }, ctx);
    }
    throw new Error(`${NAME} does not do ${verb}.`);
  },
  async look(verb, { prompt, page, n }, ctx) {
    const video = verb === 'video-search';
    const words = `${plainWords(prompt)} ${video ? 'filetype:video' : 'filetype:bitmap'} ${FREE.search}`;
    const size = clamp(n, 1, 50);
    const asked = (/** @type {string} */ what, /** @type {number} */ at) => search({ gsrsearch: what, gsrlimit: String(size), gsroffset: String((at - 1) * size) }, video, THUMB, ctx);
    /* pictures: those judged good come first, a page of them (and the rest with them when they are few), then the rest */
    const good = !video && page === 1 ? await asked(`${words} ${JUDGED}`, 1) : null;
    const rest = !good || good.pages.length * 2 < size ? await asked(words, video || page === 1 ? page : page - 1) : null;
    const had = new Set(good?.pages.map((one) => one.pageid));
    const pages = [...good?.pages ?? [], ...(rest?.pages ?? []).filter((one) => !had.has(one.pageid))];
    return { more: rest?.more ?? true, finds: pages.flatMap((one) => {
      const info = (one.videoinfo ?? one.imageinfo)?.[0];
      const said = saidOf(info, one.title);
      const file = info && (video ? clip(info, {}) : picture(info));
      if (!said || !FREE.is.test(said.id) || !file || !smallOf(info)) return [];
      const small = video ? filesOf(info).filter((f) => f.h >= SMALL).at(-1) : null;
      const large = video ? small?.url : largeOf(info);
      return [{ pick: String(one.pageid), title: titleOf(one.title), ...said.credit, thumb: smallOf(info), ...(large ? { preview: large } : {}),
        dur: video ? Number(info.duration) || null : null, w: Number(info.width) || null, h: Number(info.height) || null }];
    }) };
  },
};

/**
 * What a search finds, in Commons' order: the free ones, then, when they are too few, the share-alike ones.
 * @template {{ url: string }} F
 * @param {string} kind the files looked for, as the search says it
 * @param {(info: any, args: Record<string, unknown>) => F | null} fileOf the file to download, or null for none that serves
 * @param {Record<string, unknown>} args @param {RunContext} ctx @returns {Promise<(F & Found)[]>}
 */
async function found(kind, fileOf, args, ctx) {
  const prompt = needed(args, 'prompt');
  const words = plainWords(prompt);
  const asked = clamp(Math.round(number(args.n) ?? 1), 1, 8);
  /** @type {(F & Found)[]} */
  const hits = [];
  /* one looked at and picked, by its page */
  if (text(args.pick)) {
    const [page] = (await search({ pageids: text(args.pick) }, kind.includes('video'), WIDTH, ctx)).pages;
    const info = (page?.videoinfo ?? page?.imageinfo)?.[0];
    const said = saidOf(info, text(page?.title));
    const file = said && fileOf(info, args);
    if (!file) throw new Error(`${NAME} has that no more.`);
    return [{ ...file, ...said.credit }];
  }
  for (const licences of [FREE, ALIKE]) {
    if (hits.length >= asked) break;
    /* more than asked: some are drawings of the word, too small, or cannot be downloaded */
    for (const page of (await search({ gsrsearch: `${words} ${kind} ${licences.search}`, gsrlimit: String(asked * 2 + 8) }, kind.includes('video'), WIDTH, ctx)).pages) {
      const info = (page.videoinfo ?? page.imageinfo)?.[0];
      const said = saidOf(info, page.title);
      if (!said || !licences.is.test(said.id)) continue;
      const file = fileOf(info, args);
      if (file) hits.push({ ...file, ...said.credit, ...(licences === ALIKE ? { note: `it is ${said.name}, which asks that what is made with it be shared under the same licence. Use another when the film will not be.` } : {}) });
    }
  }
  if (!hits.length) throw new Error(`${NAME} found nothing free to use for "${prompt}". It looks for every word: try two or three plain ones.`);
  return hits;
}

/**
 * Files with what is known of each: those a search finds, in its order (`gsrsearch`), or some by their pages
 * (`pageids`). Each with a picture of it `width` wide. Asked again while Commons is busy.
 * @param {Record<string, string>} asks @param {boolean} video @param {number} width @param {RunContext} ctx @returns {Promise<{ pages: any[], more: boolean }>}
 */
async function search(asks, video, width, ctx) {
  const [prop, letters] = video ? ['videoinfo', 'vi'] : ['imageinfo', 'ii'];
  const query = new URLSearchParams({
    action: 'query', format: 'json', formatversion: '2', ...('gsrsearch' in asks ? { generator: 'search', gsrnamespace: '6' } : {}), ...asks,
    prop, [`${letters}prop`]: `url|size|mime|extmetadata${video ? '|derivatives' : ''}`, [`${letters}urlwidth`]: String(width),
    [`${letters}extmetadatafilter`]: 'License|LicenseShortName|LicenseUrl|Artist|Attribution', [`${letters}extmetadatalanguage`]: 'en',
  });
  const url = `${serviceUrl('WIKIMEDIA_COMMONS', 'https://commons.wikimedia.org')}/w/api.php?${query}`;
  const until = Date.now() + MOST_ASKING;
  for (const wait of [...WAITS, 0]) {
    const res = await call(NAME, url, { headers: programHeaders() }, ctx, { keep: [429], patience: 20_000 });
    const body = res.status === 429 ? null : /** @type {any} */ (await res.json().catch(() => null));
    const why = body?.error?.code;
    if (body && !why) return { pages: (body.query?.pages ?? []).sort((/** @type {any} */ a, /** @type {any} */ b) => a.index - b.index), more: Boolean(body.continue) };
    if (body && !/too-busy|ratelimit|maxlag|internal_api_error/.test(why)) throw new Error(`${NAME} answered: ${text(body.error.info) || why}`);
    if (res.status === 429) await res.body?.cancel();
    if (wait === WAITS[0]) ctx.say(`${NAME} is busy: asking again for up to a minute.`);
    if (!wait || Date.now() > until) break;
    await sleep(wait * steadily.first, ctx.signal);
  }
  throw new Error(`${NAME} has too many searches to answer right now. Try again in a few minutes, or look elsewhere.`);
}

/**
 * Whose a file is, and under what, as Commons says it (its words may be a page's markup); null when it says no licence.
 * @param {any} info @param {string} title
 */
function saidOf(info, title) {
  const field = (/** @type {string} */ name) => plain(info?.extmetadata?.[name]?.value);
  const id = field('License');
  const name = field('LicenseShortName') || id;
  if (!id || !name) return null;
  const work = titleOf(title);
  /* a name signed on a wiki brings its links with it: "Ann (talk · contribs)" */
  const who = (field('Attribution') || field('Artist')).replace(/\s*\(\s*talk(?:\s*·\s*contribs)?\s*\)/gi, '').slice(0, 120);
  const page = text(info.descriptionurl);
  return { id, name, credit: {
    page,
    credit: `“${work.slice(0, 100)}”${who && !/^unknown/i.test(who) ? ` by ${who}` : ''}, ${/^public domain$/i.test(name) ? 'public domain' : name}, on ${NAME}`,
    license: field('LicenseUrl').replace(/^http:/, 'https:') || name,
  } };
}

/** A file's name as its title. @param {string} title */
const titleOf = (title) => title.replace(/^File:/, '').replace(/\.\w+$/, '').replace(/_/g, ' ').trim();

const ENTITIES = /** @type {Record<string, string>} */ ({ amp: '&', lt: '<', gt: '>', quot: '"', apos: '\'', nbsp: ' ' });
/** Words out of a page's markup, what the page itself hides left out. @param {unknown} html */
function plain(html) {
  return text(html).replace(/<(\w+)[^>]*display:\s*none[^>]*>[\s\S]*?<\/\1>/gi, ' ').replace(/<[^>]*>/g, ' ')
    .replace(/&(?:#(\d+)|#x([0-9a-f]+)|(\w+));/gi, (whole, dec, hex, name) => (name ? ENTITIES[name] ?? whole : String.fromCodePoint(Math.min(0x10ffff, dec ? Number(dec) : parseInt(hex, 16)))))
    .replace(/\s+/g, ' ').trim();
}

/** A picture, as wide as a film (a drawing drawn that wide, as a PNG); none too small for one. @param {any} info */
function picture(info) {
  const url = smallOf(info) || text(info?.url);
  /* its own size: Commons gives a small picture as it is, and says of it the width it was asked for */
  return url && (/svg/.test(info.mime) || Math.max(info.width, info.height) >= SMALLEST) ? { url } : null;
}

/** Its small picture, by its plain address: Commons hangs on it where it was asked for. @param {any} info */
const smallOf = (info) => text(info?.thumburl).replace(/\?utm_.*$/, '');
/** A picture as large as a window, before it is taken: the small one's address says its width, and so does this. @param {any} info */
const largeOf = (info) => (info.width > SEEN ? smallOf(info).replace(/\/\d+px-(?=[^/]*$)/, `/${SEEN}px-`) : text(info.url));

/** A clip: the tallest of its files that plays here, no taller than Full HD and not too large. @param {any} info @param {Record<string, unknown>} args */
function clip(info, args) {
  const shape = text(args.orientation);
  const wide = info.width / info.height;
  if (shape && shape !== (wide > 1.1 ? 'landscape' : wide < 0.9 ? 'portrait' : 'square')) return null;
  const best = filesOf(info)[0];
  return best ? { url: best.url, dur: lengthOf(info), w: best.w, h: best.h } : null;
}

/** @param {any} info */
const lengthOf = (info) => (Number(info.duration) > 0 ? Math.round(info.duration * 100) / 100 : null);
/** A clip's files that play here, none too tall or too large, the tallest first. @param {any} info */
function filesOf(info) {
  const dur = lengthOf(info);
  return [
    { url: text(info.url), type: text(info.mime), w: info.width, h: info.height, size: Number(info.size) },
    ...(info.derivatives ?? []).map((/** @type {any} */ d) => ({ url: text(d.src), type: text(d.type), w: d.width, h: d.height, size: dur ? Number(d.bandwidth) * dur / 8 : 0 })),
  ].filter((f) => f.url && /^video\/(?:webm|mp4)/.test(f.type) && Math.min(f.w, f.h) <= HEIGHT && !(f.size > MOST))
    .sort((a, b) => b.h - a.h || a.size - b.size);
}

export default service(definition);
