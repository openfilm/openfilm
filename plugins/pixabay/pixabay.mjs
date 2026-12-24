// @ts-check
/**
 * Pixabay with the person's own key (free): photos and illustrations found on the web. REST API
 * (https://pixabay.com/api/docs/), key as the `key` parameter. A search answers with each picture's sizes on Pixabay's
 * servers; the largest one a key gets (`largeImageURL`, up to 1280 px) is downloaded here, as Pixabay asks (its
 * addresses are not for linking to). Each picture says who made it and its page, the credit Pixabay asks for.
 */
import { call, clamp, foundClips, foundPictures, landing, needed, number, service, serviceUrl, text } from 'openfilm/service';

/** @typedef {import('openfilm/service').Provider} Provider @typedef {import('openfilm/service').RunContext} RunContext */

const NAME = 'Pixabay';
/** what it finds, as its `image_type` */
const MODELS = {
  'image-search': [{ id: 'photo', name: 'Photos' }, { id: 'illustration', name: 'Illustrations' }, { id: 'all', name: 'Photos and illustrations' }],
  /* its `video_type` */
  'video-search': [{ id: 'film', name: 'Footage' }, { id: 'animation', name: 'Animation' }, { id: 'all', name: 'Footage and animation' }],
};
/** the longest search it takes */
const MAX_QUERY = 100;
/** the languages it searches in, by ours */
const LANGUAGES = /** @type {Record<string, string>} */ ({ 'zh-CN': 'zh', ja: 'ja', ko: 'ko', es: 'es' });

/** @type {Provider} */
const definition = {
  id: 'pixabay',
  name: NAME,
  env: 'PIXABAY_API_KEY',
  key: { hosts: ['pixabay.com'], urls: ['OPENFILM_PIXABAY_URL'] },
  /* the key is shown on its API page once signed in */
  keysUrl: 'https://pixabay.com/api/docs/',
  billingUrl: 'https://pixabay.com/api/docs/',
  pricingUrl: 'https://pixabay.com/api/docs/',
  verbs: ['image-search', 'video-search'],
  models: MODELS,
  async run(verb, args, ctx) {
    if (verb !== 'image-search' && verb !== 'video-search') throw new Error(`${NAME} does not do ${verb}.`);
    const videos = verb === 'video-search';
    const prompt = needed(args, 'prompt');
    landing(videos ? 'video' : 'image', args.out, videos ? 'mp4' : 'jpg');
    /* one looked at and picked, by its id; else what the words find, a few more than asked, so one that cannot be
       downloaded has a stand-in */
    const pick = text(args.pick);
    const said = !pick && prompt.length > MAX_QUERY ? [`Pixabay searches ${MAX_QUERY} characters at most: the prompt was cut there`] : [];
    const type = MODELS[verb].find((m) => m.id === ctx.model)?.id ?? MODELS[verb][0].id;
    const found = await asked(videos, pick ? { id: pick }
      : { q: prompt.slice(0, MAX_QUERY), [videos ? 'video_type' : 'image_type']: type, per_page: String(clamp(Math.round(number(args.n) ?? 1) + 2, 3, 200)) }, ctx);
    if (videos) return foundClips({ service: NAME, provider: 'pixabay', args, hits: found.flatMap(clip), notes: said }, ctx);
    return foundPictures({ service: NAME, provider: 'pixabay', args, hits: found.flatMap(picture), notes: said }, ctx);
  },
  async look(verb, { prompt, page, n, language }, ctx) {
    const videos = verb === 'video-search';
    const size = clamp(n, 3, 200);
    const found = await asked(videos, { q: prompt.slice(0, MAX_QUERY), ...(videos ? { video_type: 'film' } : { image_type: 'photo' }), page: String(page), per_page: String(size),
      ...(LANGUAGES[language] ? { lang: LANGUAGES[language] } : {}) }, ctx);
    return { more: found.length >= size, finds: found.flatMap((h) => {
      /* its tags are all that names it: the first two or three */
      const said = { pick: String(h.id), title: text(h.tags).split(/\s*,\s*/).slice(0, 3).join(', ') };
      const preview = (/** @type {unknown} */ url) => (text(url) ? { preview: text(url) } : {});
      if (videos) return clip(h).map(({ url: _, ...rest }) => ({ ...rest, ...said, ...preview(h.videos?.tiny?.url),
        thumb: [h.videos?.small, h.videos?.tiny, h.videos?.medium].map((f) => text(f?.thumbnail)).find(Boolean) ?? '' }));
      return picture(h).map(({ url: _, ...rest }) => ({ ...rest, ...said, ...preview(h.largeImageURL), thumb: text(h.webformatURL),
        dur: null, w: number(h.imageWidth) ?? null, h: number(h.imageHeight) ?? null }));
    }) };
  },
};

/** What Pixabay finds: `asks`, its own parameters. @param {boolean} videos @param {Record<string, string>} asks @param {RunContext} ctx @returns {Promise<any[]>} */
async function asked(videos, asks, ctx) {
  const query = new URLSearchParams({ key: '{key}', ...asks, safesearch: 'true' });
  /* a key it does not take is a 400, said like any refused key */
  const res = await call(NAME, `${serviceUrl('PIXABAY', 'https://pixabay.com')}/api/${videos ? 'videos/' : ''}?${query}`, {}, ctx).catch((e) => {
    throw /Invalid or missing API key/i.test(e.message) ? new Error(`${NAME} did not accept your key. Check it in Studio: Settings (the OpenFilm logo at the top left) → Services.`) : e;
  });
  const body = /** @type {any} */ (await res.json());
  return Array.isArray(body?.hits) ? body.hits : [];
}

/** A clip: its Full HD rendition (medium), else the nearest it has. @param {any} h */
function clip(h) {
  const file = [h?.videos?.medium, h?.videos?.large, h?.videos?.small, h?.videos?.tiny].find((f) => text(f?.url));
  return file ? [{ url: text(file.url), page: text(h.pageURL), credit: `Video by ${text(h.user) || 'unknown'} on Pixabay`,
    dur: Number(h.duration) > 0 ? Number(h.duration) : null, w: file.width > 0 ? file.width : null, h: file.height > 0 ? file.height : null }] : [];
}

/** A picture: the largest a key gets. @param {any} h */
function picture(h) {
  const url = text(h?.largeImageURL) || text(h?.webformatURL);
  return url ? [{ url, page: text(h.pageURL), credit: `Image by ${text(h.user) || 'unknown'} on Pixabay` }] : [];
}

export default service(definition);
